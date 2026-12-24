import { create } from 'zustand';
import { engine } from '../audio/engine';
import { INSTRUMENTS, type InstrumentId } from '../audio/instruments';
import { transport } from '../audio/transport';
import type { ReadPage, ReadResult } from '../import';
import { compose, type Music, type Note } from '../omr/compose';
import { addPages, layoutPages } from '../omr/layout';
import type { Facts } from '../omr/model';
import { barNumbers } from '../score/names';
import { assign, findParts, type Part, type PartChoices } from '../score/parts';
import { buildTimeline } from '../score/timeline';
import { db, remove, saveNew, type Mix, type OldScore, type Reading, type Work } from './db';

export type Theme = 'system' | 'light' | 'dark';
export type Names = 'off' | 'letters' | 'solfa';
/** How loud everyone else is while some parts are being practised. */
export type Others = 'silent' | 'quiet' | 'full';
const OTHERS: Record<Others, number> = { silent: 0, quiet: 0.22, full: 0.6 };

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
interface Snapshot {
  facts: Facts;
  choices: PartChoices;
  checked: number[];
}
/** Everything about the open score. What follows from the reading is worked out afresh on each change. */
export interface Open extends Snapshot {
  work: Work;
  music: Music;
  parts: Part[];
  who: Map<Note, string[]>;
  /** What each bar is called, which is not always its place in the list. */
  number: number[];
  /** Object URLs of the pages. */
  images: string[];
}
/** Where on the page someone is pointing while correcting: an empty place on a stave. */
export interface Spot {
  m: number;
  staff: number;
  x: number;
  step: number;
}

interface State {
  ready: boolean;
  works: Work[];
  old: OldScore[];
  busy: { label: string; fraction: number } | null;
  error: string | null;
  open: Open | null;
  past: Snapshot[];
  future: Snapshot[];
  /** A notehead or rest. */
  selected: string | null;
  spot: Spot | null;
  editing: boolean;
  /** Parts being practised; none means everyone. */
  solo: string[];
  others: Others;
  loop: [number, number] | null;
  bpm: number;
  metronome: boolean;
  countIn: boolean;
  zoom: number;
  names: Names;
  theme: Theme;
  instrument: InstrumentId;
  volume: number;
  transpose: number;
  toasts: Toast[];
}

export const useStore = create<State>(() => ({
  ready: false, works: [], old: [], busy: null, error: null, open: null, past: [], future: [], selected: null, spot: null, editing: false,
  solo: [], others: 'quiet', loop: null, bpm: 96, metronome: false, countIn: false, zoom: 1, names: 'off', theme: 'system', instrument: 'piano',
  volume: 0.85, transpose: 0, toasts: [],
}));
const set = useStore.setState;
const get = useStore.getState;

const PLAIN: PartChoices = { names: {}, split: {} };
const newId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

// --- notices -------------------------------------------------------------------------------------

let toastId = 0;
export function toast(text: string, action?: Toast['action']) {
  const t = { id: ++toastId, text, action };
  set((s) => ({ toasts: [...s.toasts.slice(-1), t] }));
  setTimeout(() => dismiss(t.id), action ? 8000 : 4000);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

const complaint = (e: unknown): string => {
  const m = e instanceof Error ? e.message : String(e);
  return /quota/i.test(m) || (e as { name?: string })?.name === 'QuotaExceededError' ? 'This device has no room left for another score. Remove one and try again.' : m;
};

// --- settings ------------------------------------------------------------------------------------

const KEPT = ['theme', 'instrument', 'volume', 'others', 'countIn', 'names'] as const;
export function setting<K extends (typeof KEPT)[number]>(key: K, value: State[K]) {
  set({ [key]: value } as unknown as Partial<State>);
  void db.settings.put({ key, value });
  if (key === 'theme') paint();
  if (key === 'volume') engine.setVolume(value as number);
  if (key === 'others') levels();
  if (key === 'countIn') transport.countIn = value as boolean;
}
function paint() {
  const { theme } = get();
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export async function start() {
  try {
    for (const { key, value } of await db.settings.toArray())
      if ((KEPT as readonly string[]).includes(key) && !(key === 'instrument' && !((value as string) in INSTRUMENTS))) set({ [key]: value } as Partial<State>);
    paint();
    engine.setVolume(get().volume);
    transport.countIn = get().countIn;
    transport.voiceOf = (p) => get().open?.work.mix[p]?.instrument ?? get().instrument;
    const works = await db.works.orderBy('openedAt').reverse().toArray();
    const have = new Set(works.map((w) => w.id));
    const old = (await db.scores.toArray()).filter((s) => !have.has(s.id) && s.pages?.some((p) => p?.image));
    set({ ready: true, works, old });
  } catch {
    // Private windows in some browsers have no storage. Everything still works until the tab closes.
    set({ ready: true, error: 'This browser is not letting ClefNotes keep anything, so scores will be gone when you close it. A normal (not private) window will fix that.' });
  }
}

// --- bringing music in ---------------------------------------------------------------------------

async function thumbOf(image: Blob): Promise<Blob | null> {
  try {
    const img = await createImageBitmap(image);
    const c = document.createElement('canvas');
    c.width = 420;
    c.height = Math.round(Math.min(1.45, img.height / img.width) * c.width);
    const g = c.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, (c.width * img.height) / img.width);
    img.close();
    return await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
  } catch {
    return null;
  }
}

const sizes = (pages: ReadPage[]) => pages.map((p) => ({ w: p.symbols.width, h: p.symbols.height }));

async function shelve(r: ReadResult, from?: OldScore): Promise<string> {
  const facts = layoutPages(r.pages.map((p) => p.symbols));
  if (!facts.events.length) throw new Error('There are staves here, but no notes could be made out on them.');
  const id = from?.id ?? newId();
  const now = Date.now();
  const music = compose(facts);
  const work: Work = {
    id, title: from?.title ?? facts.title ?? r.name, addedAt: from?.addedAt ?? now, openedAt: from?.openedAt ?? now, source: r.source, pages: sizes(r.pages),
    thumb: await thumbOf(r.pages[0].image), parts: findParts(facts, music, PLAIN).length, bpm: null, mix: {},
  };
  await saveNew(work, { id, facts, choices: PLAIN, checked: [] }, r.pages.map((p, page) => ({ id, page, image: p.image })));
  set((s) => ({ works: [work, ...s.works.filter((w) => w.id !== id)].sort((a, b) => b.openedAt - a.openedAt) }));
  return id;
}

const missed = (blank: number[]) =>
  blank.length ? toast(blank.length === 1 ? `No music was found on page ${blank[0]}, so it was left out.` : `No music was found on ${blank.length} pages, so they were left out.`) : undefined;

async function working<T>(job: () => Promise<T>): Promise<T | null> {
  if (get().busy) return null;
  set({ busy: { label: 'Opening', fraction: 0 }, error: null });
  try {
    return await job();
  } catch (e) {
    console.warn(e);
    set({ error: complaint(e) });
    return null;
  } finally {
    set({ busy: null });
  }
}
const progress = (label: string, fraction: number) => set({ busy: { label, fraction } });

export async function bringIn(files: File[]) {
  if (!files.length) return;
  const got = await working(async () => {
    const { readFiles } = await import('../import');
    const r = await readFiles(files, progress);
    return { id: await shelve(r), blank: r.blank };
  });
  if (!got) return;
  await openWork(got.id);
  missed(got.blank);
}

/** Put more pages on the end of the open score. */
export async function appendPages(files: File[]) {
  const o = get().open;
  if (!o || !files.length) return;
  transport.pause();
  const done = await working(async () => {
    const { readFiles } = await import('../import');
    const r = await readFiles(files, progress);
    const facts: Facts = structuredClone(o.facts);
    const first = o.work.pages.length;
    addPages(facts, r.pages.map((p) => p.symbols), first);
    await db.sheets.bulkPut(r.pages.map((p, i) => ({ id: o.work.id, page: first + i, image: p.image })));
    const work = { ...o.work, pages: [...o.work.pages, ...sizes(r.pages)] };
    await db.works.put(work);
    // The pages have come as well as the notes, and undoing one without the other would strand them.
    set({ past: [], future: [] });
    settle({ ...o, work, images: [...o.images, ...r.pages.map((p) => URL.createObjectURL(p.image))] }, { facts, choices: o.choices, checked: o.checked });
    return r;
  });
  if (done) {
    toast(done.pages.length === 1 ? 'Page added.' : `${done.pages.length} pages added.`);
    missed(done.blank);
  }
}

export async function openExample() {
  const r = await fetch(`${import.meta.env.BASE_URL}example.pdf`);
  await bringIn([new File([await r.blob()], 'Example.pdf', { type: 'application/pdf' })]);
}

/** Read scores saved by an older version again, now that there is more to be read. */
export async function readOld() {
  const list = get().old;
  let failed = 0;
  await working(async () => {
    const { readImage } = await import('../import');
    for (const [k, s] of list.entries()) {
      try {
        const pages: ReadPage[] = [];
        const blank: number[] = [];
        for (const [i, p] of (s.pages ?? []).entries()) {
          progress(`Reading “${s.title}”`, (k + i / (s.pages?.length || 1)) / list.length);
          const got = p?.image ? await readImage(await (await fetch(p.image)).blob()) : null;
          if (got) pages.push(got);
          else blank.push(i + 1);
        }
        if (!pages.length) throw new Error('nothing found');
        await shelve({ pages, blank, name: s.title, source: 'picture' }, s);
        await db.scores.delete(s.id);
        set((q) => ({ old: q.old.filter((o) => o.id !== s.id) }));
      } catch (e) {
        console.error(e);
        failed++;
      }
    }
  });
  if (failed) toast(`${failed} could not be read again. Bringing in the original PDF will work better.`);
}
export async function dropOld() {
  const old = get().old;
  set({ old: [] });
  let undone = false;
  toast('Old scores removed.', { label: 'Undo', run: () => ((undone = true), set({ old })) });
  setTimeout(() => !undone && void db.scores.bulkDelete(old.map((o) => o.id)), 8200);
}

// --- the shelf -----------------------------------------------------------------------------------

const doomed = new Map<string, ReturnType<typeof setTimeout>>();
export function deleteWork(id: string) {
  const w = get().works.find((q) => q.id === id);
  if (!w) return;
  set((s) => ({ works: s.works.filter((q) => q.id !== id) }));
  doomed.set(id, setTimeout(() => (doomed.delete(id), void remove(id)), 8200));
  toast(`“${w.title}” removed.`, {
    label: 'Undo',
    run: () => {
      clearTimeout(doomed.get(id));
      doomed.delete(id);
      set((s) => ({ works: [...s.works, w].sort((a, b) => b.openedAt - a.openedAt) }));
    },
  });
}

export async function openWork(id: string) {
  const work = await db.works.get(id);
  const reading = await db.readings.get(id);
  const sheets = await db.sheets.where('id').equals(id).sortBy('page');
  if (!work || !reading) {
    set({ error: 'That score could not be found on this device.' });
    return;
  }
  leave();
  work.openedAt = Date.now();
  void db.works.update(id, { openedAt: work.openedAt });
  const images = sheets.map((s) => URL.createObjectURL(s.image));
  set({ error: null, past: [], future: [], selected: null, spot: null, editing: false, solo: [], loop: null, zoom: 1 });
  setTranspose(0);
  settle({ work, images }, reading, true);
  const bpm = work.bpm ?? reading.facts.tempo ?? 92;
  set((s) => ({ bpm, works: s.works.map((w) => (w.id === id ? work : w)).sort((a, b) => b.openedAt - a.openedAt) }));
  transport.setTempo(bpm);
  transport.metronome = get().metronome;
  if (history.state?.score !== id) history.pushState({ score: id }, '');
}

function leave() {
  const o = get().open;
  if (!o) return;
  transport.pause();
  flush();
  o.images.forEach((u) => URL.revokeObjectURL(u));
  set({ open: null });
}
/** Back to the shelf, by the button or by the browser's own. */
export function close() {
  if (history.state?.score) history.back();
  else leave();
}
window.addEventListener('popstate', (e) => {
  const id = (e.state as { score?: string } | null)?.score;
  if (!id) leave();
  else if (get().open?.work.id !== id) void openWork(id);
});

// --- the open score ------------------------------------------------------------------------------

/** Work out everything that follows from a reading, and let the player know. */
function settle(base: Pick<Open, 'work' | 'images'>, r: Snapshot, fresh = false) {
  const music = compose(r.facts);
  const parts = findParts(r.facts, music, r.choices);
  const at = fresh ? 0 : placeOf(transport.state().t);
  const open: Open = { work: base.work, images: base.images, facts: r.facts, choices: r.choices, checked: r.checked, music, parts, who: assign(music, parts), number: barNumbers(music) };
  const last = music.bars.length - 1;
  set((s) => ({
    open, solo: s.solo.filter((p) => parts.some((q) => q.id === p)),
    loop: s.loop && s.loop[0] <= last ? [s.loop[0], Math.min(s.loop[1], last)] : null,
  }));
  lay(fresh ? null : at);
  levels();
}

type Place = { m: number; q: number };
/** The printed bar, and how far into it, that a moment of the performance is in. */
export function placeOf(t: number): Place {
  const steps = transport.line.steps;
  let s = steps[0];
  for (const x of steps) if (x.t <= t + 1e-6) s = x;
  return s ? { m: s.m, q: t - s.t } : { m: 0, q: 0 };
}
function momentOf(p: Place): number {
  const steps = transport.line.steps;
  const now = transport.state().t;
  // Of the times a repeated bar comes round, the one nearest to now.
  const here = steps.filter((s) => s.m === p.m).sort((a, b) => Math.abs(a.t - now) - Math.abs(b.t - now))[0];
  return here ? here.t + Math.min(p.q, here.len - 1e-3) : 0;
}

function lay(at: Place | null | 0) {
  const { open, loop } = get();
  if (!open) return;
  const line = buildTimeline(open.music, open.who, loop);
  const old = transport.line;
  transport.loop = !!loop;
  // Find the place again in the new timeline before handing it over.
  let t = 0;
  if (at) {
    transport.line = line;
    t = momentOf(at);
    transport.line = old;
  }
  transport.load(line, t);
}

export const seekTo = (m: number, q: number) => {
  const { loop } = get();
  if (loop && (m < loop[0] || m > loop[1])) setLoop(null);
  transport.seek(momentOf({ m, q }));
};
export function setLoop(loop: State['loop']) {
  const at = placeOf(transport.state().t);
  set({ loop });
  lay(loop && (at.m < loop[0] || at.m > loop[1]) ? { m: loop[0], q: 0 } : at);
}
export function toggleLoop() {
  const { loop, open } = get();
  if (loop) return setLoop(null);
  if (!open) return;
  const { m } = placeOf(transport.state().t);
  const last = open.music.bars.length - 1;
  setLoop([m, Math.min(m + 3, last)]);
}

export function levels() {
  const { open, solo, others } = get();
  if (!open) return;
  for (const p of open.parts) engine.setLevel(p.id, (open.work.mix[p.id]?.volume ?? 1) * (!solo.length || solo.includes(p.id) ? 1 : OTHERS[others]));
}
export function toggleSolo(id: string | null) {
  set((s) => ({ solo: id === null ? [] : s.solo.includes(id) ? s.solo.filter((p) => p !== id) : [...s.solo, id] }));
  // Everyone chosen is no one singled out.
  if (get().solo.length === get().open?.parts.length) set({ solo: [] });
  levels();
}
export function setMix(part: string, change: Partial<Mix>) {
  const o = get().open;
  if (!o) return;
  const mix = { ...o.work.mix, [part]: { ...(o.work.mix[part] ?? { volume: 1, instrument: null }), ...change } };
  keep({ mix });
  levels();
}
export function setTempo(bpm: number) {
  const v = Math.round(Math.max(20, Math.min(300, bpm)));
  set({ bpm: v });
  transport.setTempo(v);
  keep({ bpm: v });
}
export function setMetronome(on: boolean) {
  set({ metronome: on });
  transport.metronome = on;
}
export function setTranspose(n: number) {
  const v = Math.max(-12, Math.min(12, n));
  set({ transpose: v });
  engine.transpose = v;
}
export const rename = (title: string) => title.trim() && keep({ title: title.trim() });

function keep(change: Partial<Work>) {
  const o = get().open;
  if (!o) return;
  const work = { ...o.work, ...change };
  set((s) => ({ open: { ...o, work }, works: s.works.map((w) => (w.id === work.id ? work : w)) }));
  later();
}

// --- corrections ---------------------------------------------------------------------------------

const snap = (o: Open): Snapshot => ({ facts: o.facts, choices: o.choices, checked: o.checked });

export function change(next: Partial<Snapshot>) {
  const o = get().open;
  if (!o) return;
  set((s) => ({ past: [...s.past.slice(-99), snap(o)], future: [] }));
  settle(o, { ...snap(o), ...next });
  later();
}
function step(from: 'past' | 'future', to: 'past' | 'future') {
  const s = get();
  const then = s[from][s[from].length - 1];
  if (!s.open || !then) return;
  set({ [from]: s[from].slice(0, -1), [to]: [...s[to], snap(s.open)] } as unknown as Partial<State>);
  settle(s.open, then);
  const { selected } = s;
  if (selected && !then.facts.events.some((e) => e.id === selected || e.heads.some((h) => h.id === selected))) set({ selected: null });
  later();
}
export const undo = () => step('past', 'future');
export const redo = () => step('future', 'past');

/** Bars that did not add up and that nobody has vouched for. */
export const doubts = (o: Open): number[] => o.music.bars.filter((b) => !b.sure && !o.checked.includes(b.m)).map((b) => b.m);

let timer: ReturnType<typeof setTimeout> | null = null;
function later() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, 500);
}
function flush() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
  const o = get().open;
  if (!o) return;
  const r: Reading = { id: o.work.id, ...snap(o) };
  void db.works.put(o.work).catch((e) => toast(complaint(e)));
  void db.readings.put(r).catch((e) => toast(complaint(e)));
}
document.addEventListener('visibilitychange', () => document.hidden && flush());
window.addEventListener('pagehide', flush);

/** For the tests, which would otherwise have to guess at what is sounding. */
declare global {
  interface Window {
    clefnotes: unknown;
  }
}
window.clefnotes = { store: useStore, transport, peak: () => engine.peak(), level: (p: string) => engine.level(p) };
