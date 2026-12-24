/** Plane geometry shared by the readers. Everything is in page pixels, y down. */

export type Matrix = [number, number, number, number, number, number];

export const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A closed contour or an open polyline, as x0,y0,x1,y1,… */
export type Poly = number[];

export const boxOf = (polys: Poly[]): Box => {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of polys)
    for (let i = 0; i < p.length; i += 2) {
      if (p[i] < b.x0) b.x0 = p[i];
      if (p[i] > b.x1) b.x1 = p[i];
      if (p[i + 1] < b.y0) b.y0 = p[i + 1];
      if (p[i + 1] > b.y1) b.y1 = p[i + 1];
    }
  return b;
};

export const median = (v: number[]): number => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[s.length >> 1];
};

/** Collects path commands into flattened contours, applying a transform as it goes. */
export class PathSink {
  polys: Poly[] = [];
  curved = false;
  private cur: Poly = [];
  private x = 0;
  private y = 0;
  private sx = 0;
  private sy = 0;

  constructor(private m: Matrix) {}

  private push(x: number, y: number) {
    const m = this.m;
    this.cur.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
  }
  private end() {
    if (this.cur.length >= 4) this.polys.push(this.cur);
    this.cur = [];
  }
  moveTo(x: number, y: number) {
    this.end();
    this.push(x, y);
    this.x = this.sx = x;
    this.y = this.sy = y;
  }
  lineTo(x: number, y: number) {
    if (!this.cur.length) this.push(this.x, this.y);
    this.push(x, y);
    this.x = x;
    this.y = y;
  }
  curveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number, steps = 8) {
    if (!this.cur.length) this.push(this.x, this.y);
    this.curved = true;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const d = t * t * t;
      this.push(a * this.x + b * x1 + c * x2 + d * x, a * this.y + b * y1 + c * y2 + d * y);
    }
    this.x = x;
    this.y = y;
  }
  quadTo(x1: number, y1: number, x: number, y: number) {
    const { x: x0, y: y0 } = this;
    this.curveTo(
      x0 + (2 / 3) * (x1 - x0),
      y0 + (2 / 3) * (y1 - y0),
      x + (2 / 3) * (x1 - x),
      y + (2 / 3) * (y1 - y),
      x,
      y,
      5,
    );
  }
  close() {
    if (this.cur.length) this.push(this.sx, this.sy);
    this.end();
    this.x = this.sx;
    this.y = this.sy;
  }
  done(): Poly[] {
    this.end();
    return this.polys;
  }
}

const NUM = /[MLQCZHV]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

/** Run an SVG path string (absolute commands, as pdf.js writes them) into a sink. */
export function runSvgPath(d: string, sink: PathSink): void {
  const t = d.match(NUM) ?? [];
  let i = 0;
  let op = '';
  const n = () => Number(t[i++]);
  while (i < t.length) {
    if (/[A-Z]/i.test(t[i]) && !/^-?[\d.]/.test(t[i])) op = t[i++].toUpperCase();
    if (op === 'M') {
      sink.moveTo(n(), n());
      op = 'L';
    } else if (op === 'L') sink.lineTo(n(), n());
    else if (op === 'Q') sink.quadTo(n(), n(), n(), n());
    else if (op === 'C') sink.curveTo(n(), n(), n(), n(), n(), n());
    else if (op === 'Z') sink.close();
    else i++;
  }
}

/**
 * Ink coverage of a filled shape on an n×n grid stretched over its own box, 0–1, row-major.
 * Non-zero winding, sampled on scanlines — how a PDF viewer would fill it.
 */
export function coverage(polys: Poly[], box: Box, n: number, evenOdd = false): Float32Array {
  const S = 4;
  const rows = n * S;
  const out = new Float32Array(n * n);
  const w = box.x1 - box.x0 || 1e-6;
  const h = box.y1 - box.y0 || 1e-6;
  const cell = w / n;
  for (let r = 0; r < rows; r++) {
    const y = box.y0 + ((r + 0.5) / rows) * h;
    const hits: Array<[number, number]> = [];
    for (const p of polys) {
      const k = p.length;
      for (let i = 0; i < k; i += 2) {
        const xa = p[i];
        const ya = p[i + 1];
        const j = (i + 2) % k;
        const xb = p[j];
        const yb = p[j + 1];
        if (ya === yb) continue;
        const dir = ya < yb ? 1 : -1;
        if (dir > 0 ? y >= ya && y < yb : y >= yb && y < ya)
          hits.push([xa + ((y - ya) / (yb - ya)) * (xb - xa), dir]);
      }
    }
    if (hits.length < 2) continue;
    hits.sort((a, b) => a[0] - b[0]);
    let wind = 0;
    for (let i = 0; i + 1 < hits.length; i++) {
      wind += evenOdd ? 1 : hits[i][1];
      if (evenOdd ? wind % 2 === 0 : wind === 0) continue;
      const a = Math.max(0, hits[i][0] - box.x0);
      const b = Math.min(w, hits[i + 1][0] - box.x0);
      const row = Math.floor(r / S) * n;
      for (let c = Math.floor(a / cell); c < n && c * cell < b; c++)
        out[row + c] += Math.max(0, Math.min(b, (c + 1) * cell) - Math.max(a, c * cell)) / cell / S;
    }
  }
  return out;
}

/** Unsigned area of a filled shape, allowing for holes by orientation. */
export function areaOf(polys: Poly[]): number {
  let sum = 0;
  for (const p of polys) {
    let a = 0;
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length;
      a += p[i] * p[j + 1] - p[j] * p[i + 1];
    }
    sum += a / 2;
  }
  return Math.abs(sum);
}
