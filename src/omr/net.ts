/** Runs the small network that finds marks in pictures. The arithmetic is WebAssembly; see scripts/omr/net.c. */
import { BLOCKS, MAPS, PLAIN, SIMD, SIZE, WEIGHTS } from './netdata';
import type { Ink } from './flatten';

const bytes = (b64: string): Uint8Array => {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};

interface Runner {
  memory: WebAssembly.Memory;
  run: (ink: number, W: number, H: number, wt: number, work: number, out: number, want: number) => number;
}
let ready: Promise<Runner> | null = null;
let weights: Float32Array | null = null;

async function load(): Promise<Runner> {
  const simd = bytes(SIMD);
  const code = WebAssembly.validate(simd as BufferSource) ? simd : bytes(PLAIN);
  const memory = new WebAssembly.Memory({ initial: 32, maximum: 16384 });
  const { instance } = await WebAssembly.instantiate(code as BufferSource, { env: { memory } });
  const raw = new Int16Array(bytes(WEIGHTS).buffer);
  weights = new Float32Array(raw.length);
  let at = 0;
  for (const [n, step] of BLOCKS) for (const end = at + n; at < end; at++) weights[at] = raw[at] * step;
  return { memory, run: instance.exports.run as Runner['run'] };
}

/** Planes the kernel writes: the maps, padded to a multiple of four. */
const PLANES = (MAPS.length + 3) & ~3;

export interface Maps {
  w: number;
  h: number;
  /** One plane of w×h per map; a logit z is stored as (z + 8) × 16. */
  data: Uint8Array;
}

/** `want` marks, per cell of the answer, where an answer is needed at all. */
export async function look(ink: Ink, want?: Uint8Array): Promise<Maps> {
  const { memory, run } = await (ready ??= load());
  const w = (ink.w + 1) >> 1;
  const h = (ink.h + 1) >> 1;
  const base = 1 << 16;
  const wt = base;
  const src = wt + weights!.length * 4;
  const mask = src + ink.d.length * 4;
  const out = mask + w * h;
  const work = (out + w * h * PLANES + 15) & ~15;
  const need = work + (32 * (SIZE[0] + SIZE[1] + SIZE[2] * 4) + SIZE[2]) * w * 4 + SIZE[2] * 4 + 64;
  const short = need - memory.buffer.byteLength;
  if (short > 0) memory.grow(Math.ceil(short / 65536));
  const f = new Float32Array(memory.buffer);
  f.set(weights!, wt >> 2);
  f.set(ink.d, src >> 2);
  const u = new Uint8Array(memory.buffer);
  if (want) u.set(want, mask);
  u.fill(0, out, out + w * h * PLANES);
  run(src, ink.w, ink.h, wt, work, out, want ? mask : 0);
  return { w, h, data: u.slice(out, out + w * h * MAPS.length) };
}
