import { useEffect, useRef, useState } from 'react';
import { LENGTHS, lengthName, NOTES, SCALES, type ScaleId, TARGETS, clamp, fmtTime, newProject } from '../model';
import { engine } from '../audio/engine';
import { loadAll } from '../audio/assets';
import { save, fileBase } from '../audio/render';
import { reroll, setBpm, show, togglePlay } from '../actions';
import { setKey } from '../groove';
import { type Piece, openPiece, pieces } from '../pieces';
import { busy, edit, openProjectFile, project, projectFile, redo, replaceProject, toast, ui, undo, useStore } from '../store';
import { Btn, Field, Icon, Seg, files, useEngine, useFrame } from './kit';

export function ViewSwitch() { const v = useStore((s) => s.ui.view); return <Seg label="Ansicht" value={v} onChange={show} options={[['arrange', 'Arrangement', 'Der fertige Track auf der Zeitachse (Tab)'], ['session', 'Session', 'Clips frei starten und ausprobieren (Tab)'], ['groove', 'Groove', 'Muster bauen, Klang formen und live spielen wie an einem Gerät (Tab)'], ['synth', 'Synths', 'Zwei analoge Pulte mit allen Reglern und Kabeln (Tab)']]} />; }

export async function openProject() { const [f] = await files('.spotwerk,application/json'); if (f) await busy('Projekt wird geöffnet …', async () => { const p = await openProjectFile(f); engine.stop(); replaceProject(p); const miss = await loadAll(p); if (miss.length) toast(`Nicht gefunden: ${miss.join(', ')}`, 'error'); }); }
export const saveProject = () => busy('Projekt wird gesichert …', async () => save(await projectFile(project()), `${fileBase(project())}.spotwerk`));

function Meter() {
  const bar = useRef<HTMLElement>(null), txt = useRef<HTMLElement>(null), t = TARGETS[useStore((s) => s.project.master.target)], last = useRef(0);
  useFrame(() => { const l = engine.playing ? engine.momentary() : -Infinity, now = performance.now(); if (bar.current) bar.current.style.transform = `scaleX(${clamp((l + 45) / 45, 0, 1)})`; if (txt.current && now - last.current > 120) { last.current = now; txt.current.textContent = Number.isFinite(l) && l > -70 ? l.toFixed(1).replace('.', ',').replace('-', '−') : '–'; } });
  return <div className="lufs" data-tip={`Lautheit in LUFS: So laut empfinden Menschen den Mix. Ziel für ${t.name}: ${t.lufs} LUFS. Beim Export wird das automatisch exakt eingestellt.`}><div><i ref={bar} /><s style={{ left: `${((t.lufs + 45) / 45) * 100}%` }} /></div><b ref={txt}>–</b><span>LUFS</span></div>;
}
function Clock() {
  const a = useRef<HTMLElement>(null), b = useRef<HTMLElement>(null);
  useFrame(() => { const s = engine.songBeat(), p = project(); if (a.current) a.current.textContent = `${Math.floor(s / 4) + 1}.${Math.floor(s % 4) + 1}`; if (b.current) b.current.textContent = fmtTime((s * 60) / p.bpm); });
  return <div className="clock" data-tip="Position: links Takt und Schlag, rechts Zeit im Spot"><b ref={a}>1.1</b><span ref={b}>0:00,00</span></div>;
}

export function Top() {
  const p = useStore((s) => s.project), cu = useStore((s) => s.canUndo), cr = useStore((s) => s.canRedo), show = useStore((s) => s.ui.showBrowser), view = useStore((s) => s.ui.view), e = useEngine(), [menu, setMenu] = useState(false), [ready, setReady] = useState<Piece[]>([]), taps = useRef<number[]>([]);
  useEffect(() => { void pieces().then(setReady); }, []);
  const tap = () => { const n = performance.now(); taps.current = [...taps.current.filter((t) => n - t < 2500), n].slice(-6); const k = taps.current; if (k.length > 2) edit((d) => setBpm(d, Math.round((60000 * (k.length - 1)) / (k[k.length - 1] - k[0]))), 'bpm'); };
  const item = (t: string, f: () => void) => <button type="button" onClick={() => { setMenu(false); f(); }}>{t}</button>;
  return (
    <header className="top">
      <Btn icon="side" tip="Bibliothek ein- oder ausblenden" on={show && view !== 'synth'} disabled={view === 'synth'} onClick={() => ui({ showBrowser: !show })} />
      <div className="menu"><button type="button" className="brand" aria-expanded={menu} data-tip="Projekt: neu, öffnen, sichern, Einstellungen" onClick={() => setMenu(!menu)}><svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><path d="M7 20v-8M13 25V7M19 21V11M25 18v-4" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" /></svg>Spotwerk</button>
        {menu && <><div className="veil" onClick={() => setMenu(false)} /><div className="pop">{item('Neues leeres Projekt', () => { engine.stop(); engine.live.clear(); replaceProject(newProject({ length: p.length }), true); })}{item('Projekt öffnen …', openProject)}{item('Projekt sichern …', saveProject)}{ready.length > 0 && <hr />}{ready.map((x) => <button key={x.id} type="button" onClick={() => { setMenu(false); void openPiece(x); }}>„{x.name}“ öffnen</button>)}<hr />{item('Schlüssel & Einstellungen', () => ui({ dialog: 'settings' }))}{item('Hilfe & Gratis-Sounds', () => ui({ dialog: 'help' }))}</div></>}</div>
      <Field className="pname" label="Projektname" value={p.name} onCommit={(v) => v.trim() && edit((d) => { d.name = v.trim().slice(0, 80); })} />
      <div className="grp transport">
        <Btn icon="start" tip="An den Anfang (Pos1)" onClick={() => e.seek(0)} />
        <Btn icon={e.playing ? 'pause' : 'play'} className="play" tip="Abspielen und anhalten (Leertaste)" on={e.playing} onClick={togglePlay} />
        <Btn icon="stop" tip="Stoppen und zurück zum Anfang" onClick={() => e.stop()} />
        <Btn icon="rec" className="rec" tip="Aufnahme: Starte in der Session Clips, sie landen fertig angeordnet im Arrangement" on={e.recording} onClick={() => e.setRecording(!e.recording)} />
        <Btn icon="loop" tip="Bereich wiederholen (L). Den Bereich ziehst du oben im Lineal auf" on={p.loop.on} onClick={() => edit((d) => { d.loop.on = !d.loop.on; })} />
        <Btn icon="click" tip="Metronom" on={e.metronome} onClick={() => e.setMetronome(!e.metronome)} />
      </div>
      <Clock />
      <label className="lab" data-tip="Tempo in Schlägen pro Minute. Mehrfach auf „Tap“ klicken übernimmt dein Tempo">Tempo<Field type="number" label="Tempo in BPM" width={58} value={String(p.bpm)} onCommit={(v) => { const n = parseFloat(v.replace(',', '.')); if (n) edit((d) => setBpm(d, clamp(Math.round(n * 100) / 100, 40, 220))); }} /><button type="button" className="mini" onClick={tap}>Tap</button></label>
      <label className="lab" data-tip="Tonart: Melodien, Akkorde und Bass wandern beim Wechsel mit"><span className="lt">Tonart</span><select aria-label="Grundton" value={p.root} onChange={(ev) => edit((d) => setKey(d, +ev.target.value, d.scale))}>{NOTES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select><select aria-label="Tonleiter" className="scale" value={p.scale} onChange={(ev) => edit((d) => setKey(d, d.root, ev.target.value as ScaleId))}>{Object.entries(SCALES).map(([k, s]) => <option key={k} value={k}>{s.name}</option>)}</select></label>
      <label className="lab" data-tip="Spotlänge: Der Export wird bildgenau so lang"><span className="lt">Länge</span><select aria-label="Spotlänge" value={p.length} onChange={(ev) => edit((d) => { d.length = +ev.target.value; })}>{[...new Set([...LENGTHS, p.length])].sort((a, b) => a - b).map((l) => <option key={l} value={l}>{lengthName(l)}</option>)}</select></label>
      <Meter />
      <div className="grp"><Btn icon="undo" tip="Rückgängig (Strg+Z)" disabled={!cu} onClick={undo} /><Btn icon="redo" tip="Wiederholen (Strg+Umschalt+Z)" disabled={!cr} onClick={redo} /></div>
      <div className="grp end">
        <Btn icon="dice" tip="Neue Variante im gleichen Stil. Sprache und Effekte bleiben liegen" onClick={reroll} />
        <Btn icon="wand" className="soft" tip="Stil und Länge wählen, fertig ist ein kompletter, bearbeitbarer Spot" onClick={() => ui({ dialog: 'wizard' })}>Spot-Assistent</Btn>
        <button type="button" className="btn cta" data-tip="WAV, fertiges Video oder Einzelspuren in Sendequalität" onClick={() => ui({ dialog: 'export' })}><Icon n="export" /><span>Export</span></button>
      </div>
    </header>
  );
}
