/** Groove-Ansicht: der Track als Instrument zum Anfassen. Ein Bildschirm, vier Regler, sechzehn Schritte, Pads und Griffe.
 *  Jeder Regler gehört zu dem Wert mit demselben Zeichen auf dem Bildschirm. Zeichen und Farbe zusammen, damit es auch ohne Farbsehen klappt. */
import { type PointerEvent as RPE, useEffect, useMemo, useRef, useState } from 'react';
import { COLORS, type Clip, GROOVES, type GrooveId, MOVES, type MoveId, NOTES, type Note, PADS, type Project, type Track, clamp, endBeat, noteName, setPreset, uid } from '../model';
import { DRUMKITS, SOUNDS, SOUND_GROUPS } from '../audio/catalog';
import { engine } from '../audio/engine';
import { MACROS } from '../audio/synth';
import { editPattern, pickScene, setBpm, show } from '../actions';
import { EVERY, appendScene, chordOn, linked, mainPad, padNotes, resized, setKey, stepNotes, suggest, toggleStep, tuneStep } from '../groove';
import { edit, project, select, toast, trackById, ui, useStore } from '../store';
import { Btn, Knob, Seg, drag, useEngine, useFrame } from './kit';
import { ViewSwitch } from './Top';

interface Par { id: string; name: string; tip: string; v: number; min?: number; max?: number; def?: number; step?: number; bi?: boolean; text: (v: number) => string; set: (v: number) => void }
type Page = 'sound' | 'filter' | 'mix' | 'groove';
const PAGES: readonly (readonly [Page, string, string])[] = [['sound', 'Klang', 'Wie die Spur klingt'], ['filter', 'Filter & Druck', 'Filter, Zerre, Dichte und Pumpen'], ['mix', 'Mix', 'Lautstärke, Raum und Seite'], ['groove', 'Timing', 'Gilt für den ganzen Track: Swing, Tempo und Tonlage']];
const SHAPES = ['M12 3a9 9 0 110 18 9 9 0 010-18z', 'M4 4h16v16H4z', 'M12 3l10 18H2z', 'M12 1l11 11-11 11L1 12z'];
const Sym = ({ n }: { n: number }) => <svg className={`sym s${n}`} viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d={SHAPES[n]} fill="currentColor" /></svg>;
const de = (s: string) => s.replace('.', ',').replace('-', '−'), pct = (v: number) => `${Math.round(v * 100)}`, signed = (v: number, u = '') => (v ? `${v > 0 ? '+' : ''}${v}${u}` : '0');
const mac = (v: number) => (Math.abs(v - 0.5) < 0.005 ? '0' : signed(Math.round((v - 0.5) * 200))), side = (v: number) => (Math.abs(v) < 0.02 ? 'Mitte' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`), db = (v: number) => (v <= -40 ? '−∞' : `${v.toFixed(1)} dB`);

/* ---------- Regler einer Spur ---------- */
function trackPars(t: Track, p: Project): Record<Page, Par[]> {
  const set = (f: (x: Track) => void, k: string) => edit((d) => { const x = trackById(d, t.id); if (x) f(x); }, k + t.id), fx = (k: keyof Track['fx'], name: string, tip: string, bi = false, eq = false): Par => ({ id: k, name, tip, v: t.fx[k], bi, def: 0, min: eq ? -12 : bi ? -1 : 0, max: eq ? 12 : 1, step: eq ? 0.5 : 0.01, text: eq ? (v) => `${signed(v)} dB` : (v) => signed(Math.round(v * 100)), set: (v) => set((x) => { x.fx[k] = v; }, k) });
  const macro = (id: string): Par => { const m = MACROS.find((x) => x.id === id)!; return { id, name: m.name, tip: m.hint, v: t.macros[id] ?? 0.5, def: 0.5, bi: true, text: mac, set: (v) => set((x) => { x.macros[id] = v; }, id) }; };
  const real = !!SOUNDS[t.preset]?.sampled || !!t.sample, ids = Object.keys(GROOVES) as GrooveId[], g = p.groove ?? 'swing', whole = (f: (d: Project) => void, k: string) => edit(f, k);
  const sound = t.kind === 'drums' ? [{ id: 'tune', name: 'Tonhöhe', tip: 'Stimmt das ganze Kit höher oder tiefer', v: t.macros.tune ?? 0.5, def: 0.5, bi: true, text: (v: number) => signed(+((v - 0.5) * 24).toFixed(1), ' HT'), set: (v: number) => set((x) => { x.macros.tune = v; }, 'tune') }, { id: 'dec', name: 'Ausklang', tip: 'Kürzt jeden Schlag: links trocken und knackig', v: t.macros.dec ?? 1, def: 1, text: pct, set: (v: number) => set((x) => { x.macros.dec = v; }, 'dec') }, fx('low', 'Bässe', 'Tiefe Töne anheben oder absenken', true, true), fx('high', 'Höhen', 'Glanz und Zischen', true, true)]
    : real ? [macro('cut'), macro('atk'), macro('rel'), fx('high', 'Höhen', 'Glanz und Luft', true, true)] : [macro('cut'), macro('res'), macro('env'), macro('rel')];
  return {
    sound, filter: [fx('filter', 'Filter', 'Links dumpf, rechts dünn', true), fx('drive', 'Zerre', 'Wärme bis Verzerrung'), fx('comp', 'Dichte', 'Macht den Klang fester und gleichmäßiger'), { id: 'pump', name: 'Pumpen', tip: 'Weicht bei jeder Kick kurz aus, das typische Atmen im House', v: t.pump, text: pct, set: (v) => set((x) => { x.pump = v; }, 'pump') }],
    mix: [{ id: 'vol', name: 'Lautstärke', tip: 'Pegel der Spur', v: Math.max(-40, t.vol), min: -40, max: 6, def: -6, step: 0.5, text: db, set: (v) => set((x) => { x.vol = v <= -40 ? -70 : v; }, 'vol') }, { id: 'rev', name: 'Hall', tip: 'Raum um den Klang', v: t.rev, text: pct, set: (v) => set((x) => { x.rev = v; }, 'rev') }, { id: 'dly', name: 'Echo', tip: 'Wiederholungen im Takt', v: t.dly, text: pct, set: (v) => set((x) => { x.dly = v; }, 'dly') }, { id: 'pan', name: 'Seite', tip: 'Position zwischen links und rechts', v: t.pan, min: -1, def: 0, bi: true, text: side, set: (v) => set((x) => { x.pan = v; }, 'pan') }],
    groove: [{ id: 'swing', name: 'Stärke', tip: 'Wie deutlich der Groove wirkt', v: p.swing, text: pct, set: (v) => whole((d) => { d.swing = v; }, 'swing') }, { id: 'kind', name: 'Art', tip: GROOVES[g].hint, v: ids.indexOf(g), max: ids.length - 1, step: 1, text: (v) => GROOVES[ids[v]].name, set: (v) => whole((d) => { d.groove = ids[v]; }, 'groove') }, { id: 'bpm', name: 'Tempo', tip: 'Schläge pro Minute', v: p.bpm, min: 70, max: 180, def: 124, step: 1, text: (v) => `${+v.toFixed(2)}`, set: (v) => whole((d) => setBpm(d, v), 'bpm') }, { id: 'key', name: 'Tonlage', tip: 'Verschiebt alle Melodien, Akkorde und den Bass gemeinsam', v: p.root, max: 11, def: p.root, step: 1, text: (v) => NOTES[v], set: (v) => whole((d) => setKey(d, v, d.scale), 'key') }],
  };
}
/* ---------- Regler eines einzelnen Schritts ---------- */
function stepPars(t: Track, c: Clip, scene: number, step: number, pad: number | undefined, bpm: number): Par[][] {
  const n = stepNotes(c, step, pad)[0]; if (!n) return [[], []];
  const set = (over: Partial<Note> | ((n: Note) => Partial<Note>), k: string) => editPattern(t.id, scene, (d) => tuneStep(d, step, pad, over), `${k}${step}`), m = (k: string, v: number, def: number) => set((x) => { const o = { ...x.m, [k]: v }; if (Math.abs(v - def) < 0.005) delete o[k]; return { m: Object.keys(o).length ? o : undefined }; }, k), or = (v: number, def: number) => (Math.abs(v - def) < 1e-6 ? undefined : v);
  const ev = Math.max(0, EVERY.findIndex((x) => (n.every ? x?.[0] === n.every[0] && x[1] === n.every[1] : !x)));
  const shift: Par = { id: 'off', name: 'Versatz', tip: 'Etwas vor oder hinter dem Raster, macht Schritte lebendig', v: n.off ?? 0, min: -0.12, max: 0.12, def: 0, step: 0.005, bi: true, text: (v) => signed(Math.round((v * 60000) / bpm), ' ms'), set: (v) => set({ off: or(v, 0) }, 'off') };
  return [[
    { id: 'v', name: 'Kraft', tip: 'Wie fest dieser Schritt gespielt wird', v: n.v, min: 0.05, def: 0.8, text: pct, set: (v) => set({ v }, 'v') },
    { id: 'rep', name: 'Wirbel', tip: 'Spielt den Schritt mehrmals schnell hintereinander', v: n.rep ?? 1, min: 1, max: 8, step: 1, text: (v) => (v > 1 ? `${v}×` : 'aus'), set: (v) => set({ rep: or(v, 1) }, 'rep') },
    { id: 'prob', name: 'Chance', tip: 'Wie oft der Schritt überhaupt kommt. Hält lange Loops lebendig', v: n.prob ?? 1, min: 0.05, def: 1, step: 0.05, text: (v) => `${pct(v)} %`, set: (v) => set({ prob: or(v, 1) }, 'prob') },
    { id: 'every', name: 'Runde', tip: 'Spielt nur in bestimmten Durchgängen, zum Beispiel jedes vierte Mal', v: ev, max: EVERY.length - 1, step: 1, text: (v) => (EVERY[v] ? `${EVERY[v][0]} von ${EVERY[v][1]}` : 'jede'), set: (v) => set({ every: EVERY[v] && [...EVERY[v]] as [number, number] }, 'every') },
  ], t.kind === 'drums' ? [shift,
    { id: 'tune', name: 'Tonhöhe', tip: 'Nur dieser Schlag höher oder tiefer', v: n.tune ?? 0, min: -12, max: 12, def: 0, step: 1, bi: true, text: (v) => signed(v, ' HT'), set: (v) => set({ tune: or(v, 0) }, 'tune') },
    { id: 'dec', name: 'Ausklang', tip: 'Nur dieser Schlag kürzer', v: n.m?.dec ?? t.macros.dec ?? 1, def: t.macros.dec ?? 1, text: pct, set: (v) => m('dec', v, t.macros.dec ?? 1) },
    { id: 'slope', name: 'Verlauf', tip: 'Wirbel wird lauter oder leiser. Wirkt, sobald „Wirbel“ an ist', v: n.slope ?? 0, min: -1, def: 0, bi: true, text: (v) => signed(Math.round(v * 100)), set: (v) => set({ slope: or(v, 0) }, 'slope') },
  ] : [shift,
    { id: 'l', name: 'Länge', tip: 'Wie lange der Ton klingt, in Sechzehnteln', v: n.l, min: 0.125, max: Math.max(0.25, Math.min(16, c.len - n.s)), def: 0.25, step: 0.125, text: (v) => `${de(String(v * 4))}/16`, set: (v) => set({ l: v }, 'l') },
    { id: 'cut', name: 'Helligkeit', tip: 'Klangfarbe nur für diesen Schritt', v: n.m?.cut ?? t.macros.cut ?? 0.5, def: t.macros.cut ?? 0.5, bi: true, text: mac, set: (v) => m('cut', v, t.macros.cut ?? 0.5) },
    { id: 'gl', name: 'Gleiten', tip: 'Beginnt daneben und rutscht auf den Ton', v: n.gl ?? 0, min: -12, max: 12, def: 0, step: 1, bi: true, text: (v) => signed(v, ' HT'), set: (v) => set({ gl: or(v, 0) }, 'gl') },
  ]];
}

/* ---------- Groove-Uhr: jede Spur ein Ring, ein Umlauf ist ein Takt ---------- */
function Rings({ p, scene, track }: { p: Project; scene: number; track: string }) {
  const ref = useRef<HTMLCanvasElement>(null), glow = useRef(new Float32Array(32));
  useFrame(() => {
    const c = ref.current; if (!c) return;
    const S = c.clientWidth, q = Math.min(3, devicePixelRatio || 1); if (!S) return; if (c.width !== Math.round(S * q)) c.width = c.height = Math.round(S * q);
    const g = c.getContext('2d')!, m = S / 2, list = p.tracks.filter((t) => t.kind !== 'audio' && t.slots[scene]?.notes), R = m - 5, w = Math.min(9, (R - 19) / Math.max(4, list.length)), run = engine.playing;
    g.setTransform(q, 0, 0, q, 0, 0); g.clearRect(0, 0, S, S); g.lineCap = 'butt';
    const beat = run ? engine.songBeat() : 0, turn = (x: number) => (x / 4) * 2 * Math.PI - Math.PI / 2; let head = 0;
    list.forEach((t, k) => {
      const clip = t.slots[scene]!, b = engine.clipBeat(t.id, clip), bar = b === null ? 0 : Math.floor(b / 4), r = R - k * w - w / 2, on = t.id === track; if (b !== null) head = b % 4; else if (run && !engine.live.size) head = beat % 4;
      glow.current[k] = Math.max(run ? engine.level(t.id) : 0, glow.current[k] * 0.86);
      g.lineWidth = Math.max(1, w * 0.18); g.strokeStyle = 'rgb(255 245 230 / .1)'; g.beginPath(); g.arc(m, m, r, 0, 7); g.stroke();
      g.lineWidth = w * (on ? 0.84 : 0.56); g.strokeStyle = COLORS[t.color];
      for (const n of clip.notes!) { const s = n.s - bar * 4; if (s < -0.01 || s >= 3.99) continue; g.globalAlpha = (t.mute ? 0.15 : on ? 1 : 0.62) * (0.35 + 0.65 * n.v) * (n.prob ?? 1); g.beginPath(); g.arc(m, m, r, turn(s) + 0.012, turn(Math.min(4, s + Math.max(0.16, Math.min(n.l, 4) - 0.04)))); g.stroke(); }
      g.globalAlpha = 1;
    });
    g.strokeStyle = 'rgb(255 245 230 / .28)'; g.lineWidth = 1; for (let i = 0; i < 4; i++) { const a = turn(i); g.beginPath(); g.moveTo(m + Math.cos(a) * (R + 1), m + Math.sin(a) * (R + 1)); g.lineTo(m + Math.cos(a) * (R + 5), m + Math.sin(a) * (R + 5)); g.stroke(); }
    if (run) { const a = turn(head), i = Math.max(12, R - list.length * w - 2); g.strokeStyle = '#fff6ea'; g.lineWidth = 2; g.beginPath(); g.moveTo(m + Math.cos(a) * i, m + Math.sin(a) * i); g.lineTo(m + Math.cos(a) * (R + 3), m + Math.sin(a) * (R + 3)); g.stroke(); }
    g.fillStyle = '#fff6ea'; g.font = "650 19px 'Archivo Variable', sans-serif"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(run ? String(Math.floor(head) + 1) : '–', m, m + 1);
  });
  return <canvas ref={ref} className="rings" role="img" aria-label="Groove-Uhr: Jede Spur ist ein Ring, ein Umlauf ist ein Takt" data-tip="Groove-Uhr: Jede Spur ist ein Ring, ein Umlauf ist ein Takt. Oben ist die Eins" />;
}

/** Das ganze Muster auf einen Blick, mit der Stelle, die gerade klingt. Der helle Bereich ist der Takt in den Schritten. */
function Strip({ t, clip, bar }: { t: Track; clip: Clip | null; bar: number }) {
  const head = useRef<HTMLElement>(null), n = clip?.notes ?? [], len = clip?.len ?? 8, rows = [...new Set(n.map((x) => x.p))].sort((a, b) => b - a), lo = Math.min(...rows), hi = Math.max(...rows), span = Math.max(7, hi - lo), y = (p: number) => (t.kind === 'drums' ? ((rows.indexOf(p) + 0.5) / rows.length) * 100 : 50 + (((hi + lo) / 2 - p) / span) * 84);
  useFrame(() => { const b = clip ? engine.clipBeat(t.id, clip) : null; if (head.current) { head.current.style.display = b === null ? 'none' : ''; if (b !== null) head.current.style.left = `${(b / len) * 100}%`; } });
  return <div className="s-strip" aria-hidden="true"><u style={{ left: `${(bar * 400) / len}%`, width: `${Math.min(100, 400 / len)}%` }} />{Array.from({ length: Math.ceil(len / 4) - 1 }, (_, i) => <s key={i} style={{ left: `${((i + 1) * 400) / len}%` }} />)}
    {n.map((x, i) => x.s < len && <i key={i} style={{ left: `${(x.s / len) * 100}%`, width: `max(3px, calc(${(Math.min(x.l, len - x.s) / len) * 100}% - 2px))`, top: `${y(x.p)}%`, opacity: (0.35 + 0.65 * x.v) * (0.4 + 0.6 * (x.prob ?? 1)) }} />)}<b ref={head} /></div>;
}

function TrackKey({ t, on, empty }: { t: Track; on: boolean; empty: boolean }) {
  const led = useRef<HTMLElement>(null), hold = useRef(0), set = (f: (x: Track) => void) => edit((p) => { const x = trackById(p, t.id); if (x) f(x); });
  useFrame(() => { hold.current = Math.max(engine.playing ? engine.level(t.id) : 0, hold.current * 0.88); if (led.current) led.current.style.transform = `scaleX(${clamp(1 + Math.log10(hold.current + 1e-4) / 2.4, 0, 1)})`; });
  return <div className={`tk ${on ? 'on' : ''} ${empty ? 'nil' : ''} ${t.mute ? 'off' : ''}`} style={{ '--c': COLORS[t.color] } as React.CSSProperties}>
    <button type="button" className="tn" aria-pressed={on} data-tip={`${t.name}: auswählen und bearbeiten${empty ? '. In dieser Szene noch leer' : ''}`} onClick={() => select({ track: t.id })}><i><i ref={led} /></i>{t.name}</button>
    <button type="button" className="tm" aria-pressed={t.mute} aria-label={`${t.name} stumm`} data-tip="Stumm schalten" onClick={() => set((x) => { x.mute = !x.mute; })}>M</button>
  </div>;
}

/* ---------- Griffe ---------- */
const GLYPH: Record<MoveId, string> = {
  low: 'M3 15h7l4-9h7', close: 'M3 7h8c5 0 6 10 10 10', rise: 'M3 17c8 0 11-3 11-12M10 9l4-4 4 4', echo: 'M4 5v14M9 7v10M14 9v6M19 11v2',
  wash: 'M3 9c3-4 6 4 9 0s6 4 9 0M3 15c3-4 6 4 9 0s6 4 9 0', eighth: 'M5 6v12M12 6v12M19 6v12', sixteenth: 'M4 6v12M8 6v12M12 6v12M16 6v12M20 6v12', brake: 'M3 6c4 0 4 6 8 6s5 6 10 6M3 6v0',
};
function Grips() {
  const e = useEngine(), [latch, setLatch] = useState<ReadonlySet<MoveId>>(new Set()), last = useRef<[MoveId | null, number]>([null, 0]);
  const put = (k: MoveId, on: boolean) => setLatch((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; });
  const down = (ev: RPE, k: MoveId) => { if (ev.button) return; ev.preventDefault(); if (latch.has(k)) { put(k, false); e.release(k); last.current = [null, 0]; return; } const twice = last.current[0] === k && ev.timeStamp - last.current[1] < 340; last.current = [k, ev.timeStamp]; e.hold(k); if (twice) { put(k, true); return; } const up = (x: PointerEvent) => { if (x.pointerId !== ev.pointerId) return; removeEventListener('pointerup', up); removeEventListener('pointercancel', up); e.release(k); }; addEventListener('pointerup', up); addEventListener('pointercancel', up); };
  useEffect(() => () => engine.releaseAll(), []);
  return <section className="grips" aria-label="Griffe"><header><h3>Griffe</h3><span className="note">Gedrückt halten. Doppelt tippen rastet ein.</span></header><div>{(Object.keys(MOVES) as MoveId[]).map((k, i) => <button key={k} type="button" className={`${e.pressed.has(k) ? 'on' : ''} ${latch.has(k) ? 'latch' : ''}`} aria-pressed={e.pressed.has(k)} data-grip={k} data-tip={`${MOVES[k].name}: ${MOVES[k].hint}. Taste ${i + 1}. Bei laufender Aufnahme landet der Griff im Arrangement`}
    onPointerDown={(ev) => down(ev, k)} onContextMenu={(ev) => ev.preventDefault()} onKeyDown={(ev) => { if (ev.key === 'Enter' && !ev.repeat) { ev.preventDefault(); e.hold(k); } }} onKeyUp={(ev) => { if (ev.key === 'Enter') e.release(k); }}><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d={GLYPH[k]} /></svg><span>{MOVES[k].name}</span><kbd>{i + 1}</kbd></button>)}</div></section>;
}

/* ---------- Fader mit freier Belegung ---------- */
const FADER = ['filter', 'vol', 'rev', 'dly', 'pump', 'drive', 'cut'];
function Fader({ pars, id, onPick }: { pars: Par[]; id: string; onPick: (id: string) => void }) {
  const list = pars.filter((x) => FADER.includes(x.id)), a = list.find((x) => x.id === id) ?? list[0], rail = useRef<HTMLDivElement>(null); if (!a) return null;
  const min = a.min ?? 0, max = a.max ?? 1, x = (a.v - min) / (max - min), st = a.step ?? 0.01, put = (v: number) => a.set(clamp(Math.round(v / st) * st, min, max));
  return <div className="fader"><select aria-label="Fader belegen" data-tip="Belegt den Fader mit einem Wert der gewählten Spur" value={a.id} onChange={(e) => onPick(e.target.value)}>{list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
    <div className="rail" ref={rail} role="slider" tabIndex={0} aria-orientation="vertical" aria-label={`Fader ${a.name}`} aria-valuemin={min} aria-valuemax={max} aria-valuenow={+a.v.toFixed(2)} aria-valuetext={de(a.text(a.v))} data-tip={`${a.name}: ${a.tip}. Ziehen, Doppelklick setzt zurück`} onDoubleClick={() => a.set(a.def ?? min)}
      onPointerDown={(e) => { const H = rail.current!.clientHeight - 26, v0 = a.v; drag(e, (_x, dy) => put(v0 - (dy / H) * (max - min)), undefined, 1); }} onKeyDown={(e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); put(a.v + d * Math.max(st, (max - min) / 40)); } }}>
      {a.bi && <u />}<b style={{ bottom: `calc(${x * 100}% - ${x * 26}px)` }} /></div><output>{de(a.text(a.v))}</output></div>;
}

/* ---------- Die Ansicht ---------- */
export function Groove() {
  const p = useStore((s) => s.project), scene = useStore((s) => s.ui.scene), sel = useStore((s) => s.ui.sel.track), link = useStore((s) => s.ui.link), e = useEngine();
  const t = trackById(p, sel)?.kind !== 'audio' ? trackById(p, sel) ?? p.tracks.find((x) => x.kind !== 'audio') : p.tracks.find((x) => x.kind !== 'audio'), clip = t?.slots[scene] ?? null, drums = t?.kind === 'drums';
  const [page, setPage] = useState<Page>('sound'), [bar, setBar] = useState(0), [follow, setFollow] = useState(true), [at, setAt] = useState<number | null>(null), [sub, setSub] = useState(0), [fine, setFine] = useState(false), [pads, setPads] = useState<Record<string, number>>({}), [chord, setChord] = useState(false), [oct, setOct] = useState(0), [fader, setFader] = useState('filter'), [bars, setBars] = useState(8);
  const cells = useRef<(HTMLButtonElement | null)[]>([]), played = useRef<{ t: string; n: number[] } | null>(null), len = clip?.len ?? 8, count = Math.max(1, Math.ceil(len / 4 - 1e-6)), cur = Math.min(bar, count - 1), pad = drums && t ? pads[t.id] ?? mainPad(t, clip) : undefined;
  const editing = at !== null && at < len * 4 && stepNotes(clip, at, pad).length > 0 ? at : null;
  useEffect(() => { setAt(null); }, [t?.id, scene]); useEffect(() => setOct(0), [t?.id]);
  useEffect(() => { const esc = (k: KeyboardEvent) => { if (k.key === 'Escape') { setAt(null); setFine(false); } }; addEventListener('keydown', esc); return () => removeEventListener('keydown', esc); }, []);
  useFrame(() => {
    const b = clip && t ? engine.clipBeat(t.id, clip) : null, s = b === null ? -1 : Math.floor(b * 4);
    if (b !== null && follow && editing === null) { const k = Math.floor(b / 4); if (k !== cur) setBar(k); }
    cells.current.forEach((c, i) => c?.classList.toggle('now', s === cur * 16 + i));
  });
  const low = useMemo(() => { const r = t && SOUNDS[t.preset]?.range; return r ? r[0] + (r[1] - r[0]) * (SOUNDS[t.preset]?.cat === 'Bass' ? 0 : 0.25) : 57; }, [t?.preset]);
  if (!t) return <section className="groove" aria-label="Groove"><div className="bar-tools"><ViewSwitch /></div><p className="empty">Hier entstehen Grooves. Bau dir mit dem Spot-Assistenten einen House-Track oder leg im Arrangement eine Drum-Spur an.</p></section>;

  const pars = trackPars(t, p), shown = editing !== null && clip ? stepPars(t, clip, scene, editing, pad, p.bpm)[sub] : pars[page], keys = padNotes(p, low + oct * 12, 15), put = (step: number): Note[] => (drums ? [{ p: pad!, s: step / 4, l: 0.25, v: 0.8 }] : played.current?.t === t.id ? played.current.n.map((x) => ({ p: x, s: step / 4, l: 0.25, v: 0.8 })) : suggest(clip, step, keys[0]));
  const name = pad !== undefined ? PADS.find((x) => x.p === pad)?.name ?? 'Pad' : '', places = clip ? linked(p, t.id, clip).length : 0, list = t.kind === 'drums' ? DRUMKITS : SOUNDS, ids = Object.keys(list), swap = (id: string) => edit((d) => { const x = trackById(d, t.id)!; setPreset(x, id); });
  const open = (step: number) => { if (!stepNotes(clip, step, pad).length) editPattern(t.id, scene, (c) => toggleStep(c, step, put(step), pad, true)); setAt(step); };
  const hear = (n: Note[]) => { if (!engine.playing) for (const x of n) engine.blip(t, x.p, x.v); };
  const press = (ev: RPE<HTMLButtonElement>, i: number) => {
    const step = cur * 16 + i; if (ev.button || step >= len * 4) return;
    ev.preventDefault(); ev.currentTarget.focus({ preventScroll: true }); setFollow(false);
    if (fine || editing !== null) { if (editing === step) setAt(null); else open(step); return; }
    const have = stepNotes(clip, step, pad), key = uid(), v0 = have[0]?.v ?? 0.8; let axis = '', held = false, last = step;
    if (!have.length) { const n = put(step); editPattern(t.id, scene, (c) => toggleStep(c, step, n, pad, true), key); hear(n); }
    const timer = window.setTimeout(() => { held = true; setAt(step); }, 380);
    drag(ev, (dx, dy, x) => {
      if (held) return; clearTimeout(timer); axis ||= Math.abs(dy) > Math.abs(dx) ? 'v' : 'h';
      if (axis === 'v') { editPattern(t.id, scene, (c) => tuneStep(c, step, pad, { v: clamp(v0 - dy / 110, 0.05, 1) }), key); return; }
      const el = document.elementFromPoint(x.clientX, x.clientY)?.closest<HTMLElement>('[data-step]'), s = el ? +el.dataset.step! : last; if (have.length && last === step) editPattern(t.id, scene, (c) => toggleStep(c, step, [], pad, false), key);
      for (let k = Math.min(s, last); k <= Math.max(s, last); k++) if (k !== step && k < len * 4) editPattern(t.id, scene, (c) => toggleStep(c, k, put(k), pad, !have.length), key); last = s;
    }, (moved) => { clearTimeout(timer); if (!moved && !held && have.length) editPattern(t.id, scene, (c) => toggleStep(c, step, [], pad, false), key); }, 6);
  };
  const play = (ev: RPE<HTMLButtonElement>, n: number) => {
    if (ev.button) return; ev.preventDefault(); const b = ev.currentTarget.getBoundingClientRect(), v = clamp(0.55 + ((ev.clientY - b.top) / b.height) * 0.45, 0.5, 1), all = drums ? [n] : chord ? chordOn(p, n) : [n], id = ev.pointerId;
    if (drums) setPads((x) => ({ ...x, [t.id]: n })); else played.current = { t: t.id, n: all };
    if (editing !== null && !drums) { editPattern(t.id, scene, (c) => { const o = stepNotes(c, editing)[0]; if (!o) return; const keep = { ...o }; toggleStep(c, editing, [], undefined, false); toggleStep(c, editing, all.map((q) => ({ ...keep, p: q })), undefined, true); }); }
    all.forEach((q) => engine.noteOn(t, q, v)); const up = (x: PointerEvent) => { if (x.pointerId !== id) return; removeEventListener('pointerup', up); removeEventListener('pointercancel', up); all.forEach((q) => engine.noteOff(q)); }; addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  const commit = () => { const n = e.commit(scene); if (n === null) toast('Alle acht Szenen sind belegt. Leere zuerst eine in der Session.'); else { ui({ scene: n }); select({ track: t.id, slot: { track: t.id, scene: n } }); toast(`Festgehalten. Du spielst jetzt in „${project().scenes[n]}“ weiter, „${p.scenes[scene]}“ bleibt, wie sie war.`); } };
  const append = () => { const free = { n: -1 }; edit((d) => { free.n = appendScene(d, scene, bars * 4); }); toast(free.n < 0 ? 'Diese Szene ist noch leer.' : `„${p.scenes[scene]}“ steht jetzt ab Takt ${free.n / 4 + 1} im Arrangement${endBeat(project()) > endBeat(p) + 0.1 ? ', der Track ist entsprechend länger' : ''}.`); };
  const armed = !!clip && e.armedClip === clip.id, active = (i: number) => [...e.live.values()].some((l) => l?.scene === i), wait = (i: number) => [...e.queued.values()].some((q) => q.scene === i);

  return (
    <section className="groove" aria-label="Groove" style={{ '--c': COLORS[t.color] } as React.CSSProperties}>
      <div className="bar-tools"><ViewSwitch />
        <Btn icon="copy" tip="Friert den jetzigen Stand als eigene Szene ein und spielt in der Kopie weiter. So probierst du ohne Risiko" onClick={commit}>Festhalten</Btn>
        <Btn tip="Setzt diese Szene hinten an das Arrangement. Szene für Szene entsteht so ein ganzer Track" onClick={append}>Anhängen</Btn><select aria-label="Länge beim Anhängen" value={bars} onChange={(ev) => setBars(+ev.target.value)}>{[1, 2, 4, 8, 16, 32].map((b) => <option key={b} value={b}>{b === 1 ? '1 Takt' : `${b} Takte`}</option>)}</select>
        <span className="grow" />
        <label className="chk" data-tip="An: Änderungen am Muster gelten sofort überall dort im Arrangement, wo es vorkommt. Aus: Du änderst nur die Szene"><input type="checkbox" checked={link} onChange={(ev) => ui({ link: ev.target.checked })} />Arrangement zieht mit{link && places > 0 && <span className="note">{places === 1 ? '1 Stelle' : `${places} Stellen`}</span>}</label>
        {e.live.size > 0 && <Btn className="warn" tip="Beendet die Szene, das Arrangement übernimmt wieder" onClick={() => e.backToArrangement()}>Zurück zum Arrangement</Btn>}
      </div>
      <div className="g-body">
        <nav className="g-scenes" aria-label="Szenen">{p.scenes.map((s, i) => { const n = p.tracks.filter((x) => x.slots[i]).length; return <button key={i} type="button" aria-pressed={i === scene} className={`${active(i) ? 'now' : ''} ${wait(i) ? 'queued' : ''} ${n ? '' : 'nil'}`} data-tip={n ? `${s}: ${n} Spuren. Läuft die Musik, wechselt sie zum nächsten Takt` : `${s} ist noch leer`} onClick={() => pickScene(i)}>{s}</button>; })}</nav>

        <div className="g-top">
          <div className="screen">
            <div className="s-info">
              <p>{p.scenes[scene]}{clip ? `, Takt ${cur + 1} von ${count}${drums && editing === null ? `, Pad ${name}` : ''}` : ', noch kein Muster'}</p>
              <h2>{editing !== null ? `Schritt ${(editing % 16) + 1}` : t.name}</h2>
              {editing !== null ? <div className="row"><span className="s-sub">{drums ? name : [...new Set(stepNotes(clip, editing).map((n) => noteName(n.p)))].join(' ')}</span><button type="button" className="sb" onClick={() => { editPattern(t.id, scene, (c) => toggleStep(c, editing, [], pad, false)); setAt(null); }}>Löschen</button><button type="button" className="sb" onClick={() => { setAt(null); setFine(false); }}>Fertig</button></div>
                : <div className="row pick"><button type="button" className="sb" aria-label="Vorheriger Klang" onClick={() => swap(ids[(ids.indexOf(t.preset) - 1 + ids.length) % ids.length])}>‹</button><select aria-label="Klang" value={t.preset} onChange={(ev) => swap(ev.target.value)}>{drums ? ids.map((k) => <option key={k} value={k}>{DRUMKITS[k].name}</option>) : SOUND_GROUPS.map(([c, l]) => <optgroup key={c} label={c}>{l.map((k) => <option key={k} value={k}>{SOUNDS[k].name}</option>)}</optgroup>)}</select><button type="button" className="sb" aria-label="Nächster Klang" onClick={() => swap(ids[(ids.indexOf(t.preset) + 1) % ids.length])}>›</button>{t.kind === 'synth' && SOUNDS[t.preset]?.machine && !t.sample && <button type="button" className="sb" data-tip="Alle Regler und Kabel dieses Synthesizers" onClick={() => show('synth')}>Pult</button>}</div>}
            </div>
            <Strip t={t} clip={clip} bar={cur} />
            <Rings p={p} scene={scene} track={t.id} />
            <dl className="s-pars">{shown.map((x, i) => <div key={x.id}><dt><Sym n={i} />{x.name}</dt><dd className={`s${i}`}>{de(x.text(x.v))}</dd></div>)}</dl>
          </div>
          <div className="encs">{shown.map((x, i) => <div key={x.id} className={`enc s${i}`}><Knob label={x.name} size={74} value={x.v} min={x.min} max={x.max} def={x.def ?? x.min ?? 0} step={x.step} bipolar={x.bi} fmt={x.text} tip={x.tip} onChange={x.set} /><Sym n={i} /></div>)}</div>
          <div className="pages">{editing !== null ? <Seg label="Seite des Schritts" value={String(sub)} onChange={(v) => setSub(+v)} options={[['0', 'Spielweise', 'Kraft, Wirbel, Chance und Runde'], ['1', 'Klang', 'Versatz, Tonhöhe und Farbe nur für diesen Schritt']]} /> : <Seg label="Reglerseite" value={page} onChange={setPage} options={PAGES} />}</div>
          <Fader pars={[...pars.filter, ...pars.mix, ...pars.sound]} id={fader} onPick={setFader} />
        </div>

        <div className="tks" role="group" aria-label="Spuren">{p.tracks.filter((x) => x.kind !== 'audio').map((x) => <TrackKey key={x.id} t={x} on={x.id === t.id} empty={!x.slots[scene]} />)}</div>

        <div className="g-steps">
          <header>
            <div className="barsel" role="group" aria-label="Takte">{Array.from({ length: count }, (_, i) => <button key={i} type="button" aria-pressed={i === cur} aria-label={`Takt ${i + 1}`} onClick={() => { setBar(i); setFollow(false); setAt(null); }}>{i + 1}</button>)}</div>
            <Btn className="xs" on={follow} tip="Blättert beim Abspielen mit" onClick={() => setFollow(!follow)}>Folgen</Btn>
            {clip && <><Btn className="xs" tip="Verdoppelt das Muster samt Inhalt, um die zweite Hälfte abzuwandeln" disabled={len > 32} onClick={() => editPattern(t.id, scene, (c) => Object.assign(c, resized(c, 2)))}>×2</Btn><Btn className="xs" tip="Halbiert das Muster, die zweite Hälfte fällt weg" disabled={len < 8} onClick={() => editPattern(t.id, scene, (c) => Object.assign(c, resized(c, 0.5)))}>½</Btn></>}
            <span className="grow" />
            <Btn className="xs rec" icon="rec" on={armed} disabled={!clip} tip="Einspielen: Was du auf Pads, Tasten oder MIDI-Keyboard spielst, landet im Muster und rastet ein" onClick={() => { if (armed) e.arm(null); else { e.arm(clip!.id); if (!e.playing) engine.launchScene(scene); } }}>Einspielen</Btn>
            <Seg label="Schritte" value={fine || editing !== null ? 'fine' : 'set'} onChange={(v) => { setFine(v === 'fine'); if (v === 'set') setAt(null); }} options={[['set', 'Setzen', 'Tippen setzt oder löscht, waagrecht ziehen malt, senkrecht ziehen ändert die Kraft'], ['fine', 'Feinschliff', 'Ein Tipp öffnet den Schritt: Kraft, Wirbel, Chance, Runde, Klang. Lang drücken geht auch direkt']]} />
          </header>
          <div className="st16">{Array.from({ length: 16 }, (_, i) => {
            const step = cur * 16 + i, n = stepNotes(clip, step, pad), a = n[0], out = step >= len * 4, more = drums && !a && stepNotes(clip, step).length > 0, tail = !drums && !a && (clip?.notes ?? []).some((x) => x.s < step / 4 - 0.02 && x.s + x.l > step / 4 + 0.05), top = a ? n.reduce((m, x) => (x.p > m.p ? x : m), a) : null;
            return <button key={i} type="button" data-step={step} ref={(el) => { cells.current[i] = el; }} disabled={out} aria-pressed={!!a} aria-label={`Schritt ${i + 1}${a ? `, Kraft ${pct(a.v)}${a.rep ? `, ${a.rep}-fach` : ''}` : ''}`} className={`${i % 4 ? '' : 'one'} ${a ? 'on' : ''} ${editing === step ? 'edit' : ''} ${more ? 'more' : ''} ${tail ? 'tail' : ''}`}
              onPointerDown={(ev) => press(ev, i)} onContextMenu={(ev) => { ev.preventDefault(); if (!out) open(step); }} onKeyDown={(ev) => { if (ev.key === 'Enter') { ev.preventDefault(); if (ev.shiftKey || fine) open(step); else editPattern(t.id, scene, (c) => toggleStep(c, step, put(step), pad)); } const d = { ArrowRight: 1, ArrowLeft: -1 }[ev.key]; if (d) { ev.preventDefault(); cells.current[(i + d + 16) % 16]?.focus(); } }}>
              {a && <span className="fill" style={{ height: `${Math.round(12 + a.v * 88)}%`, opacity: 0.35 + 0.65 * (a.prob ?? 1), '--n': a.rep ?? 1 } as React.CSSProperties} />}
              <b>{i + 1}</b>{top && !drums && <em>{noteName(top.p)}{n.length > 1 && <small>{n.length}</small>}</em>}{a && (a.prob || a.every) && <small className="odds">{a.every ? `${a.every[0]}:${a.every[1]}` : `${pct(a.prob!)}%`}</small>}</button>;
          })}</div>
        </div>

        <div className="g-play">
          <section className="g-pads" aria-label="Pads"><header><h3>{drums ? 'Schlagzeug' : 'Töne'}</h3>{drums ? <span className="note">Pad antippen, dann oben Schritte setzen.</span> : <><Seg label="Pads spielen" value={chord ? 'c' : 'n'} onChange={(v) => setChord(v === 'c')} options={[['n', 'Einzelton', 'Jedes Pad ein Ton der Tonart'], ['c', 'Akkord', 'Jedes Pad ein passender Vierklang der Tonart']]} /><Btn className="xs" label="Oktave tiefer" onClick={() => setOct((o) => Math.max(-3, o - 1))}>−</Btn><span className="note">Oktave {signed(oct)}</span><Btn className="xs" label="Oktave höher" onClick={() => setOct((o) => Math.min(4, o + 1))}>+</Btn></>}</header>
            {drums ? <div className="pd">{PADS.map((x) => <button key={x.p} type="button" aria-pressed={x.p === pad} className={clip?.notes?.some((n) => n.p === x.p) ? 'has' : ''} onPointerDown={(ev) => play(ev, x.p)} data-tip={`${x.name}: spielen und zum Setzen auswählen. Weiter unten angetippt klingt es kräftiger`}>{x.name}</button>)}</div>
              : <div className="pd keys">{keys.map((n, i) => <button key={i} type="button" className={i % 7 ? '' : 'root'} aria-pressed={editing !== null && stepNotes(clip, editing).some((x) => x.p === n)} onPointerDown={(ev) => play(ev, n)} data-tip={editing !== null ? 'Gibt dem gewählten Schritt diesen Ton' : 'Spielen. Neue Schritte bekommen dann diesen Ton'}>{noteName(n)}</button>)}</div>}</section>
          <Grips />
        </div>
      </div>
    </section>
  );
}
