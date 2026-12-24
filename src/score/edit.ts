/**
 * Corrections. Each takes the facts and gives back new ones, leaving the old alone, so undo is just
 * keeping what was there before. Anything a person has set is marked so the reader never argues.
 */
import type { Music } from '../omr/compose';
import type { Acc, Clef, Ev, Facts, Head, Measure } from '../omr/model';

const event = (f: Facts, id: string, change: (e: Ev) => Ev | null): Facts => ({
  ...f,
  events: f.events.flatMap((e) => {
    if (e.id !== id) return [e];
    const n = change(e);
    return n ? [n] : [];
  }),
});
const bar = (f: Facts, m: number, change: (b: Measure) => Measure): Facts => ({ ...f, measures: f.measures.map((b, i) => (i === m ? change(b) : b)) });

export const eventOf = (f: Facts, headId: string): Ev | undefined => f.events.find((e) => e.id === headId || e.heads.some((h) => h.id === headId));

/** Move a note up or down the stave by lines and spaces. */
export function moveHead(f: Facts, headId: string, by: number): Facts {
  const e = eventOf(f, headId);
  if (!e) return f;
  const sys = f.systems[f.measures[e.m].system];
  const half = sys.staves[e.staff].sp / 2;
  return {
    ...event(f, e.id, (q) => ({
      ...q,
      heads: q.heads.map((h): Head => (h.id === headId ? { ...h, step: h.step + by, y: h.y - by * half, acc: null, fixed: true } : h)).sort((a, b) => a.step - b.step),
    })),
  };
}

/** Print an accidental beside a note, or take away whatever is there. */
export function setAccidental(f: Facts, headId: string, acc: Acc): Facts {
  const e = eventOf(f, headId);
  return e ? event(f, e.id, (q) => ({ ...q, heads: q.heads.map((h) => (h.id === headId ? { ...h, acc, fixed: true } : h)) })) : f;
}

export function setLength(f: Facts, evId: string, to: { base?: number; dots?: number; tuplet?: [number, number] | null }): Facts {
  return event(f, evId, (e) => ({ ...e, ...to, bar: false, grace: false, fixed: true }));
}

/** Take a note out. The last note of a chord takes the chord with it. */
export function removeHead(f: Facts, id: string): Facts {
  const e = eventOf(f, id);
  if (!e) return f;
  const ties = f.ties.filter((t) => t.from !== id && t.to !== id);
  return { ...event(f, e.id, (q) => (q.heads.length > 1 && q.id !== id ? { ...q, heads: q.heads.filter((h) => h.id !== id) } : null)), ties };
}

let serial = 0;
const fresh = (kind: string) => `${kind}${Date.now().toString(36)}${(serial++).toString(36)}`;

/** Put a note where someone has pointed. Joins a chord that is already standing there. */
export function addHead(f: Facts, m: number, staff: number, x: number, step: number, base = 2): { facts: Facts; id: string } {
  const s = f.systems[f.measures[m].system].staves[staff];
  const y = s.lines[4] - (step * s.sp) / 2;
  const head: Head = { id: fresh('n'), step, x, y, acc: null, conf: 1, fixed: true };
  const near = f.events.find((e) => e.m === m && e.staff === staff && e.kind === 'chord' && !e.grace && Math.abs(e.x - x) < s.sp * 0.9);
  if (near && !near.heads.some((h) => h.step === step)) {
    head.x = near.x;
    return { facts: event(f, near.id, (e) => ({ ...e, heads: [...e.heads, head].sort((a, b) => a.step - b.step) })), id: head.id };
  }
  const ev: Ev = { id: fresh('e'), m, staff, x, y, kind: 'chord', base, dots: 0, tuplet: null, stem: 0, group: -1, heads: [head], grace: false, fixed: true };
  const at = f.events.findIndex((e) => e.m > m || (e.m === m && e.staff === staff && e.x > x));
  const events = f.events.slice();
  events.splice(at < 0 ? events.length : at, 0, ev);
  return { facts: { ...f, events }, id: head.id };
}

export function addRest(f: Facts, m: number, staff: number, x: number, base = 2): { facts: Facts; id: string } {
  const s = f.systems[f.measures[m].system].staves[staff];
  const ev: Ev = { id: fresh('r'), m, staff, x, y: s.lines[2], kind: 'rest', base, dots: 0, tuplet: null, stem: 0, group: -1, heads: [], grace: false, fixed: true };
  return { facts: { ...f, events: [...f.events, ev] }, id: ev.id };
}

/** Hold a note over into the next of the same pitch, or strike that one afresh. */
export function toggleTie(f: Facts, headId: string, nextId: string | null): Facts {
  const had = f.ties.some((t) => t.from === headId);
  const ties = f.ties.filter((t) => t.from !== headId && !(had && nextId && t.to === nextId));
  const e = eventOf(f, headId);
  if (!had && e) ties.push({ from: headId, to: nextId, m: e.m });
  return { ...f, ties };
}

export const setTime = (f: Facts, m: number, time: [number, number] | undefined): Facts => bar(f, m, (b) => ({ ...b, time }));

/**
 * A key from this bar on. Every line of a page prints the key again, and if it was misread once it was
 * very likely misread each time, so the correction runs on until the page says something different.
 */
export function setKey(f: Facts, music: Music, m: number, line: number, key: number): Facts {
  const was = music.keyAt[m]?.[line] ?? 0;
  let on = true;
  return {
    ...f,
    measures: f.measures.map((b, i) => {
      if (i < m || !on) return b;
      const { lineOf } = f.systems[b.system];
      if (i > m && b.staves.some((s, k) => lineOf[k] === line && s.key !== undefined && s.key !== was)) {
        on = false;
        return b;
      }
      return { ...b, staves: b.staves.map((s, k) => ((i === m || s.key !== undefined) && (music.keyAt[m]?.[lineOf[k]] ?? 0) === was ? { ...s, key } : s)) };
    }),
  };
}

export const setRepeat = (f: Facts, m: number, side: 'startRepeat' | 'endRepeat', on: boolean): Facts => bar(f, m, (b) => ({ ...b, [side]: on }));

/** A clef from this bar on, in the same way. */
export function setClef(f: Facts, music: Music, m: number, line: number, clef: Clef): Facts {
  const was = music.clefAt[m]?.[line];
  const same = (c: Clef) => !!was && c.base === was.base && c.kind === was.kind;
  let on = true;
  return {
    ...f,
    measures: f.measures.map((b, i) => {
      const k = f.systems[b.system].lineOf.indexOf(line);
      if (i < m || !on || k < 0) return b;
      const at = b.staves[k].clefs;
      if (i > m && at.length && !same(at[0].clef)) {
        on = false;
        return b;
      }
      if (i > m && !at.length) return b;
      // A change of clef part of the way through the bar still stands.
      const rest = at.filter((c, j) => j > 0 || (i === m && c.x > b.x0 + (b.x1 - b.x0) * 0.4));
      if (i > m && rest.length) on = false;
      return { ...b, staves: b.staves.map((s, j) => (j === k ? { ...s, clefs: [{ x: b.x0, clef }, ...rest] } : s)) };
    }),
  };
}

export const CLEFS: Array<{ id: string; name: string; clef: Clef }> = [
  { id: 'G', name: 'Treble', clef: { base: 30, kind: 'G', oct: 0 } },
  { id: 'G8', name: 'Treble, octave down', clef: { base: 23, kind: 'G', oct: -1 } },
  { id: 'F', name: 'Bass', clef: { base: 18, kind: 'F', oct: 0 } },
  { id: 'A', name: 'Alto', clef: { base: 24, kind: 'C', oct: 0 } },
  { id: 'T', name: 'Tenor', clef: { base: 22, kind: 'C', oct: 0 } },
];
