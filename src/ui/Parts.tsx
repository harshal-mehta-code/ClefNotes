/** Choosing whose line to work on, and the mixing desk. */
import { instrumentsByFamily, type InstrumentId } from '../audio/instruments';
import { change, setMix, setting, toggleSolo, useStore, type Others } from '../state/store';
import { Choice, Icon, inkOf, Pop } from './bits';

export default function Parts() {
  const open = useStore((s) => s.open)!;
  const solo = useStore((s) => s.solo);
  const others = useStore((s) => s.others);
  return (
    <div className="flex items-center gap-2 border-b border-rule px-3 py-2 sm:px-4">
      <div className="noscroll flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5" role="group" aria-label="Parts to practise">
        {open.parts.length > 1 && (
          <button className={`part ${solo.length ? '' : 'part-on'}`} aria-pressed={!solo.length} onClick={() => toggleSolo(null)}>
            Everyone
          </button>
        )}
        {open.parts.map((p) => (
          <button
            key={p.id} className={`part ${solo.includes(p.id) ? 'part-on' : ''}`} aria-pressed={solo.includes(p.id)} style={{ '--ink-of': inkOf(open.parts, p.id) } as React.CSSProperties}
            title={`Practise ${p.name}`} onClick={() => toggleSolo(p.id)}
          >
            <i /> {p.name}
          </button>
        ))}
      </div>
      {solo.length > 0 && (
        <div className="hidden items-center gap-2 sm:flex">
          <span className="lbl">Others</span>
          <OthersChoice value={others} />
        </div>
      )}
      <Pop label="Parts and instruments" button={<Icon name="mixer" />}>
        {() => <Desk />}
      </Pop>
    </div>
  );
}

const OthersChoice = ({ value }: { value: Others }) => (
  <Choice label="How loud the others are" value={value} options={[['silent', 'Silent'], ['quiet', 'Quiet'], ['full', 'Clear']]} onPick={(v) => setting('others', v)} />
);

function Desk() {
  const open = useStore((s) => s.open)!;
  const { instrument, others } = useStore();
  const { choices, parts, work } = open;
  const staves = [...new Set(parts.map((p) => p.staff))];
  return (
    <div className="max-h-[62vh] w-[min(370px,calc(100vw-24px))] overflow-y-auto p-3.5">
      <label className="flex items-center justify-between gap-3">
        <span className="lbl">Everyone plays</span>
        <Instruments value={instrument} onPick={(v) => v && setting('instrument', v)} />
      </label>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="lbl">While practising, others are</span>
        <OthersChoice value={others} />
      </div>
      <ul className="mt-3 space-y-3 border-t border-rule pt-3">
        {staves.map((staff) => {
          const here = parts.filter((p) => p.staff === staff);
          return (
            <li key={staff} className="space-y-2.5">
              {here.map((p) => (
                <div key={p.id} className="grid grid-cols-[10px_1fr_auto] items-center gap-x-2.5 gap-y-1">
                  <i className="h-2.5 w-2.5 rounded-full" style={{ background: inkOf(parts, p.id) }} />
                  <input
                    className="name" defaultValue={p.name} key={p.name} aria-label={`Name of ${p.name}`}
                    onBlur={(e) => e.target.value.trim() !== p.name && change({ choices: { ...choices, names: { ...choices.names, [p.id]: e.target.value.trim() || p.name } } })}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  />
                  <Instruments value={work.mix[p.id]?.instrument ?? ''} own onPick={(v) => setMix(p.id, { instrument: v || null })} />
                  <input
                    className="col-span-2 col-start-2" type="range" min={0} max={1.3} step={0.01} value={work.mix[p.id]?.volume ?? 1} aria-label={`Volume of ${p.name}`}
                    onChange={(e) => setMix(p.id, { volume: Number(e.target.value) })}
                  />
                </div>
              ))}
              <label className="ml-5 flex cursor-pointer items-center gap-2 text-[13.5px] text-ink2">
                <input type="checkbox" checked={here.length > 1} onChange={(e) => change({ choices: { ...choices, split: { ...choices.split, [staff]: e.target.checked } } })} />
                Two parts share this stave
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Instruments({ value, own = false, onPick }: { value: InstrumentId | ''; own?: boolean; onPick: (v: InstrumentId | '') => void }) {
  return (
    <select className="field max-w-[150px]" value={value} aria-label="Instrument" onChange={(e) => onPick(e.target.value as InstrumentId | '')}>
      {own && <option value="">Same as everyone</option>}
      {instrumentsByFamily().map(([family, list]) => (
        <optgroup key={family} label={family}>
          {list.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
