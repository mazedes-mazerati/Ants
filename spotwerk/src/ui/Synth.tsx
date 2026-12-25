/** Synths-Ansicht: die beiden Pulte mit allen Reglern, Buchsen und Kabeln. Antippen oder ziehen steckt ein Kabel, wie am Gerät ersetzt es die Vorverdrahtung. */
import { type CSSProperties, type PointerEvent as RPE, useEffect, useMemo, useRef, useState } from 'react';
import { COLORS, type Track, clamp, noteName, setPreset } from '../model';
import { type Cable, type In, MACHINES, type MachineDef, type MachineId, type Param, type Section, rateText } from '../audio/analog/panel';
import { ANALOG } from '../audio/analog/presets';
import { engine } from '../audio/engine';
import { addTrack } from '../actions';
import { edit, select, trackById, useStore } from '../store';
import { Btn, Knob, drag, useFrame } from './kit';
import { ViewSwitch } from './Top';

const TONE = 'var(--s1)', FILT = 'var(--s2)', HULL = 'var(--s0)', RAND = 'var(--s3)', REST = 'var(--text)';
const HUE: Record<string, string> = { 'Oszillator 1': TONE, 'Oszillator 2': TONE, 'Oszillator 3': TONE, Mischer: TONE, 'Tonhöhe bewegen': TONE, Filter: FILT, Hochpass: FILT, Tiefpass: FILT, 'Hüllkurve AR': HULL, 'Hüllkurve ADSR': HULL, 'Hüllkurve 1': HULL, 'Hüllkurve 2': HULL, Zufall: RAND, Ringmodulator: RAND, Hilfen: RAND, Modulation: RAND };
const WIRE = ['#ff7a5c', '#ffb03d', '#f2d64b', '#9bd65a', '#4fd1c0', '#6fa8ff', '#b58cff', '#ff8fc7'];

/* ---------- Werte und Kabel einer Spur ---------- */
const cablesOf = (t: Track): Cable[] => (t.synth?.c ?? ANALOG[t.preset].c ?? []) as Cable[];
const valueOf = (t: Track, x: Param) => t.synth?.p?.[x.id] ?? ANALOG[t.preset].p[x.id] ?? x.def;
const change = (id: string, f: (x: Track, s: NonNullable<Track['synth']>) => void, merge = '') => edit((d) => { const x = trackById(d, id); if (x && ANALOG[x.preset]) f(x, (x.synth ??= {})); }, merge && merge + id);
const setValue = (id: string, k: string, v: number) => change(id, (_, s) => { (s.p ??= {})[k] = v; }, `pult-${k}`);
const plug = (id: string, from: string, to: string) => change(id, (x, s) => { s.c = [...cablesOf(x).filter((c) => c[1] !== to), [from, to]]; });
const unplug = (id: string, to: string) => change(id, (x, s) => { s.c = cablesOf(x).filter((c) => c[1] !== to); });
/** Würfelt in Grenzen: Der Charakter bleibt, Klangfarbe und Bewegung ändern sich, manchmal kommt ein Kabel dazu. */
function shake(t: Track, M: MachineDef) {
  const calm = /^(lv|tune|trig|velo|drift|port|fver|o\dc|o\do|o\dr|vi|ss|ms|wh)$/, wide = M === MACHINES['26'] ? [['sh', 'fc3'], ['lag', 'f21'], ['ar', 'w3'], ['noise', 'fc3'], ['inv', 'f32'], ['o3pul', 'ra'], ['vel', 'fc1']] : [['kbd', 'lcf'], ['sh', 'lcf'], ['eg1r', 'freq2'], ['mv', 'total'], ['out', 'ext'], ['pink', 'ext'], ['vel', 'hcf']];
  change(t.id, (x, s) => {
    const p = (s.p ??= {}); for (const q of M.params) { if (calm.test(q.id)) continue; const v = valueOf(t, q); if (q.sw) { if (Math.random() < 0.3) p[q.id] = Math.floor(Math.random() * q.sw.length); } else if (Math.random() < 0.6) p[q.id] = clamp(Math.round((v + (Math.random() + Math.random() + Math.random() - 1.5) * 0.3 * (q.max - q.min)) / q.step) * q.step, q.min, q.max); }
    if (Math.random() < 0.5) { const [from, to] = wide[Math.floor(Math.random() * wide.length)]; s.c = [...cablesOf(x).filter((c) => c[1] !== to), [from, to]]; }
  });
}

/* ---------- Bedienelemente ---------- */
/** Schieber mit Kappe. Doppelklick stellt den Klang wieder her, Umschalt zieht fein. */
function Slide({ x, v, def, text, onChange }: { x: Param; v: number; def: number; text: string; onChange: (v: number) => void }) {
  const rail = useRef<HTMLDivElement>(null), set = (n: number) => onChange(clamp(Math.round(n / x.step) * x.step, x.min, x.max)), at = (n: number) => (n - x.min) / (x.max - x.min);
  return <div className="sld" data-tip={`${x.n}: ${x.tip}. Doppelklick stellt den Klang wieder her`} style={{ '--v': at(v), '--z': x.bi ? 0.5 : 0 } as CSSProperties}>
    <div ref={rail} className="sl" role="slider" tabIndex={0} aria-label={x.n} aria-orientation="vertical" aria-valuemin={x.min} aria-valuemax={x.max} aria-valuenow={+v.toFixed(2)} aria-valuetext={text} onDoubleClick={() => onChange(def)}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.focus(); const h = e.currentTarget.getBoundingClientRect().height - 16, s = v; drag(e, (_, dy, ev) => set(s - ((dy / h) * (x.max - x.min)) / (ev.shiftKey ? 5 : 1)), undefined, 1); }}
      onKeyDown={(e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); set(v + d * Math.max(x.step, (x.max - x.min) / 40)); } }}><s /><i /></div>
    <b>{x.n}</b><em>{text}</em></div>;
}
const Switch = ({ x, v, onChange }: { x: Param; v: number; onChange: (v: number) => void }) => <div className="swt" role="radiogroup" aria-label={x.n} data-tip={`${x.n}: ${x.tip}`}><div>{x.sw!.map((n, i) => <button key={n} type="button" role="radio" aria-checked={Math.round(v) === i} onClick={() => onChange(i)}>{n}</button>)}</div><b>{x.n}</b></div>;

type Pend = { kind: 'in' | 'out'; id: string } | null;
interface Bay { M: MachineDef; cables: Cable[]; pend: Pend; down: (e: RPE, kind: 'in' | 'out', id: string) => void; press: (kind: 'in' | 'out', id: string) => void }
function Jack({ b, kind, id, label }: { b: Bay; kind: 'in' | 'out'; id: string; label?: string }) {
  const def = kind === 'in' ? b.M.ins.find((x) => x.id === id)! : b.M.outs.find((x) => x.id === id)!, used = b.cables.filter((c) => c[kind === 'in' ? 1 : 0] === id), src = kind === 'in' ? used[0]?.[0] ?? (def as In).norm : '', from = b.M.outs.find((o) => o.id === src)?.n ?? 'frei', hot = b.pend?.id === id && b.pend.kind === kind, ask = !!b.pend && b.pend.kind !== kind;
  const wire = used.length ? WIRE[b.cables.indexOf(used[0]) % WIRE.length] : undefined;
  return <button type="button" className={`jk ${kind} ${used.length ? 'set' : ''} ${hot ? 'hot' : ''} ${ask ? 'ask' : ''}`} data-jack={`${kind}:${id}`} style={wire ? { '--w': wire } as CSSProperties : undefined} aria-label={kind === 'in' ? `Eingang ${def.n}, von ${from}` : `Ausgang ${def.n}`} aria-pressed={hot}
    data-tip={kind === 'in' ? `Eingang „${def.n}“: ${def.tip}. ${used.length ? `Kabel von „${from}“, antippen zieht es heraus` : (def as In).norm ? `Ohne Kabel kommt hier „${from}“ an` : 'Ohne Kabel kommt hier nichts an'}` : `Ausgang „${def.n}“: ${def.tip}. Auf einen Eingang ziehen oder beide nacheinander antippen`}
    onPointerDown={(e) => b.down(e, kind, id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); b.press(kind, id); } }}><i /><span>{label ?? (kind === 'in' ? from : def.n)}</span></button>;
}

/** Kabel hängen durch, je länger der Weg, desto tiefer. */
function Wires({ box, cables, pend, tip, view }: { box: React.RefObject<HTMLDivElement | null>; cables: Cable[]; pend: Pend; tip: { x: number; y: number } | null; view: string }) {
  const [pos, setPos] = useState<Record<string, [number, number]>>({}), [size, setSize] = useState([0, 0]);
  useEffect(() => { // erst nach dem Einhängen der Tafel messen
    const el = box.current; if (!el) return;
    const read = () => { const o = el.getBoundingClientRect(), r: Record<string, [number, number]> = {}; el.querySelectorAll<HTMLElement>('[data-jack]').forEach((j) => { const c = (j.firstElementChild as HTMLElement).getBoundingClientRect(); r[j.dataset.jack!] = [c.left + c.width / 2 - o.left, c.top + c.height / 2 - o.top]; }); setPos(r); setSize([el.scrollWidth, el.scrollHeight]); };
    read(); const ob = new ResizeObserver(read); ob.observe(el); return () => ob.disconnect();
  }, [box, view]);
  const path = (a: [number, number], b: [number, number]) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]), sag = 18 + d * 0.22; return `M${a[0]} ${a[1]}C${a[0]} ${a[1] + sag} ${b[0]} ${b[1] + sag} ${b[0]} ${b[1]}`; }, free = pend && tip && pos[`${pend.kind}:${pend.id}`];
  return <svg className="wires" width={size[0]} height={size[1]} aria-hidden="true">{cables.map(([f, t], i) => { const a = pos[`out:${f}`], b = pos[`in:${t}`]; return a && b && <g key={t} style={{ '--w': WIRE[i % WIRE.length] } as CSSProperties}><path className="sh" d={path(a, b)} /><path d={path(a, b)} /><circle cx={a[0]} cy={a[1]} r="4.5" /><circle cx={b[0]} cy={b[1]} r="4.5" /></g>; })}{free && <g style={{ '--w': 'var(--acc)' } as CSSProperties}><path d={path(free, [tip.x, tip.y])} /></g>}</svg>;
}

/** Zeigt die Wellenform der Spur, am Nulldurchgang festgehalten. */
function Scope({ track, color }: { track: string; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useFrame(() => {
    const c = ref.current; if (!c) return; const r = Math.min(2, devicePixelRatio || 1), W = c.clientWidth * r, H = c.clientHeight * r; if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const g = c.getContext('2d')!, w = engine.wave(track); g.clearRect(0, 0, W, H); g.strokeStyle = '#ffffff22'; g.lineWidth = r; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke(); if (!w) return;
    let s = 0, pk = 0.02; for (const v of w) pk = Math.max(pk, Math.abs(v)); for (let i = 1; i < 400; i++) if (w[i - 1] < 0 && w[i] >= 0) { s = i; break; }
    const N = 600, k = (H * 0.42) / Math.max(0.12, pk); g.strokeStyle = color; g.lineWidth = 1.8 * r; g.lineJoin = 'round'; g.beginPath(); for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * W, y = H / 2 - w[s + i] * k; if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke();
  });
  return <canvas ref={ref} className="scope" aria-hidden="true" />;
}
const BLACK = new Set([1, 3, 6, 8, 10]);
/** Klaviatur zum Ausprobieren. Weiter unten auf der Taste klingt es fester. */
function Keys({ t }: { t: Track }) {
  const [lo, hi] = ANALOG[t.preset].range, [oct, setOct] = useState(0), [on, setOn] = useState<number | null>(null), cur = useRef<number | null>(null), from = clamp(Math.floor((lo + hi) / 24) * 12 - 12 + oct * 12, 12, 84), n = 37, keys = Array.from({ length: n }, (_, i) => from + i), white = keys.filter((k) => !BLACK.has(k % 12));
  const play = (p: number | null, v = 0.8) => { if (p === cur.current) return; const old = cur.current; cur.current = p; setOn(p); if (p !== null) engine.noteOn(t, p, v); if (old !== null) engine.noteOff(old); };
  useEffect(() => () => { if (cur.current !== null) engine.noteOff(cur.current); }, []);
  const hit = (e: { clientX: number; clientY: number }) => { const k = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-k]'); if (!k) return; const r = k.getBoundingClientRect(); play(+k.dataset.k!, clamp(0.4 + (0.6 * (e.clientY - r.top)) / r.height, 0.3, 1)); };
  return <div className="kbd"><div className="oct"><button type="button" aria-label="Oktave höher" data-tip="Klaviatur eine Oktave höher" onClick={() => setOct(oct + 1)}>+</button><span>{noteName(from)}</span><button type="button" aria-label="Oktave tiefer" data-tip="Klaviatur eine Oktave tiefer" onClick={() => setOct(oct - 1)}>−</button></div>
    <div className="klv" data-tip="Anklicken und ziehen, oder auf der Computertastatur A bis K spielen. Weiter unten klingt es fester" onPointerDown={(e) => { e.preventDefault(); hit(e); drag(e, (_x, _y, ev) => hit(ev), () => play(null), 1); }}>
      {keys.map((k) => { const b = BLACK.has(k % 12), i = white.findIndex((w) => w > k) < 0 ? white.length : white.findIndex((w) => w > k), W = 100 / white.length; return <div key={k} data-k={k} className={`${b ? 'bk' : 'wk'} ${on === k ? 'dn' : ''}`} style={b ? { left: `${i * W - W * 0.3}%`, width: `${W * 0.6}%` } : { left: `${(i - 1) * W}%`, width: `${W}%` }}>{!b && k % 12 === 0 && noteName(k)}</div>; })}
    </div></div>;
}

/* ---------- Tafel ---------- */
function Panel({ t, M, id }: { t: Track; M: MachineDef; id: MachineId }) {
  const box = useRef<HTMLDivElement>(null), [pend, setPend] = useState<Pend>(null), [tip, setTip] = useState<{ x: number; y: number } | null>(null), cables = cablesOf(t), pr = useRef<Pend>(null); pr.current = pend;
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { setPend(null); setTip(null); } }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);
  /** Antippen: erst die eine, dann die andere Buchse. Ein gestecktes Kabel kommt beim Antippen heraus und hängt am Finger. */
  const press = (kind: 'in' | 'out', j: string) => {
    const p = pr.current;
    if (p && p.kind !== kind) { plug(t.id, kind === 'out' ? j : p.id, kind === 'in' ? j : p.id); setPend(null); return; }
    if (p && p.id === j) { setPend(null); return; }
    const c = kind === 'in' && cables.find((x) => x[1] === j); if (c) { unplug(t.id, j); setPend({ kind: 'out', id: c[0] }); return; }
    setPend({ kind, id: j });
  };
  const down = (e: RPE, kind: 'in' | 'out', j: string) => {
    if (e.button) return; e.preventDefault(); (e.currentTarget as HTMLElement).focus(); const c = kind === 'in' && cables.find((x) => x[1] === j); let start: Pend = null; const o = () => box.current!.getBoundingClientRect();
    drag(e, (_x, _y, ev) => { if (!start) { start = c ? { kind: 'out', id: c[0] } : { kind, id: j }; if (c) unplug(t.id, j); setPend(start); } setTip({ x: ev.clientX - o().left, y: ev.clientY - o().top }); },
      (moved, ev) => { setTip(null); if (!moved) return press(kind, j); const [k, to] = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-jack]')?.dataset.jack?.split(':') ?? []; if (start && k && k !== start.kind) plug(t.id, k === 'out' ? to : start.id, k === 'in' ? to : start.id); setPend(null); }, 5);
  };
  const bay: Bay = { M, cables, pend, down, press }, sync = (x: string) => (valueOf(t, M.params.find((q) => q.id === x)!) > 0.5);
  const text = (x: Param, v: number) => (x.id === 'sr' ? rateText(v, sync('ss'), 0.2, 40) : x.id === 'mf' ? rateText(v, sync('ms'), 0.05, 40) : x.fmt(v));
  const ctl = (pid: string) => { const x = M.params.find((q) => q.id === pid)!, v = valueOf(t, x), def = ANALOG[t.preset].p[pid] ?? x.def, set = (n: number) => setValue(t.id, pid, n); return x.sw ? <Switch key={pid} x={x} v={v} onChange={set} /> : <div className="ctl" key={pid}>{id === '26' ? <Slide x={x} v={v} def={def} text={text(x, v)} onChange={set} /> : <Knob label={x.n} tip={x.tip} value={v} min={x.min} max={x.max} def={def} step={x.step} bipolar={x.bi} size={44} fmt={(n) => text(x, n)} onChange={set} />}{id === '26' && x.jack && <Jack b={bay} kind="in" id={x.jack} />}</div>; };
  const part = (s: Section) => <section key={s.n} className="mod" style={{ '--k': HUE[s.n] ?? REST } as CSSProperties}><h3>{s.n}<small>{s.org}</small></h3><div className="ctls">{s.ctl.map(ctl)}{id === '26' && (s.ins || s.outs) && <div className="jks">{s.ins?.map((j) => <Jack key={j} b={bay} kind="in" id={j} />)}{s.outs?.map((j) => <Jack key={j} b={bay} kind="out" id={j} />)}</div>}</div></section>;
  return <div className={`pult p${id}`} ref={box}>
    <div className="mods">{M.sections.map(part)}</div>
    {id === '20' && <section className="mod steck"><h3>Steckfeld<small>Patch Panel</small></h3><div className="cols"><div><h4>Ausgänge</h4>{M.outs.map((o) => <Jack key={o.id} b={bay} kind="out" id={o.id} />)}</div><div><h4>Eingänge</h4>{M.ins.map((i) => <Jack key={i.id} b={bay} kind="in" id={i.id} label={i.n} />)}</div></div></section>}
    <Wires box={box} cables={cables} pend={pend} tip={tip} view={id} />
  </div>;
}

function Start() {
  const t = useStore((s) => trackById(s.project, s.ui.sel.track)), use = (id: string) => { if (t?.kind === 'synth') edit((d) => setPreset(trackById(d, t.id)!, id)); else addTrack('synth', { preset: id }); };
  return <div className="pick2"><h2>Welches Pult?</h2><div className="two">{(Object.keys(MACHINES) as MachineId[]).sort().reverse().map((m) => <div key={m}><h3>{MACHINES[m].name}<small>nach dem {MACHINES[m].after}</small></h3><p>{MACHINES[m].hint}.</p><div className="row"><button type="button" className="btn cta" onClick={() => addTrack('synth', { preset: `p${m}-bass`, name: MACHINES[m].name })}>Auf neuer Spur</button>{t?.kind === 'synth' && <button type="button" className="btn" onClick={() => use(`p${m}-bass`)}>Auf „{t.name}“ legen</button>}</div></div>)}</div></div>;
}

export function Synth() {
  const tracks = useStore((s) => s.project.tracks), sel = useStore((s) => s.ui.sel.track), mine = useMemo(() => tracks.filter((x) => x.kind === 'synth' && !x.sample && ANALOG[x.preset]), [tracks]), t = mine.find((x) => x.id === sel);
  const q = t && ANALOG[t.preset], M = q && MACHINES[q.machine], own = !!t?.synth;
  return <div className="pultview" role="region" aria-label="Synths">
    <div className="bar-tools"><ViewSwitch />{mine.length > 0 && <select aria-label="Spur" value={t?.id ?? ''} onChange={(e) => select({ track: e.target.value || null })}>{!t && <option value="">Spur wählen</option>}{mine.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
      {t && M && <><Btn icon="dice" tip="Würfelt Klangfarbe und Bewegung neu, der Charakter bleibt. Strg+Z holt den alten Klang zurück" onClick={() => shake(t, M)}>Würfeln</Btn><Btn tip="Zieht alle Kabel heraus" disabled={!cablesOf(t).length} onClick={() => change(t.id, (_, s) => { s.c = []; })}>Kabel ab</Btn><Btn tip="Verwirft deine Änderungen an diesem Klang" disabled={!own} onClick={() => edit((d) => { delete trackById(d, t.id)!.synth; })}>Klang zurücksetzen</Btn></>}</div>
    {t && q && M ? <div className="pscroll" key={q.machine}><div className="phead" style={{ '--c': COLORS[t.color] } as CSSProperties}><div className="who2"><h2>{M.name}</h2><span>nach dem {M.after}</span></div>
      <div className="pk2"><select aria-label="Klang" value={t.preset} onChange={(e) => edit((d) => { const x = trackById(d, t.id)!; if (x.name === M.name || x.name === q.name) x.name = MACHINES[ANALOG[e.target.value].machine].name; setPreset(x, e.target.value); })}>{(['26', '20'] as const).map((m) => <optgroup key={m} label={`${MACHINES[m].name}, nach ${MACHINES[m].after}`}>{Object.entries(ANALOG).filter(([, x]) => x.machine === m).map(([k, x]) => <option key={k} value={k}>{x.name}{k === t.preset && own ? ' (geändert)' : ''}</option>)}</optgroup>)}</select><p>{q.hint}.</p></div><Scope track={t.id} color={COLORS[t.color]} /></div>
      <Panel t={t} M={M} id={q.machine} /></div> : <Start />}
    {t && q && <Keys t={t} key={t.preset} />}
  </div>;
}
