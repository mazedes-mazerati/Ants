/** Export: Mixdown, Einzelspuren, Lautheit, fertiges Video. */
import { AudioBufferSource, BlobSource, BufferTarget, EncodedPacketSink, EncodedVideoPacketSource, Input, ALL_FORMATS, Mp4OutputFormat, Output, WebMOutputFormat, getFirstEncodableAudioCodec, type AudioCodec } from 'mediabunny';
import { type Project, TARGETS, type TargetId, fmtTime, noteName } from '../model';
import { loadAnalog } from './analog/node';
import { ANALOG } from './analog/presets';
import { RATE, blobs, dbGet, loadAll } from './assets';
import { type Loudness, normalize, wav, zip } from './dsp';
import { COMP_LATENCY, Rig } from './rig';
import { SAMPLED, SAMPLED_KITS, loadInstruments } from './sampler';

/** Für eine Einzelspur reicht es, sie selbst zu rechnen, dazu nur, was sie steuert: Kicks fürs Pumpen, Sprache fürs Absenken. */
function only(p: Project, id: string): Project {
  const me = p.tracks.find((t) => t.id === id), keep = new Set(p.tracks.filter((t) => t.id === id || (me?.pump && t.kind === 'drums') || (me?.role === 'music' && t.role === 'voice')).map((t) => t.id));
  return { ...p, tracks: p.tracks.filter((t) => keep.has(t.id)), arr: p.arr.filter((a) => keep.has(a.track)) };
}
export async function mixdown(p: Project, seconds: number, solo?: string): Promise<Float32Array<ArrayBuffer>[]> {
  if (solo) p = only(p, solo);
  const [, gone] = await Promise.all([loadAll(p), loadInstruments(p)]);
  if (gone.length) throw new Error(`Aufnahmen für ${gone.join(', ')} konnten nicht geladen werden. Läuft Spotwerk noch (npm start)? Danach bitte noch einmal exportieren.`);
  const lat = Math.round(2 * COMP_LATENCY * RATE), n = Math.round(seconds * RATE), ctx = new OfflineAudioContext(2, n + lat, RATE), rig = new Rig(ctx, false);
  if (p.tracks.some((t) => ANALOG[t.preset] && !t.sample && p.arr.some((a) => a.track === t.id)) && !(await loadAnalog(ctx))) throw new Error('Dieser Browser kann die Pulte nicht rechnen. Bitte in aktuellem Chrome, Edge, Firefox oder Safari exportieren.');
  rig.sync(p, solo); rig.master.connect(ctx.destination);
  // Abschnittsweise einplanen, damit nie der ganze Spot gleichzeitig im Audiograph hängt
  const end = (seconds * p.bpm) / 60, beat = (sec: number) => (sec * p.bpm) / 60, step = 1, ahead = 0.25;
  if (typeof ctx.suspend === 'function') {
    rig.range(p, 0, Math.min(end, beat(step + ahead)));
    for (let k = 1; k * step + ahead < seconds; k++) void ctx.suspend(k * step).then(() => { rig.range(p, beat(k * step + ahead), Math.min(end, beat((k + 1) * step + ahead))); return ctx.resume(); });
  } else rig.range(p, 0, end); // Firefox kann Offline-Rendering nicht anhalten
  const b = await ctx.startRendering(), ch = [0, 1].map((c) => b.getChannelData(c).slice(lat, lat + n));
  const f = Math.min(n, Math.round(0.02 * RATE)); // letzte 20 ms ausblenden, damit das Ende nicht knackt
  for (const c of ch) for (let i = 0; i < f; i++) c[n - 1 - i] *= i / f;
  return ch;
}
export interface Mix { ch: Float32Array<ArrayBuffer>[]; before: Loudness; after: Loudness; reduction: number; seconds: number }
export async function master(p: Project, seconds: number, target: TargetId): Promise<Mix> {
  return finish(await mixdown(p, seconds), seconds, target);
}
/** Bringt einen fertigen Mix auf Ziel-Lautheit. */
export function finish(ch: Float32Array<ArrayBuffer>[], seconds: number, target: TargetId): Mix {
  const t = TARGETS[target], r = normalize(ch, RATE, t.lufs, t.peak);
  return { ch, seconds, ...r };
}
export const wavBlob = (ch: Float32Array[]) => new Blob([wav(ch, RATE, 24)], { type: 'audio/wav' });

const safe = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '_') || 'Spot';
export const fileBase = (p: Project) => safe(p.name);
/** Einzelspuren für die Weiterverarbeitung, alle gleich lang. */
export async function stems(p: Project, seconds: number, step: (s: string) => void): Promise<Blob> {
  const files: { name: string; data: Uint8Array }[] = [];
  let i = 1;
  for (const t of p.tracks) {
    if (t.mute || !p.arr.some((a) => a.track === t.id)) continue;
    step(`Spur „${t.name}“`);
    files.push({ name: `${String(i++).padStart(2, '0')}_${safe(t.name)}.wav`, data: wav(await mixdown(p, seconds, t.id), RATE, 24) });
  }
  files.push({ name: 'Rechtenachweis.txt', data: new TextEncoder().encode(rights(p, seconds)) });
  return zip(files);
}

/** Hinweise, wo die Herkunft einer Datei zum gewählten Einsatz nicht passt. */
export function rightsWarnings(p: Project, target: TargetId): string[] {
  const src = new Set(used(p).map((a) => a.source)), out: string[] = [];
  if (used(p).some((a) => a.source === 'elevenlabs' && a.license.startsWith('Eleven Music')) && TARGETS[target].broadcast) out.push('Dieser Spot enthält Musik von ElevenLabs. Eleven Music ist in den Selbstbedienungs-Tarifen nicht für TV und Radio freigegeben, dafür braucht es einen Enterprise-Vertrag.');
  if (src.has('artlist')) out.push('Artlist: Für Kundenarbeit und Werbung ist eine Pro-Lizenz (oder höher) nötig, die Social-Lizenz deckt das nicht ab.');
  if (src.has('import')) out.push('Eigene Importe: Bitte prüfe, ob die Lizenz des Sample-Packs Werbung erlaubt.');
  return out;
}
const used = (p: Project) => {
  const ids = new Set<string>();
  for (const a of p.arr) if (a.clip.audio) ids.add(a.clip.audio.asset);
  for (const t of p.tracks) if (p.arr.some((a) => a.track === t.id)) { Object.values(t.pads).forEach((x) => ids.add(x)); if (t.sample) ids.add(t.sample.asset); }
  return Object.values(p.assets).filter((a) => ids.has(a.id));
};
export function rights(p: Project, seconds: number) {
  const real = [...new Set(p.tracks.filter((t) => !t.sample && p.arr.some((a) => a.track === t.id)).map((t) => (SAMPLED[t.preset] ?? SAMPLED_KITS[t.preset])?.name).filter(Boolean))];
  const names = { spotwerk: 'Spotwerk', cc0: 'Gemeinfrei', import: 'Eigener Import', elevenlabs: 'ElevenLabs', artlist: 'Artlist', video: 'Video' };
  return [`RECHTENACHWEIS · ${p.name}`, `Länge ${fmtTime(seconds)} · ${p.bpm} BPM · Grundton ${noteName(p.root).replace(/-?\d+$/, '')}`, `Erstellt am ${new Date().toLocaleDateString('de-DE')}`, '',
    'Noten, Synthesizer und elektronische Drumkits: in Spotwerk erzeugt, keine fremden Aufnahmen.',
    ...(real.length ? [`Aufgenommene Instrumente (${real.join(', ')}): Versilian Community Sample Library und VSCO 2 Community Edition, CC0 1.0, gemeinfrei, auch für Werbung in TV und Radio.`] : []), '', ...(used(p).length ? ['Verwendete Audiodateien:'] : ['Keine weiteren Audiodateien verwendet.']),
    ...used(p).map((a) => `- ${a.name} | ${names[a.source]} | ${a.license}${a.url ? ` | ${a.url}` : ''}${a.prompt ? ` | Prompt: ${a.prompt}` : ''}`), '', 'Diese Liste hilft beim Dokumentieren, ersetzt aber keine rechtliche Prüfung.'].join('\n');
}

/** Legt die Musik unter das Video. Das Bild wird unverändert kopiert, nicht neu kodiert. */
export async function videoWithMusic(p: Project, ch: Float32Array<ArrayBuffer>[], seconds: number): Promise<{ blob: Blob; ext: string; codec: string }> {
  const v = p.video;
  if (!v) throw new Error('Es ist kein Video geladen.');
  const file = blobs.get(v.asset) ?? (await dbGet<Blob>('blobs', v.asset));
  if (!file) throw new Error('Die Videodatei ist nicht mehr da. Bitte lade sie noch einmal.');
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS }), track = await input.getPrimaryVideoTrack(), codec = await track?.getCodec();
  if (!track || !codec) throw new Error('Dieses Videoformat kann nicht gelesen werden.');
  const mp4 = codec === 'avc' || codec === 'hevc' || codec === 'av1';
  const wish: AudioCodec[] = mp4 ? ['aac', 'mp3', 'opus'] : ['opus', 'vorbis'];
  const ac = await getFirstEncodableAudioCodec(wish, { numberOfChannels: 2, sampleRate: RATE, bitrate: 256000 });
  if (!ac) throw new Error('Dieser Browser kann keinen Ton fürs Video kodieren. Nimm Chrome oder Edge, oder exportiere WAV.');
  const out = new Output({ format: mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target: new BufferTarget() });
  const vs = new EncodedVideoPacketSource(codec), as = new AudioBufferSource({ codec: ac, bitrate: 256000 });
  out.addVideoTrack(vs, { rotation: await track.getRotation() }); out.addAudioTrack(as);
  await out.start();
  const cfg = await track.getDecoderConfig(), sink = new EncodedPacketSink(track), len = Math.min(seconds, v.dur);
  const buf = new AudioBuffer({ numberOfChannels: 2, length: Math.round(len * RATE), sampleRate: RATE });
  ch.forEach((c, i) => buf.copyToChannel(c.subarray(0, buf.length), i));
  const audio = as.add(buf).then(() => as.close());
  let first = true, t0 = 0;
  for await (const pk of sink.packets()) {
    if (first) t0 = Math.min(0, pk.timestamp);
    // Dekodier-Reihenfolge: ab hier könnten Bilder auf Verworfenes verweisen, also ganz aufhören
    if (pk.timestamp - t0 >= len) break;
    await vs.add(t0 ? pk.clone({ timestamp: pk.timestamp - t0 }) : pk, first && cfg ? { decoderConfig: cfg } : undefined);
    first = false;
  }
  vs.close(); await audio; await out.finalize();
  const ext = mp4 ? 'mp4' : 'webm';
  return { blob: new Blob([out.target.buffer!], { type: `video/${ext}` }), ext, codec: ac };
}

type Downloads = { save(o: { filename: string; data: Blob }): Promise<unknown> };
/** In der Online-Vorschau laufen Downloads über claude.ai, lokal ganz normal über den Browser. */
const hosted = (globalThis as { claude?: { use?(n: string): Promise<Downloads | null> } }).claude?.use?.('downloads').catch(() => null);
export async function save(blob: Blob, name: string) {
  const d = await hosted;
  if (d) { try { await d.save({ filename: name, data: blob }); } catch { throw new Error('Das Speichern wurde nicht bestätigt.'); } return; }
  const a = document.createElement('a'), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
