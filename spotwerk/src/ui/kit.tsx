import { type CSSProperties, type PointerEvent as RPE, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { clamp } from '../model';
import { engine } from '../audio/engine';
import { ui } from '../store';

const PATHS: Record<string, string> = {
  play: 'M6 4l13 8-13 8z', stop: 'M6 6h12v12H6z', pause: 'M7 5h4v14H7zM13 5h4v14h-4z', start: 'M6 5h2.5v14H6zM19 5v14l-10-7z', rec: 'M12 5a7 7 0 100 14 7 7 0 000-14z',
  undo: 'M9 5L4 10l5 5v-3h5a4 4 0 010 8H8v2h6a6 6 0 000-12H9z', redo: 'M15 5l5 5-5 5v-3h-5a4 4 0 000 8h6v2h-6a6 6 0 010-12h5z', plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z', close: 'M6.4 5L12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4L12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z',
  loop: 'M7 7h9V4l4 4-4 4V9H8v4H6V8a1 1 0 011-1zm10 10H8v3l-4-4 4-4v3h8v-4h2v5a1 1 0 01-1 1z', cut: 'M7 4a3 3 0 012.8 4.1L12 10.3 18.5 4H21l-7.7 7.7L21 20h-2.5L12 13.4l-2.2 2.4A3 3 0 117 14c.4 0 .8.1 1.2.3l2.4-2.4-2.4-2.3A3 3 0 117 4zm0 2a1 1 0 100 2 1 1 0 000-2zm0 10a1 1 0 100 2 1 1 0 000-2z',
  copy: 'M8 4h11v12h-2V6H8zM5 8h10v12H5z', trash: 'M9 4h6v2h4v2H5V6h4zM7 9h10l-1 11H8z', dice: 'M5 3h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2zm3 3.5a1.6 1.6 0 100 3.2 1.6 1.6 0 000-3.2zm8 0a1.6 1.6 0 100 3.2 1.6 1.6 0 000-3.2zm-4 4a1.6 1.6 0 100 3.2 1.6 1.6 0 000-3.2zm-4 4a1.6 1.6 0 100 3.2 1.6 1.6 0 000-3.2zm8 0a1.6 1.6 0 100 3.2 1.6 1.6 0 000-3.2z',
  wand: 'M14 3l1.2 2.8L18 7l-2.8 1.2L14 11l-1.2-2.8L10 7l2.800-1.200zM4.500 18L12.500 10l1.500 1.500-8 8zM19 12l.8 1.700 1.700.8-1.700.8L19 17l-.8-1.700-1.700-.8 1.700-.8z', export: 'M11 3h2v9l3.500-3.500L18 10l-6 6-6-6 1.500-1.500L11 12zM4 18h16v2H4z', gear: 'M10.500 3h3l.5 2.500 1.700.7 2.100-1.400 2.100 2.100-1.400 2.100.7 1.700 2.500.5v3l-2.500.5-.7 1.700 1.400 2.100-2.100 2.100-2.100-1.400-1.700.7-.5 2.500h-3l-.5-2.500-1.700-.7-2.100 1.400-2.100-2.100 1.400-2.100-.7-1.700-2.500-.5v-3l2.500-.5.7-1.700-1.400-2.100 2.100-2.100 2.100 1.400 1.700-.7zM12 9a3 3 0 100 6 3 3 0 000-6z',
  help: 'M12 3a9 9 0 110 18 9 9 0 010-18zm-1 12.500v2h2v-2zM12 6.500c-2 0-3.500 1.200-3.500 3h2c0-.7.6-1.200 1.500-1.200s1.500.5 1.500 1.200c0 1.500-2.500 1.600-2.500 4h2c0-1.700 2.500-2 2.500-4.100 0-1.700-1.500-2.900-3.500-2.900z', film: 'M3 5h18v14H3zm2 2v2h2V7zm0 4v2h2v-2zm0 4v2h2v-2zm12-8v2h2V7zm0 4v2h2v-2zm0 4v2h2v-2zM9 7v4h6V7zm0 6v4h6v-4z',
  keys: 'M3 5h18v14H3zm2 2v10h3v-4H7V7zm5 0v6H9v4h3v-4h-1V7zm3 0v6h1v4h-1v0h3v-4h-1V7zm5 0v6h-1v4h2V7z', click: 'M9 3h6l4 18H5zm1.600 2L8 17h8l-1-4.500-2.500 2-1.200-1.500L14.600 10 13.400 5z', folder: 'M3 5h7l2 2h9v12H3z', side: 'M3 5h18v14H3zm2 2v10h4V7z', note: 'M9 4h10v3h-8v10.500A3 3 0 119 15z',
};
export const Icon = ({ n, size = 16 }: { n: string; size?: number }) => <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d={PATHS[n]} /></svg>;

export function Btn({ icon, children, tip, on, className = '', label, ...p }: { icon?: string; children?: ReactNode; tip?: string; on?: boolean; label?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" data-tip={tip} aria-label={label ?? (children ? undefined : tip)} aria-pressed={on} className={`btn ${on ? 'on' : ''} ${children ? '' : 'sq'} ${className}`} {...p}>{icon && <Icon n={icon} />}{children && <span>{children}</span>}</button>;
}

/** Ziehen mit Maus, Stift oder Finger. */
export function drag(e: RPE, move: (dx: number, dy: number, ev: PointerEvent) => void, end?: (moved: boolean, ev: PointerEvent) => void, threshold = 3) {
  const x = e.clientX, y = e.clientY, id = e.pointerId;
  let moved = false;
  const mv = (ev: PointerEvent) => { if (ev.pointerId !== id) return; if (!moved && Math.hypot(ev.clientX - x, ev.clientY - y) < threshold) return; moved = true; move(ev.clientX - x, ev.clientY - y, ev); };
  const up = (ev: PointerEvent) => { if (ev.pointerId !== id) return; removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); end?.(moved, ev); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}

interface KnobP { label: string; value: number; min?: number; max?: number; def?: number; step?: number; fmt?: (v: number) => string; tip?: string; onChange: (v: number) => void; bipolar?: boolean; size?: number }
export function Knob({ label, value, min = 0, max = 1, def = min, step = 0.01, fmt = (v) => `${Math.round(v * 100)}`, tip, onChange, bipolar, size = 38 }: KnobP) {
  const text = fmt(value).replace('.', ',').replace('-', '−');
  const x = clamp((value - min) / (max - min), 0, 1), A = (v: number) => (v * 270 - 135) * (Math.PI / 180), R = 15, pt = (v: number) => [20 + R * Math.sin(A(v)), 20 - R * Math.cos(A(v))];
  const arc = (a: number, b: number) => { if (a > b) [a, b] = [b, a]; const [x1, y1] = pt(a), [x2, y2] = pt(b); return `M${x1} ${y1}A${R} ${R} 0 ${(b - a) * 270 > 180 ? 1 : 0} 1 ${x2} ${y2}`; };
  const zero = bipolar ? (def - min) / (max - min) : 0;
  const set = (v: number) => onChange(clamp(Math.round(v / step) * step, min, max)), [px, py] = pt(x);
  return (
    <div className="knob" data-tip={tip ? `${label}: ${tip}. Ziehen zum Ändern, Doppelklick setzt zurück.` : undefined}>
      <svg viewBox="0 0 40 40" width={size} height={size} role="slider" tabIndex={0} aria-label={label} aria-valuemin={min} aria-valuemax={max} aria-valuenow={+value.toFixed(2)} aria-valuetext={text}
        onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as SVGElement).focus(); const s = value; drag(e, (dx, dy, ev) => set(s + (((dx - dy) / (ev.shiftKey ? 600 : 150)) * (max - min))), undefined, 1); }}
        onDoubleClick={() => onChange(def)}
        onKeyDown={(e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); set(value + d * Math.max(step, (max - min) / 40)); } }}>
        <circle className="k-bd" cx="20" cy="20" r="11" /><path className="k-bg" d={arc(0, 1)} />{Math.abs(x - zero) > 0.004 && <path className="k-fg" d={arc(zero, x)} />}<line className="k-pt" x1={20 + (px - 20) * 0.35} y1={20 + (py - 20) * 0.35} x2={20 + (px - 20) * 0.78} y2={20 + (py - 20) * 0.78} />
      </svg>
      <b>{label}</b><i>{text}</i>
    </div>
  );
}

export function Dialog({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), close = () => ui({ dialog: null });
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className={wide ? 'wide' : ''} onCancel={(e) => { e.preventDefault(); close(); }} onPointerDown={(e) => { if (e.target === ref.current) close(); }}><div className="dlg"><header><h2>{title}</h2><Btn icon="close" label="Schließen" onClick={close} /></header>{children}</div></dialog>;
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string, string?])[]; onChange: (v: T) => void; label: string }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, t, tip]) => <button key={v} type="button" role="radio" aria-checked={v === value} data-tip={tip} onClick={() => onChange(v)}>{t}</button>)}</div>;
}
/** Textfeld, das erst beim Verlassen oder mit Enter übernimmt. */
export function Field({ value, onCommit, label, className = '', type = 'text', tip, style, width }: { value: string; onCommit: (v: string) => void; label: string; className?: string; type?: string; tip?: string; style?: CSSProperties; width?: number }) {
  const [v, set] = useState(value), focus = useRef(false);
  useEffect(() => { if (!focus.current) set(value); }, [value]);
  return <input className={className} aria-label={label} data-tip={tip} type={type} inputMode={type === 'number' ? 'decimal' : undefined} style={{ ...style, ...(width ? { width } : {}) }} value={v} onChange={(e) => set(e.target.value)} onFocus={(e) => { focus.current = true; e.target.select(); }}
    onBlur={() => { focus.current = false; if (v !== value) onCommit(v); set(value); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { set(value); requestAnimationFrame(() => (e.target as HTMLInputElement).blur()); } }} />;
}

let ver = 0; engine.on(() => ver++);
export function useEngine() { useSyncExternalStore((l) => engine.on(l), () => ver); return engine; }
/** Ruft fn in jedem Bild auf, ohne React neu zu zeichnen. */
export function useFrame(fn: () => void) {
  const f = useRef(fn); f.current = fn;
  useEffect(() => { let id = 0; const go = () => { f.current(); id = requestAnimationFrame(go); }; go(); return () => cancelAnimationFrame(id); }, []);
}
export const files = (accept: string, multiple = false) => new Promise<File[]>((ok) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple; i.onchange = () => ok([...(i.files ?? [])]); i.oncancel = () => ok([]); i.click(); });

/* Drag & Drop aus der Bibliothek */
export type Payload = { type: 'patch'; id: string } | { type: 'kit'; id: string } | { type: 'asset'; get: () => Promise<import('../model').AssetMeta | null> };
export let payload: Payload | null = null;
export const setPayload = (p: Payload | null) => { payload = p; };
