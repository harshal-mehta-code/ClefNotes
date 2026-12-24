/** What to call things. */
import type { Music, Note } from '../omr/compose';
import type { Ev } from '../omr/model';

const LETTER = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const SIGNS: Record<string, string> = { '-2': '𝄫', '-1': '♭', '0': '', '1': '♯', '2': '𝄪' };

const letter = (n: Note) => LETTER[(((n.midi - n.alter) % 12) + 12) % 12];
export const signOf = (a: number) => SIGNS[a] ?? '';
export const letterName = (n: Note) => 'CDEFGAB'[letter(n)] + signOf(n.alter);
export const fullName = (n: Note) => letterName(n) + (Math.floor((n.midi - n.alter) / 12) - 1);

/** Movable do: the tonic of the key is always do. */
export function solfa(n: Note, key: number): string {
  const tonic = (((key * 4) % 7) + 7) % 7;
  const d = (letter(n) - tonic + 7) % 7;
  const home = key > 0 ? ([3, 0, 4, 1, 5, 2, 6].slice(0, key).includes(letter(n)) ? 1 : 0) : [6, 2, 5, 1, 4, 0, 3].slice(0, -key).includes(letter(n)) ? -1 : 0;
  const off = n.alter - home;
  if (off > 0) return ['di', 'ri', 'mi', 'fi', 'si', 'li', 'ti'][d];
  if (off < 0) return ['do', 'ra', 'me', 'fa', 'se', 'le', 'te'][d];
  return ['do', 're', 'mi', 'fa', 'so', 'la', 'ti'][d];
}

export const LENGTHS = ['whole', 'half', 'quarter', 'eighth', 'sixteenth', '32nd', '64th', '128th'];
export function lengthName(e: Ev): string {
  if (e.bar) return 'whole-bar';
  const base = e.base < 0 ? 'double whole' : (LENGTHS[e.base] ?? '');
  return `${['', 'dotted ', 'double-dotted '][e.dots] ?? ''}${base}${e.tuplet ? (e.tuplet[0] === 3 ? ' triplet' : ` (${e.tuplet[0]} in ${e.tuplet[1]})`) : ''}`;
}

const MAJOR = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
const MINOR = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'];
export const keyName = (k: number) => `${k === 0 ? 'No sharps or flats' : `${Math.abs(k)} ${k > 0 ? 'sharp' : 'flat'}${Math.abs(k) > 1 ? 's' : ''}`} (${MAJOR[k + 7]}, ${MINOR[k + 7]} minor)`;

/**
 * Bar numbers as a publisher counts them: an upbeat is nought, a bar a repeat cuts in two is one, and
 * a rest of eight bars is eight.
 */
export function barNumbers(music: Music): number[] {
  let next = 1;
  let part = 0;
  return music.bars.map((b, i) => {
    const full = (b.time[0] * 4) / b.time[1];
    if (i === 0 && b.len < full - 0.01) return 0;
    if (part && Math.abs(part + b.len - full) < 0.01) {
      part = 0;
      return next - 1;
    }
    part = b.len < full - 0.01 ? b.len : 0;
    const at = next;
    next += Math.max(1, Math.round(b.len / full));
    return at;
  });
}
