/** Alles, was man in der Oberfläche auslösen kann. */
import { type AssetMeta, type Clip, type Id, type Kind, type Marker, type Project, type Role, type Source, type Track, clamp, cloneClip, contentEnd, endBeat, newTrack, trackColor, uid } from './model';
import { addAsset, blobs, bpmFromName, loadAsset } from './audio/assets';
import { engine } from './audio/engine';
import { DRUMKITS, SOUNDS } from './audio/catalog';
import { type SpotOptions, STYLES, applySpot, generateSpot } from './generator';
import { busy, edit, get, project, replaceProject, select, selected, toast, trackById, ui } from './store';
import { changed, freshClip, mirror, sceneAt, spread } from './groove';
import { fitTempo, onBeat } from './tempofit';
import { buildThumbs, detectCuts, importVideo } from './video';

export const snapBeat = (b: number, s = get().ui.snap) => Math.max(0, s ? Math.round(b / s) * s : b);

/** Tempo ändern. Sprache und Effekte in Originaltempo bleiben an ihrer Bildstelle. */
export function setBpm(p: Project, bpm: number) {
  const k = bpm / p.bpm;
  if (!Number.isFinite(k) || k <= 0) return;
  for (const a of p.arr) if (a.clip.audio?.mode === 'off') { a.start *= k; a.len *= k; a.clip.len *= k; if (a.shift) a.shift *= k; }
  for (const t of p.tracks) for (const c of t.slots) if (c?.audio?.mode === 'off') c.len *= k;
  p.bpm = bpm;
}

export function addTrack(kind: Kind, over: Partial<Track> = {}): Id {
  const p = project(), name = kind === 'drums' ? DRUMKITS[over.preset ?? '']?.name : kind === 'synth' ? SOUNDS[over.preset ?? 'keys-rhodes']?.name : undefined;
  const t = newTrack(kind, { color: trackColor(p.tracks), ...(name ? { name } : {}), ...over });
  edit((d) => { d.tracks.push(t); });
  select({ track: t.id }, 'device');
  return t.id;
}
export function removeTrack(id: Id) { edit((p) => { p.tracks = p.tracks.filter((t) => t.id !== id); p.arr = p.arr.filter((a) => a.track !== id); }); select({ track: project().tracks[0]?.id ?? null }); }
export function moveTrack(id: Id, dir: -1 | 1) { edit((p) => { const i = p.tracks.findIndex((t) => t.id === id), j = i + dir; if (i >= 0 && j >= 0 && j < p.tracks.length) [p.tracks[i], p.tracks[j]] = [p.tracks[j], p.tracks[i]]; }); }

const emptyClip = (t: Track, len = 8): Clip => ({ id: uid(), name: t.name, color: t.color, len, loop: true, notes: [] });
export function createClip(track: Id, at: { beat: number } | { scene: number }) {
  const t = trackById(project(), track);
  if (!t || t.kind === 'audio') return;
  const c = emptyClip(t);
  if ('scene' in at) { edit((p) => { trackById(p, track)!.slots[at.scene] = c; }); select({ track, slot: { track, scene: at.scene } }, 'clip'); return; }
  const start = Math.floor(at.beat / 4) * 4, next = project().arr.filter((a) => a.track === track && a.start > start).reduce((m, a) => Math.min(m, a.start), Infinity), id = uid();
  edit((p) => { p.arr.push({ id, track, start, len: Math.min(8, next - start), clip: c }); });
  select({ track, place: id }, 'clip');
}

/** Schafft Platz, damit sich Clips auf einer Spur nie überlappen (der neue gewinnt). */
export function makeRoom(p: Project, id: Id) {
  const a = p.arr.find((x) => x.id === id);
  if (!a) return;
  const s = a.start, e = a.start + a.len, extra: typeof p.arr = [];
  p.arr = p.arr.filter((b) => {
    if (b.id === id || b.track !== a.track || b.start >= e - 1e-6 || b.start + b.len <= s + 1e-6) return true;
    const end = b.start + b.len;
    if (b.start < s - 1e-6) { if (end > e + 1e-6) extra.push(cut(b, e)); b.len = s - b.start; return true; }
    if (end > e + 1e-6) { extra.push(cut(b, e)); }
    return false;
  });
  p.arr.push(...extra);
}
/** Rechter Teil eines Clips ab Beat `at`; der Inhalt bleibt zeitlich, wo er war. */
function cut(b: Project['arr'][number], at: number): Project['arr'][number] {
  const d = at - b.start, x = d / b.len, mid = (r?: [number, number]): [number, number] | undefined => r && [r[0] + (r[1] - r[0]) * x, r[1]];
  return { ...b, id: uid(), start: at, len: b.len - d, clip: cloneClip(b.clip), shift: shifted(b, d), sweep: mid(b.sweep), ramp: mid(b.ramp) };
}
export const shifted = (b: Project['arr'][number], d: number) => { const s = (b.shift ?? 0) + d; return b.clip.loop ? ((s % b.clip.len) + b.clip.len) % b.clip.len : Math.max(0, s); };

export function split() {
  const at = snapBeat(engine.songBeat(), 0.25), s = get().ui.sel;
  edit((p) => {
    for (const b of [...p.arr]) {
      if ((s.place ? b.id !== s.place : b.track !== s.track) || at <= b.start + 1e-6 || at >= b.start + b.len - 1e-6) continue;
      const r = cut(b, at), x = (at - b.start) / b.len;
      if (b.sweep) b.sweep = [b.sweep[0], b.sweep[0] + (b.sweep[1] - b.sweep[0]) * x];
      if (b.ramp) b.ramp = [b.ramp[0], b.ramp[0] + (b.ramp[1] - b.ramp[0]) * x];
      b.len = at - b.start; p.arr.push(r);
    }
  });
}
export function duplicate() {
  const s = get().ui.sel, t = selected(project(), s);
  if (!t) return;
  if (t.place) { const id = uid(), a = t.place; edit((p) => { p.arr.push({ ...structuredClone(a), id, start: a.start + a.len, clip: cloneClip(a.clip) }); makeRoom(p, id); }); select({ track: a.track, place: id }); }
  else if (s.slot) { const { track, scene } = s.slot, free = t.track.slots.findIndex((c, i) => i > scene && !c); if (free < 0) return toast('Kein freier Platz darunter.'); edit((p) => { trackById(p, track)!.slots[free] = cloneClip(t.clip); }); select({ track, slot: { track, scene: free } }); }
}
export function removeSelection() {
  const s = get().ui.sel;
  if (s.place) edit((p) => { p.arr = p.arr.filter((a) => a.id !== s.place); });
  else if (s.slot) edit((p) => { const t = trackById(p, s.slot!.track); if (t) t.slots[s.slot!.scene] = null; });
  else return;
  select({ track: s.track });
}
/** Clip zwischen Session und Arrangement kopieren. */
export function toArrangement() { const s = get().ui.sel, t = selected(project(), s); if (!t || t.place) return; const id = uid(), start = snapBeat(engine.songBeat(), 4); edit((p) => { p.arr.push({ id, track: t.track.id, start, len: t.clip.len, clip: cloneClip(t.clip) }); makeRoom(p, id); }); engine.backToArrangement(); ui({ view: 'arrange' }); select({ track: t.track.id, place: id }); }
export function toSession() { const t = selected(project(), get().ui.sel); if (!t?.place) return; const free = t.track.slots.findIndex((c) => !c); if (free < 0) return toast('In der Session ist auf dieser Spur kein Platz frei.'); edit((p) => { trackById(p, t.track.id)!.slots[free] = cloneClip(t.clip); }); toast(`Liegt jetzt in der Session, Zeile „${project().scenes[free]}“.`); }

/* ---------- Groove-Ansicht ---------- */
/** Ansicht wechseln. In die Groove-Ansicht geht es mit der Szene, die gerade läuft, und die Musik spielt weiter. */
export function show(view: 'arrange' | 'session' | 'groove' | 'synth') {
  if (view === 'synth') { engine.init(); const p = project(), on = (t?: Track) => !!t && !t.sample && !!SOUNDS[t.preset]?.machine, t = on(trackById(p, get().ui.sel.track)) ? undefined : p.tracks.find(on); if (t) select({ track: t.id }); }
  if (view === 'groove' && get().ui.view !== 'groove') {
    const p = project(), run = [...engine.live.values()].find((l) => l), scene = run ? run.scene : sceneAt(p, engine.songBeat() + (engine.playing ? 0.1 : 0));
    ui({ view, scene }); const id = get().ui.sel.track, t = trackById(p, id)?.kind !== 'audio' && id ? id : p.tracks.find((x) => x.kind !== 'audio')?.id ?? null; select({ track: t, slot: t ? { track: t, scene } : null });
    if (engine.playing && !run) engine.launchScene(scene);
  } else ui({ view });
}
/** Leertaste und Abspielknopf: In der Groove-Ansicht läuft die gewählte Szene, sonst das Arrangement. */
export function togglePlay() { if (get().ui.view === 'groove' && !engine.playing && !engine.live.size) engine.launchScene(get().ui.scene); else engine.toggle(); }
export function pickScene(scene: number) { const t = get().ui.sel.track; ui({ scene }); select({ track: t, slot: t ? { track: t, scene } : null }); if (engine.playing) engine.launchScene(scene); }

/** Ändert das Muster einer Spur in einer Szene. Ist „Arrangement zieht mit" an, ändern sich dort alle Stellen mit demselben Muster. */
export function editPattern(track: Id, scene: number, fn: (c: Clip) => void, merge = '') {
  const p = project(), t = trackById(p, track), have = t?.slots[scene], link = get().ui.link;
  if (!t || t.kind === 'audio' || have?.audio) return;
  const before = have ?? freshClip(t, p.scenes[scene]), after = changed(before, fn);
  if (after === before) return;
  edit((d) => { trackById(d, track)!.slots[scene] = after; if (link) { if (have) mirror(d, track, before, after); else spread(d, track, scene, after); } }, merge && `${merge}:${track}:${scene}`);
  if (!have && engine.live.size) engine.join(track, scene);
}

/* ---------- Audio ---------- */
export interface Where { track?: Id; beat?: number; scene?: number; role?: Role; loop?: boolean; name?: string; mute?: boolean }
export function audioClip(a: AssetMeta, bpm: number, color: number, loop?: boolean): Clip {
  const src = a.bpm, isLoop = loop ?? !!src;
  const beats = src ? (a.dur * src) / 60 : 0, whole = Math.round(beats);
  if (isLoop && src && whole >= 1 && Math.abs(beats - whole) < 0.3) return { id: uid(), name: a.name, color, len: whole, loop: true, audio: { asset: a.id, offset: 0, gain: 0, mode: 'stretch', bpm: src, semis: 0, fadeIn: 0, fadeOut: 0 } };
  return { id: uid(), name: a.name, color, len: Math.max(0.05, (a.dur * bpm) / 60), loop: false, audio: { asset: a.id, offset: 0, gain: 0, mode: 'off', bpm: src ?? bpm, semis: 0, fadeIn: 0, fadeOut: 0.01 } };
}
/** Legt eine Audiodatei auf eine Spur. Ohne passende Spur entsteht eine neue. */
export function placeAudio(a: AssetMeta, w: Where = {}): Id {
  const p = project(), have = trackById(p, w.track ?? null), role = w.role ?? 'music', t = have?.kind === 'audio' ? have : null;
  const track = t ?? newTrack('audio', { name: w.name ?? a.name, role, color: trackColor(p.tracks), mute: !!w.mute, vol: role === 'voice' ? -3 : -6 }), c = audioClip(a, p.bpm, track.color, w.loop), id = uid();
  edit((d) => {
    d.assets[a.id] = a;
    if (!t) d.tracks.push(track);
    if (w.scene !== undefined) trackById(d, track.id)!.slots[w.scene] = c;
    else { const start = w.beat ?? snapBeat(engine.songBeat()); d.arr.push({ id, track: track.id, start, len: c.len, clip: c }); makeRoom(d, id); }
  });
  if (w.scene !== undefined) select({ track: track.id, slot: { track: track.id, scene: w.scene } }, 'clip'); else select({ track: track.id, place: id }, 'clip');
  return track.id;
}
export async function importAudio(files: Iterable<File | { name: string; blob: Blob }>, w: Where = {}, source: Source = 'import', license = 'Eigener Import, Lizenz bitte prüfen'): Promise<AssetMeta[]> {
  const out: AssetMeta[] = [];
  for (const f of files) {
    const blob = f instanceof File ? f : f.blob, name = f.name.replace(/^.*\//, '').replace(/\.\w+$/, '');
    try { const a = await addAsset(blob, { name, source, license, bpm: bpmFromName(name) }); out.push(a); placeAudio(a, { ...w, ...(out.length > 1 ? { track: undefined } : {}) }); } catch { toast(`„${f.name}“ lässt sich nicht lesen. WAV, MP3, FLAC und OGG funktionieren am zuverlässigsten.`, 'error'); }
  }
  return out;
}
export async function setPad(track: Id, pad: number, a: AssetMeta) { if (await loadAsset(a)) { edit((p) => { p.assets[a.id] = a; trackById(p, track)!.pads[pad] = a.id; }); const t = trackById(project(), track); if (t) engine.blip(t, pad); } }
export async function setSampler(track: Id, a: AssetMeta) { if (await loadAsset(a)) edit((p) => { p.assets[a.id] = a; const t = trackById(p, track)!; t.sample = { asset: a.id, root: 60 }; }); }

/** Dateien, die irgendwo ins Fenster fallen: Video wird Bild, Audio wird Spur. */
export async function dropFiles(files: File[], w: Where = {}, source?: Source) {
  const video = files.find((f) => f.type.startsWith('video/') || /\.(mp4|mov|webm|m4v|mkv)$/i.test(f.name)), rest = files.filter((f) => f !== video && !/\.(spotwerk|json|zip)$/i.test(f.name));
  if (files.some((f) => /\.zip$/i.test(f.name))) toast('Bitte entpacke das ZIP zuerst und ziehe dann die Audiodateien herein.', 'error');
  if (video) await loadVideo(video);
  if (rest.length) await busy('Audio wird geladen …', () => importAudio(rest, w, source, source === 'artlist' ? 'Artlist-Lizenz deines Kontos' : undefined));
}

/* ---------- Video ---------- */
export async function loadVideo(file: File) {
  const r = await busy('Video wird geladen …', () => importVideo(file));
  if (!r) return;
  edit((p) => {
    for (const [id, a] of Object.entries(p.assets)) if (a.source === 'video') delete p.assets[id];
    p.assets[r.asset.id] = r.asset; p.video = r.video; p.length = Math.round(r.video.dur * 100) / 100; p.markers = p.markers.filter((m) => m.kind !== 'cut');
    if (p.name === 'Neuer Spot' || p.name === 'Demo-Spot') p.name = file.name.replace(/\.\w+$/, '');
  });
  if (r.sound) { placeAudio(r.sound, { beat: 0, role: 'sfx', name: 'Originalton', loop: false }); toast('Der Originalton liegt auf einer eigenen Spur. Mit „M“ schaltest du ihn stumm.'); }
  void buildThumbs(r.video, () => ui({})).catch(() => {});
  await findCuts();
}
export async function findCuts() {
  const v = project().video;
  if (!v) return;
  const t = await busy('Schnitte werden gesucht …', () => detectCuts(v, (x) => ui({ busy: `Schnitte werden gesucht … ${Math.round(x * 100)} %` })));
  if (!t) return;
  edit((p) => { p.markers = [...p.markers.filter((m) => m.kind !== 'cut'), ...t.map((time, i): Marker => ({ id: uid(), time: time - v.offset, label: `Schnitt ${i + 1}`, kind: 'cut' }))].filter((m) => m.time >= 0).sort((a, b) => a.time - b.time); });
  toast(t.length ? `${t.length} Schnitte gefunden. Der Spot-Assistent kann die Musik daran ausrichten.` : 'Keine harten Schnitte gefunden. Du kannst Marker auch von Hand setzen.');
}
export const cutTimes = (p: Project) => p.markers.filter((m) => m.kind === 'cut').map((m) => m.time);
export const cutHits = (p: Project) => { const c = cutTimes(p); return { hits: c.filter((t) => onBeat(t, p.bpm)).length, total: c.length }; };
export const tempoIdeas = (p: Project) => fitTempo(cutTimes(p), p.length, 80, 145);
export function addMarker(kind: Marker['kind'], time = (engine.songBeat() * 60) / project().bpm) {
  const id = uid();
  edit((p) => { if (kind === 'logo') p.markers = p.markers.filter((m) => m.kind !== 'logo'); p.markers.push({ id, time, kind, label: kind === 'logo' ? 'Logo' : kind === 'cut' ? 'Schnitt' : 'Marker' }); p.markers.sort((a, b) => a.time - b.time); });
}

/* ---------- Spot-Assistent ---------- */
export const newSeed = () => Math.floor(Math.random() * 1e6);
export function buildSpot(o: Omit<SpotOptions, 'cuts' | 'logoAt'>, useCuts: boolean, play = true) {
  const p = project(), logo = p.markers.find((m) => m.kind === 'logo')?.time, cuts = useCuts ? cutTimes(p) : [];
  const s = generateSpot({ ...o, cuts, logoAt: useCuts ? logo : undefined }), was = engine.playing;
  if (was || play) engine.stop();
  engine.live.clear();
  replaceProject(applySpot(p, s), true);
  ui({ dialog: null, view: 'arrange' });
  toast(`${STYLES.find((x) => x.id === s.style)?.name} mit ${s.bpm} BPM ist fertig.${s.cuts ? ` ${s.hits} von ${s.cuts} Schnitten liegen auf dem Beat.` : ''} Strg+Z holt den alten Stand zurück.`);
  if (play || was) void engine.play();
}
export function reroll() { const p = project(); buildSpot({ style: p.style || 'house', length: p.length, seed: newSeed(), energy: 0.65 }, cutTimes(p).length > 0); }

export const fitZoom = (width: number) => { const p = project(); ui({ zoom: clamp((width - 24) / Math.max(endBeat(p), contentEnd(p), 8), 2, 80) }); };
export const assetBlob = (id: Id) => blobs.get(id);
