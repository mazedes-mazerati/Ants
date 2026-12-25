/** Linke Leiste: Sounds, KI, Artlist, Video. */
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { type AssetMeta, setPreset } from '../model';
import { type LibItem, addAsset, bpmFromName, builtinAsset, decode, library, loadAsset } from '../audio/assets';
import { GROUPS, DRUMKITS, SOUNDS, groupOf } from '../audio/catalog';
import { Unit, loadAnalog } from '../audio/analog/node';
import { drumBuffer } from '../audio/drums';
import { engine } from '../audio/engine';
import { SAMPLED_KITS, kitHit, playSampled, warmNotes } from '../audio/sampler';
import { PATCHES, noiseBuffer, playVoice } from '../audio/synth';
import { type Hit, type Voice, api } from '../api';
import { addTrack, dropFiles, placeAudio } from '../actions';
import { type AIKind, LAYERS, createAI, musicIdea } from '../ai';
import { type UI, busy, edit, project, toast, trackById, get, ui, useStore } from '../store';
import { Btn, Icon, Seg, files, setPayload, type Payload } from './kit';
import { refreshStatus, useStatus } from './status';
import { Monitor, VideoTab } from './VideoPane';

/* ---------- Vorhören ---------- */
let playingId = '', setPlaying: (id: string) => void = () => {};
const mark = (id: string) => { playingId = id; setPlaying(id); };
function out() { engine.init(); engine.stopPreview(); const g = engine.ctx.createGain(); g.gain.value = 0.7; g.connect(engine.ctx.destination); return g; }
async function hearPatch(id: string) {
  const s = SOUNDS[id], g = out(), [lo, hi] = s.range ?? [55, 72], mid = Math.round((lo + hi) / 2), wide = s.cat === 'Fläche' || s.cat === 'Streicher' && !/spic|pizz/.test(id);
  const notes = s.once ? [[mid, 0, 1.6]] : s.sampled && s.cat === 'Effekt' ? [[mid, 0, 3]] : wide ? [0, 7, 16].map((d) => [mid - 9 + d, 0, 2]) : [0, 7, 12, 16].map((d, i) => [(s.cat === 'Bass' ? lo + 5 : mid - 6) + d, i * 0.22, s.real || s.glas ? 1.4 : 0.2]);
  if (s.machine) {
    if (!(await loadAnalog(engine.ctx))) return void toast('Dieser Browser kann die Pulte nicht abspielen.', 'error');
    const u = new Unit(engine.ctx, g, { preset: id, macros: {} }, project().bpm), t = engine.ctx.currentTime + 0.03, solo = s.cat === 'Effekt' ? [[mid, 0, 0.5], [mid + 5, 0.6, 0.9]] : wide ? [[mid, 0, 1.8]] : notes;
    solo.forEach(([p, at, d]) => u.play(t + at, d, p, 0.8)); setTimeout(() => u.dispose(), 5000); return;
  }
  if (s.sampled) await warmNotes(id, notes.map((n) => n[0]), 0.7); else noiseBuffer(engine.ctx);
  const t = engine.ctx.currentTime + 0.03;
  notes.forEach(([p, at, d], i) => { if (s.sampled) playSampled(engine.ctx, g, id, {}, p, wide ? 0.6 : 0.6 + i * 0.06, t + at, d, i); else playVoice(engine.ctx, g, PATCHES[id], {}, p, wide ? 0.6 : 0.8, t + at, d); });
}
async function hearKit(id: string) {
  const g = out(), real = SAMPLED_KITS[id], beat = [[36, 0], [42, 0.25], [39, 0.5], [46, 0.75], [36, 1], [42, 1.25], [38, 1.5], [70, 1.75]];
  if (real) await warmNotes(id, beat.map((b) => b[0]));
  const t = engine.ctx.currentTime + 0.03;
  beat.forEach(([pad, at], i) => { const b = kitHit(id, pad, 0.8, i)?.buf ?? drumBuffer(engine.ctx, real?.base ?? id, pad); if (!b) return; const s = engine.ctx.createBufferSource(); s.buffer = b; s.connect(g); s.start(t + at * 0.48); });
}
async function hearAsset(id: string, get: () => Promise<AudioBuffer | null>) {
  if (playingId === id) { engine.stopPreview(); mark(''); return; }
  engine.init(); mark(id);
  try { const b = await get(); if (playingId !== id) return; if (!b) throw 0; engine.playPreview(b, () => { if (playingId === id) mark(''); }); } catch { mark(''); toast('Die Vorschau lässt sich nicht abspielen.', 'error'); }
}

function Row({ id, name, sub, hint, onPlay, onAdd, drag, children }: { id: string; name: string; sub?: string; hint?: string; onPlay?: () => void; onAdd?: () => void; drag?: () => Payload; children?: ReactNode }) {
  const now = useStore(() => playingId === id);
  return (
    <li className={`item ${now ? 'now' : ''}`} draggable={!!drag} onDragStart={(e) => { if (!drag) return; setPayload(drag()); e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', name); }} onDragEnd={() => setTimeout(() => setPayload(null), 0)} data-tip={hint} onDoubleClick={onAdd}>
      <button type="button" className="hear" aria-label={`${name} anhören`} onClick={onPlay} disabled={!onPlay}><Icon n={now ? 'stop' : 'play'} size={13} /><span>{name}</span></button>{sub && <small>{sub}</small>}{children}{onAdd && <Btn icon="plus" className="xs" label={`${name} einfügen`} onClick={onAdd} />}
    </li>
  );
}

/* ---------- Sounds ---------- */
const CATS = ['Alle', 'Instrumente', 'Drumkits', 'Kick', 'Snare & Clap', 'Hi-Hat & Becken', 'Percussion', 'Loops', 'Effekte', 'Atmosphäre', 'Mein Ordner'];
const secs = (d: number) => (d < 10 ? `${d.toFixed(1).replace('.', ',')} s` : `${Math.round(d)} s`);
const where = () => { const s = get().ui; return s.view === 'session' && s.sel.slot ? { track: s.sel.slot.track, scene: s.sel.slot.scene } : { track: s.sel.track ?? undefined }; };
const local = new Map<string, AssetMeta>();
async function localAsset(path: string): Promise<AssetMeta | null> {
  const hit = local.get(path);
  if (hit) return hit;
  const name = path.replace(/^.*\//, '').replace(/\.\w+$/, ''), a = await addAsset(await api.libraryFile(path), { name, source: 'import', license: `Eigener Ordner (${path.split('/').slice(0, -1).join('/') || 'Hauptordner'}), Lizenz des Packs prüfen`, bpm: bpmFromName(name) });
  local.set(path, a);
  return a;
}
function Sounds() {
  const [q, setQ] = useState(''), [cat, setCat] = useState('Alle'), [lib, setLib] = useState<LibItem[]>([]), [mine, setMine] = useState<{ path: string; files: string[] } | null>(null), { s } = useStatus();
  useEffect(() => { void library().then(setLib); }, []);
  const scan = () => api.library().then(setMine).catch((e) => toast(String(e.message ?? e), 'error'));
  useEffect(() => { if (s) void scan(); }, [!!s]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), ok = (...x: string[]) => { const h = x.join(' ').toLowerCase(); return words.every((w) => h.includes(w)); }, show = (c: string) => cat === c || cat === 'Alle';
  const usePatch = (id: string) => { const t = trackById(project(), get().ui.sel.track); if (t?.kind === 'synth') edit((p) => { setPreset(trackById(p, t.id)!, id); }); else addTrack('synth', { preset: id }); };
  const useKit = (id: string) => { const t = trackById(project(), get().ui.sel.track); if (t?.kind === 'drums') edit((p) => { trackById(p, t.id)!.preset = id; }); else addTrack('drums', { preset: id }); };
  const patches = Object.entries(SOUNDS).filter(([id, p]) => ok(p.name, p.cat, p.hint, p.real ? 'echt aufnahme' : p.sampled ? '' : 'synthesizer', p.glas ? 'glas' : '', p.machine ? groupOf(id) : '')), kits = Object.entries(DRUMKITS).filter(([, k]) => ok(k.name, k.hint, 'drumkit', k.real ? 'echt aufnahme' : 'elektronisch')), items = lib.filter((i) => ok(i.name, i.cat, ...i.tags)), own = (mine?.files ?? []).filter((f) => ok(f)).slice(0, 400);
  const cats = [...new Set(lib.map((i) => i.cat))];
  return (
    <>
      <div className="find"><input type="search" placeholder="Klang suchen, z. B. Kick" aria-label="Klang suchen" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /><select aria-label="Kategorie" value={cat} onChange={(e) => setCat(e.target.value)}>{CATS.filter((c) => c !== 'Mein Ordner' || s).map((c) => <option key={c}>{c}</option>)}</select></div>
      <div className="list">
        {show('Instrumente') && GROUPS.map((group) => { const l = patches.filter(([id]) => groupOf(id) === group); return l.length > 0 && <div key={group}><h3>{group}</h3><ul>{l.map(([id, x]) => <Row key={id} id={id} name={x.name} sub={x.cat} hint={`${x.hint}. Auf eine Spur ziehen oder + klicken`} onPlay={() => void hearPatch(id)} onAdd={() => usePatch(id)} drag={() => ({ type: 'patch', id })} />)}</ul></div>; })}
        {show('Drumkits') && kits.length > 0 && <><h3>Drumkits</h3><ul>{kits.map(([id, x]) => <Row key={id} id={id} name={x.name} sub={x.mixed ? 'Aufnahme, eigene Kick' : x.real ? 'Aufnahme' : ''} hint={`${x.hint}. Auf eine Drum-Spur ziehen oder + klicken`} onPlay={() => void hearKit(id)} onAdd={() => useKit(id)} drag={() => ({ type: 'kit', id })} />)}</ul></>}
        {cats.filter((c) => (cat === 'Instrumente' ? c === 'Instrumente' : show(c))).map((c) => { const l = items.filter((i) => i.cat === c); return l.length ? <div key={c}><h3>{c === 'Instrumente' ? 'Instrument-Samples' : c}</h3><ul>{l.map((i) => <Row key={i.id} id={i.id} name={i.name} sub={i.bpm ? `${Math.round(i.bpm)} BPM` : secs(i.dur)} hint="Gemeinfrei (CC0), auch für Werbung. Ins Arrangement, auf ein Drum-Pad oder ein Instrument ziehen" onPlay={() => void hearAsset(i.id, async () => { const a = await builtinAsset(i); return a && loadAsset(a); })} onAdd={async () => { const a = await busy('Sound wird geladen …', () => builtinAsset(i)); if (a) placeAudio(a, where()); }} drag={() => ({ type: 'asset', get: () => builtinAsset(i) })} />)}</ul></div> : null; })}
        {s && show('Mein Ordner') && <><h3>Mein Ordner <Btn className="xs" tip="Ordner neu einlesen" onClick={() => void scan()}>Neu einlesen</Btn></h3>{own.length ? <ul>{own.map((f) => { const n = f.replace(/^.*\//, ''); return <Row key={f} id={f} name={n.replace(/\.\w+$/, '')} sub={f.includes('/') ? f.split('/').slice(-2)[0].slice(0, 16) : ''} hint={f} onPlay={() => void hearAsset(f, async () => decode(await api.libraryFile(f)))} onAdd={async () => { const a = await busy('Sound wird geladen …', () => localAsset(f)); if (a) placeAudio(a, where()); }} drag={() => ({ type: 'asset', get: () => localAsset(f) })} />; })}</ul> : <p className="note">Lege heruntergeladene Sample-Packs in diesen Ordner, dann erscheinen sie hier: <code>{mine?.path ?? s.libraryPath}</code></p>}</>}
        <p className="note"><button type="button" className="link" onClick={() => ui({ dialog: 'help' })}>Wo gibt es gute Gratis-Sounds?</button></p>
      </div>
    </>
  );
}

/* ---------- KI ---------- */
const Offline = ({ what }: { what: string }) => <div className="pad"><p className="empty">{what} braucht den lokalen Dienst. Starte Spotwerk auf deinem Rechner mit <code>npm start</code>, dann ist dieser Bereich aktiv.</p></div>;
type Kind = AIKind;
function AI() {
  const { ready, s } = useStatus(), p = useStore((x) => x.project), [kind, setKind] = useState<Kind>('music'), [text, setText] = useState<Record<Kind, string>>({ music: '', layer: '', sfx: '', voice: '', video: '' }), [sec, setSec] = useState(0), [loop, setLoop] = useState(false), [vocals, setVocals] = useState(false), [voices, setVoices] = useState<Voice[] | null>(null), [voice, setVoice] = useState(''), [lively, setLively] = useState(false);
  useEffect(() => { if (kind === 'voice' && s?.elevenlabs && !voices) api.voices().then((v) => { setVoices(v); setVoice((o) => o || v[0]?.id || ''); }).catch((e) => toast(e.message, 'error')); }, [kind, s?.elevenlabs]);
  if (ready && !s) return <Offline what="ElevenLabs" />;
  if (s && !s.elevenlabs) return <div className="pad"><h3>Musik, Effekte und Sprecher von ElevenLabs</h3><p className="note">Hinterlege einmal deinen API-Schlüssel. Er bleibt auf diesem Rechner.</p><Btn className="cta" onClick={() => ui({ dialog: 'settings' })}>Schlüssel eintragen</Btn></div>;
  const idea = musicIdea(p);
  const t = text[kind], len = sec || p.length, set = (v: string) => setText({ ...text, [kind]: v }), v = voices?.find((x) => x.id === voice);
  const go = () => busy(kind === 'voice' ? 'Sprecher wird aufgenommen …' : kind === 'sfx' ? 'Effekt wird erzeugt …' : 'Musik wird komponiert, das dauert etwa eine Minute …', async () => {
    await createAI({ kind, text: t, seconds: kind === 'music' || kind === 'layer' ? len : sec, vocals, loop, voice, voiceName: v?.name, lively, name: LAYERS.find((l) => l.prompt === t)?.name });
    toast(kind === 'voice' ? 'Der Sprecher liegt an der Abspielposition. Die Musik senkt sich automatisch ab.' : 'Fertig, liegt auf einer neuen Spur.');
  });
  const PH: Record<Kind, string> = { music: idea, layer: 'Oben eine Zutat wählen oder selbst beschreiben, z. B. Solo cello, intimate, close-miked', sfx: 'z. B. Metallischer Whoosh mit tiefem Einschlag', voice: 'Sprechertext eingeben …', video: 'Optional: gewünschte Stimmung, z. B. modern, zuversichtlich, elektronisch' };
  return (
    <div className="pad">
      <Seg<Kind> label="Was soll entstehen?" value={kind} onChange={setKind} options={[['music', 'Musik', 'Ein fertiger Track'], ['layer', 'Baustein', 'Eine einzelne Zutat, passend zu Tonart und Tempo deines Spots'], ['sfx', 'Effekt'], ['voice', 'Sprecher'], ['video', 'Zum Video']]} />
      {kind === 'layer' && <><p className="note">Eine Zutat als echte Tonspur neben deinen Instrumenten. Tonart und Tempo gibt Spotwerk mit.</p><div className="row wrap">{LAYERS.map((l) => <Btn key={l.id} on={t === l.prompt} onClick={() => { set(l.prompt); setVocals(!!l.vocal); }}>{l.name}</Btn>)}</div></>}
      <label className="fld">{kind === 'voice' ? 'Text' : 'Beschreibung'}<textarea rows={6} value={t} placeholder={PH[kind]} onChange={(e) => set(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /></label>
      {kind === 'music' && !t && <Btn onClick={() => set(idea)}>Vorschlag passend zum Projekt</Btn>}
      {(kind === 'music' || kind === 'layer') && <label className="lab">Länge<input type="number" min={3} max={600} value={len} onChange={(e) => setSec(+e.target.value)} onKeyDown={(e) => e.stopPropagation()} />s</label>}
      {(kind === 'music' || kind === 'layer') && <label className="chk"><input type="checkbox" checked={vocals} onChange={(e) => setVocals(e.target.checked)} />Gesang erlauben</label>}
      {kind === 'sfx' && <><label className="lab">Länge<select value={sec} onChange={(e) => setSec(+e.target.value)}><option value={0}>automatisch</option>{[1, 2, 3, 5, 10, 20, 30].map((x) => <option key={x} value={x}>{x} s</option>)}</select></label><label className="chk"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} />Nahtlos wiederholbar</label></>}
      {kind === 'voice' && <><label className="fld">Stimme<div className="row"><select value={voice} onChange={(e) => setVoice(e.target.value)}>{!voices && <option>wird geladen …</option>}{voices?.map((x) => <option key={x.id} value={x.id}>{x.name}{x.labels.accent || x.labels.gender ? ` (${[x.labels.gender, x.labels.accent].filter(Boolean).join(', ')})` : ''}</option>)}</select>{v?.preview && <Btn icon="play" label="Stimme anhören" onClick={() => void new globalThis.Audio(v.preview).play().catch(() => toast('Die Hörprobe lässt sich nicht laden.', 'error'))} />}</div></label><label className="chk"><input type="checkbox" checked={lively} onChange={(e) => setLively(e.target.checked)} />Ausdrucksstark, mit Regie in [Klammern]</label></>}
      {kind === 'video' && <p className="note">{p.video ? 'Das Video wird zu ElevenLabs hochgeladen, dort entsteht Musik passend zum Bild.' : 'Lade zuerst im Tab „Video“ einen Clip.'}</p>}
      <Btn icon="wand" className="cta wide" disabled={(!t.trim() && kind !== 'video') || (kind === 'video' && !p.video) || (kind === 'voice' && !voice)} onClick={() => void go()}>{kind === 'voice' ? 'Einsprechen lassen' : 'Erzeugen'}</Btn>
      <p className="note">Verbraucht Guthaben deines ElevenLabs-Kontos. Musik aus Selbstbedienungs-Tarifen ist für Online-Werbung gedacht, nicht für TV und Radio.</p>
    </div>
  );
}

/* ---------- Artlist ---------- */
const dur = (d?: number | string) => (typeof d === 'number' ? `${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, '0')}` : d);
function Artlist() {
  const { ready, s } = useStatus(), [q, setQ] = useState(''), [kind, setKind] = useState<'music' | 'sfx'>('music'), [hits, setHits] = useState<Hit[] | null>(null), [info, setInfo] = useState(''), [wait, setWait] = useState(false), viaApi = !!s?.artlistApi;
  useEffect(() => { if (!wait) return; const t = setInterval(() => void refreshStatus().then((x) => { if (x?.artlistMcp) { setWait(false); toast('Artlist ist verbunden.'); } }), 2000), end = setTimeout(() => setWait(false), 180000); return () => { clearInterval(t); clearTimeout(end); }; }, [wait]);
  if (ready && !s) return <Offline what="Artlist" />;
  const connect = async () => { const w = window.open('', '_blank'); const r = await busy('Artlist wird verbunden …', () => api.mcpConnect()); if (r?.url) { if (w) w.location.href = r.url; else location.href = r.url; setWait(true); } else { w?.close(); if (r?.ready) void refreshStatus(); } };
  const search = async () => { setInfo(''); const r = await busy('Artlist wird durchsucht …', () => (viaApi && kind === 'music' ? api.artlistSearch(q) : api.mcpSearch(q, kind))); if (r) { setHits(r.items); setInfo(!r.items.length ? ((r as { text?: string }).text || 'Nichts gefunden.') : ''); } };
  const load = async (h: Hit) => busy('Titel wird geladen …', async () => { const a = await addAsset(await api.artlistDownload(h.id!), { name: `${h.title}${h.artist ? ` – ${h.artist}` : ''}`, source: 'artlist', license: 'Artlist Enterprise API', url: h.link, bpm: Number(h.bpm) || undefined }); placeAudio(a, { beat: 0, role: 'music', loop: false, name: h.title }); });
  return (
    <div className="pad">
      {s?.artlistMcp || viaApi ? <>
        <form onSubmit={(e) => { e.preventDefault(); if (q.trim()) void search(); }}><Seg label="Art" value={kind} onChange={setKind} options={[['music', 'Musik'], ['sfx', 'Effekte']]} /><div className="row"><input type="search" value={q} aria-label="Artlist durchsuchen" placeholder="z. B. energetic tech house, no vocals" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /><Btn type="submit" className="cta" disabled={!q.trim()}>Suchen</Btn></div></form>
        {hits && hits.length > 0 && <ul className="arl">{hits.map((h, i) => <Row key={h.id ?? i} id={`al-${h.id ?? i}`} name={h.title} sub={[h.artist, h.bpm && `${h.bpm} BPM`, dur(h.dur)].filter(Boolean).join(' · ')} onPlay={h.preview ? () => new globalThis.Audio(h.preview).play().catch(() => toast('Die Vorschau lässt sich nicht laden.', 'error')) : undefined}>{viaApi && h.id && kind === 'music' ? <Btn icon="plus" className="xs" label={`${h.title} laden`} onClick={() => void load(h)} /> : h.link ? <a className="link" href={h.link} target="_blank" rel="noreferrer">Öffnen</a> : null}</Row>)}</ul>}
        {info && <p className="note pre">{info}</p>}
      </> : <><h3>Artlist durchsuchen</h3><p className="note">Verbindet sich über den offiziellen MCP-Zugang mit deinem Artlist-Konto. Damit kannst du suchen und vorhören.</p><Btn className="cta" disabled={!s || wait} onClick={() => void connect()}>{wait ? 'Warte auf Anmeldung …' : 'Mit Artlist verbinden'}</Btn></>}
      {!viaApi && <><h3>Titel übernehmen</h3><button type="button" className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void dropFiles([...e.dataTransfer.files], { beat: 0, role: 'music', loop: false }, 'artlist'); }} onClick={async () => { const f = await files('audio/*', true); if (f.length) void dropFiles(f, { beat: 0, role: 'music', loop: false }, 'artlist'); }}><b>Download hier ablegen</b><span>Lade den Titel auf artlist.io herunter. Spotwerk vermerkt ihn im Rechtenachweis.</span></button></>}
      <p className="note">Für Kundenarbeit und Werbung brauchst du bei Artlist eine Pro-Lizenz.</p>
    </div>
  );
}

const TABS: [UI['browser'], string, string][] = [['sounds', 'Sounds', 'Instrumente, Drumkits und gemeinfreie Samples'], ['ai', 'KI', 'Musik, Effekte und Sprecher mit ElevenLabs erzeugen'], ['artlist', 'Artlist', 'Lizenzierte Musik suchen und übernehmen'], ['video', 'Video', 'Werbeclip laden, Schnitte erkennen, Tempo anpassen']];
export function Browser() {
  const tab = useStore((s) => s.ui.browser), v = useStore((s) => s.project.video), [, force] = useState(0), mon = useMemo(() => v && <Monitor v={v} key={v.asset} />, [v]);
  useEffect(() => { setPlaying = () => { force((x) => x + 1); ui({}); }; return () => { setPlaying = () => {}; }; }, []);
  return (
    <aside className="browser" aria-label="Bibliothek">
      {mon}
      <div className="tabs" role="tablist">{TABS.map(([id, n, tip]) => <button key={id} type="button" role="tab" aria-selected={tab === id} data-tip={tip} onClick={() => ui({ browser: id })}>{n}</button>)}</div>
      <div className="body">{tab === 'sounds' ? <Sounds /> : tab === 'ai' ? <AI /> : tab === 'artlist' ? <Artlist /> : <VideoTab />}</div>
    </aside>
  );
}
