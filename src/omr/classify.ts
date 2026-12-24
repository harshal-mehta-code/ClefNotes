/**
 * Naming a mark by its shape.
 *
 * Not a lookup of codepoints: a table of those is a list of the fonts somebody happened to have, and
 * the first score set in another one reads as an empty page. Every mark is compared — by outline, by
 * proportion and by size in staff spaces — with the same symbol as a dozen engraving fonts cut it.
 */
import { TEMPLATES } from './templates';

export const GRID = 12;

interface T {
  cls: string;
  w: number;
  h: number;
  ox: number;
  oy: number;
  g: Float32Array;
}

const ALL: T[] = [];
for (const [cls, list] of Object.entries(TEMPLATES))
  for (const [w, h, ox, oy, hex] of list) {
    const g = new Float32Array(GRID * GRID);
    for (let i = 0; i < g.length; i++) g[i] = parseInt(hex[i], 16) / 15;
    ALL.push({ cls, w, h, ox, oy, g });
  }

export interface Match {
  cls: string;
  cost: number;
  scale: number;
  ox: number;
  oy: number;
}

/**
 * Symbols that are legitimately printed small: grace and cue notes with everything attached to them,
 * and a clef changing mid-line. The rest have one size.
 */
const SHRINKS = /^(black|half|whole|flag|sharp|flat|natural|dsharp|dflat|clef|rest|dot|t\d|fermata|segno|coda)/;

/**
 * The best few names for a mark `w`×`h` staff spaces with the given coverage. Cost is 0 for a perfect
 * match; above about 0.6 the mark is something else.
 */
export function classify(w: number, h: number, g: Float32Array, only?: (cls: string) => boolean): Match[] {
  const best = new Map<string, Match>();
  const aspect = Math.log(w / h);
  for (const t of ALL) {
    if (only && !only(t.cls)) continue;
    const da = Math.abs(aspect - Math.log(t.w / t.h));
    if (da > 0.7) continue;
    // Judged on the longer side, which a thin symbol measures more reliably.
    const r = t.h > t.w ? Math.log(h / t.h) : Math.log(w / t.w);
    const lo = SHRINKS.test(t.cls) ? -0.7 : -0.35;
    if (r < lo || r > 0.35) continue;
    const size = Math.max(0, Math.abs(r) - 0.12) * (SHRINKS.test(t.cls) && r < 0 ? 0.3 : 1);
    let cost = da * 0.7 + size;
    const seen = best.get(t.cls);
    if (seen && cost >= seen.cost) continue;
    let d = 0;
    for (let i = 0; i < g.length; i++) d += Math.abs(g[i] - t.g[i]);
    cost += (d / g.length) * 2.2;
    if (!seen || cost < seen.cost) best.set(t.cls, { cls: t.cls, cost, scale: Math.exp(r), ox: t.ox, oy: t.oy });
  }
  return [...best.values()].sort((a, b) => a.cost - b.cost).slice(0, 4);
}
