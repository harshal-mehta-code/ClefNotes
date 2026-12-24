/** Putting right what was misread. Works on whatever was last tapped. */
import { useState } from 'react';
import { transport } from '../audio/transport';
import type { Acc, Ev } from '../omr/model';
import * as edit from '../score/edit';
import { fullName, keyName, lengthName, LENGTHS } from '../score/names';
import { change, doubts, placeOf, redo, seekTo, undo, useStore } from '../state/store';
import { Icon, inkOf, NoteIcon, Tool } from './bits';
import { noteOf, sound } from './hear';

const TIMES = ['4/4', '3/4', '2/4', '2/2', '3/2', '4/2', '6/8', '9/8', '12/8', '3/8', '5/4', '6/4', '7/8', '5/8', '7/4'];
const ACCS: Array<[Acc, string, string]> = [[-2, '𝄫', 'Double flat'], [-1, '♭', 'Flat'], [0, '♮', 'Natural'], [1, '♯', 'Sharp'], [2, '𝄪', 'Double sharp'], [null, '–', 'Nothing printed']];

/** Change the open score, then sound the note concerned so the correction can be heard. */
function fix(facts: ReturnType<typeof edit.moveHead>, id: string | null = null) {
  change({ facts });
  const n = noteOf(id ?? useStore.getState().selected);
  if (n) sound(n);
}

export function nudge(by: number) {
  const { open, selected } = useStore.getState();
  if (open && selected && noteOf(selected)) fix(edit.moveHead(open.facts, selected, by));
}
export function accidental(acc: Acc) {
  const { open, selected } = useStore.getState();
  if (open && selected && noteOf(selected)) fix(edit.setAccidental(open.facts, selected, acc));
}
export function erase() {
  const { open, selected } = useStore.getState();
  if (!open || !selected) return;
  useStore.setState({ selected: null });
  change({ facts: edit.removeHead(open.facts, selected) });
}
export function length(to: Parameters<typeof edit.setLength>[2]) {
  const { open, selected, spot } = useStore.getState();
  if (!open) return;
  if (spot && to.base !== undefined) return add(to.base);
  const e = selected && edit.eventOf(open.facts, selected);
  if (e) fix(edit.setLength(open.facts, e.id, to));
}
export function dot() {
  const { open, selected } = useStore.getState();
  const e = open && selected && edit.eventOf(open.facts, selected);
  if (e) length({ dots: (e.dots + 1) % 3 });
}
export function add(base: number, rest = false) {
  const { open, spot } = useStore.getState();
  if (!open || !spot) return;
  const { facts, id } = rest ? edit.addRest(open.facts, spot.m, spot.staff, spot.x, base) : edit.addHead(open.facts, spot.m, spot.staff, spot.x, spot.step, base);
  useStore.setState({ spot: null, selected: id });
  fix(facts, id);
}
function tie() {
  const { open, selected } = useStore.getState();
  const n = noteOf(selected);
  if (!open || !n) return;
  const later = open.music.notes.filter((q) => q.staff === n.staff && q.midi === n.midi && !q.grace && (q.m > n.m || (q.m === n.m && q.on > n.on)) && q.m <= n.m + 1).sort((a, b) => a.m - b.m || a.on - b.on)[0];
  fix(edit.toggleTie(open.facts, n.id, later?.id ?? null));
}
export function nextDoubt() {
  const { open } = useStore.getState();
  if (!open) return;
  const list = doubts(open);
  if (!list.length) return;
  const here = placeOf(transport.state().t).m;
  const m = list.find((q) => q > here) ?? list[0];
  useStore.setState({ editing: true, selected: null, spot: null });
  transport.pause();
  seekTo(m, 0);
  document.dispatchEvent(new CustomEvent('show-bar', { detail: m }));
}

export default function Fix() {
  const open = useStore((s) => s.open)!;
  const { selected, spot, past, future } = useStore();
  const list = doubts(open);
  const [bar, setBar] = useState(false);
  const e = selected ? edit.eventOf(open.facts, selected) : undefined;
  const n = selected ? open.music.notes.find((q) => q.id === selected) : undefined;
  const m = spot?.m ?? e?.m ?? null;
  const time = m !== null ? open.music.bars[m].time : null;
  const line = m === null ? 0 : open.facts.systems[open.facts.measures[m].system].lineOf[spot?.staff ?? e?.staff ?? 0];
  const who = n ? (open.who.get(n) ?? []) : [];
  const clef = m !== null ? open.music.clefAt[m]?.[line] : undefined;

  return (
    <section className="fix" aria-label="Corrections">
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1 font-display text-[15px] font-bold tracking-tight" aria-live="polite">
          {n && e ? (
            <>
              <i className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: inkOf(open.parts, who[0]) }} />
              {fullName(n)}
              <span className="font-body text-[14px] font-normal text-ink2">
                {' '}
                {lengthName(e)}, bar {open.number[n.m]}, {who.map((p) => open.parts.find((q) => q.id === p)?.name).join(' and ')}
              </span>
            </>
          ) : e ? (
            <>
              Rest <span className="font-body text-[14px] font-normal text-ink2">{lengthName(e)}, bar {open.number[e.m]}</span>
            </>
          ) : spot ? (
            <>
              Add here <span className="font-body text-[14px] font-normal text-ink2">bar {open.number[spot.m]}. Pick a length.</span>
            </>
          ) : (
            <span className="font-body text-[14.5px] font-normal text-ink2">Tap a note or rest to correct it, or an empty place on a stave to add one.</span>
          )}
        </div>
        {m !== null && (
          <button className={`chip ${bar ? 'chip-on' : ''}`} aria-expanded={bar} onClick={() => setBar(!bar)}>
            Time, key, clef
          </button>
        )}
        <Tool label="Undo (Ctrl Z)" disabled={!past.length} onClick={undo}>
          <Icon name="undo" />
        </Tool>
        <Tool label="Redo" disabled={!future.length} onClick={redo}>
          <Icon name="redo" />
        </Tool>
        <Tool label="Done" onClick={() => useStore.setState({ editing: false, spot: null })}>
          <Icon name="close" />
        </Tool>
      </div>

      {(e || spot) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {n && (
            <>
              <Row>
                <Tool label="Up a step (↑)" onClick={() => nudge(1)}><Icon name="up" /></Tool>
                <Tool label="Down a step (↓)" onClick={() => nudge(-1)}><Icon name="down" /></Tool>
              </Row>
              <Row>
                {ACCS.map(([a, sign, name]) => (
                  <Tool key={name} label={name} on={(e?.heads.find((h) => h.id === selected)?.acc ?? null) === a} onClick={() => accidental(a)}>
                    <span className="font-body text-[18px] leading-none">{sign}</span>
                  </Tool>
                ))}
              </Row>
            </>
          )}
          <Row>
            {LENGTHS.slice(0, 6).map((name, base) => (
              <Tool key={name} label={`${name[0].toUpperCase()}${name.slice(1)} (${base + 1})`} on={!spot && e?.base === base && !e.bar} onClick={() => length({ base })}>
                <NoteIcon base={base} rest={!spot && e?.kind === 'rest'} />
              </Tool>
            ))}
          </Row>
          {spot && (
            <Row>
              {[0, 1, 2, 3, 4].map((base) => (
                <Tool key={base} label={`${LENGTHS[base]} rest`} onClick={() => add(base, true)}>
                  <NoteIcon base={base} rest />
                </Tool>
              ))}
            </Row>
          )}
          {e && (
            <Row>
              <Tool label="Dot (.)" on={e.dots > 0} onClick={dot}><b className="text-[22px] leading-none">{e.dots > 1 ? '··' : '·'}</b></Tool>
              <Tool label="Triplet" on={!!e.tuplet} onClick={() => length({ tuplet: tripled(e) })}><i className="font-body text-[15px]">3</i></Tool>
              {n && <Tool label="Tied to the next note" on={!!n.next} onClick={tie}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M3 9c4 7 14 7 18 0" /></svg></Tool>}
              <Tool label="Remove (Delete)" onClick={erase}><Icon name="trash" /></Tool>
            </Row>
          )}
        </div>
      )}

      {bar && m !== null && time && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-rule pt-2 text-[13px]">
          <span className="lbl whitespace-nowrap">From bar {open.number[m]}</span>
          <select className="field" aria-label="Time signature" value={time.join('/')} onChange={(q) => change({ facts: edit.setTime(open.facts, m, q.target.value.split('/').map(Number) as [number, number]) })}>
            {[...new Set([time.join('/'), ...TIMES])].map((t) => <option key={t}>{t}</option>)}
          </select>
          <select className="field max-w-[150px]" aria-label="Key signature" value={open.music.keyAt[m]?.[line] ?? 0} onChange={(q) => change({ facts: edit.setKey(open.facts, open.music, m, line, Number(q.target.value)) })}>
            {[...Array(15).keys()].map((k) => <option key={k} value={k - 7}>{keyName(k - 7)}</option>)}
          </select>
          <select
            className="field max-w-[130px]" aria-label="Clef" value={edit.CLEFS.find((c) => clef && c.clef.base === clef.base && c.clef.kind === clef.kind)?.id ?? ''}
            onChange={(q) => change({ facts: edit.setClef(open.facts, open.music, m, line, edit.CLEFS.find((c) => c.id === q.target.value)!.clef) })}
          >
            <option value="" disabled>Clef</option>
            {edit.CLEFS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {(['startRepeat', 'endRepeat'] as const).map((side) => (
            <button key={side} className={`chip ${open.facts.measures[m][side] ? 'chip-on' : ''}`} aria-pressed={open.facts.measures[m][side]} onClick={() => change({ facts: edit.setRepeat(open.facts, m, side, !open.facts.measures[m][side]) })}>
              {side === 'startRepeat' ? '𝄆 Repeat from here' : 'Repeat to here 𝄇'}
            </button>
          ))}
        </div>
      )}

      {list.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-rule pt-2">
          <span className="mr-auto text-[13.5px] text-ink2">
            {list.length === 1 ? 'The beats in one bar do not add up.' : `The beats in ${list.length} bars do not add up.`}
          </span>
          {m !== null && list.includes(m) && (
            <button className="chip" onClick={() => change({ checked: [...open.checked, m] })}>
              Bar {open.number[m]} is right
            </button>
          )}
          <button className="chip chip-on" onClick={nextDoubt}>
            Next one
          </button>
        </div>
      )}
    </section>
  );
}
const tripled = (e: Ev): [number, number] | null => (e.tuplet ? null : [3, 2]);
const Row = ({ children }: { children: React.ReactNode }) => <div className="flex shrink-0 items-center">{children}</div>;
