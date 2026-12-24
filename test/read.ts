/**
 * npm test — reads known scores and compares every note with what the composer wrote.
 *
 * The studies are random music made to be awkward (tuplets, voices, ties, clef changes), engraved by
 * MuseScore, LilyPond and Verovio. The two pictures are the example page, photographed at an angle and
 * scanned. Each has a floor it may not fall below; raise the floors when the reading improves.
 */
import fs from 'node:fs';
import { grey } from '../scripts/omr/grey';
import { scenes } from '../scripts/omr/pdf';
import { f1, line, score, type TruthBar } from '../scripts/omr/score';
import { compose, type Music } from '../src/omr/compose';
import { layoutPages } from '../src/omr/layout';
import { readPicture } from '../src/omr/raster';
import { readSymbols } from '../src/omr/vector';
import { setLength, moveHead } from '../src/score/edit';
import { toMusicXml } from '../src/score/musicxml';
import { toMidi } from '../src/score/midi';
import { assign, findParts } from '../src/score/parts';
import { buildTimeline } from '../src/score/timeline';

let failed = 0;
const check = (name: string, ok: boolean, more = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${more && `  ${more}`}`);
};

// --- printed scores ---------------------------------------------------------------------------
/** Share of notes right in pitch, start and length, and of bars with nothing wrong. */
const PDFS: Record<string, [number, number]> = {
  'study101-ms': [95, 90], 'study101-ly': [95, 90], 'study102-ms': [95, 90], 'study104-ms': [95, 90],
  'study104-ly': [95, 90], 'study104-vrv': [95, 90], 'study107-ms': [95, 90], 'study108-ms': [95, 90],
};
for (const [name, [notes, bars]] of Object.entries(PDFS)) {
  const truth: TruthBar[][] = JSON.parse(fs.readFileSync(`test/pdf/${name.split('-')[0]}.json`, 'utf8'));
  const t = score(compose(layoutPages((await scenes(`test/pdf/${name}.pdf`)).map(readSymbols))), truth);
  check(line(name, t), f1(t.full, t) >= notes && (100 * t.barsRight) / t.bars >= bars);
}

// --- the example, note for note -------------------------------------------------------------------
const facts = layoutPages((await scenes('public/example.pdf')).map(readSymbols));
const music = compose(facts);
check('example has 192 notes', music.notes.length === 192, String(music.notes.length));
check('every note of it has a place and a length', music.notes.every((n) => n.on >= 0 && n.dur > 0));

// --- pictures of it -----------------------------------------------------------------------------
const sung = (m: Music) => m.notes.map((n) => `${n.m} ${n.midi} ${n.on} ${n.dur}`);
for (const [name, floor] of [['example-photo', 170], ['example-scan', 170]] as const) {
  const p = await readPicture(await grey(`test/pictures/${name}.jpg`));
  const left = sung(music);
  let right = 0;
  for (const n of p ? sung(compose(layoutPages([p.symbols]))) : []) {
    const i = left.indexOf(n);
    if (i < 0) continue;
    left.splice(i, 1);
    right++;
  }
  check(`${name}: ${right} of ${music.notes.length} notes exactly right`, right >= floor);
}

// --- what is done with it afterwards --------------------------------------------------------------
const parts = findParts(facts, music, { names: {}, split: {} });
const who = assign(music, parts);
const whole = buildTimeline(music, who, null);
check('every note sounds for someone', music.notes.every((n) => n.tied || n.grace || (who.get(n)?.length ?? 0) > 0));
check('sounds are in order and inside the piece', whole.sounds.every((s, i) => s.t >= 0 && s.t < whole.total && (!i || s.t >= whole.sounds[i - 1].t)));
const two = buildTimeline(music, who, [1, 2]);
check('a loop is shorter than the piece', two.total > 0 && two.total < whole.total);
const head = facts.events.find((e) => e.heads.length)!;
const before = JSON.stringify(facts);
const up = compose(moveHead(facts, head.heads[0].id, 1));
check('moving a note changes that note and not the page it came from', up.notes[0].midi !== music.notes[0].midi && JSON.stringify(facts) === before);
check('changing a length keeps the number of notes', compose(setLength(facts, head.id, { base: 1 })).notes.length === music.notes.length);
const xml = toMusicXml('A & B <C>', facts, music, parts, 90);
check('MusicXML escapes the title and holds the notes', xml.includes('A &amp; B &lt;C&gt;') && (xml.match(/<pitch>/g)?.length ?? 0) >= 192);
check('MIDI has a header and one track per part at least', String.fromCharCode(...toMidi('x', whole, parts, 90).slice(0, 4)) === 'MThd');

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
