/** Unterer Bereich: Inhalt des ausgewählten Clips oder Klang der ausgewählten Spur. */
import { type PointerEvent as RPE, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { type AudioRef, COLORS, type Clip, type Fx, NOTES, type Note, PADS, type Project, type Role, SCALES, SPACES, type SpaceId, type Track, clamp, cloneClip, inScale, newTrack, noteName, setPreset, trackColor, uid } from '../model';
import { addAsset, builtinUrl, getBuffer } from '../audio/assets';
import { DRUMKITS, SOUNDS, SOUND_GROUPS } from '../audio/catalog';
import { engine } from '../audio/engine';
import { MACROS } from '../audio/synth';
import { api } from '../api';
import { assetBlob, setPad, setSampler, show } from '../actions';
import { type Target, busy, edit, editClip, project, selected, toast, trackById, ui, useStore } from '../store';
import { Preview } from './Arrange';
import { Btn, Field, Knob, Seg, drag, payload, setPayload, useEngine, useFrame } from './kit';
import { useStatus } from './status';

function useWidth(ref: RefObject<HTMLElement | null>) {
  const [w, set] = useState(600);
  useEffect(() => { const o = new ResizeObserver(([e]) => set(e.contentRect.width)); o.observe(ref.current!); return () => o.disconnect(); }, [ref]);
  return w;
}
function Playhead({ t, step }: { t: Target; step: number }) {
  const r = useRef<HTMLElement>(null);
  useFrame(() => { const b = engine.clipBeat(t.track.id, t.clip, t.place?.start); if (r.current) { r.current.style.display = b === null ? 'none' : ''; if (b !== null) r.current.style.transform = `translateX(${b * 4 * step}px)`; } });
  return <i className="ph" ref={r} />;
}

/* ---------- Schlagzeug: Schritt-Raster ---------- */
const STRONG = { soft: 0.42, normal: 0.75, loud: 1 } as const;
type Strong = keyof typeof STRONG;
const strongOf = (v: number): Strong => (v < 0.58 ? 'soft' : v < 0.9 ? 'normal' : 'loud');

function Drums({ t }: { t: Target }) {
  const [str, setStr] = useState<Strong>('normal'), box = useRef<HTMLDivElement>(null), assets = useStore((s) => s.project.assets), W = useWidth(box), steps = Math.round(t.clip.len * 4), step = Math.max(12, (W - 116) / steps), RH = 19, notes = t.clip.notes ?? [];
  const down = (e: RPE) => {
    if (e.button) return;
    const el = e.currentTarget as HTMLElement, at = (ev: { clientX: number }) => Math.floor((ev.clientX - el.getBoundingClientRect().left) / step), pad = PADS[Math.floor((e.clientY - el.getBoundingClientRect().top) / RH)];
    if (!pad) return;
    const inCell = (n: Note, c: number) => n.p === pad.p && n.s >= c / 4 - 0.02 && n.s < (c + 1) / 4 - 0.02, c0 = at(e), have = notes.find((n) => inCell(n, c0)), erase = !!have && strongOf(have.v) === str, key = uid(), done = new Set<number>();
    const paint = (c: number) => { if (c < 0 || c >= steps || done.has(c)) return; done.add(c); editClip((x) => { x.notes = (x.notes ?? []).filter((n) => !inCell(n, c)); if (!erase) x.notes.push({ p: pad.p, s: c / 4, l: 0.25, v: STRONG[str] }); }, key); };
    paint(c0); if (!erase && !engine.playing) engine.blip(t.track, pad.p, STRONG[str]);
    let last = c0;
    drag(e, (_x, _y, ev) => { const c = at(ev); for (let k = Math.min(c, last); k <= Math.max(c, last); k++) paint(k); last = c; });
  };
  return (
    <div className="ed">
      <div className="ed-tools"><Seg label="Anschlagstärke" value={str} onChange={setStr} options={[['soft', 'Leise', 'Neue Schläge werden leise gesetzt'], ['normal', 'Normal', 'Neue Schläge in normaler Stärke'], ['loud', 'Laut', 'Neue Schläge werden betont']]} /><p className="note">Klicken setzt oder löscht einen Schlag, ziehen malt mehrere. Eigene Samples ziehst du links auf einen Pad-Namen.</p></div>
      <div className="roll" ref={box}><div className="names">{PADS.map((d) => { const a = assets[t.track.pads[d.p]]; return (
        <div key={d.p} style={{ height: RH }} className={a ? 'own' : ''} onDragOver={(e) => e.preventDefault()} onDrop={async (e) => { e.preventDefault(); e.stopPropagation(); const f = e.dataTransfer.files[0], d0 = payload; setPayload(null); const m = f ? await busy('Audio wird geladen …', () => addAsset(f, { name: f.name.replace(/\.\w+$/, ''), source: 'import', license: 'Eigener Import, Lizenz bitte prüfen' })) : d0?.type === 'asset' ? await d0.get() : null; if (m) void setPad(t.track.id, d.p, m); }}>
          <button type="button" onPointerDown={() => engine.noteOn(t.track, d.p)} onPointerUp={() => engine.noteOff(d.p)} onPointerLeave={() => engine.noteOff(d.p)} data-tip={a ? `Eigenes Sample: ${a.name}` : `${d.name} anhören. Zieh ein Sample hierher, um den Klang zu ersetzen`}>{a ? a.name : d.name}</button>{a && <button type="button" className="x" aria-label="Zurück zum Kit-Klang" onClick={() => edit((p) => { delete trackById(p, t.track.id)!.pads[d.p]; })}>×</button>}</div>); })}</div>
        <div className="grid drum" role="application" aria-label="Schritt-Raster" style={{ width: steps * step, height: PADS.length * RH, '--s': `${step}px`, '--r': `${RH}px` } as React.CSSProperties} onPointerDown={down}>
          {notes.map((n, i) => { const r = PADS.findIndex((d) => d.p === n.p), sub = n.l < 0.2 || n.s * 4 % 1 > 0.02; return r < 0 || n.s >= t.clip.len ? null : <i key={i} className={strongOf(n.v)} style={{ left: n.s * 4 * step + 1, top: r * RH + 2, width: step * (sub ? 0.5 : 1) - 2, height: RH - 4, background: COLORS[t.clip.color] }} />; })}<Playhead t={t} step={step} />
        </div></div>
    </div>
  );
}

/* ---------- Töne: Noten-Editor ---------- */
function Roll({ t }: { t: Target }) {
  const { root, scale } = useStore((s) => s.project), [all, setAll] = useState(false), [sel, setSel] = useState<number>(-1), box = useRef<HTMLDivElement>(null), W = useWidth(box), lastLen = useRef(0.5);
  const notes = t.clip.notes ?? [], steps = Math.round(t.clip.len * 4), step = Math.max(9, (W - 50) / steps), RH = 13;
  const base = useMemo(() => { const ps = (t.clip.notes ?? []).map((n) => n.p), mid = SOUNDS[t.track.preset]?.range, lo = ps.length ? Math.min(...ps) : (mid?.[0] ?? 55), hi = ps.length ? Math.max(...ps) : (mid?.[1] ?? 76), pad = Math.max(5, Math.ceil((26 - (hi - lo)) / 2)); return [clamp(lo - pad, 12, 100), clamp(hi + pad, 30, 120)]; }, [t.clip.id, t.track.preset]);
  const rows = useMemo(() => { const used = new Set(notes.map((n) => n.p)), out: number[] = []; for (let p = Math.max(base[1], ...used); p >= Math.min(base[0], ...used); p--) if (used.has(p) || ((all || inScale(p, root, scale)) && p <= base[1] && p >= base[0])) out.push(p); return out; }, [notes, base, all, root, scale]);
  useEffect(() => { const b = box.current!; if (notes.length) { const m = notes.reduce((s, n) => s + n.p, 0) / notes.length, i = rows.findIndex((p) => p <= m); b.scrollTop = Math.max(0, i * RH - b.clientHeight / 2 + 20); } }, [t.clip.id]);
  useEffect(() => setSel(-1), [t.clip.id]);
  const q = (b: number) => Math.round(b * 4) / 4;
  const kill = (i: number) => { editClip((c) => { c.notes!.splice(i, 1); }); setSel(-1); };
  const grab = (e: RPE, i: number) => {
    if (e.button) return;
    e.stopPropagation(); box.current!.focus({ preventScroll: true }); setSel(i);
    const n0 = notes[i], r = (e.currentTarget as HTMLElement).getBoundingClientRect(), resize = e.clientX > r.right - Math.min(8, r.width / 3), row0 = rows.indexOf(n0.p), key = uid(), dup = e.altKey;
    let heard = n0.p, k = i;
    engine.blip(t.track, n0.p, n0.v);
    drag(e, (dx, dy) => {
      if (dup && k === i) { k = notes.length; editClip((c) => { c.notes!.push({ ...n0 }); }, key); setSel(k); }
      const d = dx / step / 4, p = rows[clamp(row0 + Math.round(dy / RH), 0, rows.length - 1)];
      editClip((c) => { const n = c.notes![k]; if (!n) return; if (resize) { n.l = clamp(q(n0.l + d), 0.25, c.len - n.s); lastLen.current = n.l; } else { n.s = clamp(q(n0.s + d), 0, c.len - 0.25); n.p = p; } }, key);
      if (!resize && p !== heard) { heard = p; engine.blip(t.track, p, n0.v); }
    });
  };
  const add = (e: RPE) => {
    if (e.button || e.target !== e.currentTarget) return;
    box.current!.focus({ preventScroll: true });
    const r = e.currentTarget.getBoundingClientRect(), s = clamp(Math.floor((e.clientX - r.left) / step) / 4, 0, t.clip.len - 0.25), p = rows[Math.floor((e.clientY - r.top) / RH)], key = uid(), i = notes.length;
    if (p === undefined) return;
    editClip((c) => { (c.notes ??= []).push({ p, s, l: Math.min(lastLen.current, c.len - s), v: 0.75 }); }, key); setSel(i); engine.blip(t.track, p);
    drag(e, (dx) => editClip((c) => { const n = c.notes![i]; if (n) { n.l = clamp(q(dx / step / 4 + 0.25), 0.25, c.len - s); lastLen.current = n.l; } }, key));
  };
  const vel = (e: RPE) => { const el = e.currentTarget as HTMLElement, key = uid(), at = (ev: { clientX: number; clientY: number }) => { const r = el.getBoundingClientRect(), b = (ev.clientX - r.left) / step / 4, v = clamp(1 - (ev.clientY - r.top) / r.height, 0.05, 1); editClip((c) => { let best = 0.3; for (const n of c.notes!) best = Math.min(best, Math.abs(n.s + 0.1 - b)); for (const n of c.notes!) if (Math.abs(Math.abs(n.s + 0.1 - b) - best) < 0.02) n.v = v; }, key); }; at(e); drag(e, (_a, _b, ev) => at(ev), undefined, 0); };
  const shift = (d: number) => editClip((c) => { for (const n of c.notes ?? []) n.p = clamp(n.p + d, 0, 127); });
  return (
    <div className="ed">
      <div className="ed-tools"><Btn on={!all} tip={`Zeigt nur Töne aus ${NOTES[root]} ${SCALES[scale].name}. So klingt nichts schief`} onClick={() => setAll(!all)}>Nur passende Töne</Btn><Btn tip="Alle Noten eine Oktave tiefer" onClick={() => shift(-12)}>Oktave −</Btn><Btn tip="Alle Noten eine Oktave höher" onClick={() => shift(12)}>Oktave +</Btn><p className="note">Klicken setzt eine Note, ziehen verschiebt sie, Doppelklick löscht. Unten stellst du die Stärke ein.</p></div>
      <div className="roll" ref={box} tabIndex={0} onKeyDown={(e) => { if (sel >= 0 && (e.key === 'Delete' || e.key === 'Backspace') && notes[sel]) { e.preventDefault(); e.stopPropagation(); kill(sel); } const d = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (d && notes[sel]) { e.preventDefault(); const i = rows.indexOf(notes[sel].p) - d; if (rows[i] !== undefined) { editClip((c) => { c.notes![sel].p = rows[i]; }); engine.blip(t.track, rows[i]); } } }}>
        <div className="names keys">{rows.map((p) => <button type="button" key={p} style={{ height: RH }} className={`${[1, 3, 6, 8, 10].includes(p % 12) ? 'blk' : ''} ${p % 12 === root ? 'root' : ''}`} onPointerDown={() => engine.noteOn(t.track, p)} onPointerUp={() => engine.noteOff(p)} onPointerLeave={() => engine.noteOff(p)}>{noteName(p)}</button>)}<span className="vn">Stärke</span></div>
        <div><div className="grid" role="application" aria-label="Noten-Editor" style={{ width: steps * step, height: rows.length * RH, '--s': `${step}px`, '--r': `${RH}px` } as React.CSSProperties} onPointerDown={add}>
          {rows.map((p, i) => (p % 12 === root ? <u key={p} style={{ top: i * RH, height: RH }} /> : null))}
          {notes.map((n, i) => n.s >= t.clip.len ? null : <i key={i} className={`nt ${i === sel ? 'sel' : ''}`} style={{ left: n.s * 4 * step, top: rows.indexOf(n.p) * RH + 1, width: Math.max(4, n.l * 4 * step - 1), height: RH - 2, background: COLORS[t.clip.color], opacity: 0.45 + n.v * 0.55 }} onPointerDown={(e) => grab(e, i)} onDoubleClick={() => kill(i)} onContextMenu={(e) => { e.preventDefault(); kill(i); }} />)}<Playhead t={t} step={step} />
        </div><div className="vel" style={{ width: steps * step }} onPointerDown={vel} data-tip="Anschlagstärke: Balken hoch oder runter ziehen">{notes.map((n, i) => n.s >= t.clip.len ? null : <i key={i} className={i === sel ? 'sel' : ''} style={{ left: n.s * 4 * step, height: `${n.v * 100}%`, background: COLORS[t.clip.color] }} />)}</div></div>
      </div>
    </div>
  );
}

/* ---------- Audio ---------- */
async function splitStems(t: Target) {
  const a = t.clip.audio!, meta = project().assets[a.asset];
  await busy('Wird in Einzelspuren zerlegt, das dauert etwa eine Minute …', async () => {
    const src = meta.builtin ? await (await fetch(builtinUrl(meta.builtin))).blob() : assetBlob(a.asset);
    if (!src) throw new Error('Die Audiodatei ist nicht geladen. Starte einmal die Wiedergabe und versuche es dann noch einmal.');
    const parts = await api.stems(src), names: Record<string, string> = { vocals: 'Gesang', drums: 'Drums', bass: 'Bass', other: 'Rest', guitar: 'Gitarre', piano: 'Klavier' };
    const got = await Promise.all(parts.map(async (x) => { const n = x.name.replace(/^.*\//, '').replace(/\.\w+$/, ''), k = Object.keys(names).find((q) => n.toLowerCase().includes(q)); return addAsset(x.blob, { name: `${meta.name} · ${k ? names[k] : n}`, source: meta.source, license: `${meta.license}, zerlegt mit ElevenLabs`, bpm: meta.bpm }); }));
    edit((p) => {
      for (const m of got) {
        p.assets[m.id] = m;
        const tr = newTrack('audio', { name: m.name.split(' · ').pop(), color: trackColor(p.tracks), vol: t.track.vol, role: t.track.role }), c = cloneClip(t.clip, { name: tr.name, color: tr.color, audio: { ...a, asset: m.id } });
        if (t.place) p.arr.push({ ...structuredClone(t.place), id: uid(), track: tr.id, clip: c }); else tr.slots[Math.max(0, t.track.slots.findIndex((q) => q?.id === t.clip.id))] = c;
        p.tracks.push(tr);
      }
      trackById(p, t.track.id)!.mute = true;
    });
    toast(`${got.length} Einzelspuren angelegt, das Original ist stumm.`);
  });
}
function setMode(c: Clip, mode: AudioRef['mode'], p: Project) {
  const a = c.audio!, dur = p.assets[a.asset]?.dur ?? 1;
  a.mode = mode;
  if (mode === 'off') { c.len = Math.max(0.05, ((dur - a.offset) * p.bpm) / 60); c.loop = false; } else c.len = Math.max(0.25, Math.round(((dur - a.offset) * a.bpm) / 60 * 4) / 4);
}
function Audio({ t }: { t: Target }) {
  const p = useStore((s) => s.project), box = useRef<HTMLDivElement>(null), W = useWidth(box), a = t.clip.audio!, meta = p.assets[a.asset], ready = !!getBuffer(a.asset), { s } = useStatus(); useStore((x) => x.ui.loaded);
  const set = (f: (x: AudioRef, c: Clip, p: Project) => void, k = '') => editClip((c, d) => f(c.audio!, c, d), k);
  const bpm = (v: number) => set((x, c, d) => { x.bpm = clamp(Math.round(v * 100) / 100, 40, 240); if (x.mode !== 'off') { const l = c.len; setMode(c, x.mode, d); const pl = d.arr.find((q) => q.clip.id === c.id); if (pl && Math.abs(pl.len - l) < 0.01) pl.len = c.len; } });
  return (
    <div className="ed">
      <div className="ed-tools"><Seg label="Tempo" value={a.mode} onChange={(m) => editClip((c, d) => { const l = c.len; setMode(c, m, d); const pl = d.arr.find((q) => q.clip.id === c.id); if (pl && (Math.abs(pl.len - l) < 0.01 || !c.loop)) pl.len = c.len; })} options={[['off', 'Originaltempo', 'Für Sprache und Effekte: spielt unverändert ab'], ['stretch', 'Ans Tempo anpassen', 'Für Loops und Musik: folgt dem Projekttempo, Tonhöhe bleibt'], ['repitch', 'Wie Schallplatte', 'Folgt dem Tempo, die Tonhöhe ändert sich mit']]} />
        {a.mode !== 'off' && <label className="lab" data-tip="Tempo der Originalaufnahme. Stimmt es nicht, läuft der Loop aus dem Takt">Original<Field type="number" label="Original-Tempo in BPM" width={62} value={String(a.bpm)} onCommit={(v) => { const n = parseFloat(v.replace(',', '.')); if (n) bpm(n); }} />BPM<Btn className="xs" tip="Halbes Tempo" onClick={() => bpm(a.bpm / 2)}>:2</Btn><Btn className="xs" tip="Doppeltes Tempo" onClick={() => bpm(a.bpm * 2)}>×2</Btn></label>}
        <span className="grow" />{s?.elevenlabs && <Btn icon="wand" tip="ElevenLabs trennt den Titel in Gesang, Drums, Bass, Gitarre, Klavier und Rest. Dafür wird die Datei hochgeladen" onClick={() => void splitStems(t)}>In Einzelspuren zerlegen (KI)</Btn>}</div>
      <div className="wave" ref={box} style={{ background: COLORS[t.clip.color] }}>{ready ? <Preview clip={{ ...t.clip, loop: false }} w={Math.max(100, W)} h={104} len={t.clip.len} bpm={p.bpm} ready={ready} /> : <p>Die Audiodatei wird beim nächsten Abspielen geladen.</p>}<Playhead t={t} step={W / t.clip.len / 4} /></div>
      <div className="knobs"><Knob label="Pegel" min={-30} max={12} def={0} step={0.5} bipolar value={a.gain} fmt={(v) => `${v.toFixed(1)} dB`} tip="Lautstärke nur dieses Clips" onChange={(v) => set((x) => { x.gain = v; }, 'gain')} /><Knob label="Tonhöhe" min={-12} max={12} def={0} step={1} bipolar value={a.semis} fmt={(v) => `${v > 0 ? '+' : ''}${v} HT`} tip="In Halbtönen, das Tempo bleibt gleich" onChange={(v) => set((x) => { x.semis = v; }, 'semis')} /><Knob label="Startpunkt" min={0} max={Math.max(0.01, (meta?.dur ?? 1) - 0.05)} def={0} step={0.01} value={a.offset} fmt={(v) => `${v.toFixed(2)} s`} tip="Überspringt den Anfang der Datei" onChange={(v) => set((x) => { x.offset = v; }, 'offset')} /><Knob label="Einblenden" min={0} max={5} def={0} step={0.05} value={a.fadeIn} fmt={(v) => `${v.toFixed(2)} s`} tip="Sanfter Anfang" onChange={(v) => set((x) => { x.fadeIn = v; }, 'fi')} /><Knob label="Ausblenden" min={0} max={5} def={0.01} step={0.05} value={a.fadeOut} fmt={(v) => `${v.toFixed(2)} s`} tip="Sanftes Ende" onChange={(v) => set((x) => { x.fadeOut = v; }, 'fo')} />
        <dl className="src"><dt>Datei</dt><dd>{meta?.name ?? 'fehlt'}</dd><dt>Lizenz</dt><dd>{meta?.url ? <a href={meta.url} target="_blank" rel="noreferrer">{meta.license}</a> : meta?.license}</dd></dl></div>
    </div>
  );
}

/* ---------- Clip-Seite ---------- */
const SWEEPS = { off: undefined, open: [0.15, 1], close: [1, 0.15] } as const, RAMPS = { off: undefined, in: [-24, 0], out: [0, -30] } as const;
function ClipPanel({ t }: { t: Target }) {
  const e = useEngine(), { clip, place } = t, armed = e.armedClip === clip.id, bars = [0.5, 1, 2, 4, 8, 16], mine = clip.len / 4;
  const pl = (f: (x: NonNullable<Target['place']>) => void) => edit((p) => { const x = p.arr.find((a) => a.id === place!.id); if (x) f(x); });
  return (
    <div className="panel">
      <aside>
        <Field label="Clip-Name" className="cn" value={clip.name} onCommit={(v) => v.trim() && editClip((c) => { c.name = v.trim().slice(0, 40); })} />
        <div className="sw" role="radiogroup" aria-label="Farbe">{COLORS.map((c, i) => <button key={c} type="button" role="radio" aria-checked={i === clip.color} aria-label={`Farbe ${i + 1}`} style={{ background: c }} onClick={() => editClip((x) => { x.color = i; })} />)}</div>
        {clip.notes && <div className="row"><label className="lab" data-tip="Länge des Musters. Im Arrangement wiederholt es sich, solange der Clip reicht">Muster<select value={mine} onChange={(ev) => editClip((c) => { c.len = +ev.target.value * 4; })}>{[...new Set([...bars, mine])].sort((a, b) => a - b).map((b) => <option key={b} value={b}>{b === 0.5 ? '½ Takt' : b === 1 ? '1 Takt' : `${String(b).replace('.', ',')} Takte`}</option>)}</select></label>{clip.len <= 32 && <Btn tip="Verdoppelt das Muster samt Inhalt, um die zweite Hälfte abzuwandeln" onClick={() => editClip((c) => { c.notes!.push(...c.notes!.filter((n) => n.s < c.len).map((n) => ({ ...n, s: n.s + c.len }))); c.len *= 2; })}>×2</Btn>}</div>}
        <div className="row"><Btn icon="loop" on={clip.loop} tip="Clip wiederholt sich, solange er im Arrangement reicht" onClick={() => editClip((c) => { c.loop = !c.loop; })}>Wiederholen</Btn>{clip.notes && <Btn icon="rec" className="rec" on={armed} tip="Einspielen: Starte die Wiedergabe und spiele mit der Computertastatur oder einem MIDI-Keyboard. Noten rasten automatisch ein" onClick={() => e.arm(armed ? null : clip.id)}>Einspielen</Btn>}</div>
        {place && <><label className="lab" data-tip="Filterfahrt über die ganze Cliplänge, typisch für Aufbau und Übergang">Filterfahrt<select value={!place.sweep ? 'off' : place.sweep[0] < place.sweep[1] ? 'open' : 'close'} onChange={(ev) => pl((x) => { const v = SWEEPS[ev.target.value as keyof typeof SWEEPS]; x.sweep = v ? [...v] : undefined; })}><option value="off">aus</option><option value="open">öffnet sich</option><option value="close">schließt sich</option></select></label>
          <label className="lab" data-tip="Lautstärke-Verlauf über die ganze Cliplänge">Verlauf<select value={!place.ramp ? 'off' : place.ramp[0] < place.ramp[1] ? 'in' : 'out'} onChange={(ev) => pl((x) => { const v = RAMPS[ev.target.value as keyof typeof RAMPS]; x.ramp = v ? [...v] : undefined; })}><option value="off">gleich laut</option><option value="in">wird lauter</option><option value="out">wird leiser</option></select></label></>}
      </aside>
      {clip.audio ? <Audio t={t} key={clip.id} /> : t.track.kind === 'drums' ? <Drums t={t} /> : <Roll t={t} />}
    </div>
  );
}

/* ---------- Klang-Seite ---------- */
const db = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
const FX: [keyof Fx, string, string, boolean][] = [['low', 'Bässe', 'Tiefe Töne anheben oder absenken', true], ['mid', 'Mitten', 'Der Bereich von Stimme und Melodie', true], ['high', 'Höhen', 'Glanz und Zischen', true], ['filter', 'Filter', 'Links dumpf, rechts dünn', true], ['drive', 'Zerre', 'Wärme bis Verzerrung', false], ['comp', 'Druck', 'Macht den Klang dichter und gleichmäßiger', false]];
function Device({ t }: { t: Track }) {
  const m = useStore((s) => s.project.master), assets = useStore((s) => s.project.assets), set = (f: (x: Track) => void, k = '') => edit((p) => { const x = trackById(p, t.id); if (x) f(x); }, k && k + t.id), ms = (f: (x: Project['master']) => void, k: string) => edit((p) => f(p.master), k);
  const list = t.kind === 'drums' ? DRUMKITS : SOUNDS, ids = Object.keys(list), hint = list[t.preset]?.hint, step = (d: number) => set((x) => { setPreset(x, ids[(ids.indexOf(x.preset) + d + ids.length) % ids.length]); });
  const pct = (v: number) => `${Math.round(v * 100)}`;
  return (
    <div className="panel dev">
      {t.kind !== 'audio' && <section><h3>{t.kind === 'drums' ? 'Drumkit' : t.sample ? 'Sampler' : 'Instrument'}</h3>
        <div className="row"><Btn className="xs" label="Vorheriger Klang" onClick={() => step(-1)}>‹</Btn><select aria-label="Klang" value={t.preset} onChange={(e) => set((x) => { setPreset(x, e.target.value); })}>{t.kind === 'drums' ? ids.map((k) => <option key={k} value={k}>{DRUMKITS[k].name}</option>) : SOUND_GROUPS.map(([label, l]) => { return <optgroup key={label} label={label}>{l.map((k) => <option key={k} value={k}>{SOUNDS[k].name}</option>)}</optgroup>; })}</select><Btn className="xs" label="Nächster Klang" onClick={() => step(1)}>›</Btn><Btn icon="play" tip="Klang anhören" onClick={() => { if (t.kind === 'drums') engine.blip(t, 36); else { const r = SOUNDS[t.preset]?.range; engine.blip(t, r ? Math.round((r[0] + r[1]) / 2) : 60); } }} /></div>
        <p className="note" onDragOver={(e) => e.preventDefault()} onDrop={async (e) => { const d = payload; if (t.kind !== 'synth' || d?.type !== 'asset') return; e.preventDefault(); e.stopPropagation(); setPayload(null); const a = await d.get(); if (a) void setSampler(t.id, a); }}>{t.sample ? <>Spielt „{assets[t.sample.asset]?.name}“ als Instrument. <button type="button" className="link" onClick={() => set((x) => { delete x.sample; })}>Zurück zum Instrument</button></> : <>{hint}.{t.kind === 'synth' && ' Ein Sample aus der Bibliothek hierher gezogen wird zum Instrument.'}</>}</p>
        {t.kind === 'synth' && !t.sample && SOUNDS[t.preset]?.machine && <div className="row"><Btn tip="Alle Regler und Kabel dieses Synthesizers" onClick={() => show('synth')}>Pult öffnen</Btn></div>}
        {t.kind === 'synth' && !t.sample && <div className="knobs">{MACROS.filter((k) => !SOUNDS[t.preset]?.sampled || ['cut', 'atk', 'rel'].includes(k.id)).map((k) => <Knob key={k.id} label={k.name} tip={k.hint} bipolar def={0.5} value={t.macros[k.id] ?? 0.5} fmt={(v) => (Math.abs(v - 0.5) < 0.005 ? '0' : `${v > 0.5 ? '+' : ''}${Math.round((v - 0.5) * 200)}`)} onChange={(v) => set((x) => { x.macros[k.id] = v; }, k.id)} />)}</div>}</section>}
      <section><h3>Effekte</h3><div className="knobs">{FX.map(([k, n, tip, bi]) => { const eq = k === 'low' || k === 'mid' || k === 'high'; return <Knob key={k} label={n} tip={tip} bipolar={bi} min={eq ? -12 : bi ? -1 : 0} max={eq ? 12 : 1} def={0} step={eq ? 0.5 : 0.01} value={t.fx[k]} fmt={eq ? db : pct} onChange={(v) => set((x) => { x.fx[k] = v; }, k)} />; })}
        <Knob label="Hall" tip="Raum um den Klang" value={t.rev} fmt={pct} onChange={(v) => set((x) => { x.rev = v; }, 'rev')} /><Knob label="Echo" tip="Wiederholungen im Takt" value={t.dly} fmt={pct} onChange={(v) => set((x) => { x.dly = v; }, 'dly')} />{t.role === 'music' && <Knob label="Pumpen" tip="Weicht bei jeder Kick kurz aus, das typische Atmen im House" value={t.pump} fmt={pct} onChange={(v) => set((x) => { x.pump = v; }, 'pump')} />}<Knob label="Seite" tip="Position zwischen links und rechts" bipolar min={-1} max={1} def={0} value={t.pan} fmt={(v) => (Math.abs(v) < 0.02 ? 'Mitte' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`)} onChange={(v) => set((x) => { x.pan = v; }, 'pan')} /></div>
        <div className="row"><span className="note">Diese Spur ist</span><Seg<Role> label="Aufgabe der Spur" value={t.role} onChange={(v) => set((x) => { x.role = v; })} options={[['music', 'Musik', 'Wird leiser, sobald jemand spricht'], ['voice', 'Sprache', 'Senkt die Musik automatisch ab, solange gesprochen wird'], ['sfx', 'Effekt', 'Bleibt immer gleich laut']]} /></div></section>
      <section><h3>Gesamtmischung</h3><label className="lab" data-tip={`Der gemeinsame Raum für alle Hall-Anteile. ${SPACES[m.space ?? 'saal'].hint}`}>Raum<select value={m.space ?? 'saal'} onChange={(e) => ms((x) => { x.space = e.target.value as SpaceId; }, 'space')}>{Object.entries(SPACES).map(([k, x]) => <option key={k} value={k}>{x.name}</option>)}</select></label><div className="knobs"><Knob label="Pegel" min={-24} max={6} def={0} step={0.5} bipolar value={m.vol} fmt={db} tip="Gesamtlautstärke beim Arbeiten. Der Export stellt die Lautheit selbst ein" onChange={(v) => ms((x) => { x.vol = v; }, 'mvol')} /><Knob label="Zusammenhalt" def={0.4} value={m.glue} fmt={pct} tip="Bus-Kompressor, verklebt alle Spuren" onChange={(v) => ms((x) => { x.glue = v; }, 'glue')} /><Knob label="Klangfarbe" min={-1} max={1} def={0} bipolar value={m.tone} fmt={(v) => (Math.abs(v) < 0.02 ? 'neutral' : v < 0 ? 'wärmer' : 'heller')} tip="Links wärmer, rechts heller" onChange={(v) => ms((x) => { x.tone = v; }, 'tone')} /><Knob label="Absenkung" min={-24} max={0} def={-9} step={1} value={m.duck} fmt={(v) => `${v} dB`} tip="So weit geht die Musik unter Sprache zurück" onChange={(v) => ms((x) => { x.duck = v; }, 'duck')} /></div></section>
    </div>
  );
}

export function Detail() {
  const p = useStore((s) => s.project), sel = useStore((s) => s.ui.sel), tab = useStore((s) => s.ui.detail), t = selected(p, sel), track = trackById(p, sel.track) ?? t?.track;
  return (
    <section className="detail" aria-label="Bearbeiten">
      <div className="tabs" role="tablist"><button type="button" role="tab" aria-selected={tab === 'clip'} onClick={() => ui({ detail: 'clip' })} data-tip="Noten, Schläge oder Audio des ausgewählten Clips">Clip</button><button type="button" role="tab" aria-selected={tab === 'device'} onClick={() => ui({ detail: 'device' })} data-tip="Instrument und Effekte der ausgewählten Spur">Klang & Effekte</button>{track && <span className="who" style={{ '--c': COLORS[track.color] } as React.CSSProperties}>{track.name}</span>}</div>
      {tab === 'clip' ? (t ? <ClipPanel t={t} /> : <p className="empty">Wähle einen Clip aus, um seine Noten, Schläge oder das Audio zu bearbeiten.</p>) : track ? <Device t={track} key={track.id} /> : <p className="empty">Wähle links eine Spur aus, um ihren Klang zu verändern.</p>}
    </section>
  );
}
