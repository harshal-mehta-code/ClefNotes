/** The shelf: what has been read before, and a way to bring in more. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Work } from '../state/db';
import { bringIn, deleteWork, dropOld, openExample, openWork, readOld, setting, useStore } from '../state/store';
import { Icon, Tool } from './bits';

export default function Shelf() {
  const { ready, works, old, busy, error, theme } = useStore();
  const pick = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    void bringIn(files);
  };
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[1000px] px-4 pb-16 pt-5 sm:px-6 sm:pt-8">
        <div className="mb-7 flex items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-[34px] font-extrabold leading-none tracking-[-0.045em] sm:text-[46px]">
              Clef<span className="text-riso-pink">Notes</span>
            </h1>
            <p className="mt-2.5 max-w-[44ch] text-[16px] leading-snug text-ink2 sm:text-[17px]">Hear your sheet music. Pick out your own part, slow it down, and go round the hard bars until you have them.</p>
          </div>
          <Tool label={dark ? 'Light' : 'Dark'} onClick={() => setting('theme', dark ? 'light' : 'dark')}>
            <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M12 4a8 8 0 010 16z" fill="currentColor" /></svg>
          </Tool>
        </div>

        <section className="drop" aria-busy={!!busy}>
          {busy ? (
            <div role="status">
              <div className="font-display text-[20px] font-bold tracking-tight">{busy.label}…</div>
              <div className="mx-auto mt-4 h-2 w-full max-w-[320px] bg-sunk">
                <div className="h-full bg-riso-pink transition-[width] duration-300" style={{ width: `${Math.max(3, Math.round(busy.fraction * 100))}%` }} />
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap justify-center gap-3">
                <button className="btn btn-primary" onClick={() => pick.current?.click()}><Icon name="file" /> Open a PDF or picture</button>
                {/* Only where there is a camera to open: a laptop would show the same dialog twice. */}
                <button className="btn hidden [@media(pointer:coarse)]:inline-flex" onClick={() => camera.current?.click()}><Icon name="camera" /> Take a photo</button>
              </div>
              <p className="mx-auto mt-3.5 max-w-[50ch] text-[14.5px] leading-snug text-ink2">
                <span className="[@media(pointer:coarse)]:hidden">Or drop one anywhere here. </span>
                PDFs from notation software are read almost perfectly; scans and photos well enough to need a little checking.
              </p>
            </>
          )}
          <input ref={pick} type="file" accept="application/pdf,image/*" multiple className="hidden" onChange={take} />
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={take} />
        </section>

        {error && (
          <div className="mt-4 border-l-4 border-crit bg-panel px-4 py-3" role="alert">
            <p className="text-[15px] leading-snug">{error}</p>
          </div>
        )}

        {old.length > 0 && !busy && (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-l-4 border-riso-blue bg-panel px-4 py-3">
            <p className="mr-auto max-w-[56ch] text-[15px] leading-snug">
              {old.length === 1 ? `“${old[0].title}” was` : `${old.length} scores were`} saved before ClefNotes could read rhythm. {old.length === 1 ? 'It' : 'They'} can be read again from the saved pages. If you still have the PDF, opening that gives a better result.
            </p>
            <button className="btn" onClick={() => void readOld()}>Read again</button>
            <button className="btn btn-ghost" onClick={() => void dropOld()}>Remove</button>
          </div>
        )}

        {works.length > 0 ? (
          <section className="mt-9">
            <h2 className="mb-3 font-display text-[19px] font-bold tracking-tight">Your scores</h2>
            <ul className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4">
              {works.map((w) => <Card key={w.id} w={w} />)}
            </ul>
          </section>
        ) : (
          ready && !busy && (
            <p className="mt-6 text-center text-[15px] text-ink2">
              Nothing to hand? <button className="link" onClick={() => void openExample()}>Try it with a Bach chorale</button>
            </p>
          )
        )}
        <p className="mt-12 text-[13.5px] leading-snug text-ink3">Everything is read and kept on this device. Nothing is uploaded, and it works without a connection.</p>
      </div>
    </main>
  );
}

function Card({ w }: { w: Work }) {
  const busy = useStore((s) => !!s.busy);
  const url = useMemo(() => (w.thumb ? URL.createObjectURL(w.thumb) : ''), [w.thumb]);
  const [broken, setBroken] = useState(false);
  useEffect(() => () => { if (url) setTimeout(() => URL.revokeObjectURL(url), 5000); }, [url]);
  return (
    <li className="card">
      <button className="block w-full text-left" disabled={busy} onClick={() => void openWork(w.id)}>
        <div className="h-36 overflow-hidden border-b border-rule2 bg-white">{url && !broken && <img src={url} alt="" className="page-thumb w-full" onError={() => setBroken(true)} />}</div>
        <div className="p-2.5 pr-9">
          <h3 className="line-clamp-2 font-display text-[14.5px] font-bold leading-tight tracking-tight">{w.title}</h3>
          <p className="mt-1 text-[13px] text-ink2">{w.pages.length} page{w.pages.length === 1 ? '' : 's'}, {w.parts} part{w.parts === 1 ? '' : 's'}</p>
        </div>
      </button>
      <button className="tool !absolute bottom-1 right-1" aria-label={`Remove ${w.title}`} title="Remove" onClick={() => deleteWork(w.id)}><Icon name="trash" size={16} /></button>
    </li>
  );
}
