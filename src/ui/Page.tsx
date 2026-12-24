/**
 * One page: the picture of it, and over that the notes as things that can be touched. Everything here
 * is in the units the page was read in, and the drawing scales itself.
 */
import { memo, useEffect, useRef, useState } from 'react';
import type { Note } from '../omr/compose';
import { letterName, solfa } from '../score/names';
import type { Names, Open, Spot } from '../state/store';
import { inkOf } from './bits';

interface Props {
  open: Open;
  page: number;
  solo: string[];
  names: Names;
  selected: string | null;
  spot: Spot | null;
  editing: boolean;
  loop: [number, number] | null;
  doubts: number[];
  onLoopDrag: (end: 0 | 1, e: React.PointerEvent) => void;
}

function Page({ open, page, solo, names, selected, spot, editing, loop, doubts, onLoopDrag }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(page < 2);
  useEffect(() => {
    // Only pages about to be seen carry their hundreds of notes.
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { rootMargin: '120% 0px' });
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);
  const { w, h } = open.work.pages[page];
  return (
    <div ref={box} data-page={page} className="sheet" style={{ aspectRatio: `${w} / ${h}` }}>
      {open.images[page] && <img src={open.images[page]} alt={`Page ${page + 1} of ${open.work.title}`} draggable={false} decoding="async" />}
      {near && (
        <svg viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
          <Bars open={open} page={page} loop={loop} doubts={doubts} editing={editing} onLoopDrag={onLoopDrag} />
          <Notes open={open} page={page} solo={solo} names={names} />
          <Mark open={open} page={page} selected={selected} spot={spot} />
        </svg>
      )}
    </div>
  );
}
export default memo(Page);

const Bars = memo(({ open, page, loop, doubts, editing, onLoopDrag }: Pick<Props, 'open' | 'page' | 'loop' | 'doubts' | 'editing' | 'onLoopDrag'>) => {
  const { measures, systems } = open.facts;
  return (
    <>
      {measures.map((b, m) => {
        if (b.page !== page) return null;
        const next = measures[m + 1];
        const right = next && next.system === b.system && (loop ? m < loop[1] : true) ? next.x0 : b.x1;
        const inLoop = loop && m >= loop[0] && m <= loop[1];
        const doubt = editing && doubts.includes(m);
        if (!inLoop && !doubt) return null;
        const s = systems[b.system];
        const sp = s.staves[0].sp;
        const top = s.staves[0].lines[0] - sp * 2;
        const bottom = s.staves[s.staves.length - 1].lines[4] + sp * 2;
        return (
          <g key={m}>
            {inLoop && <rect className="loop-fill" shapeRendering="crispEdges" x={b.x0} y={top} width={right - b.x0} height={bottom - top} />}
            {doubt && <rect className="doubt-fill" x={b.x0} y={top} width={b.x1 - b.x0} height={bottom - top} />}
            {loop &&
              ([0, 1] as const).map((end) =>
                m !== loop[end] ? null : (
                  <g key={end} className="loop-end" onPointerDown={(e) => onLoopDrag(end, e)}>
                    <rect x={(end ? b.x1 : b.x0) - sp * 2.2} y={top - sp * 2} width={sp * 4.4} height={bottom - top + sp * 4} fill="transparent" />
                    <line x1={end ? b.x1 : b.x0} x2={end ? b.x1 : b.x0} y1={top} y2={bottom} strokeWidth={sp * 0.35} />
                    <circle cx={end ? b.x1 : b.x0} cy={top} r={sp * 0.95} />
                  </g>
                ),
              )}
          </g>
        );
      })}
    </>
  );
});

const Notes = memo(({ open, page, solo, names }: Pick<Props, 'open' | 'page' | 'solo' | 'names'>) => {
  const groups = new Map<string, Note[]>();
  for (const n of open.music.notes) {
    if (n.page !== page) continue;
    const k = (open.who.get(n) ?? []).join();
    const l = groups.get(k);
    if (l) l.push(n);
    else groups.set(k, [n]);
  }
  return (
    <>
      {[...groups].map(([k, notes]) => {
        const who = k.split(',');
        const mine = who.filter((p) => solo.includes(p));
        return (
          <g key={k} data-who={k} className={`heads ${solo.length && !mine.length ? 'away' : ''} ${names === 'off' ? '' : 'named'}`} style={{ color: inkOf(open.parts, mine[0] ?? who[0]) }}>
            {notes.map((n, i) => {
              const sp = open.facts.systems[open.facts.measures[n.m].system].staves[0].sp * (n.grace ? 0.65 : 1);
              return (
                <g key={`${n.id}${i}`} data-id={n.id} transform={`translate(${n.x} ${n.y}) scale(${sp})`}>
                  {names === 'off' ? (
                    <ellipse rx="0.74" ry="0.58" transform="rotate(-20)" />
                  ) : (
                    <>
                      <circle r="0.98" />
                      <text y="0.46">{names === 'letters' ? letterName(n) : solfa(n, open.music.keyAt[n.m]?.[n.staff] ?? 0)}</text>
                    </>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </>
  );
});

function Mark({ open, page, selected, spot }: Pick<Props, 'open' | 'page' | 'selected' | 'spot'>) {
  let at: { x: number; y: number; sp: number } | null = null;
  if (spot && open.facts.measures[spot.m]?.page === page) {
    const s = open.facts.systems[open.facts.measures[spot.m].system].staves[spot.staff];
    at = { x: spot.x, y: s.lines[4] - (spot.step * s.sp) / 2, sp: s.sp };
    return <ellipse className="ghost" cx={at.x} cy={at.y} rx={at.sp * 0.74} ry={at.sp * 0.58} transform={`rotate(-20 ${at.x} ${at.y})`} strokeWidth={at.sp * 0.2} />;
  }
  if (!selected) return null;
  for (const e of open.facts.events) {
    const h = e.id === selected ? e : e.heads.find((q) => q.id === selected);
    if (!h) continue;
    const b = open.facts.measures[e.m];
    if (b.page !== page) return null;
    const sp = open.facts.systems[b.system].staves[e.staff].sp;
    return <circle className="chosen" cx={h.x} cy={h.y} r={sp * (h === e ? 1.7 : 1.35)} strokeWidth={sp * 0.24} />;
  }
  return null;
}
