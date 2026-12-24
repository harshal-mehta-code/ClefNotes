/**
 * A photograph, laid flat.
 *
 * Paper on a music stand curls, leans and is seen from one side, so its staves come out bent, tilted
 * and larger at one end. But a stave is the best ruler there is: five parallel lines whose true shape
 * is known exactly. This follows every stave across the picture, however it wanders, and then
 * resamples the page so that each is level, straight and the same size — for the reader, and for the
 * person looking at it.
 */
import type { StaffLines } from './symbols';
import { median } from './geom';

export interface Grey {
  d: Uint8Array | Uint8ClampedArray;
  w: number;
  h: number;
}
/** Ink, 0–1. */
export interface Ink {
  d: Float32Array;
  w: number;
  h: number;
  /** How bright the paper is, square by square. */
  paper?: { d: Float32Array; w: number; h: number; B: number };
}
export interface Flat {
  ink: Ink;
  /** In pixels of `ink`, where a staff space is `SP`. */
  staves: StaffLines[];
  /** Where a point of the flat page lies in the picture it came from. */
  source: (x: number, y: number, out: Float64Array) => void;
  /** The ink of the original picture, for drawing the page again at another size. */
  original: Ink;
}

/** Pixels to a staff space in the flattened page: what the network was trained at. */
export const SP = 10;

/** Darkness relative to the paper nearby, which takes out shadows and lamplight in one go. */
export function inkOf(g: Grey): Ink {
  const { d, w, h } = g;
  const B = Math.max(4, Math.round(Math.max(w, h) / 320));
  const bw = Math.ceil(w / B);
  const bh = Math.ceil(h / B);
  let bg: Float32Array = new Float32Array(bw * bh);
  // The brightest thing in each little square is paper, unless the square is all ink.
  for (let y = 0; y < h; y++) {
    const r = ((y / B) | 0) * bw;
    for (let x = 0; x < w; x++) {
      const i = r + ((x / B) | 0);
      const v = d[y * w + x];
      if (v > bg[i]) bg[i] = v;
    }
  }
  const pass = (src: Float32Array, R: number, max: boolean) => {
    const mid = new Float32Array(src.length);
    const out = new Float32Array(src.length);
    for (let axis = 0; axis < 2; axis++) {
      const a = axis ? mid : src;
      const b = axis ? out : mid;
      for (let y = 0; y < bh; y++)
        for (let x = 0; x < bw; x++) {
          let v = 0;
          let n = 0;
          for (let k = -R; k <= R; k++) {
            const X = axis ? x : x + k;
            const Y = axis ? y + k : y;
            if (X < 0 || Y < 0 || X >= bw || Y >= bh) continue;
            const q = a[Y * bw + X];
            if (max) v = Math.max(v, q);
            else v += q;
            n++;
          }
          b[y * bw + x] = max ? v : v / n;
        }
    }
    return out;
  };
  bg = pass(pass(bg, 2, true), 3, false);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(bh - 1, Math.max(0, (y + 0.5) / B - 0.5));
    const y0 = fy | 0;
    const y1 = Math.min(bh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(bw - 1, Math.max(0, (x + 0.5) / B - 0.5));
      const x0 = fx | 0;
      const x1 = Math.min(bw - 1, x0 + 1);
      const tx = fx - x0;
      const p = (bg[y0 * bw + x0] * (1 - tx) + bg[y0 * bw + x1] * tx) * (1 - ty) + (bg[y1 * bw + x0] * (1 - tx) + bg[y1 * bw + x1] * tx) * ty;
      const v = 1 - d[y * w + x] / Math.max(24, p);
      out[y * w + x] = v < 0 ? 0 : v;
    }
  }
  return { d: out, w, h, paper: { d: bg, w: bw, h: bh, B } };
}

/**
 * What lies round the sheet: a darker table reaching in from the edges of the picture. Nothing, if
 * the picture is all paper or the two cannot be told apart.
 */
function table(p: NonNullable<Ink['paper']>): Uint8Array | null {
  const lit = Array.from(p.d).sort((a, b) => a - b);
  const page = lit[(lit.length * 0.6) | 0];
  // The split that leaves the two sides most alike within.
  let cut = 0;
  let most = 0;
  const N = lit.length;
  const all = lit.reduce((a, b) => a + b, 0);
  for (let i = 0, sum = 0; i < N - 1; i++) {
    sum += lit[i];
    const a = sum / (i + 1);
    const b = (all - sum) / (N - i - 1);
    const v = (i + 1) * (N - i - 1) * (b - a) ** 2;
    if (v > most && b > a * 1.6) [most, cut] = [v, (a + b) / 2];
  }
  if (!cut || cut > page) return null;
  const out = new Uint8Array(N);
  const todo: number[] = [];
  const visit = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= p.w || y >= p.h) return;
    const i = y * p.w + x;
    if (out[i] || p.d[i] > cut) return;
    out[i] = 1;
    todo.push(i);
  };
  for (let x = 0; x < p.w; x++) visit(x, 0), visit(x, p.h - 1);
  for (let y = 0; y < p.h; y++) visit(0, y), visit(p.w - 1, y);
  while (todo.length) {
    const i = todo.pop()!;
    const x = i % p.w;
    const y = (i / p.w) | 0;
    visit(x - 1, y), visit(x + 1, y), visit(x, y - 1), visit(x, y + 1);
  }
  // The edge of the sheet is blurred into the paper beside it.
  const wide = out.slice();
  const R = 5;
  for (let y = 0; y < p.h; y++)
    for (let x = 0; x < p.w; x++)
      if (out[y * p.w + x])
        for (let v = Math.max(0, y - R); v <= Math.min(p.h - 1, y + R); v++) for (let u = Math.max(0, x - R); u <= Math.min(p.w - 1, x + R); u++) wide[v * p.w + u] = 1;
  return wide;
}

/** Shrink by averaging. `f` ≥ 1. */
export function shrink(a: Ink, f: number): Ink {
  if (f <= 1.02) return a;
  const w = Math.max(1, Math.floor(a.w / f));
  const h = Math.max(1, Math.floor(a.h / f));
  const mid = new Float32Array(w * a.h);
  const line = (src: Float32Array, off: number, step: number, n: number, dst: Float32Array, doff: number, dstep: number, m: number) => {
    for (let i = 0; i < m; i++) {
      const lo = i * f;
      const hi = Math.min(n, lo + f);
      let s = 0;
      for (let k = lo | 0; k < hi; k++) s += src[off + k * step] * (Math.min(hi, k + 1) - Math.max(lo, k));
      dst[doff + i * dstep] = s / (hi - lo);
    }
  };
  for (let y = 0; y < a.h; y++) line(a.d, y * a.w, 1, a.w, mid, y * w, 1, w);
  const out = new Float32Array(w * h);
  for (let x = 0; x < w; x++) line(mid, x, w, a.h, out, x, w, h);
  return { d: out, w, h };
}

/** Running mean over a (2R+1)² window, or over one axis alone. */
function box(a: Ink, rx: number, ry: number): Float32Array {
  const { w, h } = a;
  let src = a.d;
  if (rx) {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const o = y * w;
      let s = 0;
      for (let x = -rx; x < w; x++) {
        if (x + rx < w) s += src[o + x + rx];
        if (x - rx - 1 >= 0) s -= src[o + x - rx - 1];
        if (x >= 0) out[o + x] = s / (2 * rx + 1);
      }
    }
    src = out;
  }
  if (ry) {
    const out = new Float32Array(w * h);
    const s = new Float32Array(w);
    for (let y = -ry; y < h; y++) {
      if (y + ry < h) for (let x = 0, o = (y + ry) * w; x < w; x++) s[x] += src[o + x];
      if (y - ry - 1 >= 0) for (let x = 0, o = (y - ry - 1) * w; x < w; x++) s[x] -= src[o + x];
      if (y >= 0) for (let x = 0, o = y * w; x < w; x++) out[o + x] = s[x] / (2 * ry + 1);
    }
    src = out;
  }
  return src;
}

/**
 * Only what is thin from top to bottom: staff lines survive, nearly everything else goes. A mark
 * counts by how it stands out from its own surroundings, so that a line in deep shadow is as good as
 * one in the light, and the grain of the shadow is not.
 */
function thin(a: Ink, max: number, cut: number): Ink {
  const { w, h } = a;
  const capped = { d: a.d.map((v) => Math.min(0.5, v)), w, h };
  const line = box(capped, 2, 0);
  const near = box(capped, 5, 6);
  const out = new Float32Array(w * h);
  // Runs down every column at once, a row at a time, which is how the memory lies.
  const since = new Int32Array(w).fill(-1);
  for (let y = 0; y <= h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      if (y < h && line[o + x] - near[o + x] > cut) {
        if (since[x] < 0) since[x] = y;
      } else if (since[x] >= 0) {
        if (y - since[x] <= max) for (let k = since[x]; k < y; k++) out[k * w + x] = Math.min(0.6, a.d[k * w + x]);
        since[x] = -1;
      }
    }
  }
  return { d: out, w, h };
}

/**
 * Of what is thin, only what also runs on sideways. Broken lines in a poor copy still count — a run
 * loses strength over a gap rather than ending at it — but grain, texture and lettering do not.
 */
function running(a: Ink, need: number): Ink {
  const { d, w, h } = a;
  // Columns laid end to end, with a spare cell above and below each.
  const H = h + 2;
  const on = new Uint8Array(w * H);
  for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x < w; x++) if (d[o + x] > 0) on[x * H + y + 1] = 1;
  const total = new Float32Array(w * H);
  let prev = new Float32Array(H);
  let cur = new Float32Array(H);
  for (const dir of [1, -1]) {
    prev.fill(0);
    for (let k = 0; k < w; k++) {
      const o = (dir > 0 ? k : w - 1 - k) * H;
      for (let y = 1; y <= h; y++) {
        // Stepping up or down costs, so that a run through random texture dies out.
        const up = prev[y - 1];
        const dn = prev[y + 1];
        let p = (up > dn ? up : dn) - 1.5;
        if (prev[y] > p) p = prev[y];
        const v = on[o + y] ? (p < 0 ? 1 : p + 1 > need ? need : p + 1) : p > 0.6 ? p - 0.6 : 0;
        cur[y] = v;
        total[o + y] += v;
      }
      const t = prev;
      prev = cur;
      cur = t;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, o = y * w; x < w; x++) if (d[o + x] > 0 && total[x * H + y + 1] > need) out[o + x] = d[o + x];
  return { d: out, w, h };
}

/** Ink enough to count, for a picture of any contrast. */
function level(a: Ink): number {
  const v: number[] = [];
  for (let i = 0; i < a.d.length; i += 97) if (a.d[i] > 0.05) v.push(a.d[i]);
  v.sort((p, q) => p - q);
  return Math.min(0.3, Math.max(0.09, (v[(v.length * 0.8) | 0] ?? 0.3) * 0.45));
}

/** The lean that stacks the most line into the fewest rows, in radians, with how clear it was. */
function skew(t: Ink, from: number, to: number, step: number): Array<{ a: number; score: number }> {
  const xs: number[] = [];
  const ys: number[] = [];
  const vs: number[] = [];
  for (let y = 0; y < t.h; y++)
    for (let x = y & 1; x < t.w; x += 2) {
      const v = t.d[y * t.w + x];
      if (v > 0) {
        xs.push(x - t.w / 2);
        ys.push(y);
        vs.push(v);
      }
    }
  const all: Array<{ a: number; score: number }> = [];
  const rows = new Float64Array(t.h * 3);
  for (let deg = from; deg <= to + 1e-9; deg += step) {
    const a = (deg * Math.PI) / 180;
    const k = Math.tan(a);
    const c = Math.cos(a);
    rows.fill(0);
    for (let i = 0; i < xs.length; i++) {
      const y = (ys[i] - xs[i] * k) * c + t.h;
      const j = y | 0;
      if (j < 0 || j + 1 >= rows.length) continue;
      rows[j] += vs[i] * (1 - y + j);
      rows[j + 1] += vs[i] * (y - j);
    }
    let s = 0;
    for (let j = 1; j < rows.length; j++) s += (rows[j] - rows[j - 1]) ** 2;
    all.push({ a, score: s });
  }
  return all.filter((q, i) => q.score >= (all[i - 1]?.score ?? 0) && q.score > (all[i + 1]?.score ?? 0)).sort((p, q) => q.score - p.score);
}

/** Distance from one staff line to the next: the commonest gap between thin marks. */
function spacing(t: Ink): number {
  const hist = new Float64Array(80);
  for (let x = 0; x < t.w; x += 3) {
    let last = -1;
    let y = 0;
    while (y < t.h) {
      if (t.d[y * t.w + x] <= 0) {
        y++;
        continue;
      }
      let m = 0;
      let s = 0;
      while (y < t.h && t.d[y * t.w + x] > 0) {
        m += t.d[y * t.w + x];
        s += t.d[y * t.w + x] * y;
        y++;
      }
      const c = s / m;
      if (last >= 0) {
        const gap = c - last;
        const j = gap | 0;
        if (j >= 3 && j < 78) {
          hist[j] += 1 - gap + j;
          hist[j + 1] += gap - j;
        }
      }
      last = c;
    }
  }
  let best = 4;
  const at = (j: number) => hist[j - 1] + hist[j] * 1.5 + hist[j + 1];
  for (let j = 4; j < 78; j++) if (at(j) > at(best)) best = j;
  const n = hist[best - 1] + hist[best] + hist[best + 1];
  return n ? (hist[best - 1] * (best - 1) + hist[best] * best + hist[best + 1] * (best + 1)) / n : 0;
}

interface Point {
  i: number;
  y: number;
  s: number;
  v: number;
}

const SLIDE = [-2, -1, 1, 2, -1.5, -0.5, 0.5, 1.5, -3, 3];
/** out[y] = p[y + by], between samples as well. */
function slide(p: Float32Array, by: number, out: Float32Array, h: number) {
  const j = Math.floor(by);
  const f = by - j;
  for (let y = 0; y < h; y++) {
    const i = y + j;
    out[y] = i < 0 || i >= h - 1 ? 0 : p[i] + (p[i + 1] - p[i]) * f;
  }
}

/** Follow every stave from strip to strip. Returns centre line and spacing against strip number. */
function follow(t: Ink, sp: number, step: number, half: number): Point[][] {
  const n = Math.floor((t.w - 1) / step) + 1;
  const cand: Point[][] = [];
  const scales = [0.8, 0.84, 0.88, 0.92, 0.96, 1, 1.04, 1.08, 1.12, 1.16, 1.2, 1.25];
  const p = new Float32Array(t.h + 2);
  const slid = SLIDE.map(() => new Float32Array(t.h));
  const best = new Float32Array(t.h);
  const size = new Float32Array(t.h);
  for (let i = 0; i < n; i++) {
    const x0 = Math.max(0, Math.round(i * step - half));
    const x1 = Math.min(t.w, Math.round(i * step + half));
    p.fill(0);
    for (let y = 0; y < t.h; y++) {
      let s = 0;
      for (let x = x0; x < x1; x++) s += t.d[y * t.w + x];
      p[y] = s / (x1 - x0);
    }
    best.fill(0);
    for (const k of scales) {
      const s = sp * k;
      // The strip's profile, slid by each distance the pattern needs.
      SLIDE.forEach((q, n) => slide(p, q * s, slid[n], t.h));
      const [l0, l1, l2, l3, g0, g1, g2, g3, o0, o1] = slid;
      const end = t.h - 2 * s;
      for (let y = Math.ceil(2 * s); y < end; y++) {
        const a = l0[y], b = l1[y], c = p[y], d = l2[y], e = l3[y];
        const lo = Math.min(a, b, c, d, e);
        const top = (a + b + c + d + e - lo) / 4 + lo * 0.5;
        if (top <= best[y]) continue;
        // One line may be hidden; and the spaces between, and just outside, must be clearer.
        const out = (o0[y] > lo ? o0[y] - lo : 0) + (o1[y] > lo ? o1[y] - lo : 0);
        const v = top - (g0[y] + g1[y] + g2[y] + g3[y]) * 0.2 - out * 0.25;
        if (v > best[y]) {
          best[y] = v;
          size[y] = s;
        }
      }
    }
    const list: Point[] = [];
    for (let y = 1; y < t.h - 1; y++)
      if (best[y] > 0.035 && best[y] >= best[y - 1] && best[y] > best[y + 1]) {
        const a = best[y - 1];
        const b = best[y];
        const c = best[y + 1];
        const off = a + c - 2 * b < 0 ? (a - c) / (2 * (a - 2 * b + c)) : 0;
        list.push({ i, y: y + Math.max(-0.5, Math.min(0.5, off)), s: size[y], v: b });
      }
    cand.push(list);
  }
  const all = cand.flat().sort((a, b) => b.v - a.v);
  const taken = new Set<Point>();
  const tracks: Point[][] = [];
  const strong = all.length ? all[Math.min(all.length - 1, Math.floor(all.length * 0.05))].v : 0;
  const covered = (q: Point) => tracks.some((tr) => q.i >= tr[0].i && q.i <= tr[tr.length - 1].i && Math.abs(yAt(tr, q.i) - q.y) < sp * 3.4);
  for (const seed of all) {
    if (seed.v < strong * 0.45) break;
    if (taken.has(seed) || covered(seed)) continue;
    const track = [seed];
    for (const dir of [1, -1]) {
      let miss = 0;
      const recent = dir > 0 ? [seed] : track.slice(0, 8).reverse();
      let i = (dir > 0 ? seed : track[0]).i;
      while (miss < 7) {
        i += dir;
        if (i < 0 || i >= n) break;
        const last = recent[recent.length - 1];
        const tail = recent.slice(-9);
        let slope = 0;
        if (tail.length > 3) slope = (tail[tail.length - 1].y - tail[0].y) / (tail[tail.length - 1].i - tail[0].i);
        const want = last.y + slope * (i - last.i);
        const reach = sp * (0.32 + 0.05 * miss);
        let hit: Point | null = null;
        let hv = -Infinity;
        for (const c of cand[i]) {
          const dy = Math.abs(c.y - want);
          if (dy > reach || Math.abs(c.s / last.s - 1) > 0.17) continue;
          const v = c.v - (dy / sp) * 0.25 - Math.abs(c.s / last.s - 1) * 0.3;
          if (v > hv) {
            hv = v;
            hit = c;
          }
        }
        if (!hit || hit.v < seed.v * 0.22) {
          miss++;
          continue;
        }
        miss = 0;
        recent.push(hit);
        if (dir > 0) track.push(hit);
        else track.unshift(hit);
      }
    }
    track.forEach((q) => taken.add(q));
    const span = track[track.length - 1].i - track[0].i;
    if (span * step < sp * 9 || track.length < span * 0.5) continue;
    if (track.some((q) => covered(q))) continue;
    tracks.push(track);
  }
  return tracks;
}
const yAt = (tr: Point[], i: number): number => {
  if (i <= tr[0].i) return tr[0].y;
  for (let k = 1; k < tr.length; k++) if (tr[k].i >= i) return tr[k - 1].y + ((tr[k].y - tr[k - 1].y) * (i - tr[k - 1].i)) / (tr[k].i - tr[k - 1].i);
  return tr[tr.length - 1].y;
};

/** A smooth line through noisy points: a local straight-line fit, told twice to ignore outliers. */
function smooth(xs: number[], ys: number[], R: number): (x: number) => number {
  const w0 = xs.map(() => 1);
  const fit = (x: number, w: number[]) => {
    const c = Math.max(xs[0], Math.min(xs[xs.length - 1], x));
    let s = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let k = 0; k < xs.length; k++) {
      const u = (xs[k] - c) / R;
      if (u < -1 || u > 1) continue;
      const q = (1 - u * u) ** 2 * w[k];
      s += q; sx += q * (xs[k] - c); sy += q * ys[k]; sxx += q * (xs[k] - c) ** 2; sxy += q * (xs[k] - c) * ys[k];
    }
    const det = s * sxx - sx * sx;
    if (s < 1e-6) return ys[0];
    if (det < 1e-6 * s * s) return sy / s;
    const b = (s * sxy - sx * sy) / det;
    return (sy - b * sx) / s + b * (x - c);
  };
  let w = w0;
  for (let round = 0; round < 2; round++) {
    const res = xs.map((x, k) => Math.abs(ys[k] - fit(x, w)));
    const m = Math.max(0.15, median(res) * 3);
    w = res.map((r) => (r < m ? (1 - (r / m) ** 2) ** 2 : 0));
  }
  // Evaluated on a grid and read off between, since every pixel asks.
  return (x) => fit(x, w);
}

interface Stave {
  /** In pixels of the level picture. */
  y: Float32Array;
  s: Float32Array;
  x0: number;
  x1: number;
}

/** A track as a smooth curve across the whole picture. */
function shape(t: Point[], step: number, w: number, sp: number): Stave {
  const xs = t.map((q) => q.i * step);
  const y = new Float32Array(w);
  const s = new Float32Array(w);
  grid(y, smooth(xs, t.map((q) => q.y), sp * 9));
  grid(s, smooth(xs, t.map((q) => q.s), sp * 26));
  return { y, s, x0: xs[0], x1: xs[xs.length - 1] };
}

/**
 * Lay a picture flat. Returns null when there is no music in it.
 */
export function flatten(g: Grey): Flat | null {
  const full = inkOf(g);
  // Lean first, measured small.
  const f1 = Math.max(1, Math.max(g.w, g.h) / 1300);
  const small = shrink(full, f1);
  const t0 = running(thin(small, 4, level(small) * 0.35), 60);
  const peaks = skew(t0, -24, 24, 0.5);
  if (!peaks.length) return null;
  let lean = peaks[0];
  // A tablecloth can be straighter than the music. When there is any doubt, see which angle finds staves.
  const rivals = peaks.filter((p, i) => i < 5 && p.score > peaks[0].score * 0.3);
  if (rivals.length > 1) {
    let most = -1;
    for (const r of rivals) {
      const l = rotate(small, r.a);
      const t = thin(l, 4, level(l) * 0.35);
      const s = spacing(running(t, 24));
      if (s < 3.5) continue;
      const len = follow(t, s, s * 2, s * 1.1).reduce((n, tr) => {
        const st = shape(tr, s * 2, t.w, s);
        return n + (st.x1 - st.x0) * Math.max(0, quality(t, st) - 0.1);
      }, 0);
      if (len > most) {
        most = len;
        lean = r;
      }
    }
  }
  const deg = (lean.a * 180) / Math.PI;
  lean = skew(t0, deg - 0.6, deg + 0.6, 0.1)[0] ?? lean;

  // A level copy at about the size the staves will be measured in. The spacing has to be found first,
  // and is found on a copy made at a guess.
  let scale = f1;
  let lev = rotate(shrink(full, scale), lean.a);
  let sp = spacing(running(thin(lev, 6, level(lev) * 0.35), 24));
  if (sp < 3.5) return null;
  if (sp < 9 && scale > 1) {
    scale = Math.max(1, (scale * sp) / 11);
    lev = rotate(shrink(full, scale), lean.a);
    sp = spacing(running(thin(lev, 6, level(lev) * 0.35), 24));
  } else if (sp > 15) {
    scale *= sp / 12;
    lev = rotate(shrink(full, scale), lean.a);
    sp = spacing(running(thin(lev, 6, level(lev) * 0.35), 24));
  }
  if (sp < 4) return null;

  const lines = thin(lev, Math.max(3, Math.round(sp * 0.38)), level(lev) * 0.35);
  const step = Math.max(3, sp);
  const tracks = follow(lines, sp, step, sp * 1.1);
  if (!tracks.length) return null;

  // Tracks at one height that do not overlap are one stave with something in the way.
  tracks.sort((a, b) => a[0].i - b[0].i);
  const joined: Point[][] = [];
  for (const t of tracks) {
    const host = joined.find((j) => {
      const e = j[j.length - 1];
      const gap = t[0].i - e.i;
      return gap > 0 && Math.abs(e.y + ((e.y - j[Math.max(0, j.length - 12)].y) / Math.max(1, Math.min(11, j.length - 1))) * gap - t[0].y) < sp * (0.8 + gap * 0.03);
    });
    if (host) host.push(...t);
    else joined.push(t);
  }
  const W = lev.w;
  let staves: Stave[] = joined.map((t) => shape(t, step, W, sp));
  // Second look, line by line, now that it is known where to look.
  for (let round = 0; round < 2; round++) for (const s of staves) refine(lines, s, sp);
  staves.forEach((s) => {
    // Four lines of five fit just as well one space out; the fifth line decides.
    const q = [-1, 0, 1].map((k) => quality(lines, s, k));
    const k = q[0] > q[1] * 1.1 && q[0] >= q[2] ? -1 : q[2] > q[1] * 1.1 ? 1 : 0;
    if (k) s.y.forEach((_, x) => (s.y[x] += k * s.s[x]));
    // Rows of ledger lines pass for a line of the stave. Theirs is broken, the real one runs through.
    for (const d of [-1, 1]) {
      const gain = runs(lines, s, 3 * d);
      if (gain > 0.5 && gain > runs(lines, s, -2 * d) + 0.2) {
        s.y.forEach((_, x) => (s.y[x] += d * s.s[x]));
        break;
      }
    }
    ends(lev, s);
  });

  // Stray rules and rows of text do not hold a stave's shape for a stave's length.
  staves = staves.filter((s) => quality(lines, s) > 0.1);
  if (!staves.length) return null;
  const long = Math.max(...staves.map((s) => s.x1 - s.x0));
  const sure = staves.filter((s) => quality(lines, s) > 0.5);
  // One that starts just where a certain one does is given the benefit of the doubt.
  const flush = (s: Stave) => sure.some((o) => Math.abs(o.x0 - s.x0) < sp * 1.5);
  staves = staves.filter((s) => s.x1 - s.x0 > long * 0.12 && quality(lines, s) > (s.x1 - s.x0 > long * 0.6 ? (flush(s) ? 0.1 : 0.18) : 0.42));
  if (!staves.length) return null;
  const mid = W / 2;
  // Two readings of one stave, or one nested in another.
  const once = () => staves.filter((s, i) => !staves.some((o, j) => j !== i && Math.abs(o.y[mid | 0] - s.y[mid | 0]) < sp * 3 && (quality(lines, o) > quality(lines, s) || (quality(lines, o) === quality(lines, s) && j < i))));
  staves = once();
  for (const s of staves) {
    const g: Stave = { ...s, y: s.y.slice(), s: s.s.slice() };
    unslip(lines, g, sp);
    if (staves.some((o) => o !== s && Math.abs(o.y[mid | 0] - g.y[mid | 0]) < sp * 4) || quality(lines, g) < quality(lines, s) * 1.05) continue;
    ends(lev, g);
    Object.assign(s, g);
  }
  // One that has slipped across its own lines: sheets bend all of a piece, so a neighbour that fits
  // well shows how this one ought to run.
  const fit = staves.map((s) => quality(lines, s));
  const usual = median(fit);
  staves.forEach((s, i) => {
    if (fit[i] > usual * 0.8) return;
    const by = staves.map((n, j) => ({ n, j, d: Math.abs(n.y[mid | 0] - s.y[mid | 0]) })).filter(({ n, j }) => j !== i && fit[j] > usual * 0.9 && n.x1 - n.x0 > long * 0.9).sort((a, b) => a.d - b.d).slice(0, 2);
    for (const { n } of by) {
      let top = 0;
      let best: Stave | null = null;
      for (let d = -2.4; d <= 2.4; d += 0.2) {
        const rise = s.y[mid | 0] - n.y[mid | 0] + d * sp;
        const g: Stave = { y: n.y.map((v) => v + rise), s: n.s.slice(), x0: n.x0, x1: n.x1 };
        const q = quality(lines, g);
        if (q > top) [top, best] = [q, g];
      }
      if (!best) continue;
      for (let k = 0; k < 3; k++) refine(lines, best, sp);
      const q = quality(lines, best);
      if (q < fit[i] * 1.15 || staves.some((o) => o !== s && Math.abs(o.y[mid | 0] - best!.y[mid | 0]) < sp * 3)) continue;
      ends(lev, best);
      Object.assign(s, best);
    }
  });
  // One lost halfway, under a run of chords, carries on beside its neighbours if the lines do.
  const whole = staves.filter((s) => s.x1 - s.x0 > long * 0.93);
  for (const s of whole.length ? staves : []) {
    if (whole.includes(s)) continue;
    const n = whole.reduce((a, b) => (Math.abs(a.y[mid | 0] - s.y[mid | 0]) < Math.abs(b.y[mid | 0] - s.y[mid | 0]) ? a : b));
    for (const dir of [-1, 1]) {
      const from = dir < 0 ? s.x0 : s.x1;
      const to = dir < 0 ? n.x0 : n.x1;
      if ((to - from) * dir < sp * 4) continue;
      const c = Math.max(0, Math.min(W - 1, Math.round(from - dir * sp * 3)));
      const g: Stave = { y: s.y.slice(), s: s.s.slice(), x0: Math.min(s.x0, to), x1: Math.max(s.x1, to) };
      for (let x = c; x >= 0 && x < W; x += dir) {
        g.y[x] = s.y[c] + n.y[x] - n.y[c];
        g.s[x] = (s.s[c] * n.s[x]) / n.s[c];
      }
      for (let k = 0; k < 3; k++) refine(lines, g, sp);
      if (quality(lines, { ...g, x0: Math.min(from, to), x1: Math.max(from, to) }) < 0.2) continue;
      ends(lev, g);
      Object.assign(s, g);
    }
  }
  // Staves never meet. Where two do, one has strayed onto the other: the one whose bend is unlike the
  // rest. From where it left its course it goes as the nearest of the others does.
  for (const s of staves) {
    for (const dir of [-1, 1]) {
      const met = staves.find((o) => {
        if (o === s || Math.abs(o.y[mid | 0] - s.y[mid | 0]) < sp * 4) return false;
        for (let x = mid | 0; x > Math.max(s.x0, o.x0) && x < Math.min(s.x1, o.x1); x += dir) if (Math.abs(o.y[x] - s.y[x]) < sp * 3) return true;
        return false;
      });
      if (!met) continue;
      const n = staves.filter((o) => o !== s && o !== met && o.x1 - o.x0 > long * 0.9 && quality(lines, o) > 0.5).sort((a, b) => Math.abs(a.y[mid | 0] - s.y[mid | 0]) - Math.abs(b.y[mid | 0] - s.y[mid | 0]))[0];
      if (!n) continue;
      const bend = (o: Stave) => {
        let far = 0;
        for (let x = mid | 0; x > s.x0 && x < s.x1; x += dir) far = Math.max(far, Math.abs(o.y[x] - o.y[mid | 0] - n.y[x] + n.y[mid | 0]));
        return far;
      };
      if (bend(s) < bend(met)) continue;
      let c = mid | 0;
      while (c > s.x0 && c < s.x1 && Math.abs(s.y[c] - s.y[mid | 0] - n.y[c] + n.y[mid | 0]) < sp * 0.9) c += dir;
      c = Math.round(c - dir * sp * 3);
      const g: Stave = { ...s, y: s.y.slice(), s: s.s.slice() };
      for (let x = c; x >= 0 && x < W; x += dir) {
        g.y[x] = s.y[c] + n.y[x] - n.y[c];
        g.s[x] = (s.s[c] * n.s[x]) / n.s[c];
      }
      for (let k = 0; k < 3; k++) refine(lines, g, sp);
      ends(lev, g);
      Object.assign(s, g);
    }
  }
  staves.sort((a, b) => a.y[mid | 0] - b.y[mid | 0]);
  staves = once();

  // Past its own ends a stave was never seen. It goes on as its nearest whole neighbour does.
  const wide = staves.filter((s) => s.x1 - s.x0 > long * 0.95);
  for (const s of staves) {
    const n = wide.filter((q) => q !== s).sort((a, b) => Math.abs(a.y[mid | 0] - s.y[mid | 0]) - Math.abs(b.y[mid | 0] - s.y[mid | 0]))[0];
    if (!n) continue;
    const l = Math.min(W - 1, Math.round(s.x0 + sp * 2));
    const r = Math.max(0, Math.round(s.x1 - sp * 2));
    const go = (from: number, x: number) => {
      s.y[x] = s.y[from] + ((n.y[x] - n.y[from]) * s.s[from]) / n.s[from];
      s.s[x] = (s.s[from] * n.s[x]) / n.s[from];
    };
    for (let x = 0; x < l; x++) go(l, x);
    for (let x = r + 1; x < W; x++) go(r, x);
    ends(lev, s);
  }

  const tilt = uprights(lev, staves, sp);

  // --- the flat page -------------------------------------------------------------------------
  // Ends as they fall once the lean is taken out.
  const cy0 = lev.h / 2;
  const upright = (s: Stave, x: number) => {
    const y = s.y[Math.max(0, Math.min(W - 1, Math.round(x)))] - cy0;
    let u = x;
    for (let i = 0; i < 3; i++) u = x - tilt(u) * y;
    return u;
  };
  const edge = staves.map((s) => [upright(s, s.x0), upright(s, s.x1)]);
  const xa = Math.min(...edge.map((e) => e[0])) - sp * 9;
  const xb = Math.max(...edge.map((e) => e[1])) + sp * 4;
  const k = median(staves.map((s) => s.s[Math.round((s.x0 + s.x1) / 2)])) / SP;
  const w = Math.round((xb - xa) / k);
  // Heights: true distances, measured in the staves' own size.
  const at: number[] = [];
  const head = Math.min(26, Math.max(7, (Math.min(...staves.map((s) => s.y[mid | 0] / s.s[mid | 0]))) - 2));
  let Y = (head + 2) * SP;
  staves.forEach((s, i) => {
    if (i) {
      const p = staves[i - 1];
      const d: number[] = [];
      for (let x = Math.max(0, xa | 0); x < Math.min(W, xb); x += 20) d.push((s.y[x] - p.y[x]) / ((s.s[x] + p.s[x]) / 2));
      Y += Math.max(5.2, median(d)) * SP;
    }
    at.push(Math.round(Y));
  });
  const foot = Math.min(16, Math.max(7, (lev.h - staves[staves.length - 1].y[mid | 0]) / sp - 2));
  const h = Math.round(Y + (foot + 2) * SP);

  const ca = Math.cos(lean.a);
  const sa = Math.sin(lean.a);
  /** Flat → level picture. */
  const toLevel = (X: number, Yq: number, out: Float64Array) => {
    let x = xa + X * k;
    let y = 0;
    for (let pass = 0; pass < 2; pass++) {
      const c = Math.max(0, Math.min(W - 1, x)) | 0;
      let i = 0;
      while (i < staves.length - 1 && Yq > at[i] + 2 * SP) i++;
      // Inside a stave by its own lines; between two, by the gap.
      const s = staves[i];
      const u = (Yq - at[i]) / SP;
      if (u >= -2 || i === 0) y = s.y[c] + u * s.s[c];
      else {
        const p = staves[i - 1];
        const top = p.y[c] + 2 * p.s[c];
        const bot = s.y[c] - 2 * s.s[c];
        y = top + ((bot - top) * (Yq - at[i - 1] - 2 * SP)) / (at[i] - at[i - 1] - 4 * SP);
      }
      x = xa + X * k + tilt(xa + X * k) * (y - cy0);
    }
    out[0] = x;
    out[1] = y;
  };
  const source = (X: number, Yq: number, out: Float64Array) => {
    toLevel(X, Yq, out);
    const dx = out[0] - lev.w / 2;
    const dy = out[1] - lev.h / 2;
    out[0] = (dx * ca - dy * sa + full.w / scale / 2) * scale;
    out[1] = (dx * sa + dy * ca + full.h / scale / 2) * scale;
  };

  // Sampled from the picture itself, once, at the right size.
  const src = shrink(full, Math.max(1, (scale * k) / 1.15));
  const r = full.w / src.w;
  const d = new Float32Array(w * h);
  const o = new Float64Array(2);
  // The map is smooth: work it out on a coarse mesh and slide along it.
  const M = 5;
  const mw = Math.ceil(w / M) + 2;
  const mh = Math.ceil(h / M) + 2;
  const mesh = new Float32Array(mw * mh * 2);
  for (let j = 0; j < mh; j++)
    for (let i = 0; i < mw; i++) {
      source(i * M, j * M, o);
      mesh[(j * mw + i) * 2] = o[0] / r - 0.5;
      mesh[(j * mw + i) * 2 + 1] = o[1] / r - 0.5;
    }
  for (let y = 0; y < h; y++) {
    const j = (y / M) | 0;
    const ty = y / M - j;
    for (let x = 0; x < w; x++) {
      const i = (x / M) | 0;
      const tx = x / M - i;
      const a = (j * mw + i) * 2;
      const b = a + mw * 2;
      const u = (mesh[a] * (1 - tx) + mesh[a + 2] * tx) * (1 - ty) + (mesh[b] * (1 - tx) + mesh[b + 2] * tx) * ty;
      const v = (mesh[a + 1] * (1 - tx) + mesh[a + 3] * tx) * (1 - ty) + (mesh[b + 1] * (1 - tx) + mesh[b + 3] * tx) * ty;
      const ui = Math.floor(u);
      const vi = Math.floor(v);
      if (ui < 0 || vi < 0 || ui >= src.w - 1 || vi >= src.h - 1) continue;
      const q = vi * src.w + ui;
      const fu = u - ui;
      const fv = v - vi;
      d[y * w + x] = (src.d[q] * (1 - fu) + src.d[q + 1] * fu) * (1 - fv) + (src.d[q + src.w] * (1 - fu) + src.d[q + src.w + 1] * fu) * fv;
    }
  }
  return {
    ink: { d, w, h },
    staves: staves.map((_, i) => ({ lines: [-2, -1, 0, 1, 2].map((q) => at[i] + q * SP), sp: SP, x0: (edge[i][0] - xa) / k, x1: (edge[i][1] - xa) / k })),
    source,
    original: full,
  };
}

/** Fill an array from a function evaluated every few entries. */
function grid(a: Float32Array, f: (x: number) => number) {
  const G = 8;
  let p = f(0);
  for (let x = 0; x < a.length; x += G) {
    const q = f(x + G);
    for (let k = 0; k < G && x + k < a.length; k++) a[x + k] = p + ((q - p) * k) / G;
    p = q;
  }
}

function rotate(a: Ink, angle: number): Ink {
  if (Math.abs(angle) < 0.0009) return a;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const w = Math.ceil(a.w * Math.abs(c) + a.h * Math.abs(s));
  const h = Math.ceil(a.w * Math.abs(s) + a.h * Math.abs(c));
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - w / 2;
      const dy = y + 0.5 - h / 2;
      const u = dx * c - dy * s + a.w / 2 - 0.5;
      const v = dx * s + dy * c + a.h / 2 - 0.5;
      const ui = Math.floor(u);
      const vi = Math.floor(v);
      if (ui < 0 || vi < 0 || ui >= a.w - 1 || vi >= a.h - 1) continue;
      const q = vi * a.w + ui;
      const fu = u - ui;
      const fv = v - vi;
      d[y * w + x] = (a.d[q] * (1 - fu) + a.d[q + 1] * fu) * (1 - fv) + (a.d[q + a.w] * (1 - fu) + a.d[q + a.w + 1] * fu) * fv;
    }
  return { d, w, h };
}

/** Measure where the five lines really are along a stave, and move it there. */
function refine(t: Ink, s: Stave, sp: number) {
  const xs: number[] = [];
  const ys: number[] = [];
  const ss: number[] = [];
  const half = Math.round(sp * 1.4);
  for (let x = Math.round(s.x0); x <= s.x1; x += Math.round(sp)) {
    const got: Array<[number, number]> = [];
    for (let k = -2; k <= 2; k++) {
      let m = 0;
      let c = 0;
      for (let u = Math.max(0, x - half); u <= Math.min(t.w - 1, x + half); u++) {
        const y = s.y[u] + k * s.s[u];
        const R = s.s[u] * 0.36;
        for (let v = Math.max(0, Math.ceil(y - R)); v <= Math.min(t.h - 1, y + R); v++) {
          const q = t.d[v * t.w + u];
          m += q;
          c += q * (v - y);
        }
      }
      if (m > half * 0.12) got.push([k, c / m]);
    }
    if (got.length < 4) continue;
    // A shift and a stretch through the lines that were seen.
    const n = got.length;
    const mk = got.reduce((a, q) => a + q[0], 0) / n;
    const md = got.reduce((a, q) => a + q[1], 0) / n;
    const num = got.reduce((a, q) => a + (q[0] - mk) * (q[1] - md), 0);
    const den = got.reduce((a, q) => a + (q[0] - mk) ** 2, 0);
    const b = num / den;
    xs.push(x);
    ys.push(s.y[x] + md - b * mk);
    ss.push(s.s[x] + b);
  }
  if (xs.length < 5) return;
  grid(s.y, smooth(xs, ys, sp * 7));
  grid(s.s, smooth(xs, ss, sp * 16));
}

/**
 * How stave-like this stretch is: the share of columns where the lines are there *and* the spaces
 * between them are clear. Texture can fake one or the other, hardly ever both.
 */
function quality(t: Ink, s: Stave, shift = 0): number {
  let good = 0;
  let n = 0;
  const on = (x: number, y: number, r: number) => {
    const c = Math.round(y);
    for (let v = c - r; v <= c + r; v++) if (v >= 0 && v < t.h && t.d[v * t.w + x] > 0) return true;
    return false;
  };
  for (let x = Math.ceil(s.x0); x < s.x1; x += 3) {
    let lines = 0;
    let gaps = 0;
    for (let k = -2; k <= 2; k++) if (on(x, s.y[x] + (k + shift) * s.s[x], 1)) lines++;
    for (let k = -1.5; k <= 1.5; k++) if (!on(x, s.y[x] + (k + shift) * s.s[x], 0)) gaps++;
    n++;
    if (lines >= 4 && gaps >= 3) good += lines === 5 ? 1 : 0.6;
  }
  return good / Math.max(1, n);
}

/** How much of its length one line, counted from the middle one, is really there. */
function runs(t: Ink, s: Stave, k: number): number {
  let on = 0;
  let n = 0;
  for (let x = Math.ceil(s.x0); x < s.x1; x += 2, n++) {
    const c = Math.round(s.y[x] + k * s.s[x]);
    for (let v = c - 1; v <= c + 1; v++)
      if (v >= 0 && v < t.h && t.d[v * t.w + x] > 0) {
        on++;
        break;
      }
  }
  return on / Math.max(1, n);
}

/**
 * A stave can be followed along its own lines and still, somewhere under a run of notes, step from
 * one line to the next. All along it, ask which shift puts five lines under five, and dislike steps.
 */
function unslip(t: Ink, s: Stave, sp: number, again = 3) {
  const D = [-2, -1, 0, 1, 2];
  const xs: number[] = [];
  const cost: number[][] = [];
  const half = Math.round(sp * 4);
  for (let x = Math.round(s.x0 + sp); x < s.x1; x += Math.round(sp * 2)) {
    const part = { ...s, x0: Math.max(s.x0, x - half), x1: Math.min(s.x1, x + half) };
    const on = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((k) => runs(t, part, k));
    xs.push(x);
    cost.push(D.map((d) => -[0, 1, 2, 3, 4].reduce((a, k) => a + on[k + d + 2], 0) / 5));
  }
  if (xs.length < 5) return;
  const sum = cost.map((c) => c.slice());
  const from: number[][] = [];
  for (let i = 1; i < xs.length; i++) {
    from.push([]);
    D.forEach((d, a) => {
      let best = 0;
      D.forEach((e, b) => {
        if (sum[i - 1][b] + Math.abs(d - e) * 0.6 < sum[i - 1][best] + Math.abs(d - D[best]) * 0.6) best = b;
      });
      from[i - 1].push(best);
      sum[i][a] += sum[i - 1][best] + Math.abs(d - D[best]) * 0.6;
    });
  }
  let a = sum[xs.length - 1].reduce((m, v, i, l) => (v < l[m] ? i : m), 0);
  const path = [a];
  for (let i = xs.length - 2; i >= 0; i--) path.unshift((a = from[i][a]));
  if (path.every((k) => D[k] === 0)) return;
  const ys = xs.map((x, i) => s.y[x] + D[path[i]] * s.s[x]);
  grid(s.y, smooth(xs, ys, sp * 7));
  for (let k = 0; k < 3; k++) refine(t, s, sp);
  if (again) unslip(t, s, sp, again - 1);
}

/** Walk each end in or out to where the lines actually stop. */
function ends(a: Ink, s: Stave) {
  // What a line of this stave looks like, measured where the stave is certain.
  const seen: number[] = [];
  const peak = (x: number, y: number) => {
    let m = 0;
    const c = Math.round(y);
    for (let v = c - 1; v <= c + 1; v++) if (v >= 0 && v < a.h) m = Math.max(m, a.d[v * a.w + x]);
    return m;
  };
  for (let x = Math.ceil(s.x0); x < s.x1; x += 7) for (let k = -2; k <= 2; k++) seen.push(peak(x, s.y[x] + k * s.s[x]));
  const cut = median(seen) * 0.45;
  const on = (x: number) => {
    let n = 0;
    for (let k = -2; k <= 2; k++) if (peak(x, s.y[x] + k * s.s[x]) > cut) n++;
    return n >= 4;
  };
  // Lettering beside a stave is as dark, but not as steady: count over a stretch.
  const share = (x: number, dir: number) => {
    const n = Math.round(s.s[Math.max(0, Math.min(a.w - 1, x))] * 1.2);
    let hit = 0;
    for (let k = 0; k < n; k++) {
      const u = x + dir * k;
      if (u >= 0 && u < a.w && on(u)) hit++;
    }
    return hit / n;
  };
  for (const dir of [-1, 1]) {
    let x = Math.round(dir < 0 ? s.x0 : s.x1);
    let guard = 0;
    while (share(x, -dir) < 0.8 && guard++ < s.s[0] * 8) x -= dir;
    while (x > 0 && x < a.w - 1 && share(x + dir, dir) > 0.72) x += dir;
    // The last stretch, column by column.
    for (let k = 0; k < s.s[0] * 1.3 && x > 0 && x < a.w - 1 && (on(x + dir) || on(x + 2 * dir)); k++) x += dir;
    if (dir < 0) s.x0 = x;
    else s.x1 = x;
  }
}

/** Which way "up" leans across the picture, from the stems and barlines themselves. */
function uprights(a: Ink, staves: Stave[], sp: number): (x: number) => number {
  const B = 5;
  const xa = Math.min(...staves.map((s) => s.x0));
  const xb = Math.max(...staves.map((s) => s.x1));
  // Ink that is narrow from side to side and stands clear of what is beside it, near a stave.
  const at: Array<{ xs: number[]; ys: number[]; vs: number[] }> = Array.from({ length: B }, () => ({ xs: [], ys: [], vs: [] }));
  const R = Math.max(2, Math.round(sp * 0.42));
  const d = a.d;
  for (const s of staves)
    for (let x = Math.max(R, Math.ceil(s.x0 - sp)); x < Math.min(a.w - R, s.x1 + sp); x++) {
      const mid = s.y[x];
      const band = at[Math.max(0, Math.min(B - 1, Math.floor(((x - xa) / (xb - xa)) * B)))];
      for (let y = Math.max(0, Math.round(mid - 3.6 * s.s[x])); y < Math.min(a.h, mid + 3.6 * s.s[x]); y++) {
        const o = y * a.w + x;
        const v = Math.min(0.5, d[o]) - Math.min(0.5, Math.max(d[o - R], d[o + R]));
        if (v < 0.07 || d[o] < d[o - 1] || d[o] < d[o + 1]) continue;
        band.xs.push(x);
        band.ys.push(y - mid);
        band.vs.push(v);
      }
    }
  const pts: Array<{ x: number; t: number; w: number }> = [];
  const off = sp * 2;
  const cols = new Float64Array(Math.ceil((xb - xa) / B + sp * 6) + 4);
  at.forEach(({ xs, ys, vs }, b) => {
    const lo = xa + ((xb - xa) * b) / B - sp;
    const all: number[] = [];
    const lean = (k: number) => k * 0.01;
    for (let k = -36; k <= 36; k++) {
      cols.fill(0);
      for (let i = 0; i < xs.length; i++) {
        const c = xs[i] - lo - lean(k) * ys[i] + off;
        const j = c | 0;
        if (j < 0 || j + 1 >= cols.length) continue;
        cols[j] += vs[i] * (1 - c + j);
        cols[j + 1] += vs[i] * (c - j);
      }
      let v = 0;
      for (const c of cols) v += c * c;
      all.push(v);
    }
    let i = 0;
    all.forEach((v, j) => v > all[i] && (i = j));
    const m = median(all);
    if (i < 1 || i > all.length - 2 || all[i] < m * 1.15) return;
    const bump = (all[i - 1] - all[i + 1]) / (2 * (all[i - 1] - 2 * all[i] + all[i + 1]));
    pts.push({ x: lo + sp + (xb - xa) / B / 2, t: lean(i - 36 + bump), w: all[i] / m - 1 });
  });
  if (!pts.length) return () => 0;
  if (pts.length < 3) {
    const t = pts.reduce((s, p) => s + p.t * p.w, 0) / pts.reduce((s, p) => s + p.w, 0);
    return () => t;
  }
  // Perspective makes the lean change steadily from one side to the other.
  let A = 0;
  let C = 0;
  let w = pts.map((p) => p.w);
  for (let round = 0; round < 3; round++) {
    let s = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    pts.forEach((p, i) => { s += w[i]; sx += w[i] * p.x; sy += w[i] * p.t; sxx += w[i] * p.x * p.x; sxy += w[i] * p.x * p.t; });
    const det = s * sxx - sx * sx;
    C = det > 1e-9 ? (s * sxy - sx * sy) / det : 0;
    A = (sy - C * sx) / s;
    w = pts.map((p) => p.w / (1 + (Math.abs(p.t - A - C * p.x) / 0.02) ** 2));
  }
  return (x) => A + C * x;
}

/** The flattened page as something to look at: black on white, `zoom` times the reader's size. */
export function develop(flat: Flat, zoom: number): Grey {
  const w = Math.round(flat.ink.w * zoom);
  const h = Math.round(flat.ink.h * zoom);
  const src = flat.original;
  const M = 8;
  const mw = Math.ceil(w / M) + 2;
  const mh = Math.ceil(h / M) + 2;
  const mesh = new Float32Array(mw * mh * 2);
  const o = new Float64Array(2);
  for (let j = 0; j < mh; j++)
    for (let i = 0; i < mw; i++) {
      flat.source((i * M) / zoom, (j * M) / zoom, o);
      mesh[(j * mw + i) * 2] = o[0] - 0.5;
      mesh[(j * mw + i) * 2 + 1] = o[1] - 0.5;
    }
  // Print as dark as the page's own darkest, paper as white as its own lightest.
  const seen: number[] = [];
  for (let i = 0; i < flat.ink.d.length; i += 61) if (flat.ink.d[i] > 0.15) seen.push(flat.ink.d[i]);
  seen.sort((a, b) => a - b);
  const black = Math.max(0.25, seen[(seen.length * 0.8) | 0] ?? 0.6);
  const d = new Uint8Array(w * h).fill(255);
  const off = src.paper ? table(src.paper) : null;
  // Never at the cost of the music: whatever is near a stave is drawn.
  const near = (x: number, y: number) => flat.staves.some((s) => y > (s.lines[0] - SP * 5) * zoom && y < (s.lines[4] + SP * 5) * zoom && x > (s.x0 - SP * 2) * zoom && x < (s.x1 + SP) * zoom);
  for (let y = 0; y < h; y++) {
    const j = (y / M) | 0;
    const ty = y / M - j;
    for (let x = 0; x < w; x++) {
      const i = (x / M) | 0;
      const tx = x / M - i;
      const a = (j * mw + i) * 2;
      const b = a + mw * 2;
      const u = (mesh[a] * (1 - tx) + mesh[a + 2] * tx) * (1 - ty) + (mesh[b] * (1 - tx) + mesh[b + 2] * tx) * ty;
      const v = (mesh[a + 1] * (1 - tx) + mesh[a + 3] * tx) * (1 - ty) + (mesh[b + 1] * (1 - tx) + mesh[b + 3] * tx) * ty;
      const ui = Math.floor(u);
      const vi = Math.floor(v);
      if (ui < 0 || vi < 0 || ui >= src.w - 1 || vi >= src.h - 1) continue;
      const q = vi * src.w + ui;
      const fu = u - ui;
      const fv = v - vi;
      const k = (src.d[q] * (1 - fu) + src.d[q + 1] * fu) * (1 - fv) + (src.d[q + src.w] * (1 - fu) + src.d[q + src.w + 1] * fu) * fv;
      const t = Math.max(0, Math.min(1, (k / black - 0.12) / 0.78));
      if (off && t > 0 && off[Math.min(src.paper!.h - 1, (vi / src.paper!.B) | 0) * src.paper!.w + Math.min(src.paper!.w - 1, (ui / src.paper!.B) | 0)] && !near(x, y)) continue;
      d[y * w + x] = 255 - 235 * t;
    }
  }
  return { d, w, h };
}
