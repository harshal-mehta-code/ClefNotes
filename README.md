# ClefNotes

**Bring in sheet music. Hear your part, and everybody else's.**

Open a PDF, a scan or a photograph of a page. ClefNotes reads the notes, the rhythm and who sings what,
and plays it back on your own page, with every notehead lighting up as it sounds. Turn your part up and
the others down, slow it to half speed, loop the four bars that keep going wrong.

It is free. It runs entirely in the browser, needs no account, works with the network gone, and your
scores never leave the device.

## What it does

- **Reads** clefs (with their octave 8s), key and time signatures, accidentals, notes and rests of every
  length, dots, tuplets, ties, grace notes, repeats and numbered endings, tempo marks, and staves that
  carry two voices.
- **Finds the parts.** Staff names become part names; a staff marked "Soprano Alto" becomes two parts.
- **Plays**, with tempo, count-in, metronome, loop, transposition and a mixer: solo a part, or set each
  one's volume and instrument.
- **Tap any note** to hear it and see its name. Letters or do-re-mi can be printed on the noteheads.
- **Says when it is unsure.** Bars whose beats do not add up are counted at the top. Tap to go through them.
- **Lets you put it right.** Pitch, length, accidentals, ties, key, clef, time, repeats, missing and extra
  notes, all with undo. A changed key or clef carries forward, as it would in print.
- **Straightens photographs.** A page shot at an angle comes back flat, white and without the table.
- **Exports** MusicXML and MIDI.

Keys: <kbd>Space</kbd> play, <kbd>←</kbd> <kbd>→</kbd> note by note, <kbd>↑</kbd> <kbd>↓</kbd> between parts,
<kbd>L</kbd> loop, <kbd>M</kbd> metronome, <kbd>E</kbd> correct.

## How well does it read?

Measured note by note against the original scores: public-domain works and generated studies full of
awkward rhythm, engraved by MuseScore, LilyPond and Verovio. "Bars right" is the hard one: every note and
rest in the bar, with the right pitch, start and length.

| | Pitch | + start | + length | Bars right |
| --- | --- | --- | --- | --- |
| PDF from notation software | 99.8% | 99.0% | 98.5% | 97.0% |
| Scan | 97.8% | 93.7% | 91.9% | 89.1% |
| Photograph | 97.5% | 91.7% | 90.2% | 87.2% |

The picture figures are from works read for the first time, before anything was changed on their account.
The PDF figures are from works kept apart from those the reader was built on, but re-measured after faults
they showed were put right; at first sight they gave 98.2, 96.8, 96.2 and 92.1. Three things to keep in mind:
the scans and photographs are simulated from clean engravings (tilt, curl, shadow, blur, noise), not taken
with a camera; dense piano music does worse than the average while songs and
hymns do better; and 12 of 63 PDFs were left out because the engraving program had changed the music on its way
to the page, so that there was no right answer to compare with.

## How it reads

    PDF ─────────► shapes ─► symbols ─┐
                                      ├─► layout ─► facts ─► compose ─► music ─► parts, playback, export
    picture ─► flatten ─► network ────┘             (edited)  (pure)

**A PDF is not a picture.** One made by a notation program says exactly where each line and glyph is, so
`vector.ts` reads the drawing itself, and tells glyphs apart by outline, whatever the font.

**A picture is made flat first.** `flatten.ts` follows every staff across the page, so perspective, curl
and shadow are gone before anything is recognised. A small network (`net.ts`, written in C, compiled to
WebAssembly, trained from scratch on engraved pages) then marks where symbols are. It is not trusted with
structure: `raster.ts` proves stems, beams and brackets from the ink itself.

**From there both take one road.** `layout.ts` decides what belongs to what and writes down *facts*:
this head, on this line, with this stem and two beams. Facts are what you correct and what is saved.
`compose.ts` turns them into music: voices, onsets, accidentals through the bar, ties, repeats. It is a
pure function, so a correction is heard at once and undo is just the previous facts.

| | |
| --- | --- |
| `src/omr` | reading |
| `src/score` | parts, timeline, corrections, note names, MusicXML, MIDI |
| `src/audio` | instruments and transport |
| `src/import` | files in, off the main thread |
| `src/state` | store and on-device database |
| `src/ui` | the shelf and the score |

## Working on it

    npm install
    npm run dev
    npm test                              # reads known scores and compares every note
    npm run build && npm run test:app     # drives the built app in a browser

`scripts/omr` has what the reader was built with: `build.py` makes the benchmark from the music21 corpus
(it needs music21, LilyPond, MuseScore and Verovio), `bench.ts` and `photobench.ts` mark the reader
against it, `labels.ts` and `train.py` train the network and `export.py` compiles it. Tools in TypeScript
run with `node scripts/run.mjs FILE.ts`.

## What it does not do

- Handwritten music, tablature, chord symbols, percussion staves and figured bass are not read.
- Dynamics, articulation and pedal marks are not played.
- In a photograph the words are not read, so part names and tempo have to be set by hand.
- PDFs that contain a scan are treated as pictures, with a picture's accuracy.
