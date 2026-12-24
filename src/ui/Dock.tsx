/** The controls along the bottom: play, where, how fast, over what. */
import { useEffect, useRef, useState } from 'react';
import { transport } from '../audio/transport';
import { placeOf, setMetronome, setTempo, setting, toggleLoop, useStore } from '../state/store';
import { Icon, Pop, Tool } from './bits';

export default function Dock() {
  const open = useStore((s) => s.open)!;
  const { loop, bpm, metronome, countIn, volume } = useStore();
  const [playing, setPlaying] = useState(transport.playing);
  const bar = useRef<HTMLOutputElement>(null);
  const line = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let frame = 0;
    const show = () => {
      const s = transport.state();
      const total = transport.line.total || 1;
      if (line.current && document.activeElement !== line.current) line.current.value = String(s.t / total);
      line.current?.style.setProperty('--at', `${(s.t / total) * 100}%`);
      if (bar.current) bar.current.textContent = s.counting ? `–${Math.ceil(s.counting - 1e-6)}` : String(open.number[placeOf(s.t).m] ?? 1);
      if (s.playing) frame = requestAnimationFrame(show);
    };
    const moved = () => {
      setPlaying(transport.playing);
      cancelAnimationFrame(frame);
      show();
    };
    const off = transport.watch(moved);
    show();
    return () => {
      off();
      cancelAnimationFrame(frame);
    };
  }, [open]);

  const marked = open.facts.tempo;
  return (
    <div className="dock">
      <input
        ref={line} className="scrub" type="range" min={0} max={1} step={0.0005} defaultValue={0} aria-label="Position"
        onChange={(e) => transport.seek(Number(e.target.value) * transport.line.total)}
        onPointerUp={(e) => e.currentTarget.blur()}
      />
      <div className="mx-auto flex max-w-[1100px] items-center gap-1.5 px-3 pt-2 sm:gap-2.5 sm:px-4">
        <Tool label="Back to the start" className="!hidden sm:!inline-grid" onClick={() => transport.seek(0)}>
          <Icon name="start" />
        </Tool>
        <button className="play" onClick={() => transport.toggle()} aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (space)' : 'Play (space)'}>
          <Icon name={playing ? 'pause' : 'play'} size={24} />
        </button>
        <div className="mr-auto min-w-[58px] leading-none">
          <div className="lbl">Bar</div>
          <div className="mt-1 whitespace-nowrap font-mono text-[15px]">
            <output ref={bar}>1</output>
            <span className="text-ink3"> / {open.number[open.number.length - 1]}</span>
          </div>
        </div>

        <div className="flex items-center">
          <Tool label="Slower" className="!hidden sm:!inline-grid" onClick={() => setTempo(bpm - 4)}>
            <Icon name="minus" />
          </Tool>
          <Pop label="Tempo" up align="mid" className="tempo" button={<><span aria-hidden="true">♩=</span><b>{bpm}</b></>}>
            {() => (
              <div className="w-[250px] space-y-3 p-3.5">
                <div className="flex items-baseline justify-between">
                  <span className="lbl">Tempo</span>
                  <span className="font-mono text-[13px] text-ink2">{bpm} beats a minute</span>
                </div>
                <input type="range" className="w-full" min={30} max={220} value={bpm} aria-label="Beats a minute" onChange={(e) => setTempo(Number(e.target.value))} />
                <div className="grid grid-cols-4 gap-1.5">
                  {[50, 75, 90, 100].map((p) => (
                    <button key={p} className="chip" onClick={() => setTempo(((marked ?? 92) * p) / 100)}>
                      {p}%
                    </button>
                  ))}
                </div>
                <p className="text-[13px] leading-snug text-ink3">{marked ? `The page says ${marked}.` : 'No tempo is printed, so 100% is an ordinary 92.'}</p>
              </div>
            )}
          </Pop>
          <Tool label="Faster" className="!hidden sm:!inline-grid" onClick={() => setTempo(bpm + 4)}>
            <Icon name="plus" />
          </Tool>
        </div>
        <Tool label={loop ? 'Stop looping' : 'Loop a few bars (L)'} on={!!loop} onClick={toggleLoop}>
          <Icon name="loop" />
        </Tool>
        <Tool label="Metronome (M)" on={metronome} onClick={() => setMetronome(!metronome)}>
          <Icon name="metronome" />
        </Tool>
        <Pop label="Sound" up button={<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 010 6M19 6.5a8 8 0 010 11" /></svg>}>
          {() => (
            <div className="w-[230px] space-y-3 p-3.5">
              <label className="block">
                <span className="lbl">Volume</span>
                <input type="range" className="mt-1.5 w-full" min={0} max={1} step={0.01} value={volume} onChange={(e) => setting('volume', Number(e.target.value))} />
              </label>
              <label className="flex cursor-pointer items-center gap-2.5 text-[14.5px]">
                <input type="checkbox" checked={countIn} onChange={(e) => setting('countIn', e.target.checked)} />
                Count me in for a bar
              </label>
            </div>
          )}
        </Pop>
      </div>
    </div>
  );
}
