import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Part } from '../score/parts';

/** Spot colours, one to a part. */
const INKS = ['blue', 'pink', 'mint', 'gold', 'violet', 'cyan', 'rust', 'moss'];
export const inkOf = (parts: Part[], id: string) => `rgb(var(--${INKS[Math.max(0, parts.findIndex((p) => p.id === id)) % INKS.length]}))`;

const PATHS = {
  back: 'M15 5l-7 7 7 7',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  loop: 'M17 3l3 3-3 3M4 11V9a3 3 0 013-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 01-3 3H4',
  metronome: 'M9 3h6l4 18H5zM7 15h10M12 15l5-9',
  pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  mixer: 'M6 4v7M6 15v5M12 4v2M12 10v10M18 4v9M18 17v3M4 13h4M10 8h4M16 15h4',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  undo: 'M8 5L4 9l4 4M4 9h10a6 6 0 010 12h-3',
  redo: 'M16 5l4 4-4 4M20 9H10a6 6 0 000 12h3',
  up: 'M6 14l6-6 6 6',
  down: 'M6 10l6 6 6-6',
  start: 'M6 5v14M19 5l-10 7 10 7z',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  camera: 'M4 8h4l2-3h4l2 3h4v11H4zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z',
  file: 'M7 3h7l5 5v13H7zM14 3v5h5',
  check: 'M5 13l4 4L19 7',
} as const;
export type IconName = keyof typeof PATHS;
const SOLID = new Set<IconName>(['play', 'pause']);
export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className="shrink-0" fill={SOLID.has(name) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={name === 'more' ? 3.4 : SOLID.has(name) ? 0 : 2} strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>
);

/** A note of a given length, drawn rather than typed: few devices have the characters. */
export function NoteIcon({ base, rest = false }: { base: number; rest?: boolean }) {
  if (rest)
    return (
      <svg viewBox="0 0 16 24" width={13} height={20} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {base <= 1 ? (
          <><path d="M1 12h14" strokeWidth="1" /><rect x="4" y={base === 0 ? 12 : 8} width="8" height="4" fill="currentColor" stroke="none" /></>
        ) : base === 2 ? (
          <path d="M6 3l5 6c-3 3-3 4 0 7-4-1-6 1-3 5" />
        ) : (
          <>{[...Array(base - 2).keys()].map((i) => <path key={i} d={`M5 ${6 + i * 5}c1 3 5 2 7-1`} />)}<path d="M12 5L7 21" /></>
        )}
      </svg>
    );
  return (
    <svg viewBox="0 0 16 24" width={13} height={20} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
      <ellipse cx="6" cy={base === 0 ? 13 : 19} rx="4.4" ry="3" transform={`rotate(-20 6 ${base === 0 ? 13 : 19})`} fill={base >= 2 ? 'currentColor' : 'none'} />
      {base > 0 && <path d="M10.2 18V3" />}
      {base >= 3 && [...Array(base - 2).keys()].map((i) => <path key={i} d={`M10.2 ${3 + i * 4}c0 3 4 3.5 4 7`} />)}
    </svg>
  );
}

/** A button with something under (or over) it. Closes on a tap elsewhere or Escape. */
export function Pop({ label, button, children, up = false, align = 'right', className = 'tool' }: { label: string; button: ReactNode; children: (close: () => void) => ReactNode; up?: boolean; align?: 'left' | 'right' | 'mid'; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      box.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button className={`${className} ${open ? 'tool-on' : ''}`} aria-label={label} title={label} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>
        {button}
      </button>
      {open && (
        <div role="group" aria-label={label} className={`pop ${up ? 'bottom-full mb-2' : 'top-full mt-2'} ${align === 'right' ? 'right-0' : align === 'left' ? 'left-0' : 'left-1/2 -translate-x-1/2'}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export const Tool = ({ label, on, children, className = '', ...rest }: { label: string; on?: boolean; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button className={`tool ${on ? 'tool-on' : ''} ${className}`} aria-label={label} title={label} aria-pressed={on} {...rest}>
    {children}
  </button>
);

export function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: Array<[T, string]>; onPick: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} role="radio" aria-checked={v === value} className={v === value ? 'seg-on' : ''} onClick={() => onPick(v)}>
          {name}
        </button>
      ))}
    </div>
  );
}
