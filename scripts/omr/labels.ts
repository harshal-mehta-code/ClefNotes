/**
 * node labels.mjs DIR OUT [shard n]: every PDF page under DIR as a grey PNG plus what stands where on it.
 *
 * The reader for engraved PDFs knows exactly where every mark is, which makes it the teacher for the
 * network that has to find the same marks in photographs.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { layoutPages } from '../../src/omr/layout';
import { readSymbols } from '../../src/omr/vector';
import { PAGE_WIDTH, scenes } from './pdf';

const [dir, out, me = '0', of = '1'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
let nth = 0;
for (const work of fs.readdirSync(dir).sort())
  for (const eng of ['ms', 'ly', 'vrv']) {
    const file = path.join(dir, work, `${eng}.pdf`);
    if (!fs.existsSync(file) || nth++ % Number(of) !== Number(me)) continue;
    try {
      const pages = (await scenes(file)).map(readSymbols);
      const r = (v: number) => Math.round(v * 10) / 10;
      pages.forEach((p, i) => {
        if (!p.staves.length) return;
        const name = path.join(out, `${work}_${eng}_${i}`);
        if (fs.existsSync(`${name}.json`)) return;
        // Only beams the layout believed in: an underline is not one.
        const ev = layoutPages([p]).events;
        const beams = p.beams.filter((b) => ev.some((e) => e.group >= 0 && e.x > b.x0 - 40 && e.x < b.x1 + 40));
        execFileSync('pdftoppm', ['-png', '-gray', '-singlefile', '-f', String(i + 1), '-l', String(i + 1), '-scale-to-x', String(PAGE_WIDTH), '-scale-to-y', '-1', file, name]);
        fs.writeFileSync(`${name}.json`, JSON.stringify({
          staves: p.staves.map((s) => ({ y: s.lines.map(r), sp: s.sp, x0: r(s.x0), x1: r(s.x1) })),
          syms: p.syms.filter((s) => s.conf > 0.4).map((s) => [s.cls, r(s.x0), r(s.y0), r(s.x1), r(s.y1), r(s.rx), r(s.ry), r(s.scale * 10) / 10]),
          // Bar numbers, tuplet numbers and fingerings are often set in a text face.
          digits: p.words.filter((w) => /^\d$/.test(w.text)).map((w) => [Number(w.text), r(w.x0), r(w.y0), r(w.x1), r(w.y1)]),
          vlines: p.vlines.map((v) => [r(v.x), r(v.y0), r(v.y1), r(v.w)]),
          beams: beams.map((b) => [r(b.x0), r(b.y0), r(b.x1), r(b.y1), r(b.t)]),
          curves: p.curves.map((c) => [r(c.x0), r(c.y0), r(c.x1), r(c.y1), r(c.bow)]),
        }));
      });
    } catch (e) { console.log(work, eng, (e as Error).message); }
  }
process.exit(0);
