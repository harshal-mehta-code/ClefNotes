/**
 * When everything happens, and at what pitch.
 *
 * Adding durations up along a staff is how one misread quaver shifts every bar after it. A page says
 * the same thing several ways at once, though, and this listens to all of them: every voice has to
 * fill its bar; notes printed further right sound later; notes printed one above another sound
 * together; and the staves of a system must agree. Each bar is solved on its own against those rules,
 * so a mistake stays in the bar it was made in — and a bar that cannot be made to work says so.
 */
import { letterOf } from './layout';
import { median } from './geom';
import type { Acc, Clef, Ev, Facts, Head, Measure } from './model';

/** Ticks to a quarter-note. Divides evenly by everything down to septuplet 64ths. */
export const Q = 6720;

export interface Note {
  /** The notehead's id; a head shared by two voices appears once for each. */
  id: string;
  ev: string;
  m: number;
  /** Which line of the full score, top to bottom. */
  staff: number;
  /** 0 is the upper voice on its staff. */
  voice: number;
  /** Position within its chord, from the bottom, and the size of the chord. */
  nth: number;
  of: number;
  midi: number;
  step: number;
  alter: number;
  /** In quarter-notes from the start of the bar. */
  on: number;
  dur: number;
  grace: boolean;
  /** Joined to the note before it, so not struck again. */
  tied: boolean;
  /** Id of the head this one is held over into. */
  next: string | null;
  page: number;
  x: number;
  y: number;
}

export interface Bar {
  m: number;
  /** In quarter-notes, by the printed page rather than by any repeats. */
  start: number;
  len: number;
  /** Printed length according to the time signature. */
  time: [number, number];
  /** Whether everything in it added up. */
  sure: boolean;
  /** Where each moment stands on the page, for a playhead: quarter-notes against x. */
  track: Array<{ x: number; t: number }>;
}

export interface Music {
  bars: Bar[];
  notes: Note[];
  /** How long each event was found to last, and when it starts, in quarters. */
  timing: Map<string, { on: number; dur: number; voice: number }>;
  /** Clef and key in force on each staff at the start of each bar. */
  keyAt: number[][];
  clefAt: Clef[][];
  /** The order the bars are played in, repeats taken. */
  order: number[];
}

const TREBLE: Clef = { base: 30, kind: 'G', oct: 0 };
const SEMI = [0, 2, 4, 5, 7, 9, 11];
const SHARPS = [3, 0, 4, 1, 5, 2, 6];
const FLATS = [6, 2, 5, 1, 4, 0, 3];

export const keyAlter = (letter: number, key: number): number =>
  key > 0 ? (SHARPS.slice(0, key).includes(letter) ? 1 : 0) : key < 0 ? (FLATS.slice(0, -key).includes(letter) ? -1 : 0) : 0;

export const midiOf = (clef: Clef, step: number, alter: number): number => {
  const i = clef.base + step;
  return (Math.floor(i / 7) + 1) * 12 + SEMI[((i % 7) + 7) % 7] + alter;
};

export const ticksOf = (base: number, dots: number, tuplet: [number, number] | null): number => {
  let d = (4 * Q) / 2 ** base;
  d *= 2 - 2 ** -dots;
  return Math.round(tuplet ? (d * tuplet[1]) / tuplet[0] : d);
};

interface Item {
  ev: Ev;
  x: number;
  d: number;
  /** Which voice its stem or height suggests: 0 upper, 1 lower, −1 no opinion. */
  hint: number;
}
interface Placed {
  on: number;
  voice: number;
}
interface Anchor {
  x: number;
  t: number;
}
interface Solution {
  cost: number;
  at: Placed[];
  items: Item[];
}

const VOICES = 3;
const WIDTH = 48;

/** Lay one staff's events out in time. `len` is the bar's length in ticks. */
function place(items: Item[], len: number, sp: number, anchors: Anchor[] | null, bound = Infinity): Solution {
  interface S {
    end: number[];
    /** Whether each voice has disagreed with a stem while the other was singing. */
    miss: number;
    onset: number;
    x: number;
    cost: number;
    used: number;
    prev: S | null;
    pick: Placed | null;
    groups: Record<number, number>;
  }
  let states: S[] = [
    { end: Array(VOICES).fill(0), miss: 0, onset: 0, x: -Infinity, cost: 0, used: 0, prev: null, pick: null, groups: {} },
  ];
  // How much is still to come from each note on, in its own voice and altogether: if a rest went
  // unread, what is left over still has to end with the bar.
  const toGo = items.map((it, i) => {
    let own = 0;
    let all = 0;
    for (const q of items.slice(i)) {
      all += q.d;
      if (it.hint < 0 || q.hint < 0 || q.hint === it.hint) own += q.d;
    }
    return [len - own, len - all];
  });
  for (const [at, it] of items.entries()) {
    const next: S[] = [];
    const near = anchors?.filter((a) => Math.abs(a.x - it.x) < sp * 0.75) ?? [];
    let lo = -1;
    let hi = Infinity;
    if (anchors)
      for (const a of anchors) {
        if (a.x < it.x - sp * 1.5) lo = Math.max(lo, a.t);
        else if (a.x > it.x + sp * 1.5) hi = Math.min(hi, a.t);
      }
    for (const s of states) {
      const dx = it.x - s.x;
      const fixed = it.ev.group >= 0 ? s.groups[it.ev.group] : undefined;
      for (let v = 0; v < VOICES; v++) {
        if (fixed !== undefined && fixed !== v) continue;
        // A new voice is opened in order, except that a lower voice may start alone.
        if (v === 2 && !(s.used & 3)) continue;
        const tries = new Map<number, number>();
        tries.set(s.end[v], 0);
        const jump = (t: number, c: number) => {
          if (t > s.end[v] && t < len && !tries.has(t)) tries.set(t, c);
        };
        // Coming in after a silence nobody printed.
        if (dx < sp * 1.0) jump(s.onset, s.used & (1 << v) ? 1.1 : 0.9);
        for (let u = 0; u < VOICES; u++) if (u !== v && s.end[u] > s.onset) jump(s.end[u], 1.2);
        for (const a of near) jump(a.t, 1.0);
        for (const t of toGo[at]) if (t >= s.onset) jump(t, 2.4);
        for (const [t, gap] of tries) {
          let c = s.cost + gap;
          if (s.pick) {
            if (t < s.onset) c += dx < sp * 1.6 ? 1.5 : 7;
            else if (t === s.onset) c += dx < sp * 1.5 ? 0 : dx < sp * 2.3 ? 1 : 4;
            else if (dx < sp * 0.5) c += 5;
            else if (dx < sp * 0.9) c += 1.2;
          }
          if (t >= len) c += 4;
          else if (t + it.d > len) c += 3 + (3 * (t + it.d - len)) / len;
          if (near.length && !near.some((a) => a.t === t)) c += 2;
          if (t <= lo) c += 1.5;
          if (t >= hi) c += 1.5;
          let miss = s.miss;
          const others = s.end.some((e, u) => u !== v && e > t);
          if (it.hint >= 0 && v < 2 && it.hint !== v) {
            miss += 0.35;
            if (others) c += 0.6;
          }
          if (v === 2) c += 0.9;
          if (c >= bound) continue;
          const end = s.end.slice();
          end[v] = t + it.d;
          next.push({
            end, miss, onset: Math.max(t, s.onset), x: t >= s.onset ? it.x : s.x, cost: c, used: s.used | (1 << v), prev: s, pick: { on: t, voice: v },
            groups: it.ev.group >= 0 && fixed === undefined ? { ...s.groups, [it.ev.group]: v } : s.groups,
          });
        }
      }
    }
    if (!next.length) return { cost: Infinity, at: [], items };
    next.sort((a, b) => a.cost - b.cost);
    const seen = new Set<string>();
    states = [];
    for (const s of next) {
      const k = `${s.end.join()}|${s.onset}|${s.x}|${Object.values(s.groups).slice(-2).join()}`;
      if (seen.has(k)) continue;
      seen.add(k);
      states.push(s);
      if (states.length >= WIDTH) break;
    }
  }
  let best: S | null = null;
  let bc = Infinity;
  for (const s of states) {
    let c = s.cost;
    const n = [0, 1, 2].filter((v) => s.used & (1 << v)).length;
    if (n > 1) c += 0.25 * (n - 1) + Math.min(s.miss, 3);
    let longest = 0;
    for (let v = 0; v < VOICES; v++) if (s.used & (1 << v)) longest = Math.max(longest, s.end[v]);
    for (let v = 0; v < VOICES; v++) {
      if (!(s.used & (1 << v)) || s.end[v] >= len) continue;
      // One voice may fall silent early; all of them may not.
      c += longest >= len ? 0.7 : 1.8 + (2 * (len - s.end[v])) / len;
    }
    if (c < bc) {
      bc = c;
      best = s;
    }
  }
  const at: Placed[] = [];
  for (let s = best; s?.pick; s = s.prev) at.unshift(s.pick);
  return { cost: items.length ? bc : 0, at, items };
}

/** Other ways the same marks could be meant, tried only when the plain reading does not add up. */
function* rereadings(items: Item[], len: number): Generator<{ items: Item[]; cost: number }> {
  const free = items.filter((i) => !i.ev.fixed);
  const withD = (f: (i: Item) => Item) => items.map((i) => (i.ev.fixed ? i : f(i)));
  const re = (i: Item, t: [number, number] | null): Item => ({ ...i, d: ticksOf(i.ev.base, i.ev.dots, t) });

  // Triplets stop being numbered once the pattern is set.
  const groups = new Map<number, Item[]>();
  for (const i of free) if (i.ev.group >= 0) groups.set(i.ev.group, [...(groups.get(i.ev.group) ?? []), i]);
  const plain = [...groups.values()].filter((g) => !g.some((i) => i.ev.tuplet));
  const sum = (g: Item[]) => g.reduce((a, i) => a + i.d, 0);
  const threes = plain.filter((g) => g.length % 3 === 0 || (sum(g) / ticksOf(g[0].ev.base, 0, null)) % 3 === 0);
  if (threes.length) {
    const all = new Set(threes.flat());
    yield { items: withD((i) => (all.has(i) ? re(i, [3, 2]) : i)), cost: 0.6 };
    if (threes.length < 6)
      for (let mask = 1; mask < 1 << threes.length; mask++) {
        if (mask === (1 << threes.length) - 1) continue;
        const some = new Set(threes.filter((_, k) => mask & (1 << k)).flat());
        yield { items: withD((i) => (some.has(i) ? re(i, [3, 2]) : i)), cost: 0.8 };
      }
  }
  for (const g of plain) {
    for (const [n, k] of [[5, 4], [6, 4], [7, 4], [7, 8], [9, 8], [10, 8], [2, 3], [4, 3], [11, 8], [12, 8], [13, 8]] as Array<[number, number]>)
      if (g.length === n) {
        const set = new Set(g);
        yield { items: withD((i) => (set.has(i) ? re(i, [n, k]) : i)), cost: 1.1 };
      }
  }
  // Or a number that was a fingering all along, or counts differently.
  const marked = free.filter((i) => i.ev.tuplet);
  if (marked.length) {
    yield { items: withD((i) => (i.ev.tuplet ? re(i, null) : i)), cost: 1.0 };
    for (const [n, k] of [[2, 3], [4, 3], [7, 8], [5, 6], [6, 4], [8, 6], [5, 3], [7, 6], [4, 6], [9, 6]] as Array<[number, number]>)
      if (marked.some((i) => i.ev.tuplet![0] === n)) yield { items: withD((i) => (i.ev.tuplet?.[0] === n ? re(i, [n, k]) : i)), cost: 0.3 };
    // Three quavers' worth written as a crotchet and a quaver: the number may have caught too few.
    const xs = marked.map((i) => i.x);
    for (const i of free)
      if (!i.ev.tuplet && xs.some((x) => Math.abs(x - i.x) < 200)) yield { items: withD((q) => (q === i ? re(q, marked[0].ev.tuplet) : q)), cost: 1.1 };
  }
  // Runs of three flagged notes or rests with no number.
  for (let a = 0; a + 2 < items.length; a++) {
    const g = items.slice(a, a + 3);
    if (g.every((i) => !i.ev.tuplet && !i.ev.fixed && i.ev.base === g[0].ev.base && i.ev.base >= 2 && !i.ev.dots)) {
      const set = new Set(g);
      yield { items: withD((i) => (set.has(i) ? re(i, [3, 2]) : i)), cost: 1.5 };
    }
  }
  // A dot too faint to see, or a speck that was not one; a flag likewise.
  for (const i of free) {
    const t = i.ev.tuplet;
    const alt = (base: number, dots: number, cost: number) => ({ items: withD((q) => (q === i ? { ...q, d: ticksOf(base, dots, t) } : q)), cost });
    if (i.ev.dots) yield alt(i.ev.base, i.ev.dots - 1, 1.4);
    else if (i.d * 1.5 <= len) yield alt(i.ev.base, 1, 1.4);
    if (i.ev.kind === 'chord' && i.ev.base >= 2) {
      yield alt(i.ev.base + 1, i.ev.dots, 1.9);
      if (i.ev.base > 2) yield alt(i.ev.base - 1, i.ev.dots, 1.9);
    }
    if (i.ev.kind === 'chord' && i.ev.base === 1) yield alt(2, i.ev.dots, 2.1);
    if (i.ev.kind === 'chord' && i.ev.base === 2) yield alt(1, i.ev.dots, 2.1);
  }
}

const GOOD = 1.35;

/** How many of a staff's events disagree with where the other staves put that moment. */
function clash(s: Solution, a: Anchor[], sp: number): number {
  let c = 0;
  s.items.forEach((it, n) => {
    const near = a.filter((q) => Math.abs(q.x - it.x) < sp * 0.45);
    const t = s.at[n]?.on;
    if (near.length ? !near.some((q) => q.t === t) : a.some((q) => (q.x < it.x - sp * 2 && q.t >= t) || (q.x > it.x + sp * 2 && q.t <= t))) c++;
  });
  return c;
}

function solveStaff(items: Item[], len: number, sp: number, anchors: Anchor[] | null, deep: boolean): Solution {
  // Most bars are simple, and a tight search settles them at once.
  let best = place(items, len, sp, anchors, GOOD);
  if (best.cost > GOOD) best = place(items, len, sp, anchors);
  if (best.cost <= GOOD || !deep) return best;
  let n = 0;
  for (const r of rereadings(items, len)) {
    if (++n > 90) break;
    if (r.cost >= best.cost) continue;
    const s = place(r.items, len, sp, anchors, best.cost - 0.2 - r.cost);
    s.cost += r.cost;
    if (s.cost < best.cost - 0.2) best = s;
    if (best.cost <= 0.9) break;
  }
  return best;
}

const lengthOf = (t: [number, number]) => (t[0] * 4 * Q) / t[1];

export function compose(f: Facts): Music {
  const lines = Math.max(1, ...f.systems.map((s) => s.staves.length));
  const byM: Ev[][] = f.measures.map(() => []);
  for (const e of f.events) byM[e.m]?.push(e);
  const timing: Music['timing'] = new Map();
  const bars: Bar[] = [];
  const notes: Note[] = [];
  const keyAt: number[][] = [];
  const clefAt: Clef[][] = [];

  // --- what is in force -----------------------------------------------------------------------
  const time = f.measures.map(() => null as [number, number] | null);
  let cur: [number, number] | null = null;
  f.measures.forEach((m, i) => {
    if (m.time) cur = m.time;
    time[i] = cur;
  });

  const itemsOf = (i: number, staff: number): { items: Item[]; full: Ev[]; grace: Ev[]; sp: number } => {
    const m = f.measures[i];
    const box = f.systems[m.system].staves[staff];
    let evs = byM[i].filter((e) => e.staff === staff);
    const grace = evs.filter((e) => e.grace);
    evs = evs.filter((e) => !e.grace);
    // A bar of nothing but small notes is a cue, not a cluster of ornaments.
    if (!evs.length && grace.length > 1) evs = grace.splice(0);
    const full = evs.filter((e) => e.bar);
    const mid = box.lines[2];
    const items = evs
      .filter((e) => !e.bar)
      .map((ev): Item => {
        const hint = ev.stem ? (ev.stem > 0 ? 0 : 1) : ev.kind === 'rest' ? (ev.y < mid - box.sp * 0.8 ? 0 : ev.y > mid + box.sp * 0.8 ? 1 : -1) : -1;
        return { ev, x: ev.x, d: ticksOf(ev.base, ev.dots, ev.tuplet), hint };
      })
      .sort((a, b) => a.x - b.x || a.hint - b.hint);
    return { items, full, grace, sp: box.sp };
  };

  /** Lengths this bar would have if its notes were simply added up. */
  const sums = (items: Item[]): number[] => {
    if (!items.length) return [];
    const add = (l: Item[]) => l.reduce((a, i) => a + i.d, 0);
    return [add(items), add(items.filter((i) => i.hint !== 1)), add(items.filter((i) => i.hint !== 0))].filter((v) => v > 0);
  };

  // No time signature anywhere before this bar: the commonest sum is the best evidence there is.
  if (time.some((t) => !t)) {
    const tally = new Map<number, number>();
    f.measures.forEach((m, i) => {
      if (time[i]) return;
      for (let s = 0; s < m.staves.length; s++) for (const v of new Set(sums(itemsOf(i, s).items))) tally.set(v, (tally.get(v) ?? 0) + 1);
    });
    const top = [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 4 * Q;
    const q = top / Q;
    const guess: [number, number] = Number.isInteger(q) ? [q, 4] : Number.isInteger(q * 2) ? [q * 2, 8] : [4, 4];
    time.forEach((t, i) => (time[i] = t ?? guess));
  }

  // --- each bar -------------------------------------------------------------------------------
  let start = 0;
  f.measures.forEach((m, i) => {
    const ts = time[i]!;
    const want = lengthOf(ts);
    const staves = m.staves.map((_, s) => itemsOf(i, s));
    const live = staves.filter((s) => s.items.length);

    /** Solve every staff for one bar length, letting those that come out clean guide the rest. */
    const settle = (len: number, deep: boolean): { cost: number; sol: Solution[] } => {
      const sol = staves.map((s) => solveStaff(s.items, len, s.sp, null, false));
      const anchorsFor = (skip: number): Anchor[] => {
        const a: Anchor[] = [];
        sol.forEach((s, k) => {
          if (k !== skip && s.cost <= GOOD) s.items.forEach((it, n) => a.push({ x: it.x, t: s.at[n].on }));
        });
        return a;
      };
      const trouble = staves.map((s, k) => (s.items.length ? clash(sol[k], anchorsFor(k), s.sp) : 0));
      const shaky = staves.map((_, k) => k).filter((k) => staves[k].items.length && (sol[k].cost > GOOD || trouble[k] > 0));
      shaky.sort((a, b) => sol[b].cost + trouble[b] - sol[a].cost - trouble[a]);
      for (const k of shaky) {
        const a = anchorsFor(k);
        // Two staves that disagree are each other's only witness; the better one keeps its reading.
        const was = sol[k].cost + clash(sol[k], a, staves[k].sp);
        if (was <= GOOD) continue;
        const again = solveStaff(staves[k].items, len, staves[k].sp, a.length ? a : null, deep);
        if (again.cost < was) sol[k] = again;
      }
      return { cost: sol.reduce((a, s, k) => a + s.cost + (staves[k].items.length ? clash(s, anchorsFor(k), staves[k].sp) * 0.5 : 0), 0), sol };
    };

    let len = want;
    let best = settle(want, true);
    if (best.sol.some((s) => s.cost > GOOD)) {
      const edge = i === 0 || i === f.measures.length - 1 || m.strong || m.endRepeat || m.startRepeat || f.measures[i - 1]?.strong || f.measures[i - 1]?.endRepeat;
      const votes = new Map<number, number>();
      for (const s of live) for (const v of new Set(sums(s.items))) if (v !== want && v <= want * 2.5) votes.set(v, (votes.get(v) ?? 0) + 1);
      let score = best.cost;
      const refuted = best.sol.some((s, k) => staves[k].items.length > 1 && s.cost <= GOOD);
      for (const [l] of [...votes].sort((a, b) => b[1] - a[1]).slice(0, 4)) {
        // Longer than the signature allows is a signature misread, and then its neighbours say so too.
        const shared = !refuted && [i - 1, i + 1].some((k) => f.measures[k] && time[k] && lengthOf(time[k]!) === want && f.measures[k].staves.some((_, q) => sums(itemsOf(k, q).items).includes(l)));
        const fee = i === 0 && l < want ? 0.3 : edge && l < want ? 0.8 : l < want ? 2 : (shared ? 3.4 : 8) + live.length * 0.4;
        const t = settle(l, false);
        if (t.cost + fee < score - 0.01) {
          score = t.cost + fee;
          best = t;
          len = l;
        }
      }
    }
    const sure = best.sol.every((s) => s.cost <= 2.2);

    const track: Array<{ x: number; t: number }> = [];
    best.sol.forEach((s, k) => {
      const two = new Set(s.at.map((p) => p.voice)).size > 1;
      // One voice alone is the upper one, whatever number the search gave it.
      const lone = !two && s.at.length ? s.at[0].voice : -1;
      s.items.forEach((it, n) => {
        const on = Math.min(s.at[n].on, Math.max(0, len - Q / 8));
        const v = s.at[n].voice;
        // Nothing sounds past the bar, or past the next note of its own voice.
        const nextOn = s.items.reduce((a, _, q) => (s.at[q].voice === v && s.at[q].on > on ? Math.min(a, s.at[q].on) : a), len);
        const d = Math.max(Q / 16, Math.min(it.d, nextOn - on));
        timing.set(it.ev.id, { on: on / Q, dur: d / Q, voice: v === lone ? 0 : v });
        track.push({ x: it.x, t: on / Q });
      });
      for (const e of staves[k].full) {
        const voice = s.items.length ? (e.y > f.systems[m.system].staves[k].lines[2] + staves[k].sp * 0.4 ? 1 : 0) : 0;
        timing.set(e.id, { on: 0, dur: len / Q, voice });
      }
      const main = s.items.map((it, n) => ({ x: it.x, on: s.at[n].on, voice: s.at[n].voice, stem: it.ev.stem }));
      for (const g of staves[k].grace) {
        const host = main.filter((q) => q.x > g.x).sort((a, b) => a.x - b.x)[0];
        timing.set(g.id, { on: (host ? host.on : len) / Q, dur: 0, voice: host ? (host.voice === lone ? 0 : host.voice) : 0 });
      }
    });
    track.sort((a, b) => a.t - b.t || a.x - b.x);
    const clean: typeof track = [];
    for (const p of track) {
      const l = clean[clean.length - 1];
      if (l && (p.t === l.t || p.x <= l.x)) continue;
      clean.push(p);
    }
    const n = m.multi ?? 1;
    bars.push({ m: i, start, len: (len / Q) * n, time: ts, sure, track: clean });
    start += (len / Q) * n;
  });

  // --- pitches -------------------------------------------------------------------------------
  const clefs: Clef[] = Array(lines).fill(TREBLE);
  const seenClef: boolean[] = Array(lines).fill(false);
  const keys: number[] = Array(lines).fill(0);
  // A clef printed later is better than none for a line whose first one was missed.
  for (let l = 0; l < lines; l++)
    for (let i = 0; i < f.measures.length && !seenClef[l]; i++) {
      const s = f.systems[f.measures[i].system].lineOf.indexOf(l);
      const c = s >= 0 ? f.measures[i].staves[s]?.clefs[0] : undefined;
      if (c) {
        clefs[l] = c.clef;
        seenClef[l] = true;
      }
    }
  const steady = steadyKeys(f);
  const sounding = new Map<string, Note>();
  f.measures.forEach((m, i) => {
    const sys = f.systems[m.system];
    m.staves.forEach((sm, s) => {
      const line = sys.lineOf[s] ?? s;
      const sp = sys.staves[s].sp;
      const key = steady[i][s];
      if (key !== undefined) keys[line] = key;
      let clef = clefs[line];
      const evs = byM[i].filter((e) => e.staff === s && e.kind === 'chord');
      const firstX = Math.min(...evs.map((e) => e.x), Infinity);
      for (const c of sm.clefs) if (c.x < firstX) clef = c.clef;
      (keyAt[i] ??= [])[s] = keys[line];
      (clefAt[i] ??= [])[s] = clef;
      const held = new Map<number, number>();
      const order = [...evs].sort((a, b) => (timing.get(a.id)!.on - timing.get(b.id)!.on) || a.x - b.x);
      for (const e of order) {
        for (const c of sm.clefs) if (c.x < e.x && c.x >= firstX - sp) clef = c.clef;
        const t = timing.get(e.id)!;
        // Printed on any head of this chord first, so the chord agrees with itself.
        for (const h of e.heads) if (h.acc !== null) held.set(h.step, h.acc);
        const hs = [...e.heads].sort((a, b) => a.step - b.step);
        hs.forEach((h, nth) => {
          const alter = held.get(h.step) ?? keyAlter(letterOf(clef, h.step), keys[line]);
          const note: Note = {
            id: h.id, ev: e.id, m: i, staff: line, voice: t.voice, nth, of: hs.length, midi: midiOf(clef, h.step, alter), step: h.step, alter,
            on: t.on, dur: t.dur, grace: e.grace && t.dur === 0, tied: false, next: null, page: m.page, x: h.x, y: h.y,
          };
          notes.push(note);
          if (!sounding.has(h.id)) sounding.set(h.id, note);
        });
      }
      for (const c of sm.clefs) clef = c.clef;
      clefs[line] = clef;
    });
  });
  joinTies(f, bars, notes, sounding);
  return { bars, notes, timing, keyAt, clefAt, order: playOrder(f.measures) };
}

/**
 * Staves of one system share a key, unless their instruments transpose — so a lone dissenter that
 * reads a *shorter* version of what the others agree on has had an accidental missed.
 */
function steadyKeys(f: Facts): Array<Array<number | undefined>> {
  return f.measures.map((m) => {
    const k = m.staves.map((s) => s.key);
    const read = k.filter((v): v is number => v !== undefined);
    if (m.staves.length < 2 || !read.length) return k;
    const tally = new Map<number, number>();
    for (const v of read) tally.set(v, (tally.get(v) ?? 0) + 1);
    const [top, n] = [...tally].sort((a, b) => b[1] - a[1])[0];
    if (n < m.staves.length * 0.5) return k;
    return k.map((v) => (v === undefined || (v !== top && Math.sign(v) === Math.sign(top) && Math.abs(v) < Math.abs(top) && n >= k.length - 1) ? top : v));
  });
}

function joinTies(f: Facts, bars: Bar[], notes: Note[], byId: Map<string, Note>) {
  const at = (n: Note) => bars[n.m].start + n.on;
  const EPS = 0.02;
  const byStaff = new Map<string, Note[]>();
  for (const n of notes) {
    if (n.grace) continue;
    const k = `${n.staff}|${n.step}`;
    byStaff.set(k, [...(byStaff.get(k) ?? []), n]);
  }
  const all = new Map<string, Note[]>();
  for (const n of notes) all.set(n.id, [...(all.get(n.id) ?? []), n]);
  const link = (a: Note, b: Note) => {
    if (a.next || b.tied) return;
    a.next = b.id;
    b.tied = true;
    // A tie carries the accidental over the barline with it.
    if (b.m !== a.m && b.midi !== a.midi && Math.abs(b.midi - a.midi) <= 2) {
      b.midi = a.midi;
      b.alter = a.alter;
    }
  };
  for (const t of f.ties) {
    if (t.from && t.to) {
      for (const a of all.get(t.from) ?? []) {
        const b = (all.get(t.to) ?? []).find((q) => q.step === a.step && q.staff === a.staff && Math.abs(at(a) + a.dur - at(q)) < EPS);
        if (b) {
          link(a, b);
          break;
        }
      }
    } else if (t.from) {
      const a = byId.get(t.from);
      if (!a) continue;
      const b = (byStaff.get(`${a.staff}|${a.step}`) ?? []).find((q) => q.m > a.m && Math.abs(at(a) + a.dur - at(q)) < EPS);
      if (b) link(a, b);
    } else if (t.to) {
      const b = byId.get(t.to);
      if (!b || b.on > 0) continue;
      const a = (byStaff.get(`${b.staff}|${b.step}`) ?? []).find((q) => q.m < b.m && Math.abs(at(q) + q.dur - at(b)) < EPS);
      if (a) link(a, b);
    }
  }
}

/** Follow the repeat signs and numbered endings. */
export function playOrder(ms: Measure[]): number[] {
  const out: number[] = [];
  let from = 0;
  let pass = 1;
  let i = 0;
  let guard = 0;
  while (i < ms.length && guard++ < ms.length * 8) {
    const m = ms[i];
    if (m.startRepeat && i > from) {
      from = i;
      pass = 1;
    }
    if (m.volta && !m.volta.includes(pass)) {
      i++;
      continue;
    }
    out.push(i);
    if (m.endRepeat) {
      const more = m.volta ? Math.max(...m.volta) >= pass && ms.slice(i + 1).some((q, k) => k < 8 && q.volta?.includes(pass + 1)) : pass < 2;
      if (more && pass < 5) {
        pass++;
        i = from;
        continue;
      }
      from = i + 1;
      pass = 1;
    } else if (m.volta && ms[i + 1] && !ms[i + 1].volta) {
      from = i + 1;
      pass = 1;
    }
    i++;
  }
  return out;
}

export const accOf = (h: Head): Acc => h.acc;
export { median };
