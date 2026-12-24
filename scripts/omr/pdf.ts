/** Open a PDF in Node the way the app opens it in the browser. */
import fs from 'node:fs';
import * as lib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readScene } from '../../src/omr/scene';

export const PAGE_WIDTH = 2000;

export async function openPdf(file: string) {
  return lib.getDocument({
    data: new Uint8Array(fs.readFileSync(file)),
    disableFontFace: true, fontExtraProperties: true, verbosity: 0,
    standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/', cMapUrl: 'node_modules/pdfjs-dist/cmaps/', cMapPacked: true,
  }).promise;
}

export async function scenes(file: string, max = 30) {
  const doc = await openPdf(file);
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, max); i++) {
    const page = await doc.getPage(i);
    const scale = PAGE_WIDTH / page.getViewport({ scale: 1 }).width;
    out.push(await readScene(page, page.getViewport({ scale }), lib.OPS as unknown as Record<string, number>));
  }
  return out;
}
