"""Train the small network that names marks in photographs and scans.

  python train.py LABEL_DIR VAL_DIR OUT.pt [minutes]

Pages arrive with exact labels (see labels.ts); crops of them are bent, blurred, faded and speckled
until they look like something a phone produced. The network sees a page already straightened, at ten
pixels to a staff space, and answers on a grid of every second pixel: one map per kind of mark,
peaked where the middle of that mark is, plus three maps for strokes, beams and arcs.
"""
import sys, glob, json, time, math, random, os
import numpy as np, cv2, torch, torch.nn as nn, torch.nn.functional as F
from PIL import Image, ImageDraw, ImageFont
cv2.setNumThreads(1)
SP = 10; STRIDE = 2; SIZE = 272; MARGIN = 28
POINT = ['black', 'half', 'whole', 'small', 'xhead', 'clefG', 'clefF', 'clefC', 'block', 'rest4', 'rest8', 'rest16', 'rest32',
         'flag8u', 'flag8d', 'flag16u', 'flag16d', 'flag32u', 'flag32d', 'sharp', 'flat', 'natural', 'dsharp', 'dflat', 'dot',
         *[f'd{i}' for i in range(10)], *[f't{i}' for i in range(2, 10)], 'timeC', 'timeCut', 'fermata']
LINE = ['stroke', 'beam', 'arc']
IDX = {c: i for i, c in enumerate(POINT)}; NP = len(POINT); NC = NP + len(LINE)

def name_of(s, sp):
    c, x0, y0, x1, y1, rx, ry, scale = s
    if c == 'breve': c = 'whole'
    if c in ('black', 'half') and scale < .82: c = 'small'
    if c.startswith('clefG'): c = 'clefG'
    if c.startswith('clefF'): c = 'clefF'
    if c == 'restBar': c = 'block'
    if c == 'rest64': c = 'rest32'
    if c.startswith('flag64'): c = c.replace('64', '32')
    if c == 'fermataB': c = 'fermata'
    if len(c) == 2 and c[0] in 'dt' and c[1].isdigit(): c = ('d' if y1 - y0 > 1.55 * sp else 't') + c[1]
    return c if c in IDX else None

class Page:
    def __init__(s, f):
        d = json.load(open(f)); s.img = 255 - cv2.imread(f[:-5] + '.png', 0); s.staves = d['staves']
        s.sp = float(np.median([q['sp'] for q in s.staves])); s.pts = []
        for q in d['syms']:
            # The band of a beam group can look like a block rest lying in it.
            if q[0] == 'restBar' and any(b[0] - 3 < (q[1] + q[3]) / 2 < b[2] + 3 and min(b[1], b[3]) - s.sp < (q[2] + q[4]) / 2 < max(b[1], b[3]) + s.sp for b in d['beams']): continue
            c = name_of(q, s.sp)
            if c is None: continue
            y1 = q[4]
            if q[0] == 'clefG8b': s.pts.append((IDX['t8'], (q[1] + q[3]) / 2, y1 - .8 * s.sp)); y1 -= 1.3 * s.sp
            s.pts.append((IDX[c], (q[1] + q[3]) / 2, (q[2] + y1) / 2))
        for n, x0, y0, x1, y1 in d['digits']:
            if n >= 2: s.pts.append((IDX[f'{"d" if y1 - y0 > 1.55 * s.sp else "t"}{n}'], (x0 + x1) / 2, (y0 + y1) / 2))
        s.pts = np.array(s.pts, np.float32).reshape(-1, 3)
        s.v = np.array([v[:3] for v in d['vlines'] if v[2] - v[1] > s.sp * .9], np.float32).reshape(-1, 3)
        s.b = np.array([b for b in d['beams']], np.float32).reshape(-1, 5); s.c = np.array(d['curves'], np.float32).reshape(-1, 5)

def ink_model(g, r):
    """Print heavier or lighter, then photograph it badly."""
    g = g.astype(np.float32) / 255
    if r.random() < .45:
        g = cv2.GaussianBlur(g, (0, 0), r.uniform(.7, 2.0)); t = r.uniform(.22, .62); k = r.uniform(4, 14)
        g = 1 / (1 + np.exp(-(g - t) * k)); g = (g - g.min()) / (g.max() - g.min() + 1e-6)
    return g

def degrade(c, r):
    if r.random() < .35:
        f = r.uniform(1.2, 2.0); h, w = c.shape
        c = cv2.resize(cv2.resize(c, (int(w / f), int(h / f)), interpolation=cv2.INTER_AREA), (w, h), interpolation=cv2.INTER_LINEAR)
    if r.random() < .6: c = cv2.GaussianBlur(c, (0, 0), r.uniform(.3, 1.5))
    if r.random() < .15:
        k = r.randint(2, 4); a = r.uniform(0, math.pi); K = np.zeros((9, 9), np.float32)
        cv2.line(K, (int(4 - k * math.cos(a)), int(4 - k * math.sin(a))), (int(4 + k * math.cos(a)), int(4 + k * math.sin(a))), 1.); c = cv2.filter2D(c, -1, K / K.sum())
    c = c * r.uniform(.55, 1.05)
    if r.random() < .5:
        n = cv2.resize(np.random.default_rng(r.getrandbits(32)).normal(0, 1, (6, 6)).astype(np.float32), c.shape[::-1], interpolation=cv2.INTER_CUBIC); c = c + n * r.uniform(0, .07)
        if r.random() < .3: c *= 1 + np.clip(n, -1, 1) * .35
    if r.random() < .7:
        n = np.random.default_rng(r.getrandbits(32)).normal(0, 1, c.shape).astype(np.float32)
        if r.random() < .5: n = cv2.GaussianBlur(n, (0, 0), .7) * 1.8
        c = c + n * r.uniform(0, .11)
    if r.random() < .25:
        c = cv2.imdecode(cv2.imencode('.jpg', np.clip(255 - c * 230, 0, 255).astype(np.uint8), [1, r.randint(22, 80)])[1], 0); c = (255 - c.astype(np.float32)) / 230
    if r.random() < .12: c = (c > r.uniform(.3, .55)).astype(np.float32)
    # The reader stretches contrast the same way.
    return np.clip(c / max(.25, float(np.percentile(c, 97.5))), 0, 1.2)

G = SIZE // STRIDE
FONTS = [f for k in ('urw-base35/NimbusRoman*', 'urw-base35/C059*', 'urw-base35/P052*', 'urw-base35/URWBookman*', 'urw-base35/NimbusSans-*') for f in glob.glob('/usr/share/fonts/opentype/' + k)] \
      + [f for k in ('liberation/LiberationSerif*', 'crosextra/Caladea*', 'dejavu/DejaVuSerif*') for f in glob.glob('/usr/share/fonts/truetype/' + k)]
SYL = 'a ah al la le lo o oh do da de du e es ed bo ba no na ne on so san sen ad ge ga go be to ta te ra re ro ri mi me my you the and to of love day light dream sea all God Lord ich du die der und nicht mein Herz Nacht Lie be ma mor de amo re che non per il cuo pre ci san to glo ri a Al le lu ia ky ri e son dolce poco cresc. dim. rit. Allegro Andante Moderato con brio espress. 1. 2. 3. 4. Violin Viola Piano Flute Tenor Bass Alto Soprano Pno. Vln. 12 7 23 41 8 5 16 f p mf mp ff pp sfz fp Fine D.C. al Coda B♭ Am7 Dm G7 Cmaj7 F E7 A7 Gm'.split()

def words(x, y, r):
    """Print words where there is no music: letters are full of round black things that are not notes."""
    H = x.shape[0]; used = cv2.dilate(y.max(0), np.ones((5, 5), np.uint8)); ink = cv2.dilate(x, np.ones((3, 3), np.uint8)); f = ImageFont.truetype(r.choice(FONTS), r.randint(13, 26))
    for _ in range(r.randint(1, 3)):
        by = r.randint(4, H - 30); bx = r.randint(-20, 60)
        while bx < H - 10:
            t = r.choice(SYL) + (r.choice(['', '', ' -', ',', '.', '_']) if r.random() < .5 else ''); a, b, c, d = f.getbbox(t); w, h = c + 2, d + 2
            if bx >= 0 and bx + w < H and by + h < H and used[by // 2:(by + h) // 2 + 1, bx // 2:(bx + w) // 2 + 1].max(initial=0) < .1 and ink[by + b:by + h, bx:bx + w].mean() < .03:
                im = Image.new('L', (w, h)); ImageDraw.Draw(im).text((0, 0), t, 255, font=f); x[by:by + h, bx:bx + w] = np.maximum(x[by:by + h, bx:bx + w], np.asarray(im, np.float32) / 255 * r.uniform(.8, 1))
            bx += w + r.randint(3, 40)
def crop(p, r):
    sp = p.sp
    if r.random() < .55 and len(p.pts):
        # Common marks would otherwise drown the rare ones.
        w = p.wt; k = r.choices(range(len(p.pts)), w)[0]; cx, cy = p.pts[k, 1] + r.uniform(-6, 6) * sp, p.pts[k, 2] + r.uniform(-6, 6) * sp
    elif r.random() < .85: q = r.choice(p.staves); cx = r.uniform(q['x0'], q['x1']); cy = r.uniform(q['y'][0] - 5 * sp, q['y'][4] + 5 * sp)
    else: cx = r.uniform(0, p.img.shape[1]); cy = r.uniform(0, p.img.shape[0])
    s = SP / sp * r.uniform(.93, 1.07); ax = r.uniform(.95, 1.05); a = max(-2, min(2, r.gauss(0, .6))) * math.pi / 180; sh = max(-.06, min(.06, r.gauss(0, .02)))
    M = np.array([[s * ax * math.cos(a), -s * math.sin(a) + s * sh], [s * ax * math.sin(a), s * math.cos(a)]], np.float32)
    t = np.array([SIZE / 2, SIZE / 2], np.float32) - M @ np.array([cx, cy], np.float32); A = np.concatenate([M, t[:, None]], 1)
    # Sample from a slightly larger, ink-modelled cut of the page.
    R = int(SIZE / s * .85) + 8; x0, y0 = int(cx) - R, int(cy) - R
    cut = np.zeros((2 * R, 2 * R), np.uint8); H, W = p.img.shape
    xa, ya, xb, yb = max(0, x0), max(0, y0), min(W, x0 + 2 * R), min(H, y0 + 2 * R)
    if xb > xa and yb > ya: cut[ya - y0:yb - y0, xa - x0:xb - x0] = p.img[ya:yb, xa:xb]
    g = ink_model(cut, r); g = cv2.GaussianBlur(g, (0, 0), .45 / s) if s < .9 else g
    B = A.copy(); B[:, 2] += M @ np.array([x0, y0], np.float32)
    x = cv2.warpAffine(g, B, (SIZE, SIZE), flags=cv2.INTER_LINEAR)
    f = lambda q: (q @ M.T + t - .5) / STRIDE
    y = np.zeros((NC, G, G), np.float32)
    if len(p.pts):
        q = f(p.pts[:, 1:]); ok = (q > -3).all(1) & (q < G + 3).all(1)
        for (k, _, _), (u, v) in zip(p.pts[ok], q[ok]):
            ua, ub, va, vb = max(0, int(u) - 3), min(G, int(u) + 5), max(0, int(v) - 3), min(G, int(v) + 5)
            if ub <= ua or vb <= va: continue
            yy, xx = np.mgrid[va:vb, ua:ub]; h = np.exp(-((xx - u) ** 2 + (yy - v) ** 2) / 2.0); T = y[int(k), va:vb, ua:ub]; np.maximum(T, h, out=T)
    def draw(ch, pts, th):
        cv2.polylines(y[ch], [np.round(pts * 16).astype(np.int32)], False, 1., th, cv2.LINE_8, 4)
    for vx, a0, a1 in p.v: draw(NP, f(np.array([[vx, a0], [vx, a1]], np.float32)), 1)
    for bx0, by0, bx1, by1, _ in p.b: draw(NP + 1, f(np.array([[bx0, by0], [bx1, by1]], np.float32)), 1)
    for u0, v0, u1, v1, bow in p.c:
        k = np.linspace(0, 1, 13, dtype=np.float32); draw(NP + 2, f(np.stack([u0 + (u1 - u0) * k, v0 + (v1 - v0) * k + bow * 4 * k * (1 - k)], 1)), 1)
    if r.random() < .5: words(x, y, r)
    return degrade(x, r), y

class Set(torch.utils.data.IterableDataset):
    def __init__(s, pages, seed): s.pages, s.seed = pages, seed
    def __iter__(s):
        w = torch.utils.data.get_worker_info(); r = random.Random(s.seed * 97 + (w.id if w else 0)); cv2.setNumThreads(1)
        while True:
            x, y = crop(r.choice(s.pages), r); yield torch.from_numpy(x)[None], torch.from_numpy(y)

class Net(nn.Module):
    def __init__(s, a=24, b=48, c=64):
        super().__init__()
        s.c0 = nn.Conv2d(1, a, 5, 2, 2, bias=False); s.n0 = nn.BatchNorm2d(a)
        s.d = nn.ModuleList(); s.p = nn.ModuleList(); s.n = nn.ModuleList()
        for i, o, d in ((a, b, 1), (b, c, 2), (c, c, 3), (c, c, 4), (c, c, 1)):
            s.d.append(nn.Conv2d(i, i, 5, padding=2 * d, dilation=d, groups=i, bias=False)); s.p.append(nn.Conv2d(i, o, 1, bias=False)); s.n.append(nn.BatchNorm2d(o))
        s.o = nn.Conv2d(c, NC, 1); nn.init.constant_(s.o.bias, -4.)
    def forward(s, x):
        x = F.relu(s.n0(s.c0(x)))
        for d, p, n in zip(s.d, s.p, s.n):
            y = n(p(d(x))); x = F.relu(y + x if y.shape == x.shape else y)
        return s.o(x)

def loss_fn(z, y):
    m = MARGIN // STRIDE; z = z[:, :, m:-m, m:-m]; y = y[:, :, m:-m, m:-m]
    zp, yp = z[:, :NP], y[:, :NP]; p = torch.sigmoid(zp)
    pos = F.logsigmoid(zp); neg = F.logsigmoid(-zp)
    # Penalty-reduced focal loss, softened round each peak.
    l = -(yp ** 4 * (1 - p) ** 2 * pos + (1 - yp) ** 4 * p ** 2 * neg)
    # The value itself also matters: sub-pixel position is read off the slope of the peak.
    l2 = ((p - yp) ** 2 * (yp > .02)).sum()
    n = (yp > .85).sum().clamp(min=1); a = (l.sum() + 1.5 * l2) / n
    zl, yl = z[:, NP:], y[:, NP:]; b = F.binary_cross_entropy_with_logits(zl, yl, pos_weight=torch.tensor([2., 3., 5.])[:, None, None])
    q = torch.sigmoid(zl); dice = 1 - (2 * (q * yl).sum((0, 2, 3)) + 1) / (q.sum((0, 2, 3)) + yl.sum((0, 2, 3)) + 1)
    return a + 3 * b + dice.mean(), a.item(), b.item()

def load(d):
    P = [Page(f) for f in sorted(glob.glob(d + '/*.json'))]
    n = np.bincount(np.concatenate([p.pts[:, 0].astype(int) for p in P]), minlength=NP)
    for p in P: p.wt = ((n[p.pts[:, 0].astype(int)] + 20.) ** -.75).tolist()
    return P

@torch.no_grad()
def validate(net, batches):
    net.eval(); m = MARGIN // STRIDE; tp = np.zeros(NP); fp = np.zeros(NP); fn = np.zeros(NP); L = np.zeros((3, 3))
    for x, y in batches:
        z = torch.sigmoid(net(x))[:, :, m:-m, m:-m]; y = y[:, :, m:-m, m:-m]
        pk = lambda v, t: (v == F.max_pool2d(v, 5, 1, 2)) & (v > t)
        P, T = pk(z[:, :NP], .4), pk(y[:, :NP], .8); near = lambda v: F.max_pool2d(v.float(), 5, 1, 2) > 0
        tp += (T & near(P)).sum((0, 2, 3)).numpy(); fn += (T & ~near(P)).sum((0, 2, 3)).numpy(); fp += (P & ~near(T)).sum((0, 2, 3)).numpy()
        q = z[:, NP:] > .5; w = y[:, NP:] > .5; L += torch.stack([(q & w).sum((0, 2, 3)), (q & ~w).sum((0, 2, 3)), (w & ~q).sum((0, 2, 3))], 1).numpy()
    net.train(); f = 2 * tp / np.maximum(1, 2 * tp + fp + fn); return f, tp + fn, 2 * L[:, 0] / np.maximum(1, 2 * L[:, 0] + L[:, 1] + L[:, 2]), 2 * tp.sum() / (2 * tp.sum() + fp.sum() + fn.sum())

if __name__ == '__main__':
    tr, va, out = sys.argv[1:4]; mins = float(sys.argv[4]) if len(sys.argv) > 4 else 15
    torch.manual_seed(0); T = load(tr); V = load(va); r = random.Random(5)
    vb = [tuple(map(torch.stack, zip(*[tuple(map(torch.from_numpy, (c[0][None], c[1]))) for c in (crop(r.choice(V), r) for _ in range(10))]))) for _ in range(10)]
    net = Net().to(memory_format=torch.channels_last); print('params', sum(p.numel() for p in net.parameters()), 'pages', len(T), len(V), flush=True)
    if os.path.exists(out): net.load_state_dict(torch.load(out)); print('resumed')
    dl = iter(torch.utils.data.DataLoader(Set(T, int(time.time()) % 9999), batch_size=8, num_workers=2, prefetch_factor=4))
    opt = torch.optim.AdamW(net.parameters(), 4e-3, weight_decay=1e-3); t0 = time.time(); it = 0; ra = rb = 0; nxt = 60
    lr0 = float(os.environ.get('LR', 4e-3))
    while (el := (time.time() - t0) / 60) < mins:
        f = el / mins; lr = lr0 * min(1, it / 100 + .05) * (.5 + .5 * math.cos(math.pi * f)) + 2e-5
        for g in opt.param_groups: g['lr'] = lr
        x, y = next(dl); l, a, b = loss_fn(net(x.to(memory_format=torch.channels_last)), y); opt.zero_grad(); l.backward(); nn.utils.clip_grad_norm_(net.parameters(), 5.); opt.step(); it += 1
        ra += (a - ra) * .02; rb += (b - rb) * .02
        if time.time() - t0 > nxt:
            nxt += 120; fs, n, ls, al = validate(net, vb); torch.save(net.state_dict(), out)
            print(f'{el:.1f}m it {it} pt {ra:.3f} ln {rb:.4f} | F1 {al:.4f} lines', ls.round(3), flush=True)
    fs, n, ls, al = validate(net, vb); torch.save(net.state_dict(), out); print('final', round(al, 4), ls.round(3))
    print(' '.join(f'{c}:{fs[i]:.2f}/{int(n[i])}' for i, c in enumerate(POINT) if n[i]))
