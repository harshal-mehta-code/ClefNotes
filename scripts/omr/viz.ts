/** node viz.mjs FILE.pdf PAGE OUT.png [x0 y0 x1 y1]: the page with what was read drawn over it. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { compose } from '../../src/omr/compose';
import { layoutPages } from '../../src/omr/layout';
import { readSymbols } from '../../src/omr/vector';
import { PAGE_WIDTH, scenes } from './pdf';

const [file, pg, out, ...crop] = process.argv.slice(2);
const page = Number(pg);
const tmp = `${out}.base`;
execFileSync('pdftoppm', ['-png', '-singlefile', '-f', String(page + 1), '-l', String(page + 1), '-scale-to-x', String(PAGE_WIDTH), '-scale-to-y', '-1', file, tmp]);
const img = await loadImage(fs.readFileSync(`${tmp}.png`));
fs.rmSync(`${tmp}.png`);
const pages = (await scenes(file)).map(readSymbols);
const facts = layoutPages(pages);
const music = compose(facts);
const p = pages[page];
const [x0, y0, x1, y1] = crop.length ? crop.map(Number) : [0, 0, img.width, img.height];
const k = 1;
const c = createCanvas((x1 - x0) * k, (y1 - y0) * k);
const g = c.getContext('2d');
g.scale(k, k); g.translate(-x0, -y0);
g.globalAlpha = 0.55; g.fillStyle = '#fff'; g.drawImage(img, 0, 0); g.globalAlpha = 1;
g.lineWidth = 2; g.font = '15px sans-serif';
for (const b of p.beams) { g.strokeStyle = '#0a0'; g.beginPath(); g.moveTo(b.x0, b.y0); g.lineTo(b.x1, b.y1); g.stroke(); }
for (const b of p.curves) { g.strokeStyle = '#f80'; g.beginPath(); g.moveTo(b.x0, b.y0); g.quadraticCurveTo((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2 + b.bow * 2, b.x1, b.y1); g.stroke(); }
for (const s of p.syms) if (!/black|half|whole/.test(s.cls)) { g.strokeStyle = '#08f'; g.strokeRect(s.x0 - 1, s.y0 - 1, s.x1 - s.x0 + 2, s.y1 - s.y0 + 2); g.fillStyle = '#08f'; g.fillText(s.cls, s.x0, s.y0 - 3); }
facts.measures.forEach((m, i) => { if (m.page !== page) return; const s = facts.systems[m.system].staves; g.strokeStyle = music.bars[i].sure ? '#0808' : '#f00'; g.strokeRect(m.x0 + 3, s[0].lines[0] - 4, m.x1 - m.x0 - 6, s[s.length - 1].lines[4] - s[0].lines[0] + 8); g.fillStyle = '#808'; g.fillText(`${i}:${music.bars[i].time.join('/')}${m.startRepeat ? ' |:' : ''}${m.endRepeat ? ' :|' : ''} k${music.keyAt[i]}`, m.x0 + 6, s[0].lines[0] - 8); });
for (const e of facts.events) { if (facts.measures[e.m].page !== page) continue; const t = music.timing.get(e.id)!; g.fillStyle = e.grace ? '#999' : ['#d00', '#00c', '#080'][t.voice]; for (const h of e.heads) { g.beginPath(); g.arc(h.x, h.y, 5, 0, 7); g.fill(); } const y = e.kind === 'rest' ? e.y : e.stem > 0 ? Math.max(...e.heads.map((h) => h.y)) + 30 : Math.min(...e.heads.map((h) => h.y)) - 18; g.fillText(`${+t.on.toFixed(2)}/${+t.dur.toFixed(2)}`, e.x - 14, y); if (e.kind === 'rest') { g.beginPath(); g.arc(e.x, e.y, 4, 0, 7); g.fill(); } }
fs.writeFileSync(out, c.toBuffer('image/png'));
process.exit(0);
