/** The open score: the pages, and everything that happens when they are touched or played. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { transport } from '../audio/transport';
import type { Note } from '../omr/compose';
import { toMidi } from '../score/midi';
import { toMusicXml } from '../score/musicxml';
import { fullName } from '../score/names';
import { appendPages, close, doubts, placeOf, redo, rename, seekTo, setLoop, setMetronome, setTempo, setting, setTranspose, toggleLoop, undo, useStore, type Theme } from '../state/store';
import { buildTimeline } from '../score/timeline';
import { Choice, Icon, inkOf, Pop, Tool } from './bits';
import Dock from './Dock';
import Fix, { accidental, dot, erase, length, nextDoubt, nudge } from './Fix';
import { across, neighbour, noteOf, sound } from './hear';
import Page from './Page';
import Parts from './Parts';

const ZOOMS = [0.6, 0.8, 1, 1.25, 1.5, 2, 2.5, 3.2];

export default function Score() {
  const open = useStore((s) => s.open)!;
  const { solo, names, selected, spot, editing, loop, zoom } = useStore();
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const list = useMemo(() => doubts(open), [open]);

  // --- where things are ---------------------------------------------------------------------------

  /** Where a point of a page is within the scrolled area. */
  const onScreen = useCallback((page: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${page}"]`);
    const w = useStore.getState().open?.work.pages[page]?.w;
    return el && w ? { x: el.offsetLeft, y: el.offsetTop, k: el.offsetWidth / w } : null;
  }, []);

  const reveal = useCallback((m: number, smooth = true) => {
    const o = useStore.getState().open;
    const box = scroller.current;
    const b = o?.facts.measures[m];
    if (!o || !box || !b) return;
    const p = onScreen(b.page);
    if (!p) return;
    const s = o.facts.systems[b.system];
    const top = p.y + (s.staves[0].lines[0] - s.staves[0].sp * 4) * p.k;
    const bottom = p.y + (s.staves[s.staves.length - 1].lines[4] + s.staves[0].sp * 4) * p.k;
    const left = p.x + b.x0 * p.k;
    const right = p.x + b.x1 * p.k;
    const H = box.clientHeight;
    const W = box.clientWidth;
    const y = top >= box.scrollTop && bottom <= box.scrollTop + H ? box.scrollTop : bottom - top > H * 0.8 ? top - 8 : top - (H - (bottom - top)) * 0.25;
    const x = left >= box.scrollLeft && right <= box.scrollLeft + W ? box.scrollLeft : left - W * 0.12;
    if (Math.abs(y - box.scrollTop) > 2 || Math.abs(x - box.scrollLeft) > 2) box.scrollTo({ top: y, left: x, behavior: smooth ? 'smooth' : 'auto' });
  }, [onScreen]);

  // --- the playhead, and notes lighting as they sound -----------------------------------------------

  useEffect(() => {
    let frame = 0;
    let next = 0;
    let last = -1;
    let bar = -1;
    let lit: Array<{ end: number; els: Element[] }> = [];
    const root = scroller.current!;
    const dark = () => {
      lit.forEach((l) => l.els.forEach((e) => e.classList.remove('lit')));
      lit = [];
    };
    const place = (t: number) => {
      const el = head.current;
      const o = useStore.getState().open;
      if (!el || !o) return -1;
      const { m, q } = placeOf(t);
      const b = o.facts.measures[m];
      const p = b && onScreen(b.page);
      if (!p) return m;
      const { track, len } = o.music.bars[m];
      const pts = track.length ? [...(track[0].t > 0 ? [{ x: Math.min(track[0].x, b.x0 + (b.x1 - b.x0) * 0.1), t: 0 }] : []), ...track, { x: b.x1, t: len }] : [{ x: b.x0, t: 0 }, { x: b.x1, t: len }];
      let i = 0;
      while (i < pts.length - 2 && pts[i + 1].t <= q) i++;
      const x = pts[i].x + ((pts[i + 1].x - pts[i].x) * Math.max(0, q - pts[i].t)) / Math.max(1e-6, pts[i + 1].t - pts[i].t);
      const s = o.facts.systems[b.system];
      const sp = s.staves[0].sp;
      const top = s.staves[0].lines[0] - sp * 2;
      el.style.transform = `translate(${p.x + x * p.k}px, ${p.y + top * p.k}px)`;
      el.style.height = `${(s.staves[s.staves.length - 1].lines[4] + sp * 2 - top) * p.k}px`;
      el.style.opacity = '1';
      return m;
    };
    const show = () => {
      const { t, playing } = transport.state();
      const { glows } = transport.line;
      if (t < last - 1e-3 || last < 0) {
        // Gone back: a loop come round, or someone moved it.
        dark();
        next = glows.findIndex((g) => g.end > t);
        if (next < 0) next = glows.length;
      }
      last = t;
      if (playing) {
        const done = lit.filter((l) => l.end <= t);
        if (done.length) {
          done.forEach((l) => l.els.forEach((e) => e.classList.remove('lit')));
          lit = lit.filter((l) => l.end > t);
          lit.forEach((l) => l.els.forEach((e) => e.classList.add('lit')));
        }
        const who = useStore.getState().solo;
        for (; next < glows.length && glows[next].t <= t; next++) {
          const g = glows[next];
          if (g.end <= t || (who.length && !g.parts.some((p) => who.includes(p)))) continue;
          const els = [...root.querySelectorAll(`[data-id="${g.id}"]`)];
          els.forEach((e) => e.classList.add('lit'));
          lit.push({ end: g.end, els });
        }
      }
      const m = place(t);
      if (playing && m !== bar) reveal(m);
      bar = m;
      if (playing) frame = requestAnimationFrame(show);
    };
    const moved = () => {
      cancelAnimationFrame(frame);
      dark();
      last = -1;
      show();
    };
    const off = transport.watch(moved);
    const size = new ResizeObserver(() => place(transport.state().t));
    size.observe(root.firstElementChild!);
    moved();
    return () => {
      off();
      size.disconnect();
      cancelAnimationFrame(frame);
      dark();
    };
  }, [onScreen, reveal]);

  useEffect(() => {
    const f = (e: Event) => reveal((e as CustomEvent<number>).detail);
    document.addEventListener('show-bar', f);
    return () => document.removeEventListener('show-bar', f);
  }, [reveal]);

  // --- touching the page ----------------------------------------------------------------------------

  /** What is under a point of the screen. */
  const under = useCallback((cx: number, cy: number, reach: number): { note: Note | null; rest: string | null; m: number; x: number; y: number } | null => {
    const { open: o, solo: only } = useStore.getState();
    const el = document.elementsFromPoint(cx, cy).find((q) => (q as HTMLElement).dataset?.page !== undefined) as HTMLElement | undefined;
    if (!o || !el) return null;
    const page = Number(el.dataset.page);
    const r = el.getBoundingClientRect();
    const k = o.work.pages[page].w / r.width;
    const x = (cx - r.left) * k;
    const y = (cy - r.top) * k;
    const { measures, systems, events } = o.facts;
    let note = null as Note | null;
    let rest: string | null = null;
    let best = Infinity;
    for (const n of o.music.notes) {
      if (n.page !== page) continue;
      const sp = systems[measures[n.m].system].staves[0].sp;
      const R = Math.max(sp * 1.1, reach * k);
      // A line being practised is easier to hit than one that has stepped back.
      const d = Math.hypot(n.x - x, n.y - y) + (only.length && !o.who.get(n)?.some((p) => only.includes(p)) ? R * 0.5 : 0);
      if (d < R && d < best) [best, note] = [d, n];
    }
    if (!note)
      for (const e of events) {
        if (e.kind !== 'rest' || measures[e.m].page !== page) continue;
        const d = Math.hypot(e.x - x, e.y - y);
        if (d < Math.max(systems[measures[e.m].system].staves[0].sp * 1.3, reach * k) && d < best) [best, rest] = [d, e.id];
      }
    let m = -1;
    let gap = Infinity;
    measures.forEach((b, i) => {
      if (b.page !== page) return;
      const s = systems[b.system].staves;
      const sp = s[0].sp;
      const dy = Math.max(0, s[0].lines[0] - sp * 4 - y, y - s[s.length - 1].lines[4] - sp * 4);
      const dx = Math.max(0, b.x0 - x, x - b.x1);
      if (dy === 0 && dx < sp * 4 && dx < gap) [m, gap] = [i, dx];
    });
    return { note, rest, m, x, y };
  }, []);

  const press = useRef<{ x: number; y: number; id: number; slid: boolean; last: string | null } | null>(null);

  const down = (e: React.PointerEvent) => {
    if (e.button || (e.target as Element).closest('.loop-end')) return;
    press.current = { x: e.clientX, y: e.clientY, id: e.pointerId, slid: false, last: null };
    if (e.pointerType === 'touch') return;
    const at = under(e.clientX, e.clientY, 7);
    if (at?.note) {
      press.current.last = at.note.ev;
      choose(at.note);
      // Held down and drawn along the stave, the mouse plays whatever it passes over.
      scroller.current!.setPointerCapture(e.pointerId);
    }
  };
  const move = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId || e.pointerType === 'touch' || !p.last) return;
    if (!p.slid && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
    p.slid = true;
    const n = under(e.clientX, e.clientY, 14)?.note;
    if (n && n.ev !== p.last) {
      p.last = n.ev;
      choose(n);
    }
  };
  const upAt = (e: React.PointerEvent) => {
    const p = press.current;
    press.current = null;
    if (!p || p.id !== e.pointerId || p.last || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) return;
    const at = under(e.clientX, e.clientY, e.pointerType === 'touch' ? 17 : 7);
    if (!at) return;
    if (at.note) return choose(at.note);
    const s = useStore.getState();
    if (s.editing) {
      if (at.rest) return useStore.setState({ selected: at.rest, spot: null });
      if (at.m >= 0) {
        const staves = open.facts.systems[open.facts.measures[at.m].system].staves;
        const mid = (q: (typeof staves)[0]) => Math.abs((q.lines[0] + q.lines[4]) / 2 - at.y);
        const staff = staves.reduce((a, q, i) => (mid(q) < mid(staves[a]) ? i : a), 0);
        const q = staves[staff];
        return useStore.setState({ selected: null, spot: { m: at.m, staff, x: at.x, step: Math.round((q.lines[4] - at.y) / (q.sp / 2)) } });
      }
    }
    useStore.setState({ selected: null, spot: null });
    if (at.m < 0) return;
    if (e.shiftKey) return setLoop([Math.min(at.m, placeOf(transport.state().t).m), Math.max(at.m, placeOf(transport.state().t).m)]);
    // Nearest beat with something on it, so playing starts cleanly on a note.
    const { track } = open.music.bars[at.m];
    const near = track.reduce<{ x: number; t: number } | null>((a, q) => (!a || Math.abs(q.x - at.x) < Math.abs(a.x - at.x) ? q : a), null);
    seekTo(at.m, near && track[0] !== near ? near.t : 0);
  };
  const choose = (n: Note) => {
    useStore.setState({ selected: n.id, spot: null });
    if (transport.playing) return;
    seekTo(n.m, n.on);
    sound(n);
  };

  const dragLoop = useCallback((end: 0 | 1, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const go = (q: PointerEvent) => {
      const at = under(q.clientX, q.clientY, 0);
      const now = useStore.getState().loop;
      if (!at || at.m < 0 || !now) return;
      const next: [number, number] = end ? [now[0], Math.max(now[0], at.m)] : [Math.min(now[1], at.m), now[1]];
      if (next[end] !== now[end]) setLoop(next);
    };
    const done = () => {
      window.removeEventListener('pointermove', go);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
    };
    window.addEventListener('pointermove', go);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
  }, [under]);

  // --- making it bigger -----------------------------------------------------------------------------

  const magnify = useCallback((to: number, cx?: number, cy?: number) => {
    const box = scroller.current!;
    const now = useStore.getState().zoom;
    const z = Math.max(0.5, Math.min(4, to));
    if (z === now) return;
    const r = box.getBoundingClientRect();
    const x = cx === undefined ? box.clientWidth / 2 : cx - r.left;
    const y = cy === undefined ? box.clientHeight / 3 : cy - r.top;
    const fx = (box.scrollLeft + x) / box.scrollWidth;
    const fy = (box.scrollTop + y) / box.scrollHeight;
    useStore.setState({ zoom: z });
    requestAnimationFrame(() => {
      box.scrollLeft = fx * box.scrollWidth - x;
      box.scrollTop = fy * box.scrollHeight - y;
    });
  }, []);
  const notch = useCallback((by: 1 | -1) => {
    const now = useStore.getState().zoom;
    magnify(by > 0 ? (ZOOMS.find((z) => z > now + 0.01) ?? 3.2) : ([...ZOOMS].reverse().find((z) => z < now - 0.01) ?? 0.6));
  }, [magnify]);

  useEffect(() => {
    const box = scroller.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      magnify(useStore.getState().zoom * Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
    };
    let grip: { d: number; z: number } | null = null;
    const spread = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const touch = (e: TouchEvent) => {
      grip = e.touches.length === 2 ? { d: spread(e), z: useStore.getState().zoom } : null;
      if (grip) press.current = null;
    };
    const pinch = (e: TouchEvent) => {
      if (!grip || e.touches.length !== 2) return;
      e.preventDefault();
      magnify((grip.z * spread(e)) / grip.d, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
    };
    box.addEventListener('wheel', wheel, { passive: false });
    box.addEventListener('touchstart', touch, { passive: true });
    box.addEventListener('touchmove', pinch, { passive: false });
    return () => {
      box.removeEventListener('wheel', wheel);
      box.removeEventListener('touchstart', touch);
      box.removeEventListener('touchmove', pinch);
    };
  }, [magnify]);

  // --- keys -----------------------------------------------------------------------------------------

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.matches('input:not([type=range]):not([type=checkbox]), select, textarea')) return;
      const s = useStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        return e.shiftKey ? redo() : undo();
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const go = (f: () => void) => {
        e.preventDefault();
        f();
      };
      const n = noteOf(s.selected);
      const toward = (f: (n: Note, by: 1 | -1) => Note | null, by: 1 | -1) =>
        go(() => {
          const to = n ? f(n, by) : (s.open?.music.notes.find((q) => q.m === placeOf(transport.state().t).m && (!s.solo.length || s.open?.who.get(q)?.some((p) => s.solo.includes(p)))) ?? null);
          if (!to) return;
          choose(to);
          reveal(to.m);
        });
      // Space is always play. A button left focused by a tap must not steal it; Enter still presses that.
      if (e.key === ' ') return t.closest('.pop') ? undefined : e.repeat ? e.preventDefault() : go(() => transport.toggle());
      if (t.matches('input[type=range]') && e.key.startsWith('Arrow')) return;
      if (e.key === 'ArrowRight') return toward(neighbour, 1);
      if (e.key === 'ArrowLeft') return toward(neighbour, -1);
      if (e.key === 'ArrowUp') return s.editing ? go(() => nudge(1)) : toward(across, 1);
      if (e.key === 'ArrowDown') return s.editing ? go(() => nudge(-1)) : toward(across, -1);
      if (e.key === 'Escape') return s.selected || s.spot ? useStore.setState({ selected: null, spot: null }) : s.editing ? useStore.setState({ editing: false }) : s.loop ? setLoop(null) : undefined;
      if (e.key === 'l') return toggleLoop();
      if (e.key === 'm') return setMetronome(!s.metronome);
      if (e.key === 'e') return useStore.setState({ editing: !s.editing, spot: null });
      if (e.key === '[') return setTempo(s.bpm - 4);
      if (e.key === ']') return setTempo(s.bpm + 4);
      if (e.key === '=' || e.key === '+') return notch(1);
      if (e.key === '-' && !s.editing) return notch(-1);
      if (!s.editing) return;
      if (e.key === 'Delete' || e.key === 'Backspace') return go(erase);
      if (/^[1-6]$/.test(e.key)) return length({ base: Number(e.key) - 1 });
      if (e.key === '.') return dot();
      if (e.key === '#') return accidental(1);
      if (e.key === 'b') return accidental(-1);
      if (e.key === 'n') return accidental(0);
    };
    // Buttons act on the key coming up.
    const up = (e: KeyboardEvent) => e.key === ' ' && (e.target as HTMLElement).matches?.('button') && !(e.target as HTMLElement).closest('.pop') && e.preventDefault();
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', up);
    };
  });

  const sel = selected && !editing ? open.music.notes.find((q) => q.id === selected) : undefined;
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-1.5 border-b border-rule px-2 py-1.5 sm:px-3">
        <Tool label="Back to your scores" onClick={close}><Icon name="back" /></Tool>
        <Title />
        {list.length > 0 && !editing && (
          <button className="doubt" onClick={nextDoubt} title="Bars whose beats do not add up. Tap to go through them.">
            <span>{list.length}<span className="hidden sm:inline"> bar{list.length > 1 ? 's' : ''}</span> to check</span>
          </button>
        )}
        <div className="hidden items-center sm:flex">
          <Tool label="Smaller" onClick={() => notch(-1)}><Icon name="minus" /></Tool>
          <button className="tool !w-[46px] font-mono text-[12px]" title="Fit the width" aria-label="Fit the width" onClick={() => magnify(1)}>{Math.round(zoom * 100)}%</button>
          <Tool label="Bigger" onClick={() => notch(1)}><Icon name="plus" /></Tool>
        </div>
        <Tool label="Correct mistakes (E)" on={editing} onClick={() => useStore.setState({ editing: !editing, spot: null })}><Icon name="pencil" /></Tool>
        <Pop label="More" button={<Icon name="more" />}>{(shut) => <More shut={shut} />}</Pop>
      </header>
      <Parts />
      <div
        ref={scroller} className={`relative min-h-0 flex-1 overflow-auto ${editing ? 'cursor-crosshair' : ''}`} tabIndex={0} aria-label="Sheet music"
        onPointerDown={down} onPointerMove={move} onPointerUp={upAt} onPointerCancel={() => (press.current = null)}
      >
        <div className="pages" style={{ width: `${zoom * 100}%`, maxWidth: `${zoom * 1080}px` }}>
          {open.work.pages.map((_, i) => (
            <Page key={i} open={open} page={i} solo={solo} names={names} selected={selected} spot={spot} editing={editing} loop={loop} doubts={list} onLoopDrag={dragLoop} />
          ))}
        </div>
        <div ref={head} className="playhead" aria-hidden="true" />
      </div>
      {sel && (
        <div className="readout" role="status">
          <i style={{ background: inkOf(open.parts, open.who.get(sel)?.[0] ?? '') }} />
          <b>{fullName(sel)}</b>
          <span>{(open.who.get(sel) ?? []).map((p) => open.parts.find((q) => q.id === p)?.name).join(' and ')}</span>
        </div>
      )}
      {editing && <Fix />}
      <Dock />
    </div>
  );
}

function Title() {
  const title = useStore((s) => s.open!.work.title);
  return (
    <input
      key={title} defaultValue={title} className="title" aria-label="Title" title="Tap to rename" size={1}
      onBlur={(e) => e.target.value.trim() && e.target.value !== title && rename(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = title;
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
    />
  );
}

function save(name: string, data: BlobPart, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function More({ shut }: { shut: () => void }) {
  const { names, theme, transpose, bpm } = useStore();
  const open = useStore((s) => s.open)!;
  const file = useState(() => open.work.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'score')[0];
  return (
    <div className="w-[280px] space-y-3.5 p-3.5">
      <div className="space-y-1.5">
        <span className="lbl block">Note names</span>
        <Choice label="Note names" value={names} options={[['off', 'Off'], ['letters', 'C D E'], ['solfa', 'do re mi']]} onPick={(v) => setting('names', v)} />
      </div>
      <div className="flex items-center justify-between">
        <span className="lbl">Transpose</span>
        <div className="flex items-center">
          <Tool label="Down a semitone" onClick={() => setTranspose(transpose - 1)}><Icon name="minus" /></Tool>
          <output className="w-8 text-center font-mono text-[14px]">{transpose > 0 ? `+${transpose}` : transpose}</output>
          <Tool label="Up a semitone" onClick={() => setTranspose(transpose + 1)}><Icon name="plus" /></Tool>
        </div>
      </div>
      <div className="space-y-1.5">
        <span className="lbl block">Appearance</span>
        <Choice<Theme> label="Appearance" value={theme} options={[['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]} onPick={(v) => setting('theme', v)} />
      </div>
      <div className="space-y-0.5 border-t border-rule pt-2.5">
        <label className="item">
          Add pages…
          <input type="file" accept="application/pdf,image/*" multiple className="sr-only" onChange={(e) => (void appendPages([...(e.target.files ?? [])]), shut())} />
        </label>
        <button className="item" onClick={() => (save(`${file}.musicxml`, toMusicXml(open.work.title, open.facts, open.music, open.parts, bpm), 'application/vnd.recordare.musicxml+xml'), shut())}>
          Save as MusicXML
        </button>
        <button className="item" onClick={() => (save(`${file}.mid`, toMidi(open.work.title, buildTimeline(open.music, open.who, null), open.parts, bpm) as BlobPart, 'audio/midi'), shut())}>
          Save as MIDI
        </button>
      </div>
    </div>
  );
}
