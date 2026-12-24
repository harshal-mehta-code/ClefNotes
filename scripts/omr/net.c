/* The mark-finder, run a row at a time.
 *
 * Every layer keeps only the last few rows of the one before, so a page needs a few megabytes rather
 * than hundreds, and nothing leaves the cache. Built twice by net.sh, with and without SIMD.
 */
typedef float v4 __attribute__((vector_size(16), aligned(4)));
typedef unsigned char u8;
#define BLOCKS 5
#define RING 32 /* rows kept; more than the widest reach, 2*2*4+1 */
#define OUT 52
static const int IN[BLOCKS] = {16, 32, 40, 40, 40}, TO[BLOCKS] = {32, 40, 40, 40, 40}, DIL[BLOCKS] = {1, 2, 3, 4, 1};

#define MAC(d, s, k, n) for (int c_ = 0; c_ < (n); c_ += 4) *(v4 *)((d) + c_) += *(const v4 *)((s) + c_) * (k)

static inline v4 splat(float f) { return (v4){f, f, f, f}; }
static inline v4 relu(v4 a) { v4 z = {0, 0, 0, 0}; typedef int i4 __attribute__((vector_size(16))); return (v4)((i4)(a > z) & (i4)a); }

static float *ring[BLOCKS + 1];
static int CH[BLOCKS + 1];
#define ROW(l, y) (ring[l] + (long)((y) & (RING - 1)) * w * CH[l])

/* ink: W*H floats. out: OUT planes of w*h bytes, each a logit as (z + 8) * 16. Returns bytes of scratch used. */
__attribute__((export_name("run"))) long run(const float *ink, int W, int H, const float *wt, float *work, u8 *out, const u8 *want) {
  int w = (W + 1) / 2, h = (H + 1) / 2;
  float *p = work;
  CH[0] = 16;
  for (int l = 0; l < BLOCKS; l++) CH[l + 1] = TO[l];
  for (int l = 0; l <= BLOCKS; l++) { ring[l] = p; p += (long)RING * w * CH[l]; }
  float *zero = p; p += w * 40;
  for (long i = 0; i < w * 40; i++) zero[i] = 0;
  float *tmp = p; p += 40;
  int late[BLOCKS + 1]; late[0] = 0;
  for (int l = 0; l < BLOCKS; l++) late[l + 1] = late[l] + 2 * DIL[l];

  for (int t = 0; t < h + late[BLOCKS]; t++) {
    const float *q = wt;
    if (t < h) {
      float *o = ROW(0, t);
      const float *bias = q + 400;
      for (int x = 0; x < w; x++, o += 16) {
        v4 a[4];
        for (int c = 0; c < 4; c++) a[c] = *(const v4 *)(bias + c * 4);
        for (int j = 0; j < 5; j++) {
          int Y = 2 * t + j - 2;
          if (Y < 0 || Y >= H) continue;
          for (int i = 0; i < 5; i++) {
            int X = 2 * x + i - 2;
            if (X < 0 || X >= W) continue;
            float s = ink[(long)Y * W + X];
            if (s == 0) continue;
            const float *k = q + (j * 5 + i) * 16;
            for (int c = 0; c < 4; c++) a[c] += *(const v4 *)(k + c * 4) * splat(s);
          }
        }
        for (int c = 0; c < 4; c++) *(v4 *)(o + c * 4) = relu(a[c]);
      }
    }
    q += 416;
    for (int l = 0; l < BLOCKS; l++) {
      int ci = IN[l], co = TO[l], d = DIL[l], y = t - late[l + 1];
      const float *dw = q, *pw = dw + 25 * ci, *bias = pw + ci * co;
      q = bias + co;
      if (y < 0 || y >= h) continue;
      float *o = ROW(l + 1, y);
      const float *self = ROW(l, y), *r[5];
      for (int j = 0; j < 5; j++) { int Y = y + (j - 2) * d; r[j] = Y < 0 || Y >= h ? zero : ROW(l, Y); }
      for (int x = 0; x < w; x++, o += co) {
        int lo = x - 2 * d < 0 ? (2 * d - x + d - 1) / d : 0, hi = x + 2 * d >= w ? 4 - (x + 2 * d - w + d) / d : 4;
        for (int c = 0; c < ci; c += 4) {
          v4 a = {0, 0, 0, 0};
          for (int j = 0; j < 5; j++)
            for (int i = lo; i <= hi; i++) a += *(const v4 *)(r[j] + (long)(x + (i - 2) * d) * ci + c) * *(const v4 *)(dw + (j * 5 + i) * ci + c);
          *(v4 *)(tmp + c) = a;
        }
        v4 a[10];
        int n = co / 4;
        for (int c = 0; c < n; c++) a[c] = *(const v4 *)(bias + c * 4);
        for (int i = 0; i < ci; i++) {
          v4 s = splat(tmp[i]);
          const v4 *k = (const v4 *)(pw + i * co);
          for (int c = 0; c < n; c++) a[c] += k[c] * s;
        }
        if (ci == co) for (int c = 0; c < n; c++) a[c] += *(const v4 *)(self + (long)x * co + c * 4);
        for (int c = 0; c < n; c++) *(v4 *)(o + c * 4) = relu(a[c]);
      }
    }
    int y = t - late[BLOCKS];
    if (y < 0) continue;
    const float *s = ROW(BLOCKS, y), *bias = q + 40 * OUT;
    for (int x = 0; x < w; x++, s += 40) {
      v4 a[13];
      if (want && !want[(long)y * w + x]) continue;
      for (int c = 0; c < 13; c++) a[c] = *(const v4 *)(bias + c * 4);
      for (int i = 0; i < 40; i++) {
        v4 k = splat(s[i]);
        const v4 *m = (const v4 *)(q + i * OUT);
        for (int c = 0; c < 13; c++) a[c] += m[c] * k;
      }
      const float *z = (const float *)a;
      u8 *o = out + (long)y * w + x;
      for (int c = 0; c < OUT; c++) {
        float v = z[c] * 16 + 128;
        o[(long)c * w * h] = v < 0 ? 0 : v > 255 ? 255 : (u8)v;
      }
    }
  }
  return (long)((char *)p - (char *)work);
}
