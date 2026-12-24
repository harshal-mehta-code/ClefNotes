/** From the shapes a PDF draws to the symbols on a page of music. */
import { areaOf, coverage, median, type Poly } from './geom';
import { classify, GRID, type Match } from './classify';
import type { Scene, Shape } from './scene';
import type { Beam, Curve, HLine, PageSymbols, StaffLines, Sym, VLine, Word } from './symbols';
import { isHead } from './symbols';

/** The vertical extent of a filled shape at one x, and how much of it is ink. */
function section(polys: Poly[], x: number): { y0: number; y1: number; n: number } | null {
  const ys: number[] = [];
  for (const p of polys)
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length;
      const xa = p[i];
      const xb = p[j];
      if (xa === xb || x < Math.min(xa, xb) || x >= Math.max(xa, xb)) continue;
      ys.push(p[i + 1] + ((x - xa) / (xb - xa)) * (p[j + 1] - p[i + 1]));
    }
  if (ys.length < 2) return null;
  return { y0: Math.min(...ys), y1: Math.max(...ys), n: ys.length };
}

/** A straight bar of even thickness, at any slope: a beam, or a rest that happens to look like one. */
function asBeam(s: Shape): Beam | null {
  const w = s.x1 - s.x0;
  if (w < 3) return null;
  const at = [0.08, 0.3, 0.5, 0.7, 0.92].map((f) => section(s.polys, s.x0 + w * f));
  if (at.some((a) => !a)) return null;
  const t = at.map((a) => a!.y1 - a!.y0);
  const m = median(t);
  if (m <= 0 || t.some((v) => Math.abs(v - m) > m * 0.22)) return null;
  const c = at.map((a) => (a!.y0 + a!.y1) / 2);
  const slope = (c[4] - c[0]) / (w * 0.84);
  if (Math.abs(slope) > 1.2 || Math.abs(c[2] - (c[0] + c[4]) / 2) > m * 0.2) return null;
  return { x0: s.x0, x1: s.x1, y0: c[0] - slope * w * 0.08, y1: c[4] + slope * w * 0.08, t: m };
}

/** A thin arc: thick in the middle, pointed at the ends, and long. */
function asCurve(s: Shape, sp: number): Curve | null {
  const w = s.x1 - s.x0;
  const h = s.y1 - s.y0;
  if (w < sp * 0.7 || h > Math.max(sp * 9, w * 0.9)) return null;
  if (s.kind === 'stroke') {
    // Drawn as a line along the arc, or as its two edges.
    const p = s.polys.flat();
    let l = 0;
    let r = 0;
    for (let i = 0; i < p.length; i += 2) {
      if (p[i] < p[l]) l = i;
      if (p[i] > p[r]) r = i;
    }
    const mid = section(s.polys, (s.x0 + s.x1) / 2) ?? nearMid(p, (s.x0 + s.x1) / 2);
    if (!mid) return null;
    return { x0: p[l], y0: p[l + 1], x1: p[r], y1: p[r + 1], bow: (mid.y0 + mid.y1) / 2 - (p[l + 1] + p[r + 1]) / 2 };
  }
  const a = section(s.polys, s.x0 + w * 0.02) ?? section(s.polys, s.x0 + w * 0.05);
  const b = section(s.polys, s.x0 + w * 0.98) ?? section(s.polys, s.x0 + w * 0.95);
  const m = section(s.polys, s.x0 + w * 0.5);
  if (!a || !b || !m || m.y1 - m.y0 > sp * 0.62) return null;
  if (areaOf(s.polys) > w * sp * 0.5) return null;
  const y0 = (a.y0 + a.y1) / 2;
  const y1 = (b.y0 + b.y1) / 2;
  const bow = (m.y0 + m.y1) / 2 - (y0 + y1) / 2;
  if (Math.abs(bow) < sp * 0.08) return null;
  return { x0: s.x0, y0, x1: s.x1, y1, bow };
}
const nearMid = (p: number[], x: number) => {
  let best = 0;
  for (let i = 0; i < p.length; i += 2) if (Math.abs(p[i] - x) < Math.abs(p[best] - x)) best = i;
  return { y0: p[best + 1], y1: p[best + 1] };
};

const closed = (p: Poly) => Math.hypot(p[0] - p[p.length - 2], p[1] - p[p.length - 1]) < 1.5;

/** Straight pieces, sorted into level and upright ones. */
type Slant = PageSymbols['slants'][0];
function straightLines(shapes: Shape[]): { h: HLine[]; v: VLine[]; rest: Shape[]; slants: Slant[] } {
  const h: HLine[] = [];
  const v: VLine[] = [];
  const slants: Slant[] = [];
  const rest: Shape[] = [];
  for (const s of shapes) {
    const w = s.x1 - s.x0;
    const ht = s.y1 - s.y0;
    if (s.kind === 'stroke' && !s.curved) {
      // The outline of a sliver — some engravers fill a stem and then trace round it — is one line.
      if (s.polys.length === 1 && s.polys[0].length >= 8 && Math.min(w, ht) < 5 && Math.max(w, ht) > Math.min(w, ht) * 2.5 && closed(s.polys[0])) {
        const lw = Math.min(w, ht) + s.lw!;
        if (ht > w) v.push({ x: (s.x0 + s.x1) / 2, y0: s.y0, y1: s.y1, w: lw });
        else h.push({ y: (s.y0 + s.y1) / 2, x0: s.x0, x1: s.x1, w: lw });
        continue;
      }
      let fat = false;
      const parts: Array<[number, number, number, number]> = [];
      for (const p of s.polys)
        for (let i = 0; i + 3 < p.length; i += 2) {
          const seg: [number, number, number, number] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
          if (Math.hypot(seg[2] - seg[0], seg[3] - seg[1]) < 0.05) continue;
          if (Math.abs(seg[3] - seg[1]) > 0.6 && Math.abs(seg[2] - seg[0]) > 0.6 && s.lw! > 3) fat = true;
          parts.push(seg);
        }
      if (!fat) {
        for (const [xa, ya, xb, yb] of parts) {
          const dx = Math.abs(xb - xa);
          const dy = Math.abs(yb - ya);
          const lw = s.lw!;
          if (dx > 0.6 && dy > 0.6 && dx > dy * 0.04 && dy > dx * 0.004 && Math.min(dx, dy) > 1) {
            if (dy < dx) slants.push(xa < xb ? { x0: xa, y0: ya, x1: xb, y1: yb } : { x0: xb, y0: yb, x1: xa, y1: ya });
            continue;
          }
          // A short fat dash is an upright line drawn sideways, and the other way round.
          if (dx >= dy ? dx >= lw : dy < lw)
            h.push({ y: (ya + yb) / 2, x0: Math.min(xa, xb), x1: Math.max(xa, xb), w: lw });
          else if (dy >= dx) v.push({ x: (xa + xb) / 2, y0: Math.min(ya, yb), y1: Math.max(ya, yb), w: lw });
        }
        // Thick level strokes may be beams or rests; let those tests see them too.
        if (parts.length === 1 && s.lw! > 3) rest.push(s);
        continue;
      }
      rest.push(s);
    } else if (s.kind === 'fill' && s.polys.length > 1 && !s.curved && s.polys.every((p) => p.length <= 12)) {
      // Several separate bars filled in one go.
      const parts = s.polys.map((p) => {
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < p.length; i += 2) {
          x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]);
          y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]);
        }
        return { ...s, polys: [p], x0, x1, y0, y1 } as Shape;
      });
      const sub = straightLines(parts);
      h.push(...sub.h); v.push(...sub.v); rest.push(...sub.rest); slants.push(...sub.slants);
    } else if (s.kind === 'fill' && w > ht * 6 && ht < 12 && areaOf(s.polys) > w * ht * 0.8) {
      h.push({ y: (s.y0 + s.y1) / 2, x0: s.x0, x1: s.x1, w: ht });
      // A level beam is the same shape, only thicker; which it is waits until the staves are known.
      if (ht > 1.8) rest.push(s);
    }
    else if (s.kind === 'fill' && ht > w * 2.2 && w < 14 && areaOf(s.polys) > w * ht * 0.8)
      v.push({ x: (s.x0 + s.x1) / 2, y0: s.y0, y1: s.y1, w });
    else rest.push(s);
  }
  return { h, v, rest, slants };
}

/** Join pieces of one line: engravers draw staff lines a bar at a time. */
function joinLevel(h: HLine[], gap: number): HLine[] {
  const s = [...h].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const out: HLine[] = [];
  for (let i = 0; i < s.length;) {
    let j = i + 1;
    while (j < s.length && s[j].y - s[j - 1].y < 0.7 && s[j].y - s[i].y < 1.4) j++;
    const row = s.slice(i, j).sort((a, b) => a.x0 - b.x0);
    i = j;
    let cur = { ...row[0] };
    for (const r of row.slice(1)) {
      if (r.x0 <= cur.x1 + gap) {
        cur.x1 = Math.max(cur.x1, r.x1);
        cur.w = Math.max(cur.w, r.w);
      } else {
        out.push(cur);
        cur = { ...r };
      }
    }
    out.push(cur);
  }
  return out;
}
function joinUpright(v: VLine[]): VLine[] {
  const s = [...v].sort((a, b) => a.x - b.x || a.y0 - b.y0);
  const out: VLine[] = [];
  for (const l of s) {
    const m = out.slice(-40).find((o) => Math.abs(o.x - l.x) < 0.8 && l.y0 <= o.y1 + 1 && l.y1 >= o.y0 - 1);
    if (m) {
      m.y0 = Math.min(m.y0, l.y0);
      m.y1 = Math.max(m.y1, l.y1);
      m.w = Math.max(m.w, l.w);
    } else out.push({ ...l });
  }
  return out;
}

export function staffFromLines(lines: HLine[], pageWidth: number): StaffLines[] {
  const long = lines.filter((l) => l.x1 - l.x0 > pageWidth * 0.045).sort((a, b) => a.y - b.y);
  const used = new Set<HLine>();
  const staves: StaffLines[] = [];
  for (let i = 0; i < long.length; i++) {
    const a = long[i];
    if (used.has(a)) continue;
    const alike = (l: HLine, d: number) =>
      !used.has(l) && Math.abs(l.x0 - a.x0) < d * 1.2 && Math.abs(l.x1 - a.x1) < d * 1.2;
    for (let j = i + 1; j < long.length; j++) {
      const d = long[j].y - a.y;
      if (d > 60) break;
      if (d < 3 || !alike(long[j], d)) continue;
      const set = [a, long[j]];
      for (let k = 2; k < 5; k++) {
        const hit = long.find((l) => Math.abs(l.y - (a.y + d * k)) < Math.max(0.8, d * 0.1) && alike(l, d));
        if (!hit) break;
        set.push(hit);
      }
      if (set.length < 5) continue;
      set.forEach((l) => used.add(l));
      staves.push({
        lines: set.map((l) => l.y), sp: (set[4].y - a.y) / 4,
        x0: Math.min(...set.map((l) => l.x0)), x1: Math.max(...set.map((l) => l.x1)),
      });
      break;
    }
  }
  // A staff interrupted for a bar nobody needs carries on at the same height further along.
  const out: StaffLines[] = [];
  for (const s of staves.sort((p, q) => p.x0 - q.x0)) {
    const same = out.find((o) => Math.abs(o.lines[0] - s.lines[0]) < s.sp * 0.3 && Math.abs(o.lines[4] - s.lines[4]) < s.sp * 0.3 && s.x0 > o.x1 - 1);
    if (same) same.x1 = s.x1;
    else out.push(s);
  }
  return out.sort((p, q) => p.lines[0] - q.lines[0] || p.x0 - q.x0);
}

/** The staff a height is closest to, and how far outside it that is, in its own spaces. */
export function nearest(staves: StaffLines[], x: number, y: number): { s: StaffLines; off: number } | null {
  let best: { s: StaffLines; off: number } | null = null;
  for (const s of staves) {
    if (x < s.x0 - s.sp * 3 || x > s.x1 + s.sp * 3) continue;
    const off = (y < s.lines[0] ? s.lines[0] - y : y > s.lines[4] ? y - s.lines[4] : 0) / s.sp;
    if (!best || off < best.off) best = { s, off };
  }
  return best;
}

/** Letters of one style on one line, gathered into words. */
function wordsFrom(glyphs: Shape[]): Word[] {
  const g = glyphs.filter((s) => s.text && s.text.trim()).sort((a, b) => a.x0 - b.x0);
  const out: Array<Word & { base: number; em: number }> = [];
  for (const s of g) {
    const em = s.em ?? s.y1 - s.y0;
    // The bottom of the ink stands in for the baseline; descenders are allowed to hang.
    const w = out.find(
      (o) => Math.abs(o.em - em) < em * 0.12 && s.x0 - o.x1 < em * 0.22 && s.x0 - o.x1 > -em * 0.3 && s.y0 < o.y1 + em * 0.1 && s.y1 > o.y0 - em * 0.1,
    );
    if (w) {
      w.text += s.text;
      w.x1 = Math.max(w.x1, s.x1);
      w.y0 = Math.min(w.y0, s.y0);
      w.y1 = Math.max(w.y1, s.y1);
    } else out.push({ x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, text: s.text!, size: em, base: s.y1, em });
  }
  return out.map(({ x0, y0, x1, y1, text, size }) => ({ x0, y0, x1, y1, text, size }));
}

const MUSIC_PROOF = /^(clef|black|half|rest4|rest8)/;

export function readSymbols(scene: Scene): PageSymbols {
  const { width, height } = scene;
  const marks = scene.shapes.filter((s) => s.x1 > 0 && s.x0 < width && s.y1 > 0 && s.y0 < height);
  const { h, v, rest, slants } = straightLines(marks.filter((s) => s.kind !== 'glyph'));
  const level = joinLevel(h, 6);
  const staves = staffFromLines(level, width);
  const page: PageSymbols = {
    width, height, staves, syms: [], vlines: [], hlines: [], beams: [], curves: [], slants, words: [], exact: true,
  };
  if (!staves.length) return page;
  const sp = median(staves.map((s) => s.sp));
  page.vlines = joinUpright(v);
  page.hlines = level.filter((l) => l.w < sp * 0.3);

  // One measurement per distinct glyph, not per instance: a page has a few dozen of one, hundreds of the other.
  const cache = new Map<string, Match[]>();
  const name = (s: Shape): Match[] => {
    const at = nearest(staves, (s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2);
    const u = at?.s.sp ?? sp;
    const w = (s.x1 - s.x0) / u;
    const ht = (s.y1 - s.y0) / u;
    if (w > 6 || ht > 11 || ht < 0.12 || w < 0.12) return [];
    const key = s.key ? `${s.key}|${w.toFixed(1)}|${ht.toFixed(1)}` : '';
    let m = key ? cache.get(key) : undefined;
    if (!m) {
      m = classify(w, ht, coverage(s.polys, s, GRID, s.evenOdd));
      if (key) cache.set(key, m);
    }
    return m;
  };

  const add = (s: Shape, m: Match) => {
    page.syms.push({
      cls: m.cls, x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1,
      rx: isHead(m.cls) || m.cls === 'dot' ? (s.x0 + s.x1) / 2 : s.x0 + (s.x1 - s.x0) * m.ox,
      ry: m.cls === 'dot' ? (s.y0 + s.y1) / 2 : s.y0 + (s.y1 - s.y0) * m.oy,
      scale: m.scale, conf: Math.max(0, 1 - m.cost),
    });
  };

  // Which fonts are music. A font earns it by containing something only a music font has, standing
  // where music stands; everything in the other fonts is words, whatever its letters look like.
  const glyphs = marks.filter((s) => s.kind === 'glyph');
  const proof = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const s of glyphs) {
    seen.set(s.font!, (seen.get(s.font!) ?? 0) + 1);
    const at = nearest(staves, (s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2);
    if (!at || at.off > 1) continue;
    const m = name(s)[0];
    if (m && m.cost < 0.4 && MUSIC_PROOF.test(m.cls)) proof.set(s.font!, (proof.get(s.font!) ?? 0) + 1);
  }
  const music = new Set([...seen].filter(([f, n]) => (proof.get(f) ?? 0) >= Math.max(1, n * 0.06)).map(([f]) => f));

  for (const s of glyphs)
    if (music.has(s.font!)) {
      const m = name(s)[0];
      if (m && m.cost < 0.75) add(s, m);
    }
  page.words = wordsFrom(glyphs.filter((s) => !music.has(s.font!)));

  for (const s of rest) {
    const w = s.x1 - s.x0;
    const at = nearest(staves, (s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2);
    const u = at?.s.sp ?? sp;
    if (s.kind === 'stroke' && !s.curved && s.polys.length === 1 && s.polys[0].length === 4) {
      const [xa, ya, xb, yb] = s.polys[0];
      if (s.lw! > u * 0.25 && s.lw! < u * 0.9 && Math.abs(xb - xa) > u * 0.6) {
        const f = xa < xb;
        page.beams.push({ x0: f ? xa : xb, y0: f ? ya : yb, x1: f ? xb : xa, y1: f ? yb : ya, t: s.lw! });
        continue;
      }
    }
    if (s.kind === 'fill') {
      let b = asBeam(s);
      if (b && b.t > u * 0.95) b = null;
      if (b && b.t > u * 0.25 && w > u * 0.55) page.beams.push(b);
      let m: Match | undefined = name(s)[0];
      // A slanted bar is a beam and nothing else; a level one might be a rest.
      if (b && m && !/^(rest|tenuto)/.test(m.cls)) m = undefined;
      const arc = s.curved && (!m || m.cost > 0.25) ? asCurve(s, u) : null;
      if (arc) {
        page.curves.push(arc);
        continue;
      }
      if (m && m.cost < (s.curved ? 0.6 : 0.45)) {
        add(s, m);
        continue;
      }
      if (b) continue;
      // A flattened page can fill many separate marks with one path.
      if (s.polys.length > 1 && w > u * 3 && !asCurve(s, u)) {
        for (const part of islands(s)) {
          const pm = name(part)[0];
          const pb = asBeam(part);
          if (pm && pm.cost < 0.6) add(part, pm);
          else if (pb && pb.t > u * 0.2 && pb.t < u * 0.95) page.beams.push(pb);
          else {
            const pc = part.curved ? asCurve(part, u) : null;
            if (pc) page.curves.push(pc);
          }
        }
        continue;
      }
    }
    if (s.curved) {
      const c = asCurve(s, u);
      if (c) page.curves.push(c);
    }
  }
  page.beams = dedupeBeams(page.beams);
  page.syms = dedupeSyms(page.syms);
  return page;
}

/** Split one fill into its separate marks, keeping holes with the outline around them. */
function islands(s: Shape): Shape[] {
  const boxes = s.polys.map((p) => {
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, polys: [p] };
    for (let i = 0; i < p.length; i += 2) {
      b.x0 = Math.min(b.x0, p[i]); b.x1 = Math.max(b.x1, p[i]);
      b.y0 = Math.min(b.y0, p[i + 1]); b.y1 = Math.max(b.y1, p[i + 1]);
    }
    return b;
  });
  boxes.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
  const out: typeof boxes = [];
  for (const b of boxes) {
    const host = out.find((o) => b.x0 >= o.x0 && b.x1 <= o.x1 && b.y0 >= o.y0 && b.y1 <= o.y1);
    if (host) host.polys.push(...b.polys);
    else out.push(b);
  }
  return out.map((b) => ({ ...s, ...b }));
}

function dedupeBeams(b: Beam[]): Beam[] {
  const out: Beam[] = [];
  for (const x of b)
    if (!out.some((o) => Math.abs(o.x0 - x.x0) < 1.5 && Math.abs(o.x1 - x.x1) < 1.5 && Math.abs(o.y0 - x.y0) < x.t * 0.5 && Math.abs(o.y1 - x.y1) < x.t * 0.5))
      out.push(x);
  return out;
}
/** Engravers overprint: the same glyph twice in one place is one mark. */
function dedupeSyms(s: Sym[]): Sym[] {
  const out: Sym[] = [];
  const at = new Map<string, Sym>();
  for (const x of s) {
    const k = `${x.cls}|${Math.round(x.x0 / 2)}|${Math.round(x.y0 / 2)}`;
    if (at.has(k)) continue;
    at.set(k, x);
    out.push(x);
  }
  return out;
}
