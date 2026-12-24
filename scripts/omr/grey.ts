import fs from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';

/** A picture file as the reader wants it: one byte a pixel. */
export async function grey(f: string) {
  const i = await loadImage(fs.readFileSync(f));
  const c = createCanvas(i.width, i.height);
  const g = c.getContext('2d');
  g.drawImage(i, 0, 0);
  const p = g.getImageData(0, 0, i.width, i.height).data;
  const d = new Uint8Array(i.width * i.height);
  for (let k = 0; k < d.length; k++) d[k] = p[k * 4] * 0.3 + p[k * 4 + 1] * 0.59 + p[k * 4 + 2] * 0.11;
  return { d, w: i.width, h: i.height };
}
