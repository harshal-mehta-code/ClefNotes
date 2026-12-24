/** Reading happens here, off the page's own thread, so the app never freezes while it thinks. */
import { develop, type Grey } from '../omr/flatten';
import { readPicture } from '../omr/raster';
import type { Scene } from '../omr/scene';
import type { PageSymbols } from '../omr/symbols';
import { readSymbols } from '../omr/vector';

export type Ask = { id: number; scene: Scene } | { id: number; picture: Grey };
export type Answer = { id: number; symbols: PageSymbols | null; page?: Grey; error?: string };

const reply = (a: Answer, move: Transferable[] = []) => (self as unknown as Worker).postMessage(a, move);

self.onmessage = async ({ data }: MessageEvent<Ask>) => {
  try {
    if ('scene' in data) {
      reply({ id: data.id, symbols: readSymbols(data.scene) });
      return;
    }
    const got = await readPicture(data.picture);
    if (!got) {
      reply({ id: data.id, symbols: null });
      return;
    }
    const page = develop(got.flat, 1.7);
    reply({ id: data.id, symbols: got.symbols, page }, [page.d.buffer as ArrayBuffer]);
  } catch (e) {
    reply({ id: data.id, symbols: null, error: e instanceof Error ? e.message : String(e) });
  }
};
