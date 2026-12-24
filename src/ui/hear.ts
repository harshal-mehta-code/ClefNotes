/** Answering a tap: sounding a note, choosing it, and stepping from it to its neighbours. */
import { engine } from '../audio/engine';
import { transport } from '../audio/transport';
import type { Note } from '../omr/compose';
import { useStore } from '../state/store';

export function sound(n: Note) {
  const { open, solo, bpm } = useStore.getState();
  if (!open) return;
  const who = open.who.get(n) ?? [];
  const p = who.find((q) => solo.includes(q)) ?? who[0];
  void engine.tap(n.midi, transport.voiceOf(p), Math.max(0.45, Math.min(2.2, ((n.dur || 0.5) * 60) / bpm)));
  flash(n.id);
}

export function flash(id: string) {
  document.querySelectorAll(`[data-id="${CSS.escape(id)}"]`).forEach((el) => {
    el.classList.remove('struck');
    void (el as SVGElement).getBoundingClientRect();
    el.classList.add('struck');
  });
}

export const noteOf = (id: string | null): Note | undefined => (id ? useStore.getState().open?.music.notes.find((n) => n.id === id) : undefined);

/** The next or previous note of the line this one belongs to. */
export function neighbour(from: Note, by: 1 | -1): Note | null {
  const { open, solo } = useStore.getState();
  if (!open) return null;
  const who = open.who.get(from) ?? [];
  const p = who.find((q) => solo.includes(q)) ?? who[0];
  const line = open.music.notes.filter((n) => open.who.get(n)?.includes(p)).sort((a, b) => a.m - b.m || a.on - b.on || a.x - b.x || b.midi - a.midi);
  const i = line.findIndex((n) => n.id === from.id);
  for (let k = i + by; k >= 0 && k < line.length; k += by) if (line[k].ev !== from.ev) return line[k];
  return null;
}
/** The note above or below, in this chord or on the next stave. */
export function across(from: Note, by: 1 | -1): Note | null {
  const { open } = useStore.getState();
  const col = (open?.music.notes ?? []).filter((n) => n.m === from.m && !n.grace && n.on <= from.on + 1e-3 && n.on + n.dur > from.on + 1e-3).sort((a, b) => b.y - a.y);
  const i = col.findIndex((n) => n.id === from.id);
  for (let k = i + by; k >= 0 && k < col.length; k += by) if (col[k].id !== from.id) return col[k];
  return null;
}
