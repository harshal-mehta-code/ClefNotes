/**
 * Drives the built app the way a person would, and checks what they would notice.
 *
 *   npm run build && npm run test:app
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 5321;
const URL_ = `http://localhost:${PORT}/`;
const only = process.argv[2];
const CHROME = process.env.CHROME ?? ['/opt/pw-browsers/chromium'].find(existsSync);
const server = process.env.APP_URL ? null : spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore', detached: true });
const app = process.env.APP_URL ?? URL_;
for (let i = 0; i < 60; i++) {
  if (await fetch(app).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 250));
}
const browser = await chromium.launch({ executablePath: CHROME, args: ['--autoplay-policy=no-user-gesture-required'] });

let failed = 0;
const eq = (what, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
};
const ok = (what, v) => {
  if (!v) throw new Error(what);
};

async function test(name, opts, run) {
  if (only && !name.includes(only)) return;
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 860 }, ...opts });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const t = Date.now();
  try {
    await page.goto(app);
    await run(page, ctx);
    eq('errors in the console', errors, []);
    console.log(`  ok    ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e.message).split('\n').slice(0, 6).join('\n        ')}`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/fail-${name.replace(/\W+/g, '-')}.png` });
  } finally {
    await ctx.close();
  }
}

const example = async (page) => {
  await page.click('text=Try it with a Bach chorale');
  await page.waitForSelector('.heads');
};
const at = (page) => page.textContent('.dock output');
/** Tap the soprano's nth note, by where it is and not by reaching into the document. */
const tap = async (page, n, touch = false) => {
  const b = await page.locator('[data-who="0u"] > g').nth(n).boundingBox();
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
};
const readout = (page) => page.textContent('.readout b');
/** Loudest the output gets over a stretch of time. */
const loudest = (page, ms) =>
  page.evaluate(async (ms) => {
    let m = 0;
    for (const end = performance.now() + ms; performance.now() < end; await new Promise((r) => setTimeout(r, 20))) m = Math.max(m, window.clefnotes.peak());
    return m;
  }, ms);

await Promise.all([
  test('reads the example: parts, notes, tempo, repeats', {}, async (page) => {
    await example(page);
    eq('parts', (await page.locator('.part').allTextContents()).map((s) => s.trim()), ['Everyone', 'Soprano', 'Alto', 'Tenor', 'Bass']);
    eq('title', await page.inputValue('.title'), 'O Haupt voll Blut und Wunden');
    ok('tempo comes off the page', (await page.textContent('.tempo')).includes('76'));
    const n = await page.evaluate(() => ({ heads: document.querySelectorAll('.heads > g').length, total: window.clefnotes.transport.line.total }));
    eq('notes and beats', n, { heads: 192, total: 64 });
    ok('nothing to check', !(await page.locator('.doubt').count()));
  }),

  test('plays, moves, and makes a sound', {}, async (page) => {
    await example(page);
    await page.keyboard.press('Space');
    ok('sound comes out', (await loudest(page, 1500)) > 0.02);
    ok('a note is lit', (await page.locator('.lit').count()) > 0);
    await page.waitForTimeout(2200);
    ok('it has moved on', Number(await at(page)) >= 1);
    await page.keyboard.press('Space');
    const t = await page.evaluate(() => window.clefnotes.transport.state());
    ok('it stopped', !t.playing && t.t > 3);
    await page.waitForTimeout(1200);
    ok('silence after stopping', (await loudest(page, 200)) < 0.01);
    // From the keyboard, with a button still focused from the mouse.
    await page.click('.part:has-text("Alto")');
    await page.keyboard.press('Space');
    ok('space plays, and does not press the button again', await page.evaluate(() => window.clefnotes.transport.playing));
    eq('alto is still chosen', await page.getAttribute('.part:has-text("Alto")', 'aria-pressed'), 'true');
  }),

  test('silences the others while practising', {}, async (page) => {
    await example(page);
    await page.click('.part:has-text("Bass")');
    await page.click('[role=radio]:has-text("Silent")');
    eq('levels', await page.evaluate(() => ['0u', '0l', '1u', '1l'].map((p) => window.clefnotes.level(p))), [0, 0, 0, 1]);
    await page.click('.part:has-text("Everyone")');
    eq('levels again', await page.evaluate(() => ['0u', '0l', '1u', '1l'].map((p) => window.clefnotes.level(p))), [1, 1, 1, 1]);
  }),

  test('tapping a note names and sounds it', {}, async (page) => {
    await example(page);
    await tap(page, 1);
    eq('second soprano note', await readout(page), 'D5');
    ok('it sounds', (await loudest(page, 300)) > 0.01);
    await page.keyboard.press('ArrowRight');
    eq('next along', await readout(page), 'C5');
    await page.keyboard.press('ArrowDown');
    ok('down to the alto', (await page.textContent('.readout')).includes('Alto'));
  }),

  test('loops the bars asked for', {}, async (page) => {
    await example(page);
    await tap(page, 5);
    await page.keyboard.press('l');
    eq('four bars from here', await page.evaluate(() => [...new Set(window.clefnotes.transport.line.steps.map((s) => s.m))]), [2, 3, 4, 5]);
    const h = await page.locator('.loop-end circle').first().boundingBox();
    await page.mouse.move(h.x + 5, h.y + 5);
    await page.mouse.down();
    await page.mouse.move(h.x - 160, h.y + 40, { steps: 6 });
    await page.mouse.up();
    eq('handle dragged back a bar', (await page.evaluate(() => window.clefnotes.transport.line.steps[0].m)) < 2, true);
    await page.evaluate(() => window.clefnotes.transport.setTempo(1200));
    await page.keyboard.press('Space');
    await page.waitForTimeout(1500);
    ok('still going round', await page.evaluate(() => window.clefnotes.transport.playing));
  }),

  test('corrections: pitch, sharp, length, delete, add, undo, and they last', {}, async (page) => {
    await example(page);
    await page.keyboard.press('e');
    await tap(page, 1);
    const says = () => page.textContent('.fix [aria-live]');
    ok('names the note', (await says()).startsWith('D5 quarter, bar 1, Soprano'));
    await page.keyboard.press('ArrowUp');
    ok('up a step', (await says()).startsWith('E5'));
    await page.keyboard.press('#');
    ok('sharp', (await says()).startsWith('E♯5'));
    await page.keyboard.press('3');
    await page.keyboard.press('2');
    ok('half note', (await says()).includes('half'));
    ok('the bar no longer adds up, and says so', (await page.locator('.fix').textContent()).includes('not add up'));
    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
    ok('undone to the pitch alone', (await says()).startsWith('E5 quarter'));
    const count = () => page.locator('.heads > g').count();
    const before = await count();
    await page.keyboard.press('Delete');
    eq('one fewer', await count(), before - 1);
    await page.keyboard.press('Control+z');
    eq('back again', await count(), before);
    // An empty place: just left of the first note of bar one, on the bass stave.
    const s = await page.locator('.sheet').first().boundingBox();
    await page.mouse.click(s.x + s.width * 0.225, s.y + s.height * 0.262);
    ok('offers to add', (await says()).startsWith('Add here'));
    await page.keyboard.press('3');
    eq('one more', await count(), before + 1);
    await page.waitForTimeout(700);
    await page.click('[aria-label="Back to your scores"]');
    await page.click('.card button');
    await page.waitForSelector('.heads');
    eq('kept after closing', await count(), before + 1);
    await page.reload();
    await page.click('.card button');
    await page.waitForSelector('.heads');
    eq('kept after reloading', await count(), before + 1);
  }),

  test('key change carries to the end', {}, async (page) => {
    await example(page);
    await page.keyboard.press('e');
    await tap(page, 0);
    await page.click('text=Time, key, clef');
    await page.selectOption('[aria-label="Key signature"]', '2');
    const keys = await page.evaluate(() => window.clefnotes.store.getState().open.music.keyAt.map((k) => k[0]));
    ok('every line of the page', keys.every((k) => k === 2));
  }),

  test('back button, delete and undo', {}, async (page) => {
    await example(page);
    await page.goBack();
    await page.waitForSelector('.card');
    await page.click('[aria-label^="Remove O Haupt"]');
    eq('gone', await page.locator('.card').count(), 0);
    await page.click('.toast >> text=Undo');
    eq('returned', await page.locator('.card').count(), 1);
    await page.waitForTimeout(400);
    await page.goForward();
    await page.waitForSelector('.heads');
  }),

  test('says so when a file is no use', {}, async (page) => {
    const pick = (name, mimeType, buffer) => page.setInputFiles('input[type=file][multiple]', { name, mimeType, buffer });
    await pick('notes.txt', 'text/plain', Buffer.from('hello'));
    await page.waitForSelector('[role=alert]:has-text("neither")');
    await pick('broken.pdf', 'application/pdf', Buffer.from('%PDF-1.4 nonsense'));
    await page.waitForSelector('[role=alert]:has-text("could not be opened")');
    const blank = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 900;
      c.height = 1200;
      const g = c.getContext('2d');
      g.fillStyle = '#eee';
      g.fillRect(0, 0, 900, 1200);
      return c.toDataURL('image/png').split(',')[1];
    });
    await pick('IMG_1.png', 'image/png', Buffer.from(blank, 'base64'));
    await page.waitForSelector('[role=alert]:has-text("No staves")');
  }).then(() => 0),

  test('reads a photograph, and takes another page', {}, async (page) => {
    page.setDefaultTimeout(60_000);
    const photo = 'test/pictures/example-photo.jpg';
    await page.setInputFiles('input[type=file][multiple]', photo);
    await page.waitForSelector('.heads');
    const count = () => page.evaluate(() => window.clefnotes.store.getState().open.music.notes.length);
    const n = await count();
    ok(`about 192 notes, not ${n}`, n > 180 && n < 200);
    // The page is shown flat and clean, not as the camera saw it.
    ok('page is drawn', await page.evaluate(() => [...document.images].some((i) => i.complete && i.naturalWidth > 1000)));
    await tap(page, 3);
    ok('a note answers', (await readout(page)).length > 0);
    await page.click('[aria-label="More"]');
    await page.setInputFiles('input[type=file].sr-only', 'test/pictures/example-scan.jpg');
    await page.waitForFunction((n) => window.clefnotes.store.getState().open.music.notes.length > n * 1.8, n);
    eq('pages', await page.evaluate(() => window.clefnotes.store.getState().open.work.pages.length), 2);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/photo.png` });
  }),

  test('brings over what an older version saved', {}, async (page) => {
    page.setDefaultTimeout(60_000);
    const image = `data:image/jpeg;base64,${readFileSync('test/pictures/example-scan.jpg').toString('base64')}`;
    await page.waitForFunction(() => window.clefnotes);
    await page.evaluate((image) => new Promise((done, fail) => {
      const open = indexedDB.open('clefnotes');
      open.onerror = fail;
      open.onsuccess = () => {
        const t = open.result.transaction('scores', 'readwrite');
        t.objectStore('scores').put({ id: 'old1', title: 'From before', addedAt: 1, openedAt: 1, pages: [{ image }] });
        t.oncomplete = () => (open.result.close(), done());
      };
    }), image);
    await page.reload();
    await page.waitForSelector('text=saved before ClefNotes could read rhythm');
    await page.click('button:has-text("Read")');
    await page.waitForSelector('h3:has-text("From before")');
    eq('nothing left to bring over', await page.locator('text=saved before ClefNotes').count(), 0);
    await page.click('h3:has-text("From before")');
    await page.waitForSelector('.heads');
  }),

  test('names, transposing and saving', {}, async (page) => {
    await example(page);
    await page.click('[aria-label="More"]');
    await page.click('[role=radio]:has-text("C D E")');
    eq('letters', (await page.locator('[data-who="0u"] text').allTextContents()).slice(0, 4), ['A', 'D', 'C', 'B♭']);
    await page.click('[role=radio]:has-text("do re mi")');
    eq('solfa in one flat', (await page.locator('[data-who="0u"] text').allTextContents()).slice(0, 4), ['mi', 'la', 'so', 'fa']);
    for (const [label, ext, head] of [['Save as MIDI', '.mid', 'MThd'], ['Save as MusicXML', '.musicxml', '<?xml']]) {
      if (!(await page.locator(`text=${label}`).count())) await page.click('[aria-label="More"]');
      const [d] = await Promise.all([page.waitForEvent('download'), page.click(`text=${label}`)]);
      ok(label, d.suggestedFilename() === `O Haupt voll Blut und Wunden${ext}`);
      const chunks = [];
      for await (const c of await d.createReadStream()) chunks.push(c);
      ok(`${label} contents`, Buffer.concat(chunks).subarray(0, head.length).toString() === head);
    }
  }),

  test('on a phone: fits, taps, pinches', { viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, async (page) => {
    const fits = async (what) => {
      const wide = await page.evaluate(() => [...document.querySelectorAll('header *, .dock *, .fix *, .drop *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -8); }).map((e) => e.getAttribute('aria-label') ?? e.className));
      eq(`${what}: nothing off the edge`, wide, []);
    };
    await fits('shelf');
    await example(page);
    await fits('score');
    await tap(page, 1, true);
    eq('tapped', await readout(page), 'D5');
    await page.tap('[aria-label^="Correct mistakes"]');
    await fits('correcting');
    await page.tap('text=Time, key, clef');
    await fits('correcting the bar');
    const small = await page.evaluate(() => [...document.querySelectorAll('button, select')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.height < 30 || r.width < 30); }).map((e) => e.getAttribute('aria-label') ?? e.textContent));
    eq('nothing too small to hit', small, []);
  }),

  test('works with the network gone', {}, async (page, ctx) => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(async () => (await caches.keys()).length && (await (await caches.open((await caches.keys())[0])).keys()).length > 6);
    await page.reload();
    await ctx.setOffline(true);
    await page.reload();
    await example(page);
  }),
]);

await browser.close();
if (server) process.kill(-server.pid);
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
