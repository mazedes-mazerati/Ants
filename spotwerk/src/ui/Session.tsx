import { type PointerEvent as RPE, useRef } from 'react';
import { COLORS, SCENES, type Track, clamp, cloneClip } from '../model';
import { engine } from '../audio/engine';
import { addTrack, createClip, dropFiles, duplicate, removeSelection, toArrangement } from '../actions';
import { edit, project, select, useStore } from '../store';
import { dropPayload } from './Arrange';
import { Btn, Field, Icon, Knob, drag, payload, useEngine, useFrame } from './kit';
import { ViewSwitch } from './Top';

/** Fortschritt des laufenden Clips als Balken im Hintergrund. */
function Progress({ t, scene }: { t: Track; scene: number }) {
  const r = useRef<HTMLElement>(null), clip = t.slots[scene]!;
  useFrame(() => { const b = engine.clipBeat(t.id, clip); if (r.current) r.current.style.transform = `scaleX(${b === null ? 0 : b / clip.len})`; });
  return <i className="prog" ref={r} />;
}

function Slot({ t, i, now, queued }: { t: Track; i: number; now: boolean; queued: boolean }) {
  const c = t.slots[i], sel = useStore((s) => s.ui.sel.slot?.track === t.id && s.ui.sel.slot.scene === i);
  const move = (e: RPE) => {
    if (e.button) return;
    select({ track: t.id, slot: { track: t.id, scene: i } }, 'clip');
    drag(e, (dx, dy) => { (e.target as HTMLElement).closest<HTMLElement>('.slot')!.style.translate = `${dx}px ${dy}px`; }, (moved, ev) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('.slot'); if (el) el.style.translate = '';
      const to = moved && document.elementsFromPoint(ev.clientX, ev.clientY).find((q) => q !== el && q instanceof HTMLElement && q.dataset.slot) as HTMLElement | undefined;
      if (!to) return;
      const [tr, sc] = to.dataset.slot!.split(':'), kind = project().tracks.find((x) => x.id === tr)?.kind;
      if (kind !== t.kind) return;
      edit((p) => { const a = p.tracks.find((x) => x.id === t.id)!, b = p.tracks.find((x) => x.id === tr)!; b.slots[+sc] = ev.altKey ? cloneClip(c!) : c; if (!ev.altKey) a.slots[i] = null; });
      select({ track: tr, slot: { track: tr, scene: +sc } }, 'clip');
    });
  };
  const drop = { onDragOver: (ev: React.DragEvent) => ev.preventDefault(), onDrop: (ev: React.DragEvent) => { ev.preventDefault(); ev.stopPropagation(); if (ev.dataTransfer.files.length) void dropFiles([...ev.dataTransfer.files], { track: t.id, scene: i }); else void dropPayload(t.id, { scene: i }); } };
  if (!c) return <div className="slot free" data-slot={`${t.id}:${i}`} {...drop} onDoubleClick={() => createClip(t.id, { scene: i })} data-tip={t.kind === 'audio' ? 'Leerer Platz: Audiodatei hierher ziehen' : 'Leerer Platz: Doppelklick legt einen neuen Clip an'}>{t.kind !== 'audio' && <Btn icon="plus" className="xs" label={`Neuer Clip in ${t.name}, Zeile ${i + 1}`} onClick={() => createClip(t.id, { scene: i })} />}</div>;
  return (
    <div className={`slot ${sel ? 'sel' : ''} ${now ? 'now' : ''} ${queued ? 'queued' : ''}`} data-slot={`${t.id}:${i}`} style={{ background: COLORS[c.color] }} {...drop}>
      {now && <Progress t={t} scene={i} />}
      <button type="button" className="go" aria-label={`${c.name} starten`} data-tip="Startet den Clip auf dem nächsten Taktanfang" onClick={() => { select({ track: t.id, slot: { track: t.id, scene: i } }, 'clip'); engine.launch(t.id, i); }}><Icon n="play" size={14} /></button>
      <button type="button" className="nm" onPointerDown={move} onClick={() => select({ track: t.id, slot: { track: t.id, scene: i } }, 'clip')} data-tip="Anklicken zum Bearbeiten, ziehen zum Verschieben, Alt+Ziehen kopiert">{c.name}</button>
    </div>
  );
}

function Mixer({ t }: { t: Track }) {
  const bar = useRef<HTMLElement>(null), hold = useRef(0), set = (f: (x: Track) => void, k = '') => edit((p) => { const x = p.tracks.find((q) => q.id === t.id); if (x) f(x); }, k && k + t.id);
  useFrame(() => { hold.current = Math.max(engine.playing ? engine.level(t.id) : 0, hold.current * 0.9); if (bar.current) bar.current.style.transform = `scaleX(${clamp(1 + Math.log10(hold.current + 1e-4) / 2.4, 0, 1)})`; });
  return (
    <div className="strip">
      <div className="kn"><Knob label="Hall" size={30} value={t.rev} onChange={(v) => set((x) => { x.rev = v; }, 'rev')} tip="Raum um den Klang" /><Knob label="Echo" size={30} value={t.dly} onChange={(v) => set((x) => { x.dly = v; }, 'dly')} tip="Wiederholungen im Takt" /><Knob label="Seite" size={30} bipolar min={-1} max={1} def={0} value={t.pan} fmt={(v) => (Math.abs(v) < 0.02 ? 'Mitte' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`)} onChange={(v) => set((x) => { x.pan = v; }, 'pan')} tip="Position zwischen links und rechts" /></div>
      <input type="range" aria-label={`Lautstärke ${t.name}`} min={-40} max={6} step={0.5} value={Math.max(-40, t.vol)} data-tip="Lautstärke der Spur. Doppelklick stellt auf −6 dB" onChange={(e) => { const v = +e.target.value; set((x) => { x.vol = v <= -40 ? -70 : v; }, 'vol'); }} onDoubleClick={() => set((x) => { x.vol = -6; })} /><div className="lvl"><i ref={bar} /></div>
      <div className="db"><b>{t.vol <= -40 ? '−∞' : `${t.vol.toFixed(1).replace('-', '−').replace('.', ',')} dB`}</b><Btn className="xs ms" tip="Stumm" on={t.mute} onClick={() => set((x) => { x.mute = !x.mute; })}>M</Btn><Btn className="xs ms so" tip="Solo: nur diese Spur hören" on={t.solo} onClick={() => set((x) => { x.solo = !x.solo; })}>S</Btn></div>
    </div>
  );
}

export function Session() {
  const p = useStore((s) => s.project), sel = useStore((s) => s.ui.sel), e = useEngine();
  return (
    <section className="session" aria-label="Session">
      <div className="bar-tools">
        <ViewSwitch />
        <Btn icon="copy" tip="Clip eine Zeile tiefer verdoppeln (Strg+D)" disabled={!sel.slot} onClick={duplicate} /><Btn icon="trash" tip="Clip löschen (Entf)" disabled={!sel.slot} onClick={removeSelection} />
        {sel.slot && <Btn tip="Legt den Clip an der Abspielposition ins Arrangement" onClick={toArrangement}>Ins Arrangement</Btn>}
        <span className="grow" /><p className="note">Starte Clips frei durcheinander. Mit Aufnahme entsteht daraus ein Arrangement.</p>
      </div>
      <div className="grid-wrap">
        <div className="cols" onDragOver={(ev) => ev.preventDefault()} onDrop={(ev) => { if (!ev.dataTransfer.files.length && payload) { ev.preventDefault(); void dropPayload(null, { scene: 0 }); } }}>
          {p.tracks.map((t) => { const l = e.live.get(t.id), q = e.queued.get(t.id); return (
            <div key={t.id} className={`col ${sel.track === t.id ? 'sel' : ''} ${t.mute ? 'muted' : ''}`}>
              <div className="ch" style={{ '--c': COLORS[t.color] } as React.CSSProperties} onPointerDown={() => select({ track: t.id }, 'device')}><Field label="Spurname" value={t.name} onCommit={(v) => v.trim() && edit((d) => { const x = d.tracks.find((y) => y.id === t.id); if (x) x.name = v.trim().slice(0, 40); })} /></div>
              {Array.from({ length: SCENES }, (_, i) => <Slot key={i} t={t} i={i} now={e.playing && l?.scene === i} queued={q?.scene === i} />)}
              <div className={`slot stop ${q?.scene === null ? 'queued' : ''}`}><button type="button" aria-label={`${t.name} stoppen`} data-tip="Stoppt den Clip dieser Spur am Taktende" disabled={!l} onClick={() => e.launch(t.id, null)}><Icon n="stop" size={12} /></button></div>
              <Mixer t={t} />
            </div>
          ); })}
          <div className="col scenes">
            <div className="ch"><b>Szenen</b></div>
            {p.scenes.map((s, i) => <div key={i} className="slot scene"><button type="button" className="go" aria-label={`Szene ${s} starten`} data-tip="Startet alle Clips dieser Zeile gemeinsam" disabled={!p.tracks.some((t) => t.slots[i])} onClick={() => e.launchScene(i)}><Icon n="play" size={14} /></button><Field label={`Name von Szene ${i + 1}`} value={s} onCommit={(v) => v.trim() && edit((d) => { d.scenes[i] = v.trim().slice(0, 30); })} /></div>)}
            <div className="slot stop"><button type="button" aria-label="Alle Clips stoppen" data-tip="Stoppt alle Session-Clips am Taktende" disabled={!e.live.size} onClick={() => p.tracks.forEach((t) => e.launch(t.id, null))}><Icon n="stop" size={12} /></button></div>
            <div className="strip"><Btn className={e.live.size ? 'warn' : ''} disabled={!e.live.size} tip="Alle Spuren folgen wieder dem Arrangement" onClick={() => e.backToArrangement()}>Zurück zum Arrangement</Btn>
              <div className="addt"><Btn icon="plus" onClick={() => addTrack('drums')}>Drums</Btn><Btn icon="plus" onClick={() => addTrack('synth')}>Synth</Btn><Btn icon="plus" onClick={() => addTrack('audio')}>Audio</Btn></div></div>
          </div>
        </div>
      </div>
    </section>
  );
}
