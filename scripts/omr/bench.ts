/** node bench.mjs DIR [filter] [-v]: read every PDF under DIR/<set>/<work>/ and mark it. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { compose } from '../../src/omr/compose';
import { layoutPages } from '../../src/omr/layout';
import { readSymbols } from '../../src/omr/vector';
import { scenes } from './pdf';
import { add, line, score, zero, type Tally } from './score';

// Four engraver-and-work pairs at a time; each shard prints its rows and hands back its totals.
const args = process.argv.slice(2);
const shard = args.find((a) => a.startsWith('--shard='));
if (!shard) {
  const N = 4;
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
  const verb = args.includes('-v');
  console.log((verb ? rows : rows.sort()).join('\n'));
  for (const [k, t] of [...by].sort()) console.log(line(`== ${k}`, t));
  console.log(line('== all', all), `${(ms / pages).toFixed(0)} ms/page`);
  process.exit(0);
}
const [me, of] = shard.slice(8).split('/').map(Number);
let nth = 0;
const verbose = args.includes('-v');
const [dir, filter = ''] = args.filter((a) => !a.startsWith('-'));
const by = new Map<string, Tally>();
let ms = 0, pages = 0;
for (const work of fs.readdirSync(dir).sort()) {
  const truth = path.join(dir, work, 'truth.json');
  if (!fs.existsSync(truth)) continue;
  for (const eng of ['ms', 'ly', 'vrv']) {
    const file = path.join(dir, work, `${eng}.pdf`);
    if (!`${work}/${eng}`.includes(filter) || !fs.existsSync(file) || nth++ % of !== me) continue;
    try {
      const sc = await scenes(file);
      const t0 = performance.now();
      const facts = layoutPages(sc.map(readSymbols));
      const music = compose(facts);
      ms += performance.now() - t0; pages += sc.length;
      const t = score(music, JSON.parse(fs.readFileSync(truth, 'utf8')), verbose ? (s) => console.log(s) : undefined);
      console.log(line(`${work}/${eng}`, t) + ` ${(performance.now() - t0).toFixed(0)}ms`);
      add(by.get(eng) ?? (by.set(eng, zero()), by.get(eng)!), t);
    } catch (e) { console.log(`${work}/${eng} FAILED`, (e as Error).stack?.split('\n').slice(0, 4).join('\n')); }
  }
}
console.log('#' + JSON.stringify({ by: [...by], ms, pages }));
process.exit(0);
