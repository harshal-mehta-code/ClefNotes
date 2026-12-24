/** The score as MusicXML, for opening in MuseScore, Dorico, Sibelius or Finale. */
import type { Music, Note } from '../omr/compose';
import type { Ev, Facts } from '../omr/model';
import type { Part } from './parts';

const DIV = 1680;
const TYPE = ['breve', 'whole', 'half', 'quarter', 'eighth', '16th', '32nd', '64th', '128th'];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ticks = (q: number) => Math.round(q * DIV);

export function toMusicXml(title: string, facts: Facts, music: Music, parts: Part[], bpm: number): string {
  const lines = Math.max(0, ...facts.systems.map((s) => s.staves.length));
  const byEv = new Map<string, Note[]>();
  for (const n of music.notes) byEv.set(n.ev, [...(byEv.get(n.ev) ?? []), n]);
  const at = new Map<string, Ev[]>();
  for (const e of facts.events) {
    const line = facts.systems[facts.measures[e.m].system].lineOf[e.staff];
    const k = `${line}|${e.m}`;
    at.set(k, [...(at.get(k) ?? []), e]);
  }
  const name = (i: number) => parts.filter((p) => p.staff === i).map((p) => p.name).join(' / ') || `Staff ${i + 1}`;
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    `<score-partwise version="4.0"><work><work-title>${esc(title)}</work-title></work>`,
    '<identification><encoding><software>ClefNotes</software></encoding></identification><part-list>',
    ...[...Array(lines).keys()].map((i) => `<score-part id="P${i + 1}"><part-name>${esc(name(i))}</part-name></score-part>`),
    '</part-list>',
  ];
  for (let i = 0; i < lines; i++) {
    out.push(`<part id="P${i + 1}">`);
    let key: number | null = null;
    let time = '';
    let clef = '';
    music.bars.forEach((b, m) => {
      const M = facts.measures[m];
      const full = (b.time[0] * 4) / b.time[1];
      out.push(`<measure number="${m + 1}"${m === 0 && b.len < full - 0.01 ? ' implicit="yes"' : ''}>`);
      const k = music.keyAt[m]?.[i] ?? 0;
      const c = music.clefAt[m]?.[i];
      const cs = c ? `${c.kind}${c.base}` : '';
      const ts = b.time.join('/');
      if (key === null || k !== key || ts !== time || cs !== clef) {
        out.push('<attributes>');
        if (key === null) out.push(`<divisions>${DIV}</divisions>`);
        if (k !== key) out.push(`<key><fifths>${k}</fifths></key>`);
        if (ts !== time) out.push(`<time><beats>${b.time[0]}</beats><beat-type>${b.time[1]}</beat-type></time>`);
        if (c && cs !== clef) {
          const sign = c.kind === 'P' ? 'percussion' : c.kind;
          // Which line the clef's own letter sits on.
          const ref = c.kind === 'G' ? 32 : c.kind === 'F' ? 24 : 28;
          const line = Math.round((ref + c.oct * 7 - c.base) / 2) + 1;
          out.push(`<clef><sign>${sign}</sign>${c.kind === 'P' ? '' : `<line>${line}</line>`}${c.oct ? `<clef-octave-change>${c.oct}</clef-octave-change>` : ''}</clef>`);
        }
        out.push('</attributes>');
        key = k;
        time = ts;
        clef = cs;
      }
      if (M.startRepeat || M.volta) out.push(`<barline location="left">${M.volta && !sameVolta(facts, m - 1, M.volta) ? `<ending number="${M.volta.join(',')}" type="start"/>` : ''}${M.startRepeat ? '<repeat direction="forward"/>' : ''}</barline>`);
      if (m === 0 && i === 0) out.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><sound tempo="${bpm}"/></direction>`);
      const evs = (at.get(`${i}|${m}`) ?? []).map((e) => ({ e, t: music.timing.get(e.id) })).filter((q): q is { e: Ev; t: { on: number; dur: number; voice: number } } => !!q.t);
      let now = 0;
      for (const v of [...new Set(evs.map((q) => q.t.voice))].sort()) {
        if (now) out.push(`<backup><duration>${ticks(now)}</duration></backup>`);
        now = 0;
        for (const { e, t } of evs.filter((q) => q.t.voice === v).sort((a, b) => a.t.on - b.t.on || Number(b.e.grace) - Number(a.e.grace) || a.e.x - b.e.x)) {
          if (t.on > now + 1e-4) out.push(`<forward><duration>${ticks(t.on) - ticks(now)}</duration></forward>`);
          else if (t.on < now - 1e-4) out.push(`<backup><duration>${ticks(now) - ticks(t.on)}</duration></backup>`);
          const shape = `<voice>${v + 1}</voice>${e.bar ? '' : `<type>${TYPE[e.base + 1] ?? 'quarter'}</type>`}${'<dot/>'.repeat(e.bar ? 0 : e.dots)}`;
          const mod = e.tuplet && !e.bar ? `<time-modification><actual-notes>${e.tuplet[0]}</actual-notes><normal-notes>${e.tuplet[1]}</normal-notes></time-modification>` : '';
          const dur = `<duration>${ticks(t.on + t.dur) - ticks(t.on)}</duration>`;
          if (e.kind === 'rest') out.push(`<note><rest${e.bar ? ' measure="yes"' : ''}/>${dur}${shape}${mod}</note>`);
          else
            (byEv.get(e.id) ?? []).forEach((n, j) => {
              const natural = n.midi - n.alter;
              const step = 'CCDDEFFGGAAB'[((natural % 12) + 12) % 12];
              const pitch = `<pitch><step>${step}</step>${n.alter ? `<alter>${n.alter}</alter>` : ''}<octave>${Math.floor(natural / 12) - 1}</octave></pitch>`;
              const tie = (n.tied ? '<tie type="stop"/>' : '') + (n.next ? '<tie type="start"/>' : '');
              const tied = (n.tied ? '<tied type="stop"/>' : '') + (n.next ? '<tied type="start"/>' : '');
              out.push(`<note>${e.grace ? '<grace/>' : ''}${j ? '<chord/>' : ''}${pitch}${e.grace ? '' : dur}${tie}${shape}${mod}${tied ? `<notations>${tied}</notations>` : ''}</note>`);
            });
          if (!e.grace) now = t.on + t.dur;
        }
      }
      const endVolta = M.volta && !sameVolta(facts, m + 1, M.volta);
      if (M.endRepeat || endVolta || m === music.bars.length - 1)
        out.push(`<barline location="right">${m === music.bars.length - 1 || M.endRepeat ? '<bar-style>light-heavy</bar-style>' : ''}${endVolta ? `<ending number="${M.volta!.join(',')}" type="stop"/>` : ''}${M.endRepeat ? '<repeat direction="backward"/>' : ''}</barline>`);
      out.push('</measure>');
    });
    out.push('</part>');
  }
  out.push('</score-partwise>');
  return out.join('\n');
}
const sameVolta = (f: Facts, m: number, v: number[]) => f.measures[m]?.volta?.join() === v.join();
