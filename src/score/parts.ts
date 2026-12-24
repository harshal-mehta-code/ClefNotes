/**
 * Who sings or plays what.
 *
 * A choir copy prints four people on two staves; a piano is one person on two. Either way a part is
 * what one person has to learn, so the page's own names, clefs and stem directions are used to work
 * out the parts as soon as a score is read. Nothing has to be tagged by hand.
 */
import type { Music, Note } from '../omr/compose';
import type { Facts } from '../omr/model';

export interface Part {
  id: string;
  name: string;
  /** Line of the full score, from the top. */
  staff: number;
  /** Which of two people sharing the staff, or null when it belongs to one. */
  half: 'upper' | 'lower' | null;
}

export interface PartChoices {
  names: Record<string, string>;
  /** Staves someone has said do, or do not, hold two parts. */
  split: Record<number, boolean>;
}

const VOICES: Array<[RegExp, string]> = [
  [/^(sopranos?|sop|s)$/i, 'Soprano'], [/^(mezzo|mezzos|ms)$/i, 'Mezzo'], [/^(altos?|alt|a|contralto)$/i, 'Alto'],
  [/^(tenors?|ten|t|tenore)$/i, 'Tenor'], [/^(leads?|ld)$/i, 'Lead'], [/^(baritones?|bari|bar)$/i, 'Baritone'],
  [/^(bass|basses|basso|b)$/i, 'Bass'],
];
const voiceName = (w: string) => VOICES.find(([re]) => re.test(w.replace(/[.,/&+]/g, '')))?.[1] ?? null;

/** Two singers named beside one staff. */
function twoNames(label: string): [string, string] | null {
  const words = label.split(/[\s/&+,]+/).filter(Boolean);
  const all = words.length === 1 && /^[satb]{2}$/i.test(words[0]) ? words[0].split('') : words;
  const names = all.map(voiceName);
  if (names.length === 2 && names[0] && names[1] && names[0] !== names[1]) return [names[0], names[1]];
  // "Tenor 1 2", "Soprano I II"
  const m = /^(.*?)\s*(1|I)\s*[\s/&+,-]\s*(2|II)$/i.exec(label);
  if (m && m[1]) return [`${m[1]} 1`, `${m[1]} 2`];
  return null;
}

const KEYS = /^(piano|pno|pianoforte|organ|org|harp|keyboard|kbd|klavier|cembalo|harpsichord|accordion|celesta)\b/i;

export function findParts(facts: Facts, music: Music, choices: PartChoices): Part[] {
  const count = Math.max(0, ...facts.systems.map((s) => s.staves.length));
  if (!count) return [];
  const full = facts.systems.filter((s) => s.staves.length === count);
  // Names are printed in full the first time and shortened after; the longest is the fullest.
  const best = (pick: (s: (typeof full)[0]) => string | undefined) => full.map((s) => pick(s) ?? '').reduce((a, b) => (a || b), '');
  const label = [...Array(count).keys()].map((i) => best((s) => s.labels[i]).replace(/\s+/g, ' ').trim());
  const between = [...Array(Math.max(0, count - 1)).keys()].map((i) => best((s) => s.between?.[i]).trim());

  const stat = label.map((_, i) => {
    const mine = music.notes.filter((n) => n.staff === i && !n.grace);
    const bars = new Set(mine.map((n) => n.m)).size || 1;
    return {
      two: new Set(mine.filter((n) => n.voice > 0).map((n) => n.m)).size / bars,
      big: mine.filter((n) => n.of > 2).length / (mine.length || 1),
      pairs: mine.filter((n) => n.of === 2).length / (mine.length || 1),
      clef: music.clefAt[0]?.[i]?.kind ?? 'G',
    };
  });

  // Staves belonging to one keyboard.
  const hand = new Map<number, 'right' | 'left'>();
  for (let i = 0; i + 1 < count; i++) {
    if (hand.has(i)) continue;
    const named = !!between[i] || KEYS.test(label[i]);
    const plain = !label[i] && !label[i + 1];
    const chordal = stat[i].big + stat[i + 1].big > 0.04;
    const singers = twoNames(label[i]) || twoNames(label[i + 1]);
    if (!singers && (named || (plain && (chordal || (count === 2 && stat[i].two < 0.5 && stat[i + 1].two < 0.5)) && (count - i === 2 || count === 2)))) {
      hand.set(i, 'right');
      hand.set(i + 1, 'left');
    }
  }

  const splits = label.map((l, i) => choices.split[i] ?? (!hand.has(i) && stat[i].big < 0.06 && (!!twoNames(l) || stat[i].two > 0.5 || stat[i].two + stat[i].pairs > 0.7)));
  const shared = splits.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  // Two staves of two, with nothing said: a hymn.
  const hymn = shared.length === 2 && shared.every((i) => !label[i]) && stat[shared[0]].clef === 'G' && stat[shared[1]].clef === 'F';
  const octave = hymn && (music.clefAt[0]?.[shared[0]]?.oct ?? 0) < 0;

  const out: Part[] = [];
  label.forEach((l, i) => {
    const push = (half: Part['half'], name: string) => {
      const id = half ? `${i}${half[0]}` : `${i}`;
      out.push({ id, staff: i, half, name: choices.names[id] ?? name });
    };
    if (splits[i]) {
      const two =
        twoNames(l) ??
        (hymn ? (octave ? (i === shared[0] ? ['Tenor', 'Lead'] : ['Baritone', 'Bass']) : i === shared[0] ? ['Soprano', 'Alto'] : ['Tenor', 'Bass']) : l ? [`${l}, upper`, `${l}, lower`] : ['Upper', 'Lower']);
      push('upper', two[0]);
      push('lower', two[1]);
    } else if (hand.has(i)) push(null, hand.get(i) === 'right' ? 'Right hand' : 'Left hand');
    else push(null, l.length < 2 ? (voiceName(l) ?? (count === 1 ? 'Melody' : `Staff ${i + 1}`)) : l);
  });
  // Two parts with one name cannot be told apart.
  const seen = new Map<string, number>();
  for (const p of out) {
    const n = (seen.get(p.name) ?? 0) + 1;
    seen.set(p.name, n);
    if (n > 1) p.name = `${p.name} ${n}`;
  }
  return out;
}

/** Which parts each note belongs to. One note on a shared staff is a unison: both have it. */
export function assign(music: Music, parts: Part[]): Map<Note, string[]> {
  const by = new Map<number, Part[]>();
  for (const p of parts) by.set(p.staff, [...(by.get(p.staff) ?? []), p]);
  const twoVoiced = new Set<string>();
  for (const n of music.notes) if (n.voice > 0) twoVoiced.add(`${n.m}|${n.staff}`);
  const out = new Map<Note, string[]>();
  for (const n of music.notes) {
    const here = by.get(n.staff) ?? [];
    if (here.length < 2) {
      out.set(n, here.map((p) => p.id));
      continue;
    }
    const upper = here[0].id;
    const lower = here[1].id;
    if (twoVoiced.has(`${n.m}|${n.staff}`)) out.set(n, [n.voice === 0 ? upper : lower]);
    else if (n.of === 1) out.set(n, [upper, lower]);
    else out.set(n, n.nth === n.of - 1 ? [upper] : n.nth === 0 ? [lower] : [upper, lower]);
  }
  return out;
}
