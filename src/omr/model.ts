/**
 * What is written on the page, once marks have become music — but before anyone has worked out when
 * anything happens. These are the facts a person can check by looking, and so they are also what a
 * person can correct; `compose` turns them into sound and can be re-run after every correction.
 */

/** Pitch of the bottom staff line, as letters counted from C0 (C4 = 28). E4 for treble. */
export interface Clef {
  base: number;
  kind: 'G' | 'F' | 'C' | 'P';
  /** Octave shift from a small 8: -1 under, +1 over. */
  oct: number;
}

export type Acc = -2 | -1 | 0 | 1 | 2 | null;

export interface Head {
  id: string;
  /** Half-spaces above the bottom line. */
  step: number;
  x: number;
  y: number;
  /** What is printed beside this very note; null when nothing is. */
  acc: Acc;
  conf: number;
  /** Set when a person said so, and never overruled afterwards. */
  fixed?: boolean;
}

export interface Ev {
  id: string;
  /** Index into `Facts.measures`. */
  m: number;
  /** Position of the staff within its system. */
  staff: number;
  x: number;
  y: number;
  kind: 'chord' | 'rest';
  /** 0 whole, 1 half, 2 quarter, 3 eighth, … −1 breve. */
  base: number;
  dots: number;
  /** n notes in the time of k. */
  tuplet: [number, number] | null;
  /** Whole-bar rest: as long as the bar is. */
  bar?: boolean;
  stem: 1 | -1 | 0;
  /** Beamed together with. */
  group: number;
  heads: Head[];
  grace: boolean;
  fixed?: boolean;
}

export interface StaffInMeasure {
  /** Clefs taking effect, with where. The first may apply from the start of the bar. */
  clefs: Array<{ x: number; clef: Clef }>;
  /** Key signature printed here, in sharps; undefined when nothing is printed. */
  key?: number;
}

export interface Measure {
  page: number;
  system: number;
  x0: number;
  x1: number;
  /** Time signature printed here. */
  time?: [number, number];
  staves: StaffInMeasure[];
  startRepeat: boolean;
  endRepeat: boolean;
  /** Double or final bar at the right. */
  strong: boolean;
  /** Numbered ending over this bar: 1, 2… */
  volta?: number[];
  /** How many bars of rest this one stands for. */
  multi?: number;
}

export interface StaffBox {
  lines: number[];
  sp: number;
  x0: number;
  x1: number;
}
export interface SystemBox {
  page: number;
  x0: number;
  x1: number;
  staves: StaffBox[];
  /** Text printed to the left of each staff. */
  labels: string[];
  /** Text printed between each staff and the next: the name of an instrument written on two. */
  between: string[];
  /** Which printed line of the score each staff continues, when systems differ in size. */
  lineOf: number[];
}

/** An arc from one note to another, or off the end of the line. */
export interface Tie {
  from: string | null;
  to: string | null;
  m: number;
}

export interface Facts {
  systems: SystemBox[];
  measures: Measure[];
  events: Ev[];
  ties: Tie[];
  /** Quarter-notes a minute, if the page says. */
  tempo: number | null;
  /** Anything said about the score as a whole that may help name it. */
  title: string | null;
}
