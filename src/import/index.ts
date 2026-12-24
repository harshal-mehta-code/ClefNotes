/**
 * Bringing music in. A PDF made by notation software is read from its own outlines; a scan or a
 * photograph is read by eye. Whichever way, what comes back is pages to look at and what is on them.
 */
import type { Grey } from '../omr/flatten';
import { readScene } from '../omr/scene';
import type { PageSymbols } from '../omr/symbols';
import type { Answer, Ask } from './worker';

export interface ReadPage {
  image: Blob;
  symbols: PageSymbols;
}
export interface ReadResult {
  pages: ReadPage[];
  /** Pages with no music found on them, by number. */
  blank: number[];
  name: string;
  source: 'pdf' | 'picture';
}
export type Progress = (label: string, fraction: number) => void;

const MAX_PAGES = 80;
/** Width a PDF page is read and drawn at. */
const PAGE = 2000;
const MAX_PIXELS = 11e6;

export const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isImage = (f: File) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|heif|avif)$/i.test(f.name);

// --- the reader's own thread ---------------------------------------------------------------------

let worker: Worker | null = null;
let asked = 0;
const waiting = new Map<number, { done: (a: Answer) => void; fail: (e: Error) => void }>();

function ask(q: { scene: Ask extends infer A ? (A extends { scene: infer S } ? S : never) : never } | { picture: Grey }, move: Transferable[] = []): Promise<Answer> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error) w?.fail(new Error(data.error));
      else w?.done(data);
    };
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.fail(new Error(e.message || 'The reader stopped unexpectedly.'));
      waiting.clear();
      worker = null;
    };
  }
  const id = ++asked;
  return new Promise((done, fail) => {
    waiting.set(id, { done, fail });
    worker!.postMessage({ id, ...q }, move);
  });
}

// --- pictures ------------------------------------------------------------------------------------

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('This browser is out of memory for pictures. Closing other tabs may help.');
  return [c, g];
}
const toBlob = (c: HTMLCanvasElement): Promise<Blob> =>
  new Promise((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Error('The page could not be saved as a picture.'))), 'image/png'));

function greyOf(g: CanvasRenderingContext2D, w: number, h: number): Grey {
  const p = g.getImageData(0, 0, w, h).data;
  const d = new Uint8Array(w * h);
  for (let i = 0, k = 0; k < d.length; i += 4, k++) d[k] = (p[i] * 77 + p[i + 1] * 150 + p[i + 2] * 29) >> 8;
  return { d, w, h };
}

async function drawn(p: Grey): Promise<Blob> {
  const [c, g] = canvas(p.w, p.h);
  const im = g.createImageData(p.w, p.h);
  for (let i = 0, k = 0; k < p.d.length; i += 4, k++) {
    im.data[i] = im.data[i + 1] = im.data[i + 2] = p.d[k];
    im.data[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  const b = await toBlob(c);
  c.width = 0;
  return b;
}

/** Decode a picture. An `<img>` manages iPhone photos that `createImageBitmap` will not. */
async function decode(file: Blob): Promise<CanvasImageSource & { width: number; height: number }> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new Error('This browser cannot open that kind of picture. Saving it as a JPEG first will help.');
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
    return img;
  }
}

export async function readImage(file: Blob): Promise<ReadPage | null> {
  const img = await decode(file);
  const k = Math.min(1, Math.sqrt(MAX_PIXELS / (img.width * img.height)));
  const w = Math.round(img.width * k);
  const h = Math.round(img.height * k);
  const [c, g] = canvas(w, h);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  (img as ImageBitmap).close?.();
  const grey = greyOf(g, w, h);
  c.width = 0;
  const a = await ask({ picture: grey }, [grey.d.buffer as ArrayBuffer]);
  return a.symbols && a.page ? { image: await drawn(a.page), symbols: a.symbols } : null;
}

// --- PDFs ----------------------------------------------------------------------------------------

const FONTS = import.meta.glob('/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

/** Typefaces a PDF names but does not contain. Fetched only if one is wanted. */
class Fonts {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = FONTS[`/node_modules/pdfjs-dist/standard_fonts/${filename}`];
    if (!url) throw new Error(`No font ${filename}`);
    return new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
}

let library: Promise<typeof import('pdfjs-dist')> | null = null;
const pdfjs = () =>
  (library ??= (async () => {
    const lib = await import('pdfjs-dist');
    lib.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    return lib;
  })());

async function* pdfPages(file: File): AsyncGenerator<{ page: ReadPage | null; of: number }> {
  const lib = await pdfjs();
  let doc;
  try {
    doc = await lib.getDocument({
      data: await file.arrayBuffer(), disableFontFace: true, fontExtraProperties: true, useWorkerFetch: false, verbosity: 0,
      StandardFontDataFactory: Fonts as unknown as object,
    }).promise;
  } catch (e) {
    const name = (e as { name?: string }).name;
    throw new Error(name === 'PasswordException' ? 'That PDF is locked with a password. Save an unlocked copy and try that.' : 'That file could not be opened as a PDF. It may be damaged or incomplete.');
  }
  const of = Math.min(doc.numPages, MAX_PAGES);
  try {
    for (let i = 1; i <= of; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: PAGE / page.getViewport({ scale: 1 }).width });
      const [c, g] = canvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: g, viewport }).promise;
      const scene = await readScene(page, viewport, lib.OPS as unknown as Record<string, number>);
      let out: ReadPage | null = null;
      const { symbols } = await ask({ scene });
      if (symbols?.staves.length) out = { image: await toBlob(c), symbols };
      else if (scene.imageArea > 0.25 || !scene.shapes.length) {
        // A scan wearing a PDF's clothes.
        const grey = greyOf(g, c.width, c.height);
        const a = await ask({ picture: grey }, [grey.d.buffer as ArrayBuffer]);
        if (a.symbols && a.page) out = { image: await drawn(a.page), symbols: a.symbols };
      }
      c.width = 0;
      page.cleanup();
      yield { page: out, of };
    }
  } finally {
    void doc.destroy();
  }
}

/** Read a PDF, or one or more pictures as the pages of one score. */
export async function readFiles(files: File[], progress: Progress): Promise<ReadResult> {
  const pdfs = files.filter(isPdf);
  const pics = files.filter((f) => !isPdf(f) && isImage(f));
  if (!pdfs.length && !pics.length) throw new Error('ClefNotes opens PDFs and pictures of sheet music, and that file is neither.');
  if (pdfs.length && pics.length) throw new Error('Open a PDF by itself, or pictures by themselves.');
  if (pdfs.length > 1) throw new Error('One PDF at a time, please.');
  const pages: ReadPage[] = [];
  const blank: number[] = [];
  if (pdfs.length) {
    progress('Opening the PDF', 0);
    let i = 0;
    for await (const { page, of } of pdfPages(pdfs[0])) {
      if (page) pages.push(page);
      else blank.push(i + 1);
      i++;
      progress(i < of ? `Reading page ${i + 1} of ${of}` : 'Putting it together', i / of);
    }
  } else {
    // Photos come off a phone in any order, but are named in the order they were taken.
    pics.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const [i, f] of pics.entries()) {
      progress(pics.length > 1 ? `Reading picture ${i + 1} of ${pics.length}` : 'Reading the picture', (i + 0.15) / pics.length);
      const page = await readImage(f);
      if (page) pages.push(page);
      else blank.push(i + 1);
    }
  }
  if (!pages.length)
    throw new Error(
      pdfs.length
        ? 'No music was found in that PDF. ClefNotes reads ordinary five-line staves.'
        : 'No staves were found in that picture. Fill the frame with the page, hold the phone flat above it, and keep your shadow off it.',
    );
  const name = (files.length > 1 ? 'Sheet music' : files[0].name.replace(/\.[^.]+$/, '')).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';
  return { pages, blank, name: /^(img|dsc|pxl|image|photo|screenshot|scan)?[\s\d()]*$/i.test(name) ? 'Sheet music' : name, source: pdfs.length ? 'pdf' : 'picture' };
}
