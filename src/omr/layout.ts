/**
 * From named marks to written music, a page at a time: which staves play together, where the bars
 * are, which heads share a stem, how many beams cross it, and what belongs to which note.
 */
import { median } from './geom';
import type { Acc, Clef, Ev, Facts, Head, Measure, StaffInMeasure, SystemBox, Tie } from './model';
import { isHead, type Curve, type PageSymbols, type StaffLines, type Sym, type VLine } from './symbols';

const ACC: Record<string, Acc> = { sharp: 1, flat: -1, natural: 0, dsharp: 2, dflat: -2 };
const SHARPS = [3, 0, 4, 1, 5, 2, 6];
const FLATS = [6, 2, 5, 1, 4, 0, 3];

interface Stem extends VLine {
  heads: Sym[];
  /** The end away from the noteheads. */
  tip: number;
  dir: 1 | -1;
  group: number;
  flags: number;
  small: boolean;
}

interface KeyRead {
  key: number;
  used: Sym[];
}

const stepOf = (s: StaffLines, y: number) => (s.lines[4] - y) / (s.sp / 2);
export const letterOf = (clef: Clef, step: number) => (((clef.base + step) % 7) + 7) % 7;

function clefFrom(sym: Sym, s: StaffLines, p: PageSymbols): Clef | null {
  let line = Math.round(stepOf(s, sym.ry) / 2) * 2;
  // Nobody has printed a treble or a bass clef on any but its own line for a very long time.
  if (!p.exact && sym.cls[4] === 'G') line = 2;
  if (!p.exact && sym.cls[4] === 'F') line = 6;
  let oct = sym.cls.endsWith('8b') ? -1 : sym.cls.endsWith('8a') ? 1 : 0;
  const numbered = p.words.some((w) => /^\d+$/.test(w.text) && w.text !== '8' && w.x1 < s.x0 + s.sp * 4 && p.staves.some((q) => w.y1 < q.lines[0] && w.y1 > q.lines[0] - q.sp * 4));
  const near = (x0: number, x1: number, y0: number, y1: number) => {
    if (x1 < sym.x0 - s.sp * 0.3 || x0 > sym.x1 + s.sp * 0.3) return;
    if (Math.abs((x0 + x1) / 2 - (sym.x0 + sym.x1) / 2) > s.sp * 0.75 || y1 - y0 > s.sp * 1.6) return;
    if (y0 > sym.y1 - s.sp * 1.2 && y0 < sym.y1 + s.sp * 0.7) oct = -1;
    // Bar 8 is numbered in the same place an octave sign goes.
    else if (y1 < sym.y0 + s.sp * 1.2 && y1 > sym.y0 - s.sp * 0.5 && !numbered) oct = 1;
  };
  if (!oct) {
    for (const w of p.words) if (/^\(?8\)?$/.test(w.text)) near(w.x0, w.x1, w.y0, w.y1);
    for (const d of p.syms) if ((d.cls === 'd8' || d.cls === 't8') && d.conf > (p.exact ? 0.7 : 0.4) && d.y1 - d.y0 < s.sp * 1.9) near(d.x0, d.x1, d.y0, d.y1);
  }
  const kind = sym.cls[4] as Clef['kind'];
  // G4 = 32, F3 = 24, C4 = 28, counted in letters.
  const ref = kind === 'G' ? 32 : kind === 'F' ? 24 : kind === 'C' ? 28 : 30;
  if (kind === 'P') return { base: 30, kind, oct: 0 };
  return { base: ref - line + oct * 7, kind, oct };
}

/** Which staves are read together: those joined by a line at the left, or by barlines. */
function groupStaves(p: PageSymbols): number[][] {
  const n = p.staves.length;
  const joined: boolean[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const a = p.staves[i];
    const b = p.staves[i + 1];
    joined[i] = p.vlines.some(
      (v) => v.y0 < a.lines[4] + a.sp * 0.3 && v.y1 > b.lines[0] - b.sp * 0.3 && v.x > a.x0 - a.sp * 2 && v.x < a.x1 + a.sp &&
        v.y0 <= a.lines[0] + a.sp * 0.6 && v.y1 >= b.lines[4] - b.sp * 0.6,
    );
  }
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (i && joined[i - 1]) out[out.length - 1].push(i);
    else out.push([i]);
  }
  return out;
}

export class PageLayout {
  systems: SystemBox[] = [];
  measures: Measure[] = [];
  events: Ev[] = [];
  ties: Tie[] = [];

  constructor(
    private p: PageSymbols,
    private page: number,
    private firstMeasure: number,
    private firstSystem: number,
  ) {
    const groups = groupStaves(p);
    const owner = this.ownHeads();
    const stems = this.findStems(owner);
    const curves = p.curves;
    groups.forEach((g, i) => this.system(g, i, owner, stems, curves));
  }

  /** Which staff each notehead is written on. */
  private ownHeads(): Map<Sym, number> {
    const { staves, syms, hlines } = this.p;
    const own = new Map<Sym, number>();
    for (const h of syms) {
      if (!isHead(h.cls)) continue;
      let best = -1;
      let cost = Infinity;
      staves.forEach((s, i) => {
        if (h.rx < s.x0 - s.sp || h.rx > s.x1 + s.sp) return;
        const step = stepOf(s, h.ry);
        const out = step < 0 ? -step / 2 : step > 8 ? (step - 8) / 2 : 0;
        if (out > 7) return;
        let c = out + Math.abs(step - Math.round(step)) * 1.5;
        // Off the staff, the ledger lines say whose note it is: every line between must be there.
        if (out > 0.75) {
          const lines: number[] = [];
          const top = Math.round(step);
          if (step > 8) for (let k = 10; k <= top; k += 2) lines.push(k);
          else for (let k = -2; k >= top; k -= 2) lines.push(k);
          const missing = lines.filter((k) => {
            const y = s.lines[4] - (k * s.sp) / 2;
            return !hlines.some((l) => Math.abs(l.y - y) < s.sp * 0.2 && l.x0 < h.rx && l.x1 > h.rx);
          }).length;
          c += missing * 2.5;
          // No ledger line at all where there must be one: a note in the words, as in "♩ = 76".
          if (!this.p.exact && lines.length && missing === lines.length) c += 4;
        }
        if (c < cost) {
          cost = c;
          best = i;
        }
      });
      if (best >= 0 && cost < 7.5) own.set(h, best);
    }
    return own;
  }

  private findStems(owner: Map<Sym, number>): Stem[] {
    const { p } = this;
    const heads = [...owner.keys()].filter((h) => h.cls !== 'whole' && h.cls !== 'breve').sort((a, b) => a.rx - b.rx);
    const stems: Stem[] = [];
    // In a picture a stem fades out before it reaches its note.
    const slack = p.exact ? 0.42 : 0.95;
    for (const v of p.vlines) {
      const near = heads.filter((h) => {
        const sp = p.staves[owner.get(h)!].sp;
        const edge = Math.min(Math.abs(v.x - h.x0), Math.abs(v.x - h.x1));
        return edge < sp * (p.exact ? 0.3 : 0.42) && h.ry > v.y0 - sp * slack && h.ry < v.y1 + sp * slack;
      });
      if (!near.length) continue;
      const s = p.staves[owner.get(near[0])!];
      const small = near.every((h) => h.scale < 0.82);
      if (v.y1 - v.y0 < s.sp * (small ? 0.9 : 1.4) || v.w > s.sp * 0.45) continue;
      const top = Math.min(...near.map((h) => h.ry));
      const bot = Math.max(...near.map((h) => h.ry));
      const up = top - v.y0;
      const down = v.y1 - bot;
      // Two voices a step apart: the up-stem of one runs into the down-stem of the other.
      if (!p.exact && Math.min(up, down) > s.sp * 1.5) {
        const left = near.filter((h) => h.rx < v.x);
        const right = near.filter((h) => h.rx > v.x);
        if (left.length && right.length) {
          stems.push({ ...v, y1: Math.max(...left.map((h) => h.ry)), heads: left, tip: v.y0, dir: 1, group: -1, flags: 0, small });
          stems.push({ ...v, y0: Math.min(...right.map((h) => h.ry)), heads: right, tip: v.y1, dir: -1, group: -1, flags: 0, small });
          continue;
        }
      }
      // A barline brushes past notes; a stem starts at one.
      if (Math.min(up, down) > s.sp * 0.75) continue;
      let dir: 1 | -1 = up > down ? 1 : -1;
      if (Math.abs(up - down) < s.sp * 0.5) dir = near[0].x1 - v.x < v.x - near[0].x0 ? 1 : -1;
      // The first notehead sits on its proper side, and a barline has notes on neither.
      const root = near.find((h) => h.ry === (dir > 0 ? bot : top))!;
      const right = Math.abs(v.x - root.x1) <= Math.abs(v.x - root.x0);
      if (near.length === 1 && right !== dir > 0) {
        // Only acceptable for a displaced note in a chord, which this is not.
        if (this.isBarAt(v, s)) continue;
      }
      stems.push({ ...v, heads: near, tip: dir > 0 ? v.y0 : v.y1, dir, group: -1, flags: 0, small });
    }
    this.settleShared(stems);
    this.beamStems(stems, owner);
    return stems.filter((s) => s.heads.length);
  }

  private isBarAt(v: VLine, s: StaffLines): boolean {
    const e = s.sp * (this.p.exact ? 0.25 : 0.45);
    return Math.abs(v.y0 - s.lines[0]) < e && Math.abs(v.y1 - s.lines[4]) < e;
  }

  /** A head touching two stems belongs to both only when it is a real unison. */
  private settleShared(stems: Stem[]) {
    const by = new Map<Sym, Stem[]>();
    for (const s of stems) for (const h of s.heads) by.set(h, [...(by.get(h) ?? []), s]);
    for (const [h, list] of by) {
      if (list.length < 2) continue;
      // In a picture a stem may have been allowed to reach a little past its end. Not to take another's note.
      const past = (s: Stem) => Math.max(0, s.y0 - h.ry, h.ry - s.y1);
      const least = Math.min(...list.map(past));
      if (!this.p.exact) {
        const over = list.filter((s) => past(s) > least + (h.y1 - h.y0) * 0.28 && s.heads.length > 1);
        for (const s of over) s.heads = s.heads.filter((x) => x !== h);
        for (const s of over) list.splice(list.indexOf(s), 1);
        // Two voices a third apart: their heads touch, and each stem seems to run on into the other's.
        const u = list.find((s) => s.dir > 0);
        const d = list.find((s) => s.dir < 0);
        if (u && d && (u.heads.length > 1 || d.heads.length > 1)) {
          const loser = u.heads.length === 1 ? d : d.heads.length === 1 ? u : Math.abs(h.ry - u.tip) < Math.abs(h.ry - d.tip) ? d : u;
          loser.heads = loser.heads.filter((x) => x !== h);
          list.splice(list.indexOf(loser), 1);
        }
        if (list.length < 2) continue;
      }
      const proper = list.filter((s) => (s.dir > 0 ? Math.abs(s.x - h.x1) < Math.abs(s.x - h.x0) : Math.abs(s.x - h.x0) < Math.abs(s.x - h.x1)));
      const keep = proper.length ? proper : [list.reduce((a, b) => (a.heads.length <= b.heads.length ? a : b))];
      for (const s of list) if (!keep.includes(s)) s.heads = s.heads.filter((x) => x !== h);
    }
  }

  private beamStems(stems: Stem[], owner: Map<Sym, number>) {
    const { p } = this;
    const parent: number[] = p.beams.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const touching: Array<Array<{ b: number; y: number }>> = stems.map(() => []);
    // A beam begins or ends at a stem. A thick rule across the page does neither.
    const real = p.beams.map((b) => stems.some((s) => {
      const near = b.t * 0.9;
      const at = Math.abs(s.x - b.x0) < near ? b.y0 : Math.abs(s.x - b.x1) < near ? b.y1 : null;
      return at !== null && at > s.y0 - b.t * 1.5 && at < s.y1 + b.t * 1.5;
    }));
    stems.forEach((s, si) => {
      if (!s.heads.length) return;
      const sp = p.staves[owner.get(s.heads[0])!].sp * (s.small ? 0.7 : 1);
      const end = s.dir > 0 ? Math.min(...s.heads.map((h) => h.ry)) : Math.max(...s.heads.map((h) => h.ry));
      p.beams.forEach((b, bi) => {
        if (!real[bi] || s.x < b.x0 - sp * 0.25 || s.x > b.x1 + sp * 0.25) return;
        const y = b.y0 + ((s.x - b.x0) / Math.max(1e-6, b.x1 - b.x0)) * (b.y1 - b.y0);
        const lo = s.dir > 0 ? s.tip - sp * 0.5 : end + sp * 0.3;
        const hi = s.dir > 0 ? end - sp * 0.3 : s.tip + sp * 0.5;
        if (y >= lo && y <= hi) touching[si].push({ b: bi, y });
      });
      // Beams stack in from the tip without a break.
      touching[si].sort((a, b) => Math.abs(a.y - s.tip) - Math.abs(b.y - s.tip));
      const kept: typeof touching[0] = [];
      let last = s.tip;
      const levels: number[] = [];
      for (const t of touching[si]) {
        if (Math.abs(t.y - last) > sp * (levels.length ? 1.25 : 1.0)) break;
        if (!levels.some((l) => Math.abs(l - t.y) < sp * 0.35)) levels.push(t.y);
        kept.push(t);
        last = t.y;
      }
      touching[si] = kept;
      s.flags = levels.length;
      for (let i = 1; i < kept.length; i++) parent[find(kept[i].b)] = find(kept[0].b);
    });
    stems.forEach((s, si) => {
      if (touching[si].length) s.group = find(touching[si][0].b);
    });
    // A beam with one stem on it is not a beam.
    const count = new Map<number, number>();
    for (const s of stems) if (s.group >= 0) count.set(s.group, (count.get(s.group) ?? 0) + 1);
    for (const s of stems)
      if (s.group >= 0 && count.get(s.group)! < 2) {
        s.group = -1;
        s.flags = 0;
      }
    for (const f of p.syms) {
      const m = /^flag(\d+)([ud])$/.exec(f.cls);
      if (!m) continue;
      const n = Math.log2(Number(m[1]) / 4);
      const y = m[2] === 'u' ? f.y0 : f.y1;
      let best: Stem | null = null;
      let bd = Infinity;
      for (const s of stems) {
        const sp = s.heads.length ? p.staves[owner.get(s.heads[0])!].sp : 10;
        if (Math.abs(s.x - f.x0) > sp * 0.45 || s.dir !== (m[2] === 'u' ? 1 : -1) || s.group >= 0) continue;
        const d = Math.abs(y - s.tip);
        if (d < sp * 2.2 && d < bd) {
          bd = d;
          best = s;
        }
      }
      // Older fonts stack single flags to make a double.
      if (best) best.flags += n;
    }
  }

  // --- one system ------------------------------------------------------------------------------

  private system(group: number[], index: number, owner: Map<Sym, number>, stems: Stem[], curves: Curve[]) {
    const { p, page } = this;
    const st = group.map((i) => p.staves[i]);
    const sp = median(st.map((s) => s.sp));
    const x0 = Math.min(...st.map((s) => s.x0));
    const x1 = Math.max(...st.map((s) => s.x1));
    const sysNo = this.firstSystem + index;
    this.systems.push({ page, x0, x1, staves: st.map((s) => ({ ...s })), labels: st.map((s) => this.label(s)), between: st.slice(1).map((s, i) => this.labelBetween(st[i], s)), lineOf: [] });

    const bars = this.findBars(st, stems, sp);
    const cut: Array<{ x: number; right: number; strong: boolean; endRep: boolean; startRep: boolean }> = [];
    for (const b of bars) {
      if (b.x1 < x0 + sp * 1.2 && !b.startRep) continue;
      cut.push({ x: b.x0, right: b.x1, strong: b.strong, endRep: b.endRep, startRep: b.startRep });
    }
    const spans: Array<{ a: number; b: number; end?: (typeof cut)[0]; begin?: (typeof cut)[0] }> = [];
    let from = x0;
    let begin: (typeof cut)[0] | undefined;
    for (const c of cut) {
      // A repeat sign right after the clef opens the first bar rather than closing one.
      const inside = this.anyMusic(group, owner, from, c.x);
      // The upright of a 4, over and over down the page, makes a fair barline too. No bar is only a signature.
      if (!inside && !p.exact && !c.startRep && !spans.length && c.x - x0 < sp * 14) continue;
      if (!inside && c.startRep && !spans.length) {
        begin = c;
        from = c.right;
        continue;
      }
      spans.push({ a: from, b: c.x, end: c, begin });
      begin = c;
      from = c.right;
    }
    if (x1 - from > sp * 2 && this.anyMusic(group, owner, from, x1 + sp)) spans.push({ a: from, b: x1, begin });

    const base = this.firstMeasure + this.measures.length;
    for (const s of spans)
      this.measures.push({
        page, system: sysNo, x0: s.a, x1: s.b, staves: group.map(() => ({ clefs: [] })),
        startRepeat: !!s.begin?.startRep, endRepeat: !!s.end?.endRep, strong: !!s.end?.strong,
      });
    const measureAt = (x: number): number => {
      for (let i = 0; i < spans.length; i++) if (x < spans[i].b + sp * 0.2 || i === spans.length - 1) return i;
      return -1;
    };
    if (!spans.length) return;

    const evs: Ev[] = [];
    const symEv = new Map<Sym, Ev[]>();
    const keys = this.keySignatures(group, spans, owner);
    group.forEach((si, pos) => {
      this.staff(si, pos, spans, base, measureAt, owner, stems, evs, symEv, keys.map((k) => k[pos]));
    });
    this.tuplets(group, evs, sp);
    this.voltas(st, base, spans, sp);
    this.multiRests(st, base, spans, sp, evs);
    this.arcs(group, curves, owner, symEv, base, measureAt, x0, x1);
    this.events.push(...evs);
  }

  private label(s: StaffLines): string {
    return this.p.words
      .filter((w) => w.x1 < s.x0 && (w.y0 + w.y1) / 2 > s.lines[0] - s.sp * 1.5 && (w.y0 + w.y1) / 2 < s.lines[4] + s.sp * 1.5)
      .sort((a, b) => (Math.abs(a.y0 - b.y0) > s.sp * 0.8 ? a.y0 - b.y0 : a.x0 - b.x0))
      .map((w) => w.text)
      .join(' ')
      .trim();
  }

  private labelBetween(a: StaffLines, b: StaffLines): string {
    return this.p.words
      .filter((w) => w.x1 < Math.min(a.x0, b.x0) && (w.y0 + w.y1) / 2 >= a.lines[4] + a.sp * 1.5 && (w.y0 + w.y1) / 2 <= b.lines[0] - b.sp * 1.5)
      .sort((p, q) => p.x0 - q.x0)
      .map((w) => w.text)
      .join(' ')
      .trim();
  }

  private anyMusic(group: number[], owner: Map<Sym, number>, a: number, b: number): boolean {
    for (const [h, s] of owner) if (group.includes(s) && h.rx > a && h.rx < b) return true;
    return this.p.syms.some((r) => r.cls.startsWith('rest') && r.rx > a && r.rx < b && group.some((g) => {
      const s = this.p.staves[g];
      return r.y0 > s.lines[0] - s.sp * 2 && r.y1 < s.lines[4] + s.sp * 2;
    }));
  }

  private findBars(st: StaffLines[], stems: Stem[], sp: number) {
    const { p } = this;
    const stemSet = new Set(stems.filter((s) => s.heads.length).map((s) => `${s.x}|${s.y0}|${s.y1}`));
    const found: Array<{ x: number; w: number; staff: number; stem: boolean }> = [];
    st.forEach((s, i) => {
      for (const v of p.vlines) {
        if (v.x < s.x0 - sp * 0.6 || v.x > s.x1 + sp * 0.6) continue;
        if (v.y0 > s.lines[0] + s.sp * (p.exact ? 0.3 : 0.5) || v.y1 < s.lines[4] - s.sp * (p.exact ? 0.3 : 0.5)) continue;
        // It ends on a staff line — its own staff's, or another's it runs on to.
        const onEdge = (y: number, k: 0 | 4) => p.staves.some((q) => Math.abs(y - q.lines[k]) < q.sp * (p.exact ? 0.45 : 0.7));
        const [top, foot] = [onEdge(v.y0, 0), onEdge(v.y1, 4)];
        // Between staves a barline may be interrupted to let words through, but only between them.
        const loose = (top && i + 1 < st.length && v.y1 < st[i + 1].lines[0] && v.y1 > s.lines[4] + sp * 0.5) || (foot && i > 0 && v.y0 > st[i - 1].lines[4] && v.y0 < s.lines[0] - sp * 0.5);
        if (!(top && foot) && !(loose && !stemSet.has(`${v.x}|${v.y0}|${v.y1}`))) continue;
        if (stemSet.has(`${v.x}|${v.y0}|${v.y1}`) && !this.isBarAt(v, s)) continue;
        found.push({ x: v.x, w: v.w, staff: i, stem: stemSet.has(`${v.x}|${v.y0}|${v.y1}`) });
      }
    });
    found.sort((a, b) => a.x - b.x);
    const groups: Array<typeof found> = [];
    for (const f of found) {
      const g = groups[groups.length - 1];
      if (g && f.x - g[g.length - 1].x < sp * 1.3) g.push(f);
      else groups.push([f]);
    }
    // The first note after a barline can have a stem exactly as tall as the staff. It is not part of the bar.
    for (const g of groups) if (g.some((f) => !f.stem)) g.splice(0, g.length, ...g.filter((f) => !f.stem));
    const need = Math.max(1, Math.ceil(st.length * 0.6));
    const dots = p.syms.filter((d) => d.cls === 'dot');
    return groups
      .filter((g) => new Set(g.map((f) => f.staff)).size >= need && (p.exact || g.some((f) => !f.stem)))
      .map((g) => {
        const x0 = Math.min(...g.map((f) => f.x - f.w / 2));
        const x1 = Math.max(...g.map((f) => f.x + f.w / 2));
        const distinct = new Set(g.map((f) => Math.round(f.x / (sp * 0.2)))).size;
        const thick = g.some((f) => f.w > sp * 0.32);
        const pair = (from: number, to: number) =>
          st.filter((s) => {
            const at = (step: number) => dots.some((d) => d.rx > from && d.rx < to && Math.abs(stepOf(s, d.ry) - step) < 0.4);
            return at(3) && at(5);
          }).length >= need;
        const endRep = pair(x0 - sp * 1.6, x0 + sp * 0.1);
        const startRep = pair(x1 - sp * 0.1, x1 + sp * 1.6);
        return { x0, x1, strong: thick || distinct > 1, endRep, startRep };
      });
  }

  /** One staff of one system: its clefs and signatures, then its notes and rests. */
  private staff(
    si: number, pos: number, spans: Array<{ a: number; b: number }>, base: number, measureAt: (x: number) => number,
    owner: Map<Sym, number>, stems: Stem[], evs: Ev[], symEv: Map<Sym, Ev[]>, keys: Array<KeyRead | null>,
  ) {
    const { p } = this;
    const s = p.staves[si];
    const sp = s.sp;
    const inBand = (y: number, reach: number) => y > s.lines[0] - sp * reach && y < s.lines[4] + sp * reach;
    const mine = p.syms.filter((q) => q.x0 > s.x0 - sp && q.x0 < s.x1 + sp);
    const heads = mine.filter((h) => isHead(h.cls) && owner.get(h) === si);
    const headAt = [...heads].sort((a, b) => a.x0 - b.x0);

    // Clefs, wherever they fall.
    const clefs = this.clefsOn(s);
    const staffM = (i: number): StaffInMeasure => this.measures[this.measures.length - spans.length + i].staves[pos];
    for (const c of clefs) {
      const clef = clefFrom(c, s, p);
      if (!clef) continue;
      const i = measureAt(c.x0);
      // Just before a barline a clef is a warning about the next bar; it changes nothing either way.
      staffM(i).clefs.push({ x: c.x0, clef });
    }
    // Accidentals: a key signature stands on its own; the others lean on a note.
    const accs = mine.filter((a) => a.cls in ACC && inBand(a.ry, 5)).sort((a, b) => a.x0 - b.x0);
    const inKey = new Set<Sym>();
    spans.forEach((span, i) => {
      const firstNote = headAt.find((h) => h.x0 > span.a && h.x0 < span.b)?.x0 ?? Infinity;
      const take = keys[i];
      if (take) {
        take.used.forEach((a) => inKey.add(a));
        staffM(i).key = take.key;
      }
      // Time signature: figures stacked in the two halves of the staff.
      const time = this.timeAt(mine, s, span.a, Math.min(span.b, firstNote), sp);
      if (time) {
        const m = this.measures[this.measures.length - spans.length + i];
        m.time ??= time;
      }
    });

    // Chords on stems, then the stemless.
    const used = new Set<Sym>();
    const headOf = (h: Sym, n: number): Head => ({
      id: `${this.page}.${Math.round(h.rx)}.${Math.round(h.ry)}${n ? `.${n}` : ''}`,
      step: Math.round(stepOf(s, h.ry)), x: h.rx, y: h.ry, acc: null, conf: h.conf,
    });
    const addEv = (e: Omit<Ev, 'id' | 'm' | 'staff'>, symbols: Sym[], at: number) => {
      const i = measureAt(at);
      const ev: Ev = { ...e, id: '', m: base + i, staff: pos };
      ev.id = `${this.page}.${pos}.${Math.round(e.x)}.${Math.round(e.y)}.${e.kind === 'rest' ? 'r' : e.stem}`;
      evs.push(ev);
      for (const q of symbols) symEv.set(q, [...(symEv.get(q) ?? []), ev]);
      return ev;
    };
    for (const v of stems) {
      const own = v.heads.filter((h) => owner.get(h) === si);
      if (!own.length || (v.heads.length > own.length && own.length < v.heads.length / 2 && owner.get(v.heads[0]) !== si)) continue;
      const list = v.heads.filter((h) => owner.get(h) === si);
      list.sort((a, b) => b.ry - a.ry);
      // Two voices on one pitch can print a black head over a hollow one; each stem takes its own.
      const quick = v.flags > 0 || v.group >= 0;
      const plain = list.filter((h) => !list.some((q) => q !== h && q.cls !== h.cls && Math.abs(q.ry - h.ry) < sp * 0.3 && Math.abs(q.rx - h.rx) < sp * 0.5 && (h.cls === 'half') === quick));
      if (plain.length) list.splice(0, list.length, ...plain);
      const hollow = !quick && list.filter((h) => h.cls === 'half').length > list.length / 2;
      const main = list.filter((h) => (v.dir > 0 ? h.rx < v.x : h.rx > v.x));
      const x = median((main.length ? main : list).map((h) => h.rx));
      addEv(
        {
          x, y: median(list.map((h) => h.ry)), kind: 'chord', base: hollow ? 1 : 2 + v.flags, dots: 0, tuplet: null,
          stem: v.dir, group: v.group >= 0 ? this.page * 10000 + v.group : -1, grace: v.small,
          heads: list.map((h) => headOf(h, used.has(h) ? 1 : 0)),
        },
        list, x,
      );
      v.heads.forEach((h) => used.add(h));
    }
    const loose = heads.filter((h) => !used.has(h));
    const open = loose.filter((h) => h.cls === 'whole' || h.cls === 'breve').sort((a, b) => a.rx - b.rx);
    for (let i = 0; i < open.length;) {
      let j = i + 1;
      while (j < open.length && open[j].rx - open[i].rx < sp * 0.5 || (j < open.length && open[j].rx - open[i].rx < sp * 1.9 && open.slice(i, j).some((q) => Math.abs(q.ry - open[j].ry) < sp * 0.7))) j++;
      const list = open.slice(i, j).sort((a, b) => b.ry - a.ry);
      i = j;
      addEv(
        {
          x: list[0].rx, y: median(list.map((h) => h.ry)), kind: 'chord', base: list[0].cls === 'breve' ? -1 : 0, dots: 0, tuplet: null,
          stem: 0, group: -1, grace: false, heads: list.map((h) => headOf(h, 0)),
        },
        list, list[0].rx,
      );
    }
    // A black or half head with no stem: believable on the staff, where the stem was simply lost.
    for (const h of loose.filter((q) => q.cls === 'black' || q.cls === 'half')) {
      if (h.conf < (p.exact ? 0.85 : 0.75) || !inBand(h.ry, 0.6)) continue;
      addEv(
        { x: h.rx, y: h.ry, kind: 'chord', base: h.cls === 'half' ? 1 : 2, dots: 0, tuplet: null, stem: 0, group: -1, grace: h.scale < 0.82, heads: [headOf(h, 0)] },
        [h], h.rx,
      );
    }

    // Rests.
    for (const r of mine) {
      const m = /^rest(\w+)$/.exec(r.cls);
      if (!m) continue;
      const cy = (r.y0 + r.y1) / 2;
      const reach = m[1] === 'Bar' || m[1] === 'Breve' ? 3.2 : 5.5;
      if (!inBand(cy, reach)) continue;
      const mineToo = p.staves.every((q) => q === s || r.x0 > q.x1 || Math.abs(cy - (q.lines[2])) >= Math.abs(cy - s.lines[2]));
      if (!mineToo) continue;
      let b: number;
      if (m[1] === 'Bar') {
        // A stub of beam is the same little block, but has a stem through it.
        if (p.vlines.some((v) => v.x > r.x0 - sp * 0.3 && v.x < r.x1 + sp * 0.3 && v.y0 < r.y1 && v.y1 > r.y0 && !this.isBarAt(v, s))) continue;
        const lat = (y: number) => {
          const k = (s.lines[4] - y) / sp;
          return Math.abs(k - Math.round(k));
        };
        const hang = lat(r.y0);
        const sit = lat(r.y1);
        if (Math.min(hang, sit) > 0.27) continue;
        b = hang <= sit ? 0 : 1;
        // Off the staff it needs its little ledger line.
        if (!inBand(cy, 0.2) && !p.hlines.some((l) => l.x0 < r.x0 && l.x1 > r.x1 && l.x1 - l.x0 < sp * 4 && Math.abs(l.y - (b === 0 ? r.y0 : r.y1)) < sp * 0.25)) continue;
      } else if (m[1] === 'Breve') {
        if (p.vlines.some((v) => Math.abs(v.x - r.rx) < sp && v.y0 < r.y1 && v.y1 > r.y0 && v.y1 - v.y0 > sp * 1.5)) continue;
        b = -1;
      } else b = Math.log2(Number(m[1]));
      const x = (r.x0 + r.x1) / 2;
      addEv(
        { x, y: cy, kind: 'rest', base: b, dots: 0, tuplet: null, bar: b === 0, stem: 0, group: -1, grace: r.scale < 0.72 && b >= 2, heads: [] },
        [r], x,
      );
    }

    this.hangDots(mine, s, symEv, sp, si, owner);
    this.hangAccidentals(accs.filter((a) => !inKey.has(a)), headAt, symEv, s, sp);
  }

  private clefsOn(s: StaffLines): Sym[] {
    return this.p.syms
      .filter((c) => c.cls.startsWith('clef') && c.x0 > s.x0 - s.sp && c.x0 < s.x1 + s.sp && c.conf > 0.4)
      .filter((c) => (c.y0 + c.y1) / 2 > s.lines[0] - s.sp && (c.y0 + c.y1) / 2 < s.lines[4] + s.sp)
      .sort((a, b) => a.x0 - b.x0);
  }

  /**
   * Key signatures for every bar and staff at once. At the head of a line a staff speaks for itself;
   * in the middle of one, a change of key happens to everybody or it is only a chord's accidentals.
   */
  private keySignatures(group: number[], spans: Array<{ a: number; b: number }>, owner: Map<Sym, number>): Array<Array<KeyRead | null>> {
    const { p } = this;
    const out: Array<Array<KeyRead | null>> = spans.map(() => []);
    group.forEach((si, pos) => {
      const s = p.staves[si];
      const sp = s.sp;
      const clefs = this.clefsOn(s);
      const heads = [...owner].filter(([, o]) => o === si).map(([h]) => h).sort((a, b) => a.x0 - b.x0);
      const accs = p.syms
        .filter((a) => a.cls in ACC && a.x0 > s.x0 - sp && a.x0 < s.x1 + sp && a.ry > s.lines[0] - sp * 2 && a.ry < s.lines[4] + sp * 2)
        .sort((a, b) => a.x0 - b.x0);
      let clef: Clef = { base: 30, kind: 'G', oct: 0 };
      let now = 0;
      spans.forEach((span, i) => {
        const firstNote = heads.find((h) => h.x0 > span.a && h.x0 < span.b)?.x0 ?? Infinity;
        // The zone opens after the barline, or after a clef standing at the front of the bar.
        let x = span.a;
        for (const c of clefs) {
          if (c.x0 < span.a - sp * 0.5 || c.x0 >= span.b) continue;
          if (c.x0 - x < sp * 2.5 && c.x0 < firstNote) {
            x = c.x1;
            clef = clefFrom(c, s, p) ?? clef;
          }
        }
        const read = this.keyAt(accs, heads, s, clef, x, span.b, sp, i ? now : null);
        out[i][pos] = read;
        if (read) now = read.key;
        for (const c of clefs) if (c.x0 >= span.a && c.x0 < span.b) clef = clefFrom(c, s, p) ?? clef;
      });
    });
    for (let i = 1; i < out.length; i++) {
      const said = out[i].filter(Boolean).length;
      if (said && said < group.length * 0.6) out[i] = out[i].map(() => null);
    }
    return out;
  }

  private keyAt(accs: Sym[], heads: Sym[], s: StaffLines, clef: Clef, from: number, to: number, sp: number, before: number | null): KeyRead | null {
    const run: Sym[] = [];
    let x = from;
    for (const a of accs) {
      if (a.x0 < from - sp * 0.2 || a.x0 > to) continue;
      if (a.x0 - x > sp * (run.length ? 1.3 : 3.2)) break;
      // Leaning on a note of its own pitch, this close: that note's accidental, not the key's.
      const step = Math.round(stepOf(s, a.ry));
      const hug = heads.find((h) => h.x0 > a.x0 && h.x0 - a.x1 < sp * 0.85 && Math.round(stepOf(s, h.ry)) === step);
      if (hug) break;
      run.push(a);
      x = Math.max(x, a.x1);
    }
    if (!run.length) return null;
    const letters = run.map((a) => letterOf(clef, Math.round(stepOf(s, a.ry))));
    let i = 0;
    const cancel: Sym[] = [];
    while (i < run.length && run[i].cls === 'natural') cancel.push(run[i++]);
    const rest = run.slice(i);
    if (!rest.length) {
      // Naturals alone cancel exactly the key that was in force.
      if (before === null || cancel.length !== Math.abs(before)) return null;
      const was = (before > 0 ? SHARPS : FLATS).slice(0, Math.abs(before));
      return letters.every((v) => was.includes(v)) ? { key: 0, used: cancel } : null;
    }
    const kind = rest[0].cls;
    const order = kind === 'sharp' ? SHARPS : FLATS;
    let n = 0;
    while (n < rest.length && rest[n].cls === kind && letters[i + n] === order[n]) n++;
    // One slip in the middle of a longer signature is a misread position, not a different key.
    if (n < rest.length && n >= 0 && rest.length >= 3 && rest.every((r) => r.cls === kind)) {
      const good = rest.filter((_, k) => letters[i + k] === order[k]).length;
      if (good >= rest.length - 1) n = rest.length;
    }
    if (!n) return null;
    return { key: kind === 'sharp' ? n : -n, used: [...cancel, ...rest.slice(0, n)] };
  }

  private timeAt(mine: Sym[], s: StaffLines, a: number, b: number, sp: number): [number, number] | null {
    const c = mine.find((q) => (q.cls === 'timeC' || q.cls === 'timeCut') && q.x0 >= a - sp * 0.3 && q.x1 <= b + sp * 0.5 && Math.abs((q.y0 + q.y1) / 2 - s.lines[2]) < sp * 0.6);
    if (c) return c.cls === 'timeC' ? [4, 4] : [2, 2];
    const digits = mine.filter((q) => /^[dt]\d$/.test(q.cls) && q.x0 >= a - sp * 0.3 && q.x1 <= b + sp * 0.3 && q.y1 - q.y0 > sp * 1.4 && q.y1 - q.y0 < sp * 2.6);
    const row = (y: number) => {
      const r = digits.filter((d) => Math.abs((d.y0 + d.y1) / 2 - y) < sp * 0.45).sort((p, q) => p.x0 - q.x0);
      const run: Sym[] = [];
      for (const d of r) if (!run.length || d.x0 - run[run.length - 1].x1 < sp * 0.6) run.push(d);
      return { n: Number(run.map((d) => d.cls[1]).join('') || NaN), x: run.length ? run[0].x0 : 0 };
    };
    const top = row((s.lines[0] + s.lines[2]) / 2);
    const bot = row((s.lines[2] + s.lines[4]) / 2);
    if (!(top.n >= 1 && top.n <= 32) || ![1, 2, 4, 8, 16, 32].includes(bot.n) || Math.abs(top.x - bot.x) > sp * 1.6) return null;
    return [top.n, bot.n];
  }

  private hangDots(mine: Sym[], s: StaffLines, symEv: Map<Sym, Ev[]>, sp: number, si: number, owner: Map<Sym, number>) {
    const targets = [...symEv.keys()].filter((q) => (isHead(q.cls) ? owner.get(q) === si : q.cls.startsWith('rest') && Math.abs((q.y0 + q.y1) / 2 - s.lines[2]) < sp * 6));
    const columns = new Map<Ev, number[]>();
    const dots = mine.filter((d) => d.cls === 'dot').sort((a, b) => a.rx - b.rx);
    for (const d of dots) {
      let best: Sym | null = null;
      let cost = Infinity;
      for (const t of targets) {
        const gap = d.x0 - t.x1;
        if (gap < -sp * 0.15 || gap > sp * 2.6) continue;
        const rest = t.cls.startsWith('rest');
        const dy = (d.ry - (rest ? (t.y0 + t.y1) / 2 : t.ry)) / sp;
        // On a line the dot moves into the space above, or below for a lower voice.
        const off = rest ? Math.max(0, Math.abs(dy) - 0.8) : Math.min(Math.abs(dy), Math.abs(dy + 0.5) + 0.02, Math.abs(dy - 0.5) + 0.12);
        if (off > 0.3) continue;
        const evs = symEv.get(t)!;
        const cols = evs.flatMap((e) => columns.get(e) ?? []);
        const second = cols.some((c) => d.rx - c > sp * 0.25 && d.rx - c < sp * 1.1);
        if (gap > sp * 1.75 && !second) continue;
        const c = gap / sp + off * 3;
        if (c < cost) {
          cost = c;
          best = t;
        }
      }
      if (!best) continue;
      // Of two stems on one head the dot could be either's; both, unless one is already sure.
      for (const e of symEv.get(best)!) {
        const cols = columns.get(e) ?? [];
        if (!cols.some((c) => Math.abs(c - d.rx) < sp * 0.25)) cols.push(d.rx);
        columns.set(e, cols);
      }
    }
    for (const [e, cols] of columns) e.dots = Math.min(3, cols.length);
  }

  private hangAccidentals(accs: Sym[], heads: Sym[], symEv: Map<Sym, Ev[]>, s: StaffLines, sp: number) {
    for (const a of accs) {
      const step = Math.round(stepOf(s, a.ry));
      let best: Sym | null = null;
      let bd = sp * 4.6;
      for (const h of heads) {
        const gap = h.x0 - a.x1;
        if (gap < -sp * 0.25 || gap > bd || Math.round(stepOf(s, h.ry)) !== step) continue;
        bd = gap;
        best = h;
      }
      if (!best) continue;
      for (const e of symEv.get(best) ?? []) for (const h of e.heads) if (h.step === step && Math.abs(h.x - best.rx) < 1) h.acc = ACC[a.cls];
    }
  }

  /** Numbers over groups. A bracket says how far one reaches; without, it is the beam it sits on. */
  private tuplets(group: number[], evs: Ev[], sp: number) {
    const { p } = this;
    const top = p.staves[group[0]].lines[0] - sp * 9;
    const bot = p.staves[group[group.length - 1]].lines[4] + sp * 9;
    const marks: Array<{ n: number; x: number; y: number; x0: number; x1: number }> = [];
    for (const w of p.words) {
      const m = /^\(?([2-9]|1[0-5])(?::\d+)?\)?$/.exec(w.text.trim());
      if (m && w.y1 - w.y0 < sp * 2 && w.y1 - w.y0 > sp * 0.5) marks.push({ n: Number(m[1]), x: (w.x0 + w.x1) / 2, y: (w.y0 + w.y1) / 2, x0: w.x0, x1: w.x1 });
    }
    for (const q of p.syms) {
      const m = /^[td]([2-9])$/.exec(q.cls);
      if (m && q.y1 - q.y0 < sp * 1.95) marks.push({ n: Number(m[1]), x: (q.x0 + q.x1) / 2, y: (q.y0 + q.y1) / 2, x0: q.x0, x1: q.x1 });
    }
    for (const t of marks) {
      if (t.y < top || t.y > bot || t.x < p.staves[group[0]].x0) continue;
      let lo = 0;
      let hi = 0;
      // Bracket arms either side of the number.
      const arms = p.hlines.filter((l) => Math.abs(l.y - t.y) < sp * 0.9 && l.x1 - l.x0 > sp * 0.25);
      const left = arms.filter((l) => l.x1 <= t.x0 + sp * 0.3 && l.x1 > t.x0 - sp * 1.2).sort((a, b) => a.x0 - b.x0)[0];
      const right = arms.filter((l) => l.x0 >= t.x1 - sp * 0.3 && l.x0 < t.x1 + sp * 1.2).sort((a, b) => b.x1 - a.x1)[0];
      const slanted = this.slantedArms(t, sp);
      const near = (x: number, y: number) => Math.abs(y - t.y) < sp * 1.1 && Math.abs(x - t.x) < sp * 2.2;
      const sl = p.slants.filter((l) => l.x1 <= t.x0 + sp * 0.3 && near(l.x1, l.y1)).sort((a, b) => a.x0 - b.x0)[0];
      const sr = p.slants.filter((l) => l.x0 >= t.x1 - sp * 0.3 && near(l.x0, l.y0)).sort((a, b) => b.x1 - a.x1)[0];
      if (left && right) [lo, hi] = [left.x0, right.x1];
      else if (sl && sr) [lo, hi] = [sl.x0, sr.x1];
      else if (slanted) [lo, hi] = slanted;
      const pool = evs.filter((e) => !e.grace && e.base > 0);
      let pick: Ev[] = [];
      if (hi > lo) {
        // Everything of one voice on the nearest staff under the bracket.
        const inside = pool.filter((e) => e.x > lo - sp * 0.9 && e.x < hi + sp * 0.9);
        const ys = (e: Ev) => {
          const s = p.staves[group[e.staff]];
          return t.y < s.lines[0] ? s.lines[0] - t.y : t.y > s.lines[4] ? t.y - s.lines[4] : 0;
        };
        const near = Math.min(...inside.map(ys));
        const same = inside.filter((e) => ys(e) <= near + 1);
        if (same.length) {
          const above = t.y < p.staves[group[same[0].staff]].lines[2];
          const dirs = new Set(same.filter((e) => e.stem).map((e) => e.stem));
          const stacked = same.some((e) => same.some((f) => f !== e && Math.abs(f.x - e.x) < sp * 0.9));
          pick = dirs.size > 1 && stacked ? same.filter((e) => (e.stem ? e.stem === (above ? 1 : -1) : true)) : same;
        }
      } else {
        const groups = new Map<number, Ev[]>();
        for (const e of pool) if (e.group >= 0) groups.set(e.group, [...(groups.get(e.group) ?? []), e]);
        let bd = Infinity;
        const runs: Ev[][] = [...groups.values()];
        // A number can also belong to part of a longer beam, standing over the middle of that part.
        for (const g of groups.values()) {
          const l = [...g].sort((a, b) => a.x - b.x);
          for (let i = 0; l.length > t.n && i + t.n <= l.length; i++) {
            const r = l.slice(i, i + t.n);
            if (r.every((e) => e.base === r[0].base && !e.dots)) runs.push(r);
          }
        }
        for (const g of runs) {
          const xs = g.map((e) => e.x);
          const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
          const half = (Math.max(...xs) - Math.min(...xs)) / 2;
          const s = p.staves[group[g[0].staff]];
          const dy = Math.max(0, s.lines[0] - sp * 5 - t.y, t.y - s.lines[4] - sp * 5);
          const near = Math.min(...g.flatMap((e) => e.heads.map((h) => Math.abs(h.y - t.y))));
          const d = Math.abs(mid - t.x) + dy * 3 + near * 0.15;
          if (Math.abs(mid - t.x) < (runs.indexOf(g) < groups.size ? Math.max(sp * 1.3, half * 0.35) : sp * 0.9) && near < sp * 7.5 && d < bd) {
            bd = d;
            pick = g;
          }
        }
        // Longer groups carry one number per beat's worth.
        if (pick.length && pick.length > t.n && pick.length % t.n === 0) {
          const s = [...pick].sort((a, b) => Math.abs(a.x - t.x) - Math.abs(b.x - t.x)).slice(0, t.n);
          pick = s;
        }
      }
      if (pick.length < 2) continue;
      const k = normalOf(t.n);
      for (const e of pick) if (!e.tuplet) e.tuplet = [t.n, k];
    }
  }

  private slantedArms(t: { x0: number; x1: number; x: number; y: number }, sp: number): [number, number] | null {
    // A slur over the number does the bracket's job in older prints.
    for (const c of this.p.curves) {
      const mid = (c.x0 + c.x1) / 2;
      const y = (c.y0 + c.y1) / 2 + c.bow;
      if (Math.abs(mid - t.x) < sp * 0.8 && Math.abs(y - t.y) < sp * 1.6 && c.x1 - c.x0 < sp * 14) return [c.x0, c.x1];
    }
    return null;
  }

  /** Numbered endings: a line over the bars with "1." at its left. */
  private voltas(st: StaffLines[], base: number, spans: Array<{ a: number; b: number }>, sp: number) {
    const { p } = this;
    const s = st[0];
    for (const w of p.words) {
      const m = /^([1-4])(?:[.,]?\s*([1-4]))?[.,]?$/.exec(w.text.trim());
      if (!m || w.y1 > s.lines[0] || w.y0 < s.lines[0] - sp * 9) continue;
      const line = p.hlines.concat(p.hlines.length ? [] : []).find((l) => l.x0 < w.x0 + sp * 0.4 && l.x0 > w.x0 - sp * 2 && l.x1 > w.x1 + sp * 2 && l.y < w.y1 && l.y > w.y0 - sp * 1.6);
      if (!line || !p.vlines.some((v) => Math.abs(v.x - line.x0) < sp * 0.4 && v.y0 < line.y + sp * 0.4 && v.y1 > line.y + sp * 0.5)) continue;
      const nums = [Number(m[1]), ...(m[2] ? [Number(m[2])] : [])];
      spans.forEach((q, i) => {
        const cover = Math.min(q.b, line.x1) - Math.max(q.a, line.x0);
        if (cover > (q.b - q.a) * 0.5) this.measures[base - this.firstMeasure + i].volta = nums;
      });
    }
  }

  /** A thick bar across the staff with a number over it: that many bars of nothing. */
  private multiRests(st: StaffLines[], base: number, spans: Array<{ a: number; b: number }>, sp: number, evs: Ev[]) {
    const { p } = this;
    spans.forEach((q, i) => {
      if (evs.some((e) => e.m === base + i)) return;
      const s = st[0];
      const bar = p.beams.find((b) => b.x0 > q.a && b.x1 < q.b && b.x1 - b.x0 > sp * 2.5 && Math.abs((b.y0 + b.y1) / 2 - s.lines[2]) < sp * 0.5);
      if (!bar) return;
      const mid = (bar.x0 + bar.x1) / 2;
      const d = p.syms
        .filter((c) => /^[dt]\d$/.test(c.cls) && c.y1 < s.lines[0] + sp * 0.3 && c.y0 > s.lines[0] - sp * 5 && Math.abs(c.rx - mid) < sp * 4)
        .sort((a, b) => a.x0 - b.x0);
      const w = p.words.find((c) => /^\d+$/.test(c.text) && c.y1 < s.lines[0] + sp * 0.3 && c.y0 > s.lines[0] - sp * 5 && Math.abs((c.x0 + c.x1) / 2 - mid) < sp * 2);
      const n = d.length ? Number(d.map((c) => c.cls[1]).join('')) : w ? Number(w.text) : 0;
      if (n > 1 && n < 200) this.measures[base - this.firstMeasure + i].multi = n;
    });
  }

  /** Arcs whose two ends touch notes. Whether each is a tie is settled once the rhythm is known. */
  private arcs(
    group: number[], curves: Curve[], owner: Map<Sym, number>, symEv: Map<Sym, Ev[]>, base: number,
    measureAt: (x: number) => number, x0: number, x1: number,
  ) {
    const { p } = this;
    const heads = [...symEv.keys()].filter((h) => isHead(h.cls) && group.includes(owner.get(h)!));
    for (const c of curves) {
      const sp = p.staves[group[0]].sp;
      if (c.x1 < x0 || c.x0 > x1 + sp * 2) continue;
      const end = (x: number, y: number, side: 1 | -1): Sym[] =>
        heads
          .filter((h) => {
            const dx = side > 0 ? x - h.rx : h.rx - x;
            return dx > -sp * 0.55 && dx < sp * 2.3 && Math.abs(y - h.ry) < sp * 1.5;
          })
          .sort((a, b) => Math.abs(a.ry - y) + Math.abs(a.rx - x) * 0.5 - Math.abs(b.ry - y) - Math.abs(b.rx - x) * 0.5);
      const a = end(c.x0, c.y0, 1);
      const b = end(c.x1, c.y1, -1);
      const id = (h: Sym) => symEv.get(h)![0].heads.find((q) => Math.abs(q.x - h.rx) < 1 && Math.abs(q.y - h.ry) < 1)!.id;
      const flat = Math.abs(c.y1 - c.y0) < sp * 0.7;
      let done = false;
      if (flat)
        for (const ha of a) {
          const hb = b.find((q) => owner.get(q) === owner.get(ha) && Math.abs(q.ry - ha.ry) < sp * 0.2 && q.rx > ha.rx + sp);
          if (!hb) continue;
          this.ties.push({ from: id(ha), to: id(hb), m: base + measureAt(ha.rx) });
          done = true;
          break;
        }
      if (done) continue;
      const staff = (y: number) => group.some((g) => y > p.staves[g].lines[0] - sp * 5 && y < p.staves[g].lines[4] + sp * 5);
      if (!staff(c.y0)) continue;
      // Off the end of the line, or in from the start of it.
      if (a.length && c.x1 > x1 - sp * 2.2) this.ties.push({ from: id(a[0]), to: null, m: base + measureAt(a[0].rx) });
      else if (b.length && flat && c.x1 - c.x0 < sp * 9 && !heads.some((h) => h.rx < b[0].rx - sp && owner.get(h) === owner.get(b[0])))
        this.ties.push({ from: null, to: id(b[0]), m: base + measureAt(b[0].rx) });
    }
  }
}

export const normalOf = (n: number): number => (n === 2 ? 3 : n === 4 ? 3 : n < 4 ? 2 : n < 8 ? 4 : 8);

/** Read every page's layout into one set of facts. */
export function layoutPages(pages: PageSymbols[]): Facts {
  const f: Facts = { systems: [], measures: [], events: [], ties: [], tempo: null, title: null };
  addPages(f, pages, 0);
  f.tempo = findTempo(pages);
  f.title = findTitle(pages);
  return f;
}

/** Read more pages on to the end of a score. `first` is the number the first of them will have. */
export function addPages(f: Facts, pages: PageSymbols[], first: number) {
  // Bars that were here before may have been put right by hand. They are evidence, not up for change.
  const old = f.measures.length;
  pages.forEach((p, i) => {
    if (!p.staves.length) return;
    const l = new PageLayout(p, first + i, f.measures.length, f.systems.length);
    f.systems.push(...l.systems);
    f.measures.push(...l.measures);
    f.events.push(...l.events);
    f.ties.push(...l.ties);
  });
  lineUp(f.systems);
  if (pages.some((p) => !p.exact)) {
    agree(f, old);
    believeBars(f, old);
  }
}

/**
 * A tenor clef's little 8 is easily lost in a photograph, but it is printed again at the start of every
 * line. If a good share of the lines show it, the rest have it too; if hardly any do, none has.
 */
function agree(f: Facts, old: number) {
  const first = f.systems.map((_, i) => f.measures.findIndex((m) => m.system === i));
  const lines = Math.max(0, ...f.systems.map((s) => s.staves.length));
  for (let l = 0; l < lines; l++) {
    const clefs = f.systems.flatMap((s, i) => {
      const k = s.lineOf.indexOf(l);
      const c = k >= 0 && first[i] >= 0 ? f.measures[first[i]].staves[k].clefs[0] : undefined;
      return c?.clef.kind === 'G' ? [{ c, mine: first[i] >= old }] : [];
    });
    const low = clefs.filter(({ c }) => c.clef.oct < 0).length;
    const oct = low >= Math.max(1, clefs.length * 0.35) ? -1 : 0;
    for (const { c, mine } of clefs) if (mine && c.clef.oct <= 0) c.clef = { kind: 'G', base: 30 + oct * 7, oct };
  }
}

/**
 * In a picture a figure of the time signature can be lost: 12/8 comes out as 2/8 and every bar after it
 * is wrong. But the bars themselves say how long they are. Where most agree with each other and not
 * with the signature, it is the signature that was misread.
 */
function believeBars(f: Facts, old: number) {
  const starts = f.measures.flatMap((m, i) => (m.time || i === 0 ? [i] : []));
  starts.forEach((from, k) => {
    if (from < old) return;
    const to = starts[k + 1] ?? f.measures.length;
    const count = new Map<number, number>();
    let n = 0;
    for (const m of new Set(f.events.map((e) => e.m))) {
      if (m < from || m >= to || (m === 0 && to > 2)) continue;
      const evs = f.events.filter((e) => e.m === m && !e.grace);
      for (const staff of new Set(evs.map((e) => e.staff))) {
        const line = evs.filter((e) => e.staff === staff).sort((a, b) => a.x - b.x);
        const sp = f.systems[f.measures[m].system].staves[staff]?.sp ?? 10;
        // Only where one voice is plainly alone does adding up mean anything.
        if (line.length < 2 || line.some((e, i) => (e.kind === 'rest' && e.bar) || (i > 0 && e.x - line[i - 1].x < sp * 1.1))) continue;
        const len = line.reduce((a, e) => a + (4 / 2 ** e.base) * (2 - 0.5 ** e.dots) * (e.tuplet ? e.tuplet[1] / e.tuplet[0] : 1), 0);
        const key = Math.round(len * 96) / 96;
        count.set(key, (count.get(key) ?? 0) + 1);
        n++;
      }
    }
    if (n < 4) return;
    const [len, votes] = [...count].reduce((a, b) => (b[1] > a[1] ? b : a));
    const [a, d] = f.measures[from].time ?? [4, 4];
    const said = (a * 4) / d;
    if (Math.abs(len - said) < 1e-3 || votes < n * 0.5 || votes < (count.get(said) ?? 0) * 3) return;
    for (const e of [d, 8, 4, 16]) {
      const top = (len * e) / 4;
      if (Math.abs(top - Math.round(top)) > 1e-3 || top < 2 || top > 15) continue;
      f.measures[from] = { ...f.measures[from], time: [Math.round(top), e] };
      return;
    }
  });
}

/** Match the staves of systems of different sizes to one list of lines. */
function lineUp(systems: SystemBox[]) {
  const most = Math.max(0, ...systems.map((s) => s.staves.length));
  const full = systems.find((s) => s.staves.length === most);
  for (const s of systems) {
    s.lineOf = s.staves.map((_, i) => i);
    if (!full || s.staves.length === most) continue;
    // Names decide when they are printed; order decides otherwise.
    const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
    let at = 0;
    s.lineOf = s.staves.map((_, i) => {
      const me = key(s.labels[i]);
      if (me)
        for (let k = at; k < most; k++) {
          const other = key(full.labels[k]);
          if (other && (other === me || (me[0] === other[0] && other.startsWith(me.slice(0, 2))))) return (at = k + 1) - 1;
        }
      const left = s.staves.length - i;
      return (at = Math.min(at, most - left) + 1) - 1;
    });
  }
}

function findTempo(pages: PageSymbols[]): number | null {
  for (const p of pages.slice(0, 1)) {
    const words = p.words;
    for (const w of words) {
      const m = /=?\s*(\d{2,3})$/.exec(w.text);
      if (!m) continue;
      const n = Number(m[1]);
      if (n < 30 || n > 280) continue;
      const sp = p.staves[0].sp;
      const eq = w.text.includes('=') || words.some((q) => q.text.trim().endsWith('=') && q.x1 <= w.x0 + sp && w.x0 - q.x1 < sp * 2 && Math.abs(q.y1 - w.y1) < sp * 1.2);
      if (eq) return n;
    }
  }
  return null;
}

function findTitle(pages: PageSymbols[]): string | null {
  const p = pages[0];
  if (!p?.staves.length) return null;
  const head = p.words.filter((w) => w.y1 < p.staves[0].lines[0] - p.staves[0].sp && w.text.trim());
  if (!head.length) return null;
  const big = Math.max(...head.map((w) => w.size));
  if (big < p.staves[0].sp * 1.6) return null;
  const line = head.filter((w) => w.size > big * 0.94);
  const y = Math.min(...line.map((w) => w.y1));
  const t = line.filter((w) => w.y1 - y < big * 0.5).sort((a, b) => a.x0 - b.x0).map((w) => w.text).join(' ').trim();
  // Some programs print the file's name where a title should be.
  const clean = t.replace(/\.(xml|mxl|musicxml|mscz|mid)$/i, '').replace(/_+/g, ' ');
  return /[a-z]{2}/i.test(clean) && clean.length < 90 ? clean : null;
}
