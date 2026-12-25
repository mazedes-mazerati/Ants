import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { LENGTHS, type Project, lengthName, TARGETS, type TargetId, fmtTime } from '../model';
import { type Mix, fileBase, master, rights, rightsWarnings, save, stems, videoWithMusic, wavBlob } from '../audio/render';
import { STYLES } from '../generator';
import { api } from '../api';
import { buildSpot, cutTimes, newSeed } from '../actions';
import { busy, edit, toast, ui, useStore } from '../store';
import { Btn, Dialog, Seg } from './kit';
import { connectMidi, midiName } from './keys';
import { refreshStatus, useStatus } from './status';

/* ---------- Spot-Assistent ---------- */
export function Wizard() {
  const p = useStore((s) => s.project), cuts = cutTimes(p).length, [style, setStyle] = useState(p.style || 'signature'), [len, setLen] = useState(p.length), [energy, setEnergy] = useState<'calm' | 'mid' | 'high'>('mid'), [use, setUse] = useState(cuts > 0);
  const s = STYLES.find((x) => x.id === style);
  return (
    <Dialog title="Welchen Spot brauchst du?" wide>
      <div className="styles" role="radiogroup" aria-label="Stil">{STYLES.map((x) => <button key={x.id} type="button" role="radio" aria-checked={x.id === style} onClick={() => setStyle(x.id)}><b>{x.name}</b><span>{x.hint}</span><small>{x.good}</small></button>)}<button type="button" role="radio" aria-checked={style === '?'} onClick={() => setStyle('?')}><b>Überrasch mich</b><span>Zufälliger Stil</span><small>Wenn noch nichts feststeht</small></button></div>
      <div className="opts">
        <div><h3>Länge</h3><div className="seg wrap" role="radiogroup" aria-label="Länge">{[...new Set([...LENGTHS, p.length])].sort((a, b) => a - b).map((l) => <button key={l} type="button" role="radio" aria-checked={l === len} onClick={() => setLen(l)}>{lengthName(l)}</button>)}</div>{len >= 120 && !s?.house && <p className="note">So lange Titel baut Spotwerk am besten mit den House-Stilen: mit Intro, Drop, Break und Outro.</p>}</div>
        <div><h3>Energie</h3><Seg label="Energie" value={energy} onChange={setEnergy} options={[['calm', 'Zurückhaltend'], ['mid', 'Ausgewogen'], ['high', 'Volle Kraft']]} /></div>
      </div>
      {cuts > 0 && <label className="chk"><input type="checkbox" checked={use} onChange={(e) => setUse(e.target.checked)} />Tempo und Aufbau an die {cuts} Schnitte im Video anpassen</label>}
      <footer><p className="note">Du bekommst alle Spuren mit Noten und Schlägen, nichts davon ist fest. Sprache, Effekte und Video bleiben liegen.</p><Btn icon="wand" className="cta big" onClick={() => buildSpot({ style: s?.id ?? STYLES[newSeed() % STYLES.length].id, length: len, seed: newSeed(), energy: { calm: 0.35, mid: 0.65, high: 0.95 }[energy] }, use)}>{s ? `${s.name} bauen` : 'Spot bauen'}</Btn></footer>
    </Dialog>
  );
}

/* ---------- Export ---------- */
const n1 = (x: number) => (Number.isFinite(x) && x > -100 ? x.toFixed(1).replace('.', ',').replace('-', '−') : '–');
export function Export() {
  const p = useStore((s) => s.project), t = p.master.target, [mix, setMix] = useState<{ p: Project; t: TargetId; m: Mix } | null>(null), T = TARGETS[t], warn = rightsWarnings(p, t), base = `${fileBase(p)}_${String(Math.round(p.length * 100) / 100).replace('.', '-')}s`, cur = mix && mix.p.arr === p.arr && mix.p.tracks === p.tracks && mix.p.length === p.length && mix.t === t ? mix.m : null;
  const get = async () => { if (cur) return cur; ui({ busy: 'Spot wird gerechnet und auf Lautheit gebracht …' }); const m = await master(p, p.length, t); setMix({ p, t, m }); return m; };
  const run = (label: string, f: () => Promise<void>) => void busy(label, f);
  const empty = !p.arr.length;
  const Out = ({ title, text, btn, on, off, main }: { title: string; text: ReactNode; btn: string; on: () => void; off?: boolean; main?: boolean }) => <li><div><b>{title}</b><span>{text}</span></div><Btn icon="export" className={main ? 'cta' : ''} disabled={empty || off} onClick={on}>{btn}</Btn></li>;
  return (
    <Dialog title="Spot exportieren">
      <h3>Wofür ist der Spot?</h3>
      <div className="targets" role="radiogroup" aria-label="Ziel">{(Object.keys(TARGETS) as TargetId[]).map((k) => <button key={k} type="button" role="radio" aria-checked={k === t} onClick={() => edit((d) => { d.master.target = k; }, 'target')}><b>{TARGETS[k].name}</b><span>{n1(TARGETS[k].lufs)} LUFS, Spitze max. {n1(TARGETS[k].peak)} dBTP</span></button>)}</div>
      {warn.map((w) => <p key={w} className="warnbox">{w}</p>)}
      <ul className="outs">
        <Out title="Fertiges Video" btn="Video" main={!!p.video} off={!p.video} text={p.video ? 'Musik unter dem Original-Bild. Das Bild wird nicht neu kodiert und verliert keine Qualität.' : 'Lade zuerst links im Tab „Video“ einen Clip.'} on={() => run('Video wird fertiggestellt …', async () => { const m = await get(); ui({ busy: 'Musik wird unter das Video gelegt …' }); const v = await videoWithMusic(p, m.ch, p.length); await save(v.blob, `${base}.${v.ext}`); toast(`Video gespeichert (${v.ext.toUpperCase()}, Ton als ${v.codec.toUpperCase()}).`); })} />
        <Out title="Master" btn="WAV" main={!p.video} text={`WAV, 48 kHz, 24 Bit, exakt ${fmtTime(p.length)} lang`} on={() => run('Master wird gerechnet …', async () => { const m = await get(); await save(wavBlob(m.ch), `${base}_${t}.wav`); })} />
        <Out title="Einzelspuren" btn="ZIP" text="Jede Spur als eigene WAV, dazu der Rechtenachweis. Für Mischstudio oder andere DAWs." on={() => run('Einzelspuren werden gerechnet …', async () => save(await stems(p, p.length, (s) => ui({ busy: `${s} wird gerechnet …` })), `${base}_Spuren.zip`))} />
        <Out title="Rechtenachweis" btn="TXT" text="Liste aller verwendeten Quellen und Lizenzen für den Kunden" on={() => run('Liste wird erstellt …', async () => save(new Blob([rights(p, p.length)], { type: 'text/plain;charset=utf-8' }), `${base}_Rechte.txt`))} />
      </ul>
      {cur ? <table className="lufs-table"><thead><tr><th scope="col">Gemessen</th><th scope="col">Lautheit</th><th scope="col">Spitze</th></tr></thead><tbody><tr><th scope="row">Dein Mix</th><td>{n1(cur.before.integrated)} LUFS</td><td>{n1(cur.before.truePeak)} dBTP</td></tr><tr><th scope="row">Export</th><td>{n1(cur.after.integrated)} LUFS</td><td>{n1(cur.after.truePeak)} dBTP</td></tr></tbody></table> : <p className="note">Die Lautheit wird beim Export gemessen und auf {n1(T.lufs)} LUFS gebracht.</p>}
      {!empty && !cur && <Btn onClick={() => run('Spot wird gerechnet …', async () => { await get(); })}>Nur messen</Btn>}
      {cur && cur.reduction > 4 && <p className="note">Der Begrenzer greift um {n1(cur.reduction)} dB ein. Klingt es gepresst, senke Kick oder Bass etwas ab.</p>}
    </Dialog>
  );
}

/* ---------- Einstellungen ---------- */
const readTheme = () => { try { return localStorage.getItem('spotwerk-theme') ?? 'system'; } catch { return 'system'; } };
export function applyTheme(t = readTheme(), store = false) { const r = document.documentElement; if (t === 'system') { if (store) delete r.dataset.theme; } else r.dataset.theme = t; if (store) try { localStorage.setItem('spotwerk-theme', t); } catch { /* Speicher gesperrt */ } }
export function Settings() {
  const { s } = useStatus(), [key, setKey] = useState(''), [id, setId] = useState(''), [sec, setSec] = useState(''), [theme, setTheme] = useState(readTheme), [midi, setMidi] = useState(midiName());
  const put = (d: Record<string, unknown>, ok: string) => busy('Wird gespeichert …', async () => { await api.settings(d); await refreshStatus(); setKey(''); setId(''); setSec(''); toast(ok); });
  const stop = (e: React.KeyboardEvent) => e.key !== 'Escape' && e.stopPropagation();
  return (
    <Dialog title="Einstellungen">
      {s ? <>
        <h3>ElevenLabs {s.elevenlabs && <span className="ok">verbunden</span>}</h3>
        <p className="note">Schlüssel erstellen unter <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer">elevenlabs.io, API Keys</a>. Er wird nur auf diesem Rechner gespeichert und geht nie an die Oberfläche zurück.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); void put({ elevenlabsKey: key }, 'ElevenLabs ist eingerichtet.'); }}><input type="password" autoComplete="off" placeholder={s.elevenlabs ? 'Neuen Schlüssel eintragen' : 'API-Schlüssel'} aria-label="ElevenLabs API-Schlüssel" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={stop} /><Btn type="submit" className="cta" disabled={!key.trim()}>Speichern</Btn>{s.elevenlabs && <Btn onClick={() => void put({ elevenlabsKey: '' }, 'Schlüssel entfernt.')}>Entfernen</Btn>}</form>
        <h3>Artlist {(s.artlistMcp || s.artlistApi) && <span className="ok">verbunden</span>}</h3>
        <p className="note">Suchen und Vorhören läuft über den Tab „Artlist“ mit deinem normalen Konto. Mit einem Enterprise-Zugang lädt Spotwerk Titel auch direkt herunter, die Daten dafür bekommst du von deinem Artlist-Ansprechpartner.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); void put({ artlistId: id, artlistSecret: sec }, 'Artlist Enterprise ist eingerichtet.'); }}><input autoComplete="off" placeholder="Client-ID" aria-label="Artlist Client-ID" value={id} onChange={(e) => setId(e.target.value)} onKeyDown={stop} /><input type="password" autoComplete="off" placeholder="Client-Secret" aria-label="Artlist Client-Secret" value={sec} onChange={(e) => setSec(e.target.value)} onKeyDown={stop} /><Btn type="submit" className="cta" disabled={!id.trim() || !sec.trim()}>Speichern</Btn></form>
        {(s.artlistMcp || s.artlistApi) && <Btn onClick={() => void put({ artlistMcp: null, artlistId: '', artlistSecret: '' }, 'Artlist ist getrennt.')}>Artlist trennen</Btn>}
        <h3>Eigener Sound-Ordner</h3><p className="note">Alles in <code>{s.libraryPath}</code> erscheint in der Bibliothek unter „Mein Ordner“. Einen anderen Ordner legst du mit <code>SPOTWERK_LIBRARY</code> in der Datei <code>.env</code> fest.</p>
      </> : <p className="note">KI, Artlist und der eigene Sound-Ordner brauchen den lokalen Dienst. Starte Spotwerk auf deinem Rechner mit <code>npm start</code>.</p>}
      <h3>Claude steuert mit {s && s.windows > 0 && <span className="ok">bereit</span>}</h3><p className="note">Claude kann dieses Fenster über MCP bedienen: Spots bauen, Noten schreiben, mischen, messen, exportieren. Starte dafür Claude Code im Projektordner. Jede Änderung siehst du sofort, Strg+Z nimmt sie zurück. Deine Schlüssel bekommt Claude nicht zu sehen.</p>
      <h3>MIDI-Keyboard</h3><div className="row"><Btn icon="keys" onClick={async () => setMidi(await connectMidi())}>{midi ? 'Neu verbinden' : 'Verbinden'}</Btn><span className="note">{midi || 'Ohne Keyboard spielst du mit den Buchstabentasten.'}</span></div>
      <h3>Darstellung</h3><Seg label="Darstellung" value={theme} onChange={(v) => { setTheme(v); applyTheme(v, true); }} options={[['system', 'Wie System'], ['dark', 'Dunkel'], ['light', 'Hell']]} />
    </Dialog>
  );
}

/* ---------- Hilfe ---------- */
const KEYS: [string, string][] = [['Leertaste', 'Abspielen und anhalten'], ['Pos1', 'An den Anfang'], ['Tab', 'Ansicht wechseln: Arrangement, Session, Groove, Synths'], ['A bis K', 'Töne oder Drums spielen, Y und X wechseln die Oktave'], ['Strg Z', 'Rückgängig, mit Umschalt wiederholen'], ['Strg D', 'Clip verdoppeln'], ['Strg E', 'Clip an der Abspielposition teilen'], ['Entf', 'Clip löschen'], ['1 bis 8', 'Griffe halten: Filter, Echo, Wirbel und mehr'], ['L', 'Loop ein und aus'], ['Strg S', 'Projekt sichern'], ['Strg Mausrad', 'Zoomen']];
const FREE: [string, string, string, string][] = [
  ['MusicRadar SampleRadar', 'https://www.musicradar.com/news/tech/free-music-samples-royalty-free-loops-hits-and-multis-to-download-sampleradar', 'Zehntausende Samples, darunter 808, 909 und House-Packs', 'Lizenzfrei nutzbar, Weitergabe der Dateien nicht erlaubt'],
  ['Samples From Mars', 'https://samplesfrommars.com/collections/free', 'Echte Drumcomputer, über analoges Studio-Equipment aufgenommen', 'Kostenlose Auswahl, Lizenz je Paket prüfen'],
  ['VCSL und VSCO 2 CE', 'https://github.com/sgossner/VCSL', 'Echte Orchester-Instrumente. Daraus stammen die eingebauten Flügel, Streicher und Schlagwerke', 'CC0, gemeinfrei'],
  ['Sonic Pi Samples', 'https://github.com/sonic-pi-net/sonic-pi/blob/dev/etc/samples/README.md', '74 davon sind in Spotwerk schon eingebaut', 'CC0, gemeinfrei'],
];
export function Help() {
  const src = useMemo(() => FREE, []);
  return (
    <Dialog title="Hilfe" wide>
      <div className="help"><section><h3>In vier Schritten zum Spot</h3><ol className="steps"><li>Zieh deinen Werbeclip ins Fenster. Schnitte werden erkannt.</li><li>Öffne den Spot-Assistenten und wähle einen Stil.</li><li>Tausche Klänge, ändere Noten, lege Sprecher oder Effekte dazu.</li><li>Exportiere Video oder WAV in der passenden Lautheit.</li></ol><p className="note">Fahre mit der Maus über ein Element, dann erklärt die Zeile ganz unten, was es tut.</p>
        <h3>Tasten</h3><dl className="keys">{KEYS.map(([k, t]) => <div key={k}><dt>{k}</dt><dd>{t}</dd></div>)}</dl></section>
        <section><h3>Gute Gratis-Sounds</h3><ul className="free">{src.map(([n, u, w, l]) => <li key={n}><a href={u} target="_blank" rel="noreferrer">{n}</a><span>{w}</span><small>{l}</small></li>)}</ul><p className="note">Heruntergeladene Packs entpacken, in den Sound-Ordner legen oder ins Fenster ziehen. Steht das Tempo im Dateinamen, passt Spotwerk Loops automatisch an. Prüfe vor Kundenarbeit immer die Lizenz, die dem Pack beiliegt.</p></section></div>
    </Dialog>
  );
}
export function Dialogs() { const d = useStore((s) => s.ui.dialog); useEffect(() => { if (d === 'settings') void refreshStatus(); }, [d]); return d === 'wizard' ? <Wizard /> : d === 'export' ? <Export /> : d === 'settings' ? <Settings /> : d === 'help' ? <Help /> : null; }
