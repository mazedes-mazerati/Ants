import { type PointerEvent as RPE, memo, useEffect, useRef } from 'react';
import { COLORS, type Clip, MOVES, type Move, type MoveId, type Placement, type Project, type Track, clamp, contentEnd, dbToGain, endBeat, uid } from '../model';
import { PEAK_RATE, getBuffer, peaks } from '../audio/assets';
import { engine } from '../audio/engine';
import { addMarker, addTrack, createClip, dropFiles, duplicate, fitZoom, loadVideo, makeRoom, moveTrack, placeAudio, removeSelection, removeTrack, shifted, snapBeat, split, toSession } from '../actions';
import { cloneClip, setPreset } from '../model';
import { busy, edit, get, project, select, ui, useStore } from '../store';
import { onBeat } from '../tempofit';
import { thumbsOf } from '../video';
import { Btn, Field, drag, files, payload, setPayload, useEngine, useFrame } from './kit';
import { ViewSwitch } from './Top';

/** Kleines Bild vom Inhalt: Noten als Striche, Audio als Wellenform. */
export const Preview = memo(function Preview({ clip, w, h, len, bpm, shift = 0, ready }: { clip: Clip; w: number; h: number; len: number; bpm: number; shift?: number; ready: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!, W = Math.min(4000, Math.max(1, Math.round(w))), r = devicePixelRatio || 1, g = c.getContext('2d')!;
    c.width = W * r; c.height = h * r; g.scale(r, r); g.fillStyle = 'rgba(20,16,12,.62)';
    const px = W / len;
    if (clip.audio) {
      const a = clip.audio, pk = peaks(a.asset);
      if (!pk) return;
      const sp = 60 / bpm, src = a.mode === 'off' ? 2 ** (a.semis / 12) : bpm / a.bpm, k = dbToGain(a.gain);
      for (let x = 0; x < W; x++) { let b = x / px + shift; if (clip.loop) b %= clip.len; else if (b > clip.len) break; const i0 = (a.offset + b * sp * src) * PEAK_RATE, i1 = i0 + Math.max(1, (sp * src * PEAK_RATE) / px); let m = 0; for (let i = i0 | 0; i < i1 && i < pk.length; i++) m = Math.max(m, pk[i]); const y = Math.max(0.5, Math.min(1, m * k) * (h / 2 - 1)); g.fillRect(x, h / 2 - y, 1, y * 2); }
      return;
    }
    const n = clip.notes ?? [];
    if (!n.length) return;
    let lo = 127, hi = 0;
    for (const x of n) { lo = Math.min(lo, x.p); hi = Math.max(hi, x.p); }
    const span = Math.max(hi - lo + 1, 8), base = lo - (span - (hi - lo + 1)) / 2, nh = Math.max(1.5, Math.min(4, (h - 4) / span));
    for (let k = 0; k * clip.len - shift < len; k++) { for (const x of n) { const s = k * clip.len + x.s - shift; if (s < -0.01 || s >= len || x.s >= clip.len) continue; g.globalAlpha = 0.35 + x.v * 0.65; g.fillRect(s * px, h - 2 - ((x.p - base + 1) / span) * (h - 4), Math.max(1.2, Math.min(x.l, len - s) * px - 0.6), nh); } if (!clip.loop) break; }
  }, [clip, w, h, len, bpm, shift, ready]);
  return <canvas ref={ref} style={{ width: Math.min(4000, w), height: h }} />;
});

function clipDown(e: RPE, a: Placement, zoom: number) {
  if (e.button) return;
  e.stopPropagation();
  const el = e.currentTarget as HTMLElement, box = el.getBoundingClientRect(), x = e.clientX - box.left, zone = Math.min(9, box.width / 4), mode = x < zone ? 'l' : x > box.width - zone ? 'r' : 'move', p0 = project(), rows = p0.tracks.map((t) => t.id), kind = p0.tracks.find((t) => t.id === a.track)!.kind;
  select({ track: a.track, place: a.id }, 'clip');
  let id = a.id;
  const key = `drag${uid()}`;
  drag(e, (dx, dy, ev) => {
    const d = dx / zoom, free = ev.altKey && mode !== 'move' ? 0 : get().ui.snap;
    if (mode === 'move' && ev.altKey && id === a.id) { id = uid(); edit((p) => { p.arr.push({ ...structuredClone(a), id, clip: cloneClip(a.clip) }); }, key); select({ track: a.track, place: id }); }
    edit((p) => {
      const c = p.arr.find((q) => q.id === id);
      if (!c) return;
      if (mode === 'move') { c.start = snapBeat(a.start + d, free); const row = document.elementsFromPoint(ev.clientX, ev.clientY).find((q) => q instanceof HTMLElement && q.dataset.row) as HTMLElement | undefined, t = p.tracks.find((q) => q.id === row?.dataset.row); if (t && rows.includes(t.id) && t.kind === kind) c.track = t.id; }
      else if (mode === 'r') { const end = Math.max(a.start + 0.25, snapBeat(a.start + a.len + d, free)); c.len = a.clip.loop ? end - a.start : Math.min(end - a.start, Math.max(0.25, a.clip.audio ? a.clip.len - (a.shift ?? 0) : Infinity)); }
      else { let s = Math.min(a.start + a.len - 0.25, snapBeat(a.start + d, free)); if (!a.clip.loop) s = Math.max(s, a.start - (a.shift ?? 0)); c.start = s; c.len = a.start + a.len - s; c.shift = shifted(a, s - a.start); }
    }, key);
  }, (moved) => { if (moved) { edit((p) => makeRoom(p, id), key); select({ track: project().arr.find((q) => q.id === id)?.track ?? a.track, place: id }); } });
}

function Head({ t, i }: { t: Track; i: number }) {
  const sel = useStore((s) => s.ui.sel.track === t.id), bar = useRef<HTMLElement>(null), live = useEngine().live.has(t.id), hold = useRef(0);
  useFrame(() => { hold.current = Math.max(engine.playing ? engine.level(t.id) : 0, hold.current * 0.9); if (bar.current) bar.current.style.transform = `scaleX(${clamp(1 + Math.log10(hold.current + 1e-4) / 2.4, 0, 1)})`; });
  const set = (f: (x: Track) => void, k = '') => edit((p) => { const x = p.tracks.find((q) => q.id === t.id); if (x) f(x); }, k && k + t.id);
  return (
    <div className={`head ${sel ? 'sel' : ''} ${t.mute ? 'muted' : ''}`} style={{ '--c': COLORS[t.color] } as React.CSSProperties} onPointerDown={() => select({ track: t.id }, 'device')} data-tip="Spur anklicken zeigt unten Klang und Effekte. Umbenennen per Klick in den Namen">
      <div className="r1"><Field label="Spurname" value={t.name} onCommit={(v) => v.trim() && set((x) => { x.name = v.trim().slice(0, 40); })} />{live && <span className="dot" data-tip="Spielt gerade einen Session-Clip statt des Arrangements" />}
        {sel && <><Btn className="xs" tip="Spur nach oben" disabled={!i} onClick={() => moveTrack(t.id, -1)}>↑</Btn><Btn className="xs" tip="Spur nach unten" onClick={() => moveTrack(t.id, 1)}>↓</Btn><Btn icon="trash" className="xs" tip="Spur löschen" onClick={() => removeTrack(t.id)} /></>}
        <Btn className="xs ms" tip="Stumm" on={t.mute} onClick={() => set((x) => { x.mute = !x.mute; })}>M</Btn><Btn className="xs ms so" tip="Solo: nur diese Spur hören" on={t.solo} onClick={() => set((x) => { x.solo = !x.solo; })}>S</Btn></div>
      <div className="r2"><input type="range" aria-label={`Lautstärke ${t.name}`} min={-40} max={6} step={0.5} value={Math.max(-40, t.vol)} data-tip={`Lautstärke ${t.vol.toFixed(1).replace('.', ',').replace('-', '−')} dB. Doppelklick stellt auf −6 dB`} onChange={(e) => { const v = +e.target.value; set((x) => { x.vol = v <= -40 ? -70 : v; }, 'vol'); }} onDoubleClick={() => set((x) => { x.vol = -6; })} /><div className="lvl"><i ref={bar} /></div></div>
    </div>
  );
}

function Ruler({ p, zoom, beats }: { p: Project; zoom: number; beats: number }) {
  const bar = zoom * 4, every = bar < 14 ? 8 : bar < 26 ? 4 : bar < 48 ? 2 : 1, spb = 60 / p.bpm, secStep = [1, 2, 5, 10, 15, 30].find((s) => (s / spb) * zoom > 44) ?? 30;
  const down = (e: RPE) => { const box = e.currentTarget.getBoundingClientRect(), b0 = (e.clientX - box.left) / zoom; drag(e, (dx) => { const a = snapBeat(b0, 1), b = snapBeat(b0 + dx / zoom, 1); if (Math.abs(a - b) >= 1) edit((d) => { d.loop = { on: true, start: Math.min(a, b), end: Math.max(a, b) }; }, 'loop'); }, (m) => { if (!m) engine.seek(snapBeat(b0, 0.25)); }); };
  return (
    <div className="ruler" onPointerDown={down} data-tip="Klicken springt an die Stelle, Ziehen legt einen Loop-Bereich fest. Oben Takte, unten Sekunden">
      {p.loop.end > p.loop.start && <div className={`brace ${p.loop.on ? 'on' : ''}`} style={{ left: p.loop.start * zoom, width: (p.loop.end - p.loop.start) * zoom }} />}
      {Array.from({ length: Math.ceil(beats / 4 / every) }, (_, i) => <span key={i} className="bar" style={{ left: i * every * bar }}>{i * every + 1}</span>)}
      {Array.from({ length: Math.ceil((beats * spb) / secStep) }, (_, i) => <span key={`s${i}`} className="sec" style={{ left: (i * secStep * zoom) / spb }}>{i * secStep}s</span>)}
    </div>
  );
}

function Markers({ p, zoom }: { p: Project; zoom: number }) {
  const k = (zoom * p.bpm) / 60;
  return <div className="marks" data-tip="Marker: Ziehen verschiebt, Doppelklick löscht. Schnitte leuchten, wenn sie auf einem Beat liegen" onDoubleClick={(e) => { if (e.target === e.currentTarget) addMarker('cut', (e.clientX - e.currentTarget.getBoundingClientRect().left) / k); }}>
    {p.markers.map((m) => <button key={m.id} type="button" className={`mk ${m.kind} ${m.kind === 'cut' && onBeat(m.time, p.bpm) ? 'hit' : ''}`} style={{ left: m.time * k }} aria-label={`${m.label} bei ${m.time.toFixed(2)} Sekunden`} onDoubleClick={() => edit((d) => { d.markers = d.markers.filter((x) => x.id !== m.id); })}
      onPointerDown={(e) => { e.stopPropagation(); const t0 = m.time; drag(e, (dx) => edit((d) => { const x = d.markers.find((q) => q.id === m.id); if (x) x.time = Math.max(0, t0 + dx / k); }, `mk${m.id}`), (mv) => { if (!mv) engine.seek((m.time * p.bpm) / 60); }); }}>{m.kind === 'cut' ? '' : m.label}</button>)}
  </div>;
}

function VideoLane({ p, zoom }: { p: Project; zoom: number }) {
  useStore((s) => s.ui); // Vorschaubilder kommen nach und nach
  const v = p.video, k = (zoom * p.bpm) / 60;
  if (!v) return <button type="button" className="novid" onClick={async () => { const [f] = await files('video/*'); if (f) void loadVideo(f); }}>Werbeclip hierher ziehen oder klicken. Schnitte werden automatisch erkannt.</button>;
  const th = thumbsOf(v.asset) ?? [], w = v.dur * k, tw = Math.max(20, (46 * v.width) / v.height), n = Math.max(1, Math.ceil(w / tw));
  return <div className="film" style={{ width: w, left: -v.offset * k }}>{th.length > 0 && Array.from({ length: n }, (_, i) => <Thumb key={i} src={th[Math.min(th.length - 1, Math.floor(((i + 0.5) / n) * th.length))]} w={tw} />)}</div>;
}
const Thumb = ({ src, w }: { src: HTMLCanvasElement; w: number }) => { const r = useRef<HTMLCanvasElement>(null); useEffect(() => { const c = r.current!; c.width = src.width; c.height = src.height; c.getContext('2d')!.drawImage(src, 0, 0); }, [src]); return <canvas ref={r} style={{ width: w }} />; };

/** Griffe im Arrangement: ziehen verschiebt, rechter Rand ändert die Länge, Doppelklick löscht. */
function MoveLane({ p, zoom }: { p: Project; zoom: number }) {
  const set = (id: string, f: (m: Move) => void) => edit((d) => { const m = d.moves?.find((x) => x.id === id); if (m) f(m); }, `mv${id}`);
  return <div className="grid mvs" data-tip="Griffe: Bewegungen auf die ganze Musik. Links einen auswählen, dann liegt er an der Abspielstelle">{(p.moves ?? []).map((m) => <button key={m.id} type="button" className="mv" style={{ left: m.start * zoom, width: Math.max(7, m.len * zoom - 1) }} aria-label={`${MOVES[m.kind].name} bei Takt ${Math.floor(m.start / 4) + 1}`} data-tip={`${MOVES[m.kind].name}: ${MOVES[m.kind].hint}. Ziehen verschiebt, rechter Rand ändert die Länge, Doppelklick oder Entf löscht`}
    onKeyDown={(e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); edit((d) => { d.moves = d.moves?.filter((x) => x.id !== m.id); }); } }} onDoubleClick={() => edit((d) => { d.moves = d.moves?.filter((x) => x.id !== m.id); })}
    onPointerDown={(e) => { if (e.button) return; e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(), edge = e.clientX > r.right - Math.min(7, r.width / 3), { start, len } = m; drag(e, (dx, _y, ev) => { const q = (b: number) => (ev.altKey ? b : Math.round(b * 4) / 4); set(m.id, (x) => { if (edge) x.len = Math.max(0.25, q(len + dx / zoom)); else x.start = Math.max(0, q(start + dx / zoom)); }); }); }}>{m.len * zoom > 34 && MOVES[m.kind].name}</button>)}</div>;
}
const addMove = (kind: MoveId) => edit((p) => { const start = snapBeat(engine.songBeat()); (p.moves ??= []).push({ id: uid(), kind, start, len: kind === 'eighth' || kind === 'sixteenth' ? 1 : kind === 'echo' ? 1 : 4 }); });

export async function dropPayload(track: string | null, at: { beat: number } | { scene: number }) {
  const d = payload; setPayload(null);
  if (!d) return;
  const t = project().tracks.find((x) => x.id === track);
  if (d.type === 'patch') { if (t?.kind === 'synth') edit((p) => { const x = p.tracks.find((q) => q.id === t.id)!; setPreset(x, d.id); }); else addTrack('synth', { preset: d.id }); }
  else if (d.type === 'kit') { if (t?.kind === 'drums') edit((p) => { p.tracks.find((q) => q.id === t.id)!.preset = d.id; }); else addTrack('drums', { preset: d.id }); }
  else { const a = await busy('Sound wird geladen …', d.get); if (a) placeAudio(a, { track: t?.id, ...('beat' in at ? { beat: snapBeat(at.beat) } : { scene: at.scene }) }); }
}

export function Arrange() {
  const p = useStore((s) => s.project), zoom = useStore((s) => s.ui.zoom), sel = useStore((s) => s.ui.sel), snap = useStore((s) => s.ui.snap), follow = useStore((s) => s.ui.follow), e = useEngine(); useStore((s) => s.ui.busy); useStore((s) => s.ui.loaded);
  const scroll = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null), beats = Math.max(endBeat(p), contentEnd(p)) + 16, W = beats * zoom, spotEnd = endBeat(p), HEAD = innerWidth <= 640 ? 120 : 196, fitted = useRef(false);
  useEffect(() => { if (!fitted.current && scroll.current && p.tracks.length) { fitted.current = true; fitZoom(scroll.current.clientWidth - HEAD); } }, [p.tracks.length]);
  useFrame(() => { const x = engine.songBeat() * zoom, s = scroll.current; if (head.current) head.current.style.transform = `translateX(${x}px)`; if (s && follow && engine.playing) { const v = s.clientWidth - HEAD; if (x < s.scrollLeft || x > s.scrollLeft + v - 20) s.scrollLeft = Math.max(0, x - 40); } });
  const beatAt = (ev: { clientX: number }, el: HTMLElement) => (ev.clientX - el.getBoundingClientRect().left) / zoom;
  const over = (ev: React.DragEvent) => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; };
  return (
    <section className="arrange" aria-label="Arrangement">
      <div className="bar-tools">
        <ViewSwitch />
        <Btn icon="cut" tip="Clip an der Abspielposition teilen (Strg+E)" onClick={split} /><Btn icon="copy" tip="Verdoppeln (Strg+D). Alt gedrückt ziehen kopiert ebenfalls" disabled={!sel.place} onClick={duplicate} /><Btn icon="trash" tip="Clip löschen (Entf)" disabled={!sel.place} onClick={removeSelection} />
        {sel.place && <Btn tip="Kopiert den Clip in die Session, um live damit zu spielen" onClick={toSession}>In die Session</Btn>}
        {e.live.size > 0 && <Btn className="warn" tip="Session-Clips laufen gerade statt des Arrangements. Hier geht es zurück" onClick={() => e.backToArrangement()}>Zurück zum Arrangement</Btn>}
        <span className="grow" />
        <Btn tip="Setzt eine Logo-Marke an die aktuelle Stelle. Der Spot-Assistent legt den Schlussakzent genau darauf" onClick={() => addMarker('logo')}>Logo hier</Btn><Btn tip="Markiert einen Schnitt an der aktuellen Stelle" onClick={() => addMarker('cut')}>Schnitt hier</Btn>
        <label className="lab" data-tip="Raster: An diesen Schritten rasten Clips ein">Raster<select value={snap} onChange={(ev) => ui({ snap: +ev.target.value })}><option value={4}>Takt</option><option value={1}>Schlag</option><option value={0.25}>1/16</option><option value={0}>frei</option></select></label>
        <Btn tip="Ansicht folgt der Wiedergabe" on={follow} onClick={() => ui({ follow: !follow })}>Folgen</Btn>
        <Btn tip="Verkleinern" onClick={() => ui({ zoom: clamp(zoom / 1.3, 2, 160) })}>−</Btn><Btn tip="Vergrößern" onClick={() => ui({ zoom: clamp(zoom * 1.3, 2, 160) })}>+</Btn><Btn tip="Ganzen Spot zeigen" onClick={() => fitZoom(scroll.current!.clientWidth - HEAD)}>Alles</Btn>
      </div>
      <div className="lanes" ref={scroll} onWheel={(ev) => { if (ev.ctrlKey || ev.metaKey) ui({ zoom: clamp(zoom * (ev.deltaY < 0 ? 1.12 : 0.89), 2, 160) }); }}>
        <div className="canvas" style={{ width: HEAD + W, '--beat': `${zoom}px`, '--bar': `${zoom * 4}px` } as React.CSSProperties}>
          <div className="lane rul"><div className="head h0" /><div className="track" style={{ width: W }}><Ruler p={p} zoom={zoom} beats={beats} /></div></div>
          <div className="lane mar"><div className="head h0">Marker</div><div className="track" style={{ width: W }}><Markers p={p} zoom={zoom} /></div></div>
          <div className="lane vid"><div className="head h0">Bild</div><div className="track" style={{ width: W }}><VideoLane p={p} zoom={zoom} /></div></div>
          <div className="lane mvl"><div className="head h0"><select aria-label="Griff an der Abspielstelle einfügen" value="" onChange={(ev) => addMove(ev.target.value as MoveId)} data-tip="Legt einen Griff an die Abspielstelle, z. B. „Bass raus“ einen Takt vor dem Höhepunkt. Live geht es mit den Tasten 1 bis 8"><option value="" disabled>Griff einfügen</option>{Object.entries(MOVES).map(([k, m]) => <option key={k} value={k}>{m.name}</option>)}</select></div><div className="track" style={{ width: W }}><MoveLane p={p} zoom={zoom} /></div></div>
          {p.tracks.map((t, i) => (
            <div key={t.id} className="lane" onDragOver={over} onDrop={(ev) => { const el = ev.currentTarget.querySelector('.track') as HTMLElement; if (ev.dataTransfer.files.length) { ev.preventDefault(); ev.stopPropagation(); void dropFiles([...ev.dataTransfer.files], { track: t.id, beat: snapBeat(Math.max(0, beatAt(ev, el))) }); } else if (payload) { ev.preventDefault(); void dropPayload(t.id, { beat: Math.max(0, beatAt(ev, el)) }); } }}>
              <Head t={t} i={i} />
              <div className={`track grid ${sel.track === t.id ? 'sel' : ''}`} data-row={t.id} style={{ width: W }} data-tip={t.kind === 'audio' ? 'Audiospur: Dateien hierher ziehen' : 'Doppelklick auf eine freie Stelle legt einen neuen Clip an'} onPointerDown={() => select({ track: t.id })} onDoubleClick={(ev) => { if (ev.target === ev.currentTarget) createClip(t.id, { beat: beatAt(ev, ev.currentTarget) }); }}>
                {p.arr.filter((a) => a.track === t.id).map((a) => (
                  <div key={a.id} role="button" tabIndex={0} aria-label={`Clip ${a.clip.name}`} className={`clip ${sel.place === a.id ? 'sel' : ''} ${t.mute ? 'muted' : ''}`} style={{ left: a.start * zoom, width: Math.max(3, a.len * zoom - 1), background: COLORS[a.clip.color] }} onPointerDown={(ev) => clipDown(ev, a, zoom)} onKeyDown={(ev) => { if (ev.key === 'Enter') select({ track: t.id, place: a.id }, 'clip'); }}
                    data-tip="Clip: Mitte ziehen verschiebt, Ränder ziehen ändern die Länge, Alt+Ziehen kopiert. Unten bearbeitest du den Inhalt">
                    <b>{a.clip.name}</b><Preview clip={a.clip} w={a.len * zoom} h={31} len={a.len} bpm={p.bpm} shift={a.shift} ready={!a.clip.audio || !!getBuffer(a.clip.audio.asset)} />
                    {(a.sweep || a.ramp) && <svg className="fade" viewBox="0 0 100 100" preserveAspectRatio="none">{a.ramp && <line x1="0" x2="100" y1={clamp(-a.ramp[0] * 5, 4, 96)} y2={clamp(-a.ramp[1] * 5, 4, 96)} />}{a.sweep && <line className="sw" x1="0" x2="100" y1={96 - a.sweep[0] * 92} y2={96 - a.sweep[1] * 92} />}</svg>}
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div className="lane add" onDragOver={over} onDrop={(ev) => { if (payload) { ev.preventDefault(); void dropPayload(null, { beat: Math.max(0, beatAt(ev, ev.currentTarget.querySelector('.track') as HTMLElement)) }); } }}><div className="head h0"><Btn icon="plus" tip="Neue Drum-Spur" onClick={() => addTrack('drums')}>Drums</Btn><Btn icon="plus" tip="Neue Instrumenten-Spur" onClick={() => addTrack('synth')}>Synth</Btn><Btn icon="plus" tip="Neue Audiospur" onClick={() => addTrack('audio')}>Audio</Btn></div><div className="track" style={{ width: W }}><span className="ghost">Sounds oder Dateien hierher ziehen</span></div></div>
          <div className="over" style={{ left: HEAD, width: W }}>
            {p.markers.filter((m) => m.kind !== 'cue').map((m) => <i key={m.id} className={`${m.kind} ${onBeat(m.time, p.bpm) ? 'hit' : ''}`} style={{ left: ((m.time * p.bpm) / 60) * zoom }} />)}
            <div className="past" style={{ left: spotEnd * zoom }}><span>Spot-Ende</span></div><div className="play" ref={head} />
          </div>
        </div>
      </div>
    </section>
  );
}
