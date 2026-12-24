/**
 * node photobench.mjs PICTURES TRUTHS [filter] [-v]: read photographed and scanned pages and mark them.
 * PICTURES/<work>_<engraver>/<kind>-<page>.jpg, TRUTHS/<work>/truth.json
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { compose } from '../../src/omr/compose';
import { layoutPages } from '../../src/omr/layout';
import { readPicture } from '../../src/omr/raster';
import type { PageSymbols } from '../../src/omr/symbols';
import { add, line, score, zero, type Tally } from './score';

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
const args = process.argv.slice(2);
const shard = args.find((a) => a.startsWith('--shard='));
if (!shard) {
  const N = Number(process.env.JOBS ?? 4);
  const outs = await Promise.all([...Array(N).keys()].map((i) => new Promise<string>((done) => {
    let o = '';
    const c = spawn(process.execPath, [process.argv[1], ...args, `--shard=${i}/${N}`]);
    c.stdout.on('data', (d) => (o += d)); c.stderr.on('data', (d) => (o += d)); c.on('close', () => done(o));
  })));
  const rows: string[] = [], by = new Map<string, Tally>(), all = zero();
  let ms = 0, pages = 0;
  for (const l of outs.join('').split('\n')) {
    if (!l.startsWith('#')) { if (l) rows.push(l); continue; }
    const r = JSON.parse(l.slice(1));
    ms += r.ms; pages += r.pages;
    for (const [k, t] of r.by) { add(all, t); add(by.get(k) ?? (by.set(k, zero()), by.get(k)!), t); }
  }
  console.log((args.includes('-v') ? rows : rows.sort()).join('\n'));
  for (const [k, t] of [...by].sort()) console.log(line(`== ${k}`, t));
  console.log(line('== all', all), `${(ms / pages).toFixed(0)} ms/page`);
  process.exit(0);
}
const [me, of] = shard.slice(8).split('/').map(Number);
const [pics, truths, filter = ''] = args.filter((a) => !a.startsWith('-'));
const by = new Map<string, Tally>();
let ms = 0, pages = 0, nth = 0;
for (const dir of fs.readdirSync(pics).sort()) {
  const work = dir.slice(0, dir.lastIndexOf('_'));
  const files = fs.readdirSync(path.join(pics, dir));
  for (const kind of ['photo', 'scan']) {
    const name = `${dir}/${kind}`;
    if (!name.includes(filter) || nth++ % of !== me) continue;
    try {
      const t0 = performance.now();
      const got: PageSymbols[] = [];
      for (const f of files.filter((q) => q.startsWith(kind)).sort()) {
        const p = await readPicture(await grey(path.join(pics, dir, f)));
        if (p) got.push(p.symbols); else console.log(`${name} ${f}: no staves`);
        pages++;
      }
      const music = compose(layoutPages(got));
      ms += performance.now() - t0;
      const t = score(music, JSON.parse(fs.readFileSync(path.join(truths, work, 'truth.json'), 'utf8')), args.includes('-v') ? (s) => console.log(s) : undefined);
      console.log(line(name, t));
      add(by.get(kind) ?? (by.set(kind, zero()), by.get(kind)!), t);
    } catch (e) { console.log(`${name} FAILED`, (e as Error).stack?.split('\n').slice(0, 4).join('\n')); }
  }
}
console.log('#' + JSON.stringify({ by: [...by], ms, pages }));
process.exit(0);
