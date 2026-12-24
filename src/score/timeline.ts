/** The music laid out in time as it will be heard: repeats taken, ties joined, graces squeezed in. */
import type { Music, Note } from '../omr/compose';

export interface Sound {
  /** Quarter-notes from the start of the performance. */
  t: number;
  dur: number;
  midi: number;
  parts: string[];
}
/** A notehead lighting up. */
export interface Glow {
  t: number;
  end: number;
  id: string;
  parts: string[];
  midi: number;
}
export interface Step {
  /** Printed bar. */
  m: number;
  t: number;
  len: number;
}
export interface Timeline {
  sounds: Sound[];
  glows: Glow[];
  steps: Step[];
  clicks: Array<{ t: number; strong: boolean }>;
  total: number;
}

const GRACE = 0.14;

export function buildTimeline(music: Music, parts: Map<Note, string[]>, range: [number, number] | null): Timeline {
  const order = range ? music.bars.map((b) => b.m).filter((m) => m >= range[0] && m <= range[1]) : music.order;
  const byBar = new Map<number, Note[]>();
  for (const n of music.notes) {
    const l = byBar.get(n.m);
    if (l) l.push(n);
    else byBar.set(n.m, [n]);
  }
  const sounds: Sound[] = [];
  const glows: Glow[] = [];
  const steps: Step[] = [];
  const clicks: Timeline['clicks'] = [];
  /** Sounds still held, by the notehead that will carry them on. */
  const held = new Map<string, Sound>();
  let t = 0;
  for (const m of order) {
    const bar = music.bars[m];
    steps.push({ m, t, len: bar.len });
    const [n, d] = bar.time;
    const beat = (4 / d) * (d >= 8 && n % 3 === 0 && n > 3 ? 3 : 1);
    // A short first bar is the end of a bar: its beats are counted back from the barline.
    const full = (n * 4) / d;
    const lead = bar.len < full - 0.01 && steps.length === 1 ? full - bar.len : 0;
    for (let b = Math.ceil(lead / beat - 1e-6) * beat; b < lead + bar.len - 1e-6; b += beat) clicks.push({ t: t + b - lead, strong: b < 1e-6 });

    const notes = byBar.get(m) ?? [];
    const graces = new Map<string, Note[]>();
    for (const g of notes) {
      const who = parts.get(g) ?? [];
      if (g.grace) {
        const k = `${g.staff}|${g.on}`;
        graces.set(k, [...(graces.get(k) ?? []), g]);
        continue;
      }
      const at = t + g.on;
      glows.push({ t: at, end: at + g.dur, id: g.id, parts: who, midi: g.midi });
      const before = g.tied ? held.get(g.id) : undefined;
      let s: Sound;
      if (before && Math.abs(before.t + before.dur - at) < 0.02) {
        s = before;
        s.dur += g.dur;
      } else {
        s = { t: at, dur: g.dur, midi: g.midi, parts: who };
        sounds.push(s);
      }
      held.delete(g.id);
      if (g.next) held.set(g.next, s);
    }
    for (const list of graces.values()) {
      const xs = [...new Set(list.map((g) => g.ev))];
      list.forEach((g) => {
        const i = xs.indexOf(g.ev);
        const at = Math.max(0, t + g.on - (xs.length - i) * GRACE);
        const who = parts.get(g) ?? [];
        sounds.push({ t: at, dur: GRACE, midi: g.midi, parts: who });
        glows.push({ t: at, end: at + GRACE, id: g.id, parts: who, midi: g.midi });
      });
    }
    t += bar.len;
  }
  sounds.sort((a, b) => a.t - b.t);
  glows.sort((a, b) => a.t - b.t);
  return { sounds, glows, steps, clicks, total: t };
}
