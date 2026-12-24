/**
 * Mark a reading against the truth.
 *
 * Bars are lined up staff by staff with an alignment that tolerates a bar split or missed, then notes
 * are matched three ways: pitch alone, pitch and onset, and pitch, onset and duration together. A
 * tie, once joined, must be joined in both.
 */
import type { Music } from '../../src/omr/compose';

export interface TruthBar { notes: Array<{ midi: number; on: number; dur: number; grace: boolean; tie: boolean }>; len: number }
export interface Tally { truth: number; got: number; pitch: number; onset: number; full: number; tie: number; bars: number; barsRight: number }
export const zero = (): Tally => ({ truth: 0, got: 0, pitch: 0, onset: 0, full: 0, tie: 0, bars: 0, barsRight: 0 });
type N = { midi: number; on: number; dur: number; tie: boolean };

const count = (a: N[], b: N[], same: (x: N, y: N) => boolean) => {
  const left = [...b];
  let n = 0;
  for (const x of a) {
    const i = left.findIndex((y) => same(x, y));
    if (i >= 0) { left.splice(i, 1); n++; }
  }
  return n;
};
const pitch = (x: N, y: N) => x.midi === y.midi;
const onset = (x: N, y: N) => pitch(x, y) && Math.abs(x.on - y.on) < 0.03;
const full = (x: N, y: N) => onset(x, y) && Math.abs(x.dur - y.dur) < 0.03;

export function score(music: Music, truth: TruthBar[][], detail?: (s: string) => void): Tally {
  const t = zero();
  const lines = Math.max(truth.length, ...music.notes.map((n) => n.staff + 1));
  for (let s = 0; s < lines; s++) {
    const T = (truth[s] ?? []).map((b) => b.notes.filter((n) => !n.grace));
    const G: N[][] = music.bars.map(() => []);
    for (const n of music.notes) if (n.staff === s && !n.grace) G[n.m].push({ midi: n.midi, on: n.on, dur: n.dur, tie: n.tied });
    // Longest-common-path alignment of bars, scored by notes in common.
    const R = T.length, C = G.length;
    const f = Array.from({ length: R + 1 }, () => new Float64Array(C + 1));
    for (let i = 1; i <= R; i++) for (let j = 1; j <= C; j++)
      f[i][j] = Math.max(f[i - 1][j], f[i][j - 1], f[i - 1][j - 1] + count(T[i - 1], G[j - 1], full) + count(T[i - 1], G[j - 1], pitch) * 0.5 + 0.01);
    let i = R, j = C;
    const pairs: Array<[number, number]> = [];
    while (i && j) {
      if (f[i][j] === f[i - 1][j]) i--;
      else if (f[i][j] === f[i][j - 1]) j--;
      else pairs.unshift([--i, --j]);
    }
    t.truth += T.flat().length;
    t.got += G.flat().length;
    t.bars += R;
    for (const [a, b] of pairs) {
      const p = count(T[a], G[b], pitch), o = count(T[a], G[b], onset), u = count(T[a], G[b], full);
      t.pitch += p; t.onset += o; t.full += u;
      t.tie += count(T[a], G[b], (x, y) => full(x, y) && x.tie === y.tie);
      if (u === T[a].length && u === G[b].length) t.barsRight++;
      else if (detail) {
        const show = (l: N[]) => [...l].sort((x, y) => x.on - y.on || x.midi - y.midi).map((n) => `${n.midi}@${+n.on.toFixed(2)}/${+n.dur.toFixed(2)}`).join(' ');
        detail(`staff ${s} bar ${a} (got ${b}, p${music.notes.find((n) => n.m === b)?.page ?? '?'}) sure=${music.bars[b].sure} len=${music.bars[b].len}\n    T ${show(T[a])}\n    G ${show(G[b])}`);
      }
    }
  }
  return t;
}
export const add = (a: Tally, b: Tally) => { for (const k in a) (a as any)[k] += (b as any)[k]; return a; };
export const f1 = (hit: number, t: Tally) => (100 * 2 * hit) / Math.max(1, t.truth + t.got);
export const line = (name: string, t: Tally) =>
  `${name.padEnd(22)} notes ${String(t.truth).padStart(5)}/${String(t.got).padEnd(5)} pitch ${f1(t.pitch, t).toFixed(1).padStart(5)}  +onset ${f1(t.onset, t).toFixed(1).padStart(5)}  +length ${f1(t.full, t).toFixed(1).padStart(5)}  +ties ${f1(t.tie, t).toFixed(1).padStart(5)}  bars right ${((100 * t.barsRight) / Math.max(1, t.bars)).toFixed(1).padStart(5)}%`;
