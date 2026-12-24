import { useEffect, useState } from 'react';
import { appendPages, bringIn, dismiss, start, useStore } from './state/store';
import { Icon } from './ui/bits';
import Score from './ui/Score';
import Shelf from './ui/Shelf';

export default function App() {
  const open = useStore((s) => !!s.open);
  const title = useStore((s) => s.open?.work.title);
  const busy = useStore((s) => s.busy);
  const error = useStore((s) => s.error);
  const toasts = useStore((s) => s.toasts);
  const [over, setOver] = useState(false);

  useEffect(() => void start(), []);
  useEffect(() => {
    document.title = title ? `${title} · ClefNotes` : 'ClefNotes: hear your sheet music';
  }, [title]);

  useEffect(() => {
    const take = (list: FileList | undefined | null) => {
      const files = [...(list ?? [])];
      if (files.length) void (useStore.getState().open ? appendPages(files) : bringIn(files));
    };
    const holds = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => {
      if (!holds(e)) return;
      e.preventDefault();
      setOver(true);
    };
    const out = (e: DragEvent) => !e.relatedTarget && setOver(false);
    const drop = (e: DragEvent) => {
      if (!holds(e)) return;
      e.preventDefault();
      setOver(false);
      take(e.dataTransfer?.files);
    };
    const paste = (e: ClipboardEvent) => !(e.target as HTMLElement).matches?.('input, textarea') && take(e.clipboardData?.files);
    window.addEventListener('dragover', enter);
    window.addEventListener('dragleave', out);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragover', enter);
      window.removeEventListener('dragleave', out);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, []);

  return (
    <div className="h-full">
      {open ? <Score /> : <Shelf />}
      {open && busy && (
        <div className="veil" role="status">
          <div className="border-[1.5px] border-ink bg-panel px-6 py-5 shadow-stamp">
            <div className="font-display text-[17px] font-bold">{busy.label}…</div>
            <div className="mt-3 h-2 w-56 bg-sunk"><div className="h-full bg-riso-pink" style={{ width: `${Math.max(3, Math.round(busy.fraction * 100))}%` }} /></div>
          </div>
        </div>
      )}
      {over && <div className="veil pointer-events-none"><div className="border-2 border-dashed border-ink bg-panel px-8 py-6 font-display text-[20px] font-bold">{open ? 'Drop to add pages to this score' : 'Drop to open'}</div></div>}
      <div className="toasts" role="status">
        {open && error && (
          <div className="toast border-crit"><span>{error}</span><button aria-label="Dismiss" onClick={() => useStore.setState({ error: null })}><Icon name="close" size={15} /></button></div>
        )}
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <span>{t.text}</span>
            {t.action && <button className="link" onClick={() => (t.action!.run(), dismiss(t.id))}>{t.action.label}</button>}
          </div>
        ))}
      </div>
    </div>
  );
}
