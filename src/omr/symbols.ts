/**
 * What both readers — the one for PDFs and the one for pictures — hand to the assembler: the marks on
 * a page, named, in page pixels, with no opinion yet about what they add up to.
 */
import type { Box } from './geom';

export interface StaffLines {
  /** Y of the five lines, top to bottom. */
  lines: number[];
  /** Distance between neighbouring lines: the unit everything on a page is measured in. */
  sp: number;
  x0: number;
  x1: number;
}

export interface Sym extends Box {
  cls: string;
  /** The point the symbol names: a notehead's middle, a flat's bowl, a clef's line. */
  rx: number;
  ry: number;
  /** Size against the font's normal, 1 = full size. Grace and cue notes come out around 0.65. */
  scale: number;
  /** 0–1, how sure the reader is. */
  conf: number;
}

export interface VLine {
  x: number;
  y0: number;
  y1: number;
  w: number;
}
export interface HLine {
  y: number;
  x0: number;
  x1: number;
  w: number;
}
export interface Beam {
  x0: number;
  x1: number;
  /** Centre height at each end. */
  y0: number;
  y1: number;
  t: number;
}
/** A slur or a tie. */
export interface Curve {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Signed height of the middle over the ends; negative bows upward. */
  bow: number;
}
export interface Word extends Box {
  text: string;
  size: number;
}

export interface PageSymbols {
  width: number;
  height: number;
  staves: StaffLines[];
  syms: Sym[];
  vlines: VLine[];
  hlines: HLine[];
  beams: Beam[];
  curves: Curve[];
  /** Thin straight lines at an angle: tuplet brackets, hairpins. */
  slants: Array<{ x0: number; y0: number; x1: number; y1: number }>;
  words: Word[];
  /** Read from the file's own shapes rather than from pixels. */
  exact: boolean;
}

export const isHead = (c: string): boolean =>
  c === 'black' || c === 'half' || c === 'whole' || c === 'breve' || c === 'xhead';
