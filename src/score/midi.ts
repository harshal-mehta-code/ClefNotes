/** A standard MIDI file: one track to a part, repeats written out. */
import type { Timeline } from './timeline';
import type { Part } from './parts';

const PPQ = 480;
const vlq = (n: number): number[] => {
  const out = [n & 127];
  while ((n >>= 7)) out.unshift((n & 127) | 128);
  return out;
};
const text = (s: string) => [...new TextEncoder().encode(s)];
const chunk = (id: string, data: number[]) => [...text(id), (data.length >>> 24) & 255, (data.length >>> 16) & 255, (data.length >>> 8) & 255, data.length & 255, ...data];

export function toMidi(title: string, line: Timeline, parts: Part[], bpm: number): Uint8Array {
  const us = Math.round(60e6 / bpm);
  const name = text(title);
  const head = [0, 0xff, 3, ...vlq(name.length), ...name, 0, 0xff, 0x51, 3, us >> 16, (us >> 8) & 255, us & 255, 0, 0xff, 0x2f, 0];
  const tracks = parts.map((p, i) => {
    const ch = i % 15 >= 9 ? (i % 15) + 1 : i % 15;
    const evs: Array<{ t: number; off: boolean; midi: number }> = [];
    for (const s of line.sounds) {
      if (!s.parts.includes(p.id)) continue;
      const t = Math.round(s.t * PPQ);
      evs.push({ t, off: false, midi: s.midi }, { t: Math.max(t + 1, Math.round((s.t + s.dur) * PPQ) - 2), off: true, midi: s.midi });
    }
    evs.sort((a, b) => a.t - b.t || Number(b.off) - Number(a.off));
    const n = text(p.name);
    const d = [0, 0xff, 3, ...vlq(n.length), ...n];
    let now = 0;
    for (const e of evs) {
      d.push(...vlq(e.t - now), (e.off ? 0x80 : 0x90) | ch, e.midi & 127, e.off ? 0 : 84);
      now = e.t;
    }
    d.push(0, 0xff, 0x2f, 0);
    return chunk('MTrk', d);
  });
  return new Uint8Array([...chunk('MThd', [0, 1, 0, tracks.length + 1, PPQ >> 8, PPQ & 255]), ...chunk('MTrk', head), ...tracks.flat()]);
}
