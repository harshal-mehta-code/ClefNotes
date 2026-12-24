/**
 * Reads the marks off a photograph or a scan: lay it flat, ask the network what is where, and turn
 * its answer into the same named marks the PDF reader produces, so that everything after this is shared.
 */
import { flatten, SP, type Flat, type Grey, type Ink } from './flatten';
import { median } from './geom';
import { look, type Maps } from './net';
import { MAPS } from './netdata';
import type { Beam, Curve, HLine, PageSymbols, StaffLines, Sym, VLine } from './symbols';

/** Pixels to a cell of the network's answer. */
const CELL = 2;
/** Cells to a staff space. */
const U = SP / CELL;

const PROB = Float32Array.from({ length: 256 }, (_, v) => 1 / (1 + Math.exp(8 - (v + 0.5) / 16)));

/** Width, height, and where the naming point lies from the middle, in staff spaces. */
const SIZE: Record<string, [number, number, number, number]> = {
  black: [1.3, 1.09, 0, 0], half: [1.37, 1.09, 0, 0], whole: [1.97, 1.09, 0, 0], small: [0.92, 0.78, 0, 0], xhead: [1.18, 1, 0, 0],
  clefG: [2.57, 7.1, -1.29, 1.09], clefF: [2.68, 3.1, -1.29, -0.5], clefC: [2.72, 4, -1.36, 0],
  block: [1.2, 0.5, -0.6, -0.25], rest4: [1.07, 2.87, 0, 0], rest8: [1.01, 1.86, 0, 0], rest16: [1.3, 2.86, 0, 0], rest32: [1.52, 3.86, 0, 0],
  flag8u: [0.96, 3.01, -0.48, -1.47], flag8d: [1.14, 2.8, -0.53, 1.4], flag16u: [0.96, 3.51, -0.41, -1.75], flag16d: [1.14, 3.01, -0.53, 1.51],
  flag32u: [0.89, 3.88, -0.41, -1.94], flag32d: [1.13, 3.8, -0.53, 1.9],
  sharp: [0.99, 3, 0, 0], flat: [0.89, 2.58, -0.1, 0.6], natural: [0.65, 3.02, 0, 0], dsharp: [1, 1, 0, 0], dflat: [1.6, 2.58, 0, 0.6],
  dot: [0.45, 0.45, 0, 0], timeC: [1.73, 2.1, 0, 0], timeCut: [1.73, 2.9, 0, 0], fermata: [2.65, 1.52, 0, 0],
};
const sizeOf = (c: string) => SIZE[c] ?? (c[0] === 'd' ? [1.4, 2, 0, 0] : [1.02, 1.31, 0, 0]);

/** Marks that cannot stand in the same place: of any that claim to, the surest is kept. */
const RIVALS: Array<{ of: string[]; reach: number }> = [
  { of: ['black', 'half', 'whole', 'small', 'xhead'], reach: 0.42 },
  { of: ['sharp', 'flat', 'natural', 'dsharp', 'dflat'], reach: 0.6 },
  { of: ['rest4', 'rest8', 'rest16', 'rest32', 'block'], reach: 0.9 },
  { of: ['flag8u', 'flag8d', 'flag16u', 'flag16d', 'flag32u', 'flag32d'], reach: 0.95 },
  { of: ['clefG', 'clefF', 'clefC'], reach: 2 },
  { of: [...'0123456789'].map((n) => `d${n}`).concat('timeC', 'timeCut'), reach: 0.9 },
  { of: [...'23456789'].map((n) => `t${n}`), reach: 0.7 },
];

/** Stretch contrast the way the network was taught to expect: the darkest ink nearby is 1. */
export function stretch(ink: Ink): Ink {
  const { d, w, h } = ink;
  const T = 104;
  const nx = Math.max(1, Math.round(w / T));
  const ny = Math.max(1, Math.round(h / T));
  const gain = new Float32Array(nx * ny);
  const hist = new Uint32Array(256);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const cx = ((i + 0.5) * w) / nx;
      const cy = ((j + 0.5) * h) / ny;
      hist.fill(0);
      let n = 0;
      for (let y = Math.max(0, (cy - T) | 0); y < Math.min(h, cy + T); y += 2)
        for (let x = Math.max(0, (cx - T) | 0); x < Math.min(w, cx + T); x += 2) {
          hist[Math.min(255, (d[y * w + x] * 200) | 0)]++;
          n++;
        }
      let k = 255;
      for (let s = 0; k > 0 && (s += hist[k]) < n * 0.025; k--);
      gain[j * nx + i] = 1 / Math.max(0.25, k / 200);
    }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(ny - 1, ((y + 0.5) * ny) / h - 0.5));
    const j = fy | 0;
    const j1 = Math.min(ny - 1, j + 1);
    for (let x = 0; x < w; x++) {
      const v = d[y * w + x];
      if (!v) continue;
      const fx = Math.max(0, Math.min(nx - 1, ((x + 0.5) * nx) / w - 0.5));
      const i = fx | 0;
      const i1 = Math.min(nx - 1, i + 1);
      const g = (gain[j * nx + i] * (1 - fx + i) + gain[j * nx + i1] * (fx - i)) * (1 - fy + j) + (gain[j1 * nx + i] * (1 - fx + i) + gain[j1 * nx + i1] * (fx - i)) * (fy - j);
      out[y * w + x] = Math.min(1.2, v * g);
    }
  }
  return { d: out, w, h };
}

function points(m: Maps): Sym[] {
  const { w, h, data } = m;
  const found: Array<Sym & { map: string }> = [];
  const floor = 256 * 0.5 - 16 * 0.75;
  MAPS.forEach((name, k) => {
    if (name === 'stroke' || name === 'beam' || name === 'arc') return;
    const o = k * w * h;
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = o + y * w + x;
        const v = data[i];
        if (v < floor) continue;
        let top = true;
        for (let b = -2; b <= 2 && top; b++)
          for (let a = -2; a <= 2; a++) {
            const X = x + a;
            const Y = y + b;
            if ((!a && !b) || X < 0 || Y < 0 || X >= w || Y >= h) continue;
            const q = data[o + Y * w + X];
            if (q > v || (q === v && (b < 0 || (b === 0 && a < 0)))) {
              top = false;
              break;
            }
          }
        if (!top) continue;
        // The peak is a bell curve, so its logarithm is a parabola and three samples place the top.
        const l = (j: number) => Math.log(PROB[data[j]]);
        const off = (a: number, b: number, c: number) => (a + c - 2 * b < -1e-6 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * (a - 2 * b + c)))) : 0);
        const cx = (x + off(l(i - 1), l(i), l(i + 1))) * CELL;
        const cy = (y + off(l(i - w), l(i), l(i + w))) * CELL;
        const [sw, sh, rx, ry] = sizeOf(name);
        const cls = name === 'small' ? 'black' : name === 'block' ? 'restBar' : name;
        found.push({
          map: name, cls, x0: cx - (sw * SP) / 2, x1: cx + (sw * SP) / 2, y0: cy - (sh * SP) / 2, y1: cy + (sh * SP) / 2,
          rx: cx + rx * SP, ry: cy + ry * SP, scale: name === 'small' ? 0.7 : 1, conf: PROB[v],
        });
      }
  });
  const drop = new Set<Sym>();
  for (const { of, reach } of RIVALS) {
    const set = found.filter((f) => of.includes(f.map)).sort((a, b) => b.conf - a.conf);
    const kept: typeof set = [];
    for (const f of set) {
      const cx = (f.x0 + f.x1) / 2;
      const cy = (f.y0 + f.y1) / 2;
      if (kept.some((k) => Math.hypot((k.x0 + k.x1) / 2 - cx, (k.y0 + k.y1) / 2 - cy) < reach * SP)) drop.add(f);
      else kept.push(f);
    }
  }
  return found.filter((f) => !drop.has(f));
}

/** Follow the crests of a map from row to row (or column to column) into strokes. */
function crests(m: Maps, name: string, along: 'x' | 'y', cut: number, gap: number, bend: number): Array<Array<[number, number]>> {
  const { w, h, data } = m;
  const o = MAPS.indexOf(name) * w * h;
  const [n, across] = along === 'y' ? [h, w] : [w, h];
  const at = along === 'y' ? (t: number, c: number) => data[o + t * w + c] : (t: number, c: number) => data[o + c * w + t];
  const done: Array<Array<[number, number]>> = [];
  let live: Array<Array<[number, number]>> = [];
  for (let t = 0; t < n; t++) {
    const tops: number[] = [];
    for (let c = 0; c < across; c++) {
      const v = at(t, c);
      if (v < cut) continue;
      const a = c ? at(t, c - 1) : 0;
      const b = c < across - 1 ? at(t, c + 1) : 0;
      if (v < a || v <= b) continue;
      const pa = PROB[a];
      const pb = PROB[b];
      const pv = PROB[v];
      tops.push(c + (pb - pa) / (pa + pb + pv));
    }
    const free = new Set(tops);
    const next: typeof live = [];
    // The longest get first choice of what continues them.
    live.sort((a, b) => b.length - a.length);
    for (const s of live) {
      const [lt, lc] = s[s.length - 1];
      const back = s[Math.max(0, s.length - 7)];
      const slope = lt - back[0] > 2 ? (lc - back[1]) / (lt - back[0]) : 0;
      let best = NaN;
      let bd = bend + 0.15 * (t - lt);
      for (const c of free) {
        const d = Math.abs(c - (lc + slope * (t - lt)));
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (!Number.isNaN(best)) {
        free.delete(best);
        s.push([t, best]);
        next.push(s);
      } else if (t - lt <= gap) next.push(s);
      else done.push(s);
    }
    for (const c of free) next.push([[t, c]]);
    live = next;
  }
  // A faint stretch may link two sure ones; it may not stand alone.
  return done.concat(live).filter((s) => median(s.map(([t, c]) => at(t, Math.round(c)))) >= 118);
}

function strokes(m: Maps, ink: Ink): VLine[] {
  const out: VLine[] = [];
  const sure = m.data.subarray(MAPS.indexOf('stroke') * m.w * m.h);
  for (const s of crests(m, 'stroke', 'y', 100, 2, 0.9)) {
    const weak = ([t, c]: [number, number]) => sure[t * m.w + Math.round(c)] < 128;
    while (s.length && weak(s[0])) s.shift();
    while (s.length && weak(s[s.length - 1])) s.pop();
    if (!s.length) continue;
    const y0 = (s[0][0] - 0.5) * CELL;
    const y1 = (s[s.length - 1][0] + 0.5) * CELL;
    if (y1 - y0 < SP * 0.8) continue;
    const x = median(s.map((q) => q[1])) * CELL;
    // How much ink there is across it, row by row, gives the width.
    const ws: number[] = [];
    for (const [t, c] of s) {
      const y = t * CELL;
      if (y >= ink.h) continue;
      let cx = Math.round(c * CELL);
      const o = y * ink.w;
      if (cx > 0 && ink.d[o + cx - 1] > ink.d[o + cx]) cx--;
      else if (ink.d[o + cx + 1] > ink.d[o + cx]) cx++;
      const half = Math.max(0.2, ink.d[o + cx] * 0.5);
      let l = cx;
      let r = cx;
      while (l > 0 && cx - l < 8 && ink.d[o + l - 1] > half) l--;
      while (r < ink.w - 1 && r - cx < 8 && ink.d[o + r + 1] > half) r++;
      ws.push(r - l + 1);
    }
    // Where it passes through noteheads it looks as wide as they are; the narrow part is the truth.
    ws.sort((a, b) => a - b);
    out.push({ x, y0, y1, w: ws[ws.length >> 2] ?? 1 });
  }
  return out;
}

function beams(m: Maps): Beam[] {
  const out: Beam[] = [];
  for (const s of crests(m, 'beam', 'x', 96, 3, 0.9)) {
    if (s.length < U * 0.7) continue;
    // A straight line through the crest.
    const n = s.length;
    const mt = s.reduce((a, q) => a + q[0], 0) / n;
    const mc = s.reduce((a, q) => a + q[1], 0) / n;
    const k = s.reduce((a, q) => a + (q[0] - mt) * (q[1] - mc), 0) / Math.max(1e-6, s.reduce((a, q) => a + (q[0] - mt) ** 2, 0));
    const t0 = s[0][0] - 0.5;
    const t1 = s[n - 1][0] + 0.5;
    if (Math.abs(k) > 0.9) continue;
    out.push({ x0: t0 * CELL, x1: t1 * CELL, y0: (mc + k * (t0 - mt)) * CELL, y1: (mc + k * (t1 - mt)) * CELL, t: SP * 0.5 });
  }
  return out;
}

/** The ink between pixels. */
const reader = (ink: Ink) => (x: number, y: number): number => {
  const i = x | 0;
  const j = y | 0;
  if (i < 0 || j < 0 || i >= ink.w - 1 || j >= ink.h - 1) return 0;
  const u = x - i;
  const v = y - j;
  const o = j * ink.w + i;
  return (ink.d[o] * (1 - u) + ink.d[o + 1] * u) * (1 - v) + (ink.d[o + ink.w] * (1 - u) + ink.d[o + ink.w + 1] * u) * v;
};

/**
 * The network lets go of a stem where a beam crosses it or a chord's heads crowd it. The ink goes on.
 * Lengthens stems to their real ends and joins the pieces.
 */
function wholeStems(ink: Ink, lines: VLine[], syms: Sym[]): VLine[] {
  const at = reader(ink);
  const heads = syms.filter((s) => (s.cls === 'black' || s.cls === 'half' || s.cls === 'xhead') && s.conf > 0.4);
  const across = (x: number, y: number, side: number) => Math.max(side <= 0 ? at(x - 1, y) : 0, at(x, y), side >= 0 ? at(x + 1, y) : 0);
  /** How black this line is itself: a faint one is followed on fainter ink. */
  const least = (v: VLine) => {
    const l: number[] = [];
    for (let y = v.y0; y <= v.y1; y += 2) l.push(across(v.x, y, 0));
    l.sort((p, q) => p - q);
    return Math.max(0.16, Math.min(0.38, l[l.length >> 1] * 0.6));
  };
  const walk = (x: number, y: number, d: number, side: number, cut: number) => {
    // Past heads, look on the side away from them: where two only touch there is a notch, where a stem
    // joins them there is none. One pale row is noise; two are the end.
    for (let n = 0; n < SP * 6 && (across(x, y + d, side) >= cut || across(x, y + 2 * d, side) >= cut); n++) y += d;
    return y;
  };
  const beside = (h: Sym, v: VLine) => Math.min(Math.abs(h.x0 - v.x), Math.abs(h.x1 - v.x)) < SP * 0.45;
  const out: VLine[] = [];
  const keep = (v: VLine) => {
    const own = heads.filter((h) => beside(h, v) && h.ry > v.y0 - SP * 0.95 && h.ry < v.y1 + SP * 0.95);
    if (v.y1 - v.y0 > SP * 1.2 && own.length) {
      const cut = least(v);
      const up = Math.min(...own.map((h) => h.ry)) - v.y0 > v.y1 - Math.max(...own.map((h) => h.ry));
      const side = own.every((h) => h.rx < v.x) ? 1 : own.every((h) => h.rx > v.x) ? -1 : 0;
      const y0 = walk(v.x, v.y0, -1, up ? 0 : side, cut);
      const y1 = walk(v.x, v.y1, 1, up ? side : 0, cut);
      if (v.y0 - y0 > SP * 0.15) v.y0 = y0;
      if (y1 - v.y1 > SP * 0.15) v.y1 = y1;
    } else if (!own.length && v.y1 - v.y0 > SP * 2.5) {
      v.y0 = walk(v.x, v.y0, -1, 0, 0.38);
      v.y1 = walk(v.x, v.y1, 1, 0, 0.38);
    }
    if (own.length) {
      const same = out.find((o) => Math.abs(o.x - v.x) < SP * 0.2 && o.y0 < v.y1 && o.y1 > v.y0);
      if (same) {
        same.y0 = Math.min(same.y0, v.y0);
        same.y1 = Math.max(same.y1, v.y1);
        return;
      }
    }
    out.push(v);
  };
  for (const v of [...lines].sort((a, b) => a.y0 - b.y0)) keep(v);

  // A head with no stem at all: look for a faint one along either edge.
  for (const h of heads) {
    if (h.conf < 0.6 || out.some((v) => beside(h, v) && h.ry > v.y0 - SP && h.ry < v.y1 + SP)) continue;
    let best: VLine | null = null;
    for (const [edge, d] of [[h.x1, -1], [h.x0, 1]] as const)
      for (let x = edge - SP * 0.25; x <= edge + SP * 0.25; x += 0.5) {
        let y = h.ry + d * SP * 0.3;
        let miss = 0;
        let n = 0;
        while (miss < 3 && n < SP * 8) {
          const v = at(x, y);
          const thin = v > 0.12 && v - Math.max(at(x - SP * 0.32, y), at(x + SP * 0.32, y)) > 0.06;
          miss = thin || v > 0.45 ? 0 : miss + 1;
          y += d;
          n++;
        }
        y -= d * miss;
        const len = Math.abs(y - h.ry);
        if (len > SP * 2.4 && len < SP * 7.5 && len > (best ? best.y1 - best.y0 : 0)) best = { x, y0: Math.min(y, h.ry), y1: Math.max(y, h.ry), w: 1 };
      }
    if (best) out.push(best);
  }
  return out;
}

/** The arms of a bracket either side of a tuplet's number: thin, level or nearly, with a gap for the number. */
function arms(ink: Ink, staves: StaffLines[], syms: Sym[]): PageSymbols['slants'] {
  const at = reader(ink);
  const out: PageSymbols['slants'] = [];
  for (const t of syms) {
    if (!/^t\d$/.test(t.cls)) continue;
    const cy = (t.y0 + t.y1) / 2;
    if (staves.some((s) => cy > s.lines[0] - SP * 0.7 && cy < s.lines[4] + SP * 0.7)) continue;
    const got = [-1, 1].map((d) => {
      const from = d < 0 ? t.x0 : t.x1;
      let best = { x: from, y: cy, y0: cy, len: 0 };
      for (let g = 0.1; g < 1.1; g += 0.2)
        for (let y0 = cy - SP * 0.7; y0 <= cy + SP * 0.7; y0 += 1) {
          let x = from + d * g * SP;
          let y = y0;
          let miss = 0;
          let len = 0;
          while (miss < 3 && len < SP * 14) {
            // Follow the darkest of three rows; it must be thin.
            const v = [at(x, y - 0.6), at(x, y), at(x, y + 0.6)];
            const m = v[1] >= v[0] && v[1] >= v[2] ? 1 : v[0] > v[2] ? 0 : 2;
            const thin = Math.min(at(x, y - SP * 0.3), at(x, y + SP * 0.3)) < v[m] * 0.5;
            if (v[m] > 0.22 && thin) { y += (m - 1) * 0.3; miss = 0; } else miss++;
            x += d;
            len++;
          }
          len -= miss;
          if (len > best.len) best = { x: x - d * miss, y, y0, len };
        }
      return { ...best, from: from + d * SP * 0.2 };
    });
    const [l, r] = got;
    if (l.len < SP * 0.5 || r.len < SP * 0.5 || Math.max(l.len, r.len) > Math.min(l.len, r.len) * 2 + SP) continue;
    out.push({ x0: l.x, y0: l.y, x1: l.from, y1: l.y0 }, { x0: r.from, y0: r.y0, x1: r.x, y1: r.y });
  }
  return out;
}

/**
 * Beams, from the ink. The tips of two stems either have a thick bar of black running from one to the
 * other or they do not, and that is far surer than following a slanted line through a blurred map. What
 * the network saw is kept only where it says something the ink was not asked about.
 */
function joinTips(ink: Ink, lines: VLine[], syms: Sym[], seen: Beam[]): Beam[] {
  interface Tip { x: number; y: number; dir: 1 | -1; len: number; small: boolean }
  const heads = syms.filter((s) => (s.cls === 'black' || s.cls === 'half' || s.cls === 'xhead') && s.conf > 0.4);
  const tips: Tip[] = [];
  for (const v of lines) {
    if (v.y1 - v.y0 < SP * 1.6) continue;
    const near = heads.filter((h) => Math.min(Math.abs(h.x0 - v.x), Math.abs(h.x1 - v.x)) < SP * 0.45 && h.ry > v.y0 - SP * 0.95 && h.ry < v.y1 + SP * 0.95);
    if (!near.length) continue;
    const up = Math.min(...near.map((h) => h.ry)) - v.y0;
    const down = v.y1 - Math.max(...near.map((h) => h.ry));
    if (Math.max(up, down) < SP * 1.2) continue;
    const small = near.every((h) => h.scale < 0.82);
    // Something like a head at either end: the end of a beam can look like one. Ask about both.
    if (Math.min(...near.map((h) => h.ry)) < v.y0 + SP && Math.max(...near.map((h) => h.ry)) > v.y1 - SP && v.y1 - v.y0 > SP * 2) {
      tips.push({ x: v.x, y: v.y0, dir: 1, len: v.y1 - v.y0, small }, { x: v.x, y: v.y1, dir: -1, len: v.y1 - v.y0, small });
      continue;
    }
    // An up-stem and a down-stem in one line, where two voices meet a step apart.
    if (Math.min(up, down) > SP * 1.5) {
      tips.push({ x: v.x, y: v.y0, dir: 1, len: up, small }, { x: v.x, y: v.y1, dir: -1, len: down, small });
      continue;
    }
    if (up > down) tips.push({ x: v.x, y: v.y0, dir: 1, len: up, small });
    if (down >= up) tips.push({ x: v.x, y: v.y1, dir: -1, len: down, small });
  }
  const at = reader(ink);
  tips.sort((a, b) => a.x - b.x);
  /** How solidly a bar runs along a line: poor if it is broken anywhere, or no thicker than a rule. */
  const solid = (xa: number, ya: number, xb: number, yb: number, half: number): number => {
    const n = Math.max(4, Math.round(xb - xa));
    const v: number[] = [];
    for (let i = 0; i <= n; i++) {
      const x = xa + ((xb - xa) * i) / n;
      const y = ya + ((yb - ya) * i) / n;
      v.push(Math.min(at(x, y - half), at(x, y), at(x, y + half)));
    }
    v.sort((a, b) => a - b);
    return v[Math.floor(n * 0.12)];
  };
  const out: Beam[] = [];
  const asked: Array<[Tip, Tip]> = [];
  for (let i = 0; i < tips.length; i++) {
    const a = tips[i];
    for (let j = i + 1; j < tips.length; j++) {
      const b = tips[j];
      const dx = b.x - a.x;
      if (dx > SP * 16) break;
      if (b.dir !== a.dir || b.small !== a.small || dx < SP * 0.8) continue;
      if (Math.abs(b.y - a.y) > Math.min(dx * 0.75, SP * 5)) continue;
      const k = a.small ? 0.7 : 1;
      const half = SP * 0.13 * k;
      let best = 0;
      let ya = 0;
      let yb = 0;
      for (let p = -0.2; p <= 0.7; p += 0.1)
        for (let q = -0.2; q <= 0.7; q += 0.1) {
          const y0 = a.y + a.dir * p * SP;
          const y1 = b.y + a.dir * q * SP;
          const v = solid(a.x + 1, y0, b.x - 1, y1, half) - 0.02 * Math.abs(p - q);
          if (v > best) [best, ya, yb] = [v, y0, y1];
        }
      if (best < 0.25) asked.push([a, b]);
      if (best > 0.42) {
        out.push({ x0: a.x, x1: b.x, y0: ya, y1: yb, t: SP * 0.5 * k });
        // Further beams, nearer the heads: right across, or a stub at either end.
        for (let level = 1; level < 4; level++) {
          let full = 0;
          let off = 0;
          for (let g = 0.66; g <= 0.92; g += 0.065) {
            const d = a.dir * SP * k * (level === 1 ? g : g * level);
            const v = solid(a.x + 1, ya + d, b.x - 1, yb + d, half);
            if (v > full) [full, off] = [v, d];
          }
          if (full > 0.42) {
            out.push({ x0: a.x, x1: b.x, y0: ya + off, y1: yb + off, t: SP * 0.5 * k });
            continue;
          }
          const slope = (yb - ya) / dx;
          const stub = Math.min(SP * 0.8 * k, dx * 0.4);
          let any = false;
          for (const [x0, x1] of [[a.x + 1.5, a.x + stub], [b.x - stub, b.x - 1.5]]) {
            let s = 0;
            let o = 0;
            for (let g = 0.66; g <= 0.92; g += 0.065) {
              const d = a.dir * SP * k * g * level;
              const v = solid(x0, ya + (x0 - a.x) * slope + d, x1, ya + (x1 - a.x) * slope + d, half);
              if (v > s) [s, o] = [v, d];
            }
            if (s <= 0.42) continue;
            any = true;
            const left = x0 < a.x + dx / 2;
            const l = left ? a.x : b.x - stub * 1.3;
            const r = left ? a.x + stub * 1.3 : b.x;
            out.push({ x0: l, x1: r, y0: ya + (l - a.x) * slope + o, y1: ya + (r - a.x) * slope + o, t: SP * 0.5 * k });
          }
          if (!any) break;
        }
      }
      // Beyond the next stem of its kind nothing can be joined to this one but through that.
      if (best > 0.42 || Math.abs(b.y - a.y) < SP * 1.5) break;
    }
  }
  for (const b of seen) {
    // The flat top of a slur reads as a beam to the network, but it has no thickness.
    if (solid(b.x0 + 2, b.y0, b.x1 - 2, b.y1, SP * 0.13) < 0.3) continue;
    const mid = (b.x0 + b.x1) / 2;
    const y = (b.y0 + b.y1) / 2;
    if (out.some((o) => mid > o.x0 - 2 && mid < o.x1 + 2 && Math.abs(o.y0 + ((mid - o.x0) / Math.max(1, o.x1 - o.x0)) * (o.y1 - o.y0) - y) < SP * 0.42)) continue;
    // The ink was asked about this very place, and said no.
    if (asked.some(([p, q]) => mid > p.x && mid < q.x && Math.abs((p.y + q.y) / 2 + p.dir * SP * 0.6 - y) < SP * 1.4)) continue;
    out.push(b);
  }
  return out;
}

function arcs(m: Maps): Curve[] {
  const parts = crests(m, 'arc', 'x', 96, 3, 1.2).filter((s) => s.length >= 3);
  parts.sort((a, b) => a[0][0] - b[0][0]);
  const fit = (s: Array<[number, number]>) => {
    // y = a + bt + ct², by least squares about the middle.
    const n = s.length;
    const m0 = s.reduce((a, q) => a + q[0], 0) / n;
    let s2 = 0, s3 = 0, s4 = 0, y0 = 0, y1 = 0, y2 = 0;
    for (const [t, y] of s) {
      const u = t - m0;
      s2 += u * u; s3 += u ** 3; s4 += u ** 4; y0 += y; y1 += u * y; y2 += u * u * y;
    }
    // Normal equations with Σu = 0.
    const D = n * (s2 * s4 - s3 * s3) - s2 * s2 * s2;
    if (Math.abs(D) < 1e-6) return { at: () => y0 / n, err: 0 };
    const c = (n * (s2 * y2 - s3 * y1) - s2 * s2 * y0) / D;
    const b = (y1 - c * s3) / s2;
    const a = (y0 - c * s2) / n;
    const at = (t: number) => a + b * (t - m0) + c * (t - m0) ** 2;
    return { at, err: Math.sqrt(s.reduce((q, [t, y]) => q + (y - at(t)) ** 2, 0) / n) };
  };
  // An arc broken where a stem or a staff line crosses it is still one arc.
  for (let i = 0; i < parts.length; i++)
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i];
      const b = parts[j];
      const g = b[0][0] - a[a.length - 1][0];
      if (g < 0 || g > U * 2.2 || Math.abs(b[0][1] - a[a.length - 1][1]) > U * 0.9) continue;
      if (fit(a.concat(b)).err > 0.55) continue;
      parts[i] = a.concat(b);
      parts.splice(j--, 1);
    }
  const out: Curve[] = [];
  for (const s of parts) {
    const t0 = s[0][0];
    const t1 = s[s.length - 1][0];
    if (t1 - t0 < U * 1.1) continue;
    const { at } = fit(s);
    const y0 = at(t0) * CELL;
    const y1 = at(t1) * CELL;
    out.push({ x0: t0 * CELL, x1: t1 * CELL, y0, y1, bow: at((t0 + t1) / 2) * CELL - (y0 + y1) / 2 });
  }
  return out;
}

/** Ledger lines: looked for only where a note would need them. */
function ledgers(ink: Ink, staves: StaffLines[], syms: Sym[]): HLine[] {
  const out: HLine[] = [];
  const seen = new Set<string>();
  const row = (x0: number, x1: number, y: number) => {
    let s = 0;
    let n = 0;
    for (let x = Math.max(0, Math.round(x0)); x <= Math.min(ink.w - 1, x1); x++) {
      let v = 0;
      for (let k = -1; k <= 1; k++) {
        const Y = Math.round(y) + k;
        if (Y >= 0 && Y < ink.h) v = Math.max(v, ink.d[Y * ink.w + x]);
      }
      s += v;
      n++;
    }
    return n ? s / n : 0;
  };
  for (const h of syms) {
    const head = h.cls === 'black' || h.cls === 'half' || h.cls === 'whole' || h.cls === 'xhead';
    if (!head && h.cls !== 'restBar') continue;
    const half = (h.x1 - h.x0) / 2;
    for (const s of staves) {
      if (h.rx < s.x0 - s.sp || h.rx > s.x1 + s.sp) continue;
      const over = (s.lines[0] - h.ry) / s.sp;
      const under = (h.ry - s.lines[4]) / s.sp;
      const out1 = Math.max(over, under);
      if (out1 < 0.75 || out1 > 7.2) continue;
      for (let k = 1; k <= out1 + 0.3; k++) {
        const y = over > 0 ? s.lines[0] - k * s.sp : s.lines[4] + k * s.sp;
        const cx = (h.x0 + h.x1) / 2;
        const id = `${Math.round(cx / 4)}.${Math.round(y)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        // A little sticks out either side of the head, clear above and below. A stem spoils one side.
        let hit = false;
        for (const side of [-1, 1]) {
          const a = cx + side * (half + 0.06 * SP);
          const b = cx + side * (half + 0.24 * SP);
          const on = row(Math.min(a, b), Math.max(a, b), y);
          const off = (row(Math.min(a, b), Math.max(a, b), y - SP * 0.36) + row(Math.min(a, b), Math.max(a, b), y + SP * 0.36)) / 2;
          if (on > 0.22 && on - off > 0.1) hit = true;
        }
        // Further along the same line there may be no head in the way at all.
        if (!hit && k < out1 - 0.4 && row(cx - half * 0.7, cx + half * 0.7, y) - (row(cx - half * 0.7, cx + half * 0.7, y - SP * 0.4) + row(cx - half * 0.7, cx + half * 0.7, y + SP * 0.4)) / 2 > 0.14) hit = true;
        if (hit || (!head && k >= out1 - 0.8)) out.push({ y, x0: cx - half - SP * 0.3, x1: cx + half + SP * 0.3, w: 1 });
      }
    }
  }
  return out;
}

export interface Picture {
  symbols: PageSymbols;
  flat: Flat;
}

/**
 * Lines that run the height of a stave, or join several, are certain enough to be read off the ink
 * itself: they must be there from top to bottom, narrow, and in the same place on every stave.
 */
function uprightRules(ink: Ink, staves: StaffLines[], lines: VLine[], syms: Sym[]): VLine[] {
  const { d, w } = ink;
  const dark = (x: number, y: number) => {
    const o = y * w + x;
    return Math.max(d[o - 1], d[o], d[o + 1]);
  };
  const share = (x: number, y0: number, y1: number) => {
    let n = 0;
    let hit = 0;
    for (let y = Math.max(0, Math.round(y0)); y <= Math.min(ink.h - 1, y1); y++) {
      n++;
      if (dark(x, y) > 0.38) hit++;
    }
    return n ? hit / n : 0;
  };
  const out: VLine[] = [];
  const add = (x: number, y0: number, y1: number) => {
    if (!lines.concat(out).some((v) => Math.abs(v.x - x) < SP * 0.35 && v.y0 < y0 + SP * 0.4 && v.y1 > y1 - SP * 0.4)) out.push({ x, y0, y1, w: 1.5 });
  };
  // The line at the left that ties a system together.
  const tied: boolean[] = [];
  for (let i = 0; i + 1 < staves.length; i++) {
    const a = staves[i];
    const b = staves[i + 1];
    let best = 0;
    let at = 0;
    const x0 = Math.min(a.x0, b.x0);
    if (Math.abs(a.x0 - b.x0) < SP * 3)
      for (let x = Math.max(1, Math.round(x0 - SP * 0.8)); x <= x0 + SP * 0.8; x++) {
        const v = share(x, a.lines[4] + 2, b.lines[0] - 2);
        if (v > best) {
          best = v;
          at = x;
        }
      }
    tied[i] = best > 0.86;
    if (tied[i]) add(at, a.lines[0], b.lines[4]);
  }
  // Barlines: the same column on every stave of the system.
  for (let i = 0; i < staves.length;) {
    let j = i;
    while (j + 1 < staves.length && tied[j]) j++;
    const st = staves.slice(i, j + 1);
    i = j + 1;
    if (st.length < 2) continue;
    const x0 = Math.max(...st.map((s) => s.x0)) + SP * 3;
    const x1 = Math.min(...st.map((s) => s.x1)) + SP * 0.5;
    const score = new Float32Array(w);
    for (let x = Math.max(4, Math.round(x0)); x < Math.min(w - 4, x1); x++) {
      const v = st.map((s) => share(x, s.lines[0] + 1, s.lines[4] - 1)).sort((p, q) => p - q);
      // It stops where the stave does, above the first and below the last.
      const over = share(x, st[0].lines[0] - SP * 0.9, st[0].lines[0] - SP * 0.35);
      const under = share(x, st[st.length - 1].lines[4] + SP * 0.35, st[st.length - 1].lines[4] + SP * 0.9);
      const thin = st.every((s) => share(x - 4, s.lines[0] + 3, s.lines[4] - 3) < 0.75 || share(x + 4, s.lines[0] + 3, s.lines[4] - 3) < 0.75);
      if (thin && over < 0.7 && under < 0.7) score[x] = st.length > 3 ? (v[1] + v[2]) / 2 : v[0];
    }
    for (let x = 4; x < w - 4; x++) {
      if (score[x] < 0.93 || score[x] < score[x - 1] || score[x] <= score[x + 1]) continue;
      let l = x;
      while (score[l - 1] >= score[x]) l--;
      // Figures one above another, or chords, can make a column of ink as well.
      const mid = (l + x) / 2;
      if (st.some((s) => syms.filter((q) => q.conf > 0.5 && q.cls !== 'dot' && q.ry > s.lines[0] - SP && q.ry < s.lines[4] + SP && Math.abs((q.x0 + q.x1) / 2 - mid) < SP * 0.75).length > (st.length > 2 ? 1 : 0))) continue;
      for (const s of st) add(mid, s.lines[0], s.lines[4]);
    }
  }
  return out;
}

/** Everything on a photographed page, or null when there is no music to be found on it. */
export async function readPicture(g: Grey): Promise<Picture | null> {
  const flat = flatten(g);
  if (!flat) return null;
  const ink = stretch(flat.ink);
  return { flat, symbols: interpret(ink, flat.staves, await look(ink)) };
}

/** Turn what the network saw, and the ink itself, into the marks the layout is read from. */
export function interpret(ink: Ink, staves: StaffLines[], maps: Maps): PageSymbols {
  let syms = points(maps);
  let vlines = strokes(maps, ink);
  vlines = wholeStems(ink, vlines, syms);
  const beamed = joinTips(ink, vlines, syms, beams(maps));
  // Under the middle of a triplet stands its number, close enough to pass for more of the stem.
  for (const v of vlines) {
    const over = beamed.filter((b) => v.x > b.x0 + SP * 0.5 && v.x < b.x1 - SP * 0.5).map((b) => b.y0 + ((v.x - b.x0) / (b.x1 - b.x0)) * (b.y1 - b.y0)).filter((y) => y > v.y0 && y < v.y1);
    const own = syms.filter((h) => (h.cls === 'black' || h.cls === 'xhead') && Math.min(Math.abs(h.x0 - v.x), Math.abs(h.x1 - v.x)) < SP * 0.45 && h.ry > v.y0 - SP && h.ry < v.y1 + SP).map((h) => h.ry);
    if (!over.length || !own.length) continue;
    const [first, last] = [Math.min(...over), Math.max(...over)];
    if (Math.max(...own) < first && v.y1 - last > SP * 0.6 && v.y1 - last < SP * 4) v.y1 = last + SP * 0.25;
    if (Math.min(...own) > last && first - v.y0 > SP * 0.6 && first - v.y0 < SP * 4) v.y0 = first - SP * 0.25;
  }
  // The end of a beam is black, slanted and about the size of a notehead.
  const onBeam = new Set(syms.filter((h) => (h.cls === 'black' || h.cls === 'half') && beamed.some((b) => {
    if (h.rx < b.x0 - SP * 0.2 || h.rx > b.x1 + SP * 0.2 || b.x1 - b.x0 < SP) return false;
    return Math.abs(b.y0 + ((h.rx - b.x0) / (b.x1 - b.x0)) * (b.y1 - b.y0) - h.ry) < SP * 0.4;
  })));
  syms = syms.filter((h) => !onBeam.has(h));
  // Where heads are stacked, the gaps between them make shapes of their own.
  const heads = syms.filter((h) => (h.cls === 'black' || h.cls === 'half' || h.cls === 'whole') && h.conf > 0.6);
  syms = syms.filter((a) => !/^(rest[4-9]|rest\d\d|sharp|flat|natural|dsharp)/.test(a.cls) || !heads.some((h) => Math.abs(h.rx - (a.x0 + a.x1) / 2) < SP * 0.45 && Math.abs(h.ry - (a.y0 + a.y1) / 2) < SP * 1.3 && h.conf > a.conf - 0.15));
  // The hyphen in a sung word is as wide as a rest, but not as tall: a rest has ink all the way down.
  const at = reader(ink);
  syms = syms.filter((a) => {
    if (!/^rest(4|8|16|32|64)$/.test(a.cls)) return true;
    const [top, foot] = [Math.ceil(a.y0 + SP * 0.15), Math.floor(a.y1 - SP * 0.15)];
    let rows = 0;
    for (let y = top; y <= foot; y++) {
      for (let x = a.x0 - SP * 0.15; x <= a.x1 + SP * 0.15; x++)
        if (at(x, y) > 0.3) {
          rows++;
          break;
        }
    }
    return rows > (foot - top + 1) * 0.6;
  });
  // One shape read as two things: the likelier stands.
  const solo = syms.filter((a) => /^(rest|sharp|flat|natural|dsharp|dflat|xhead)/.test(a.cls));
  const lost = new Set(solo.filter((a) => solo.some((b) => b !== a && b.cls !== a.cls && b.conf > a.conf && Math.abs((a.x0 + a.x1 - b.x0 - b.x1) / 2) < SP * 0.45 && Math.abs((a.y0 + a.y1 - b.y0 - b.y1) / 2) < SP * 0.7)));
  syms = syms.filter((a) => !lost.has(a));
  vlines.push(...uprightRules(ink, staves, vlines, syms));
  return {
    width: ink.w, height: ink.h, staves, syms, vlines, hlines: ledgers(ink, staves, syms),
    beams: beamed, curves: arcs(maps), slants: arms(ink, staves, syms), words: [], exact: false,
  };
}
