/** Video laden, Vorschaubilder und Schnitte erkennen. Alles läuft lokal im Browser. */
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';
import { type AssetMeta, type VideoRef, uid } from './model';
import { addAsset, blobs, dbGet, dbPut } from './audio/assets';
import { pickCuts } from './tempofit';

let url: string | null = null, urlFor = '';
export async function videoUrl(v: VideoRef): Promise<string | null> {
  if (urlFor === v.asset) return url;
  const b = blobs.get(v.asset) ?? (await dbGet<Blob>('blobs', v.asset));
  if (!b) return null;
  blobs.set(v.asset, b);
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(b); urlFor = v.asset;
  return url;
}
const thumbs = new Map<string, HTMLCanvasElement[]>();
export const thumbsOf = (id: string) => thumbs.get(id);

/** Liefert kleine Bilder in fester Schrittweite: schnell über WebCodecs, sonst über das <video>-Element. */
async function* frames(file: Blob, w: number, step: number, dur: number): AsyncGenerator<{ t: number; c: HTMLCanvasElement | OffscreenCanvas }> {
  try {
    const track = await new Input({ source: new BlobSource(file), formats: ALL_FORMATS }).getPrimaryVideoTrack();
    if (track && (await track.canDecode())) {
      const times = Array.from({ length: Math.floor(dur / step) }, (_, i) => i * step);
      for await (const f of new CanvasSink(track, { width: w, poolSize: 2 }).canvasesAtTimestamps(times)) if (f) yield { t: f.timestamp, c: f.canvas };
      return;
    }
  } catch { /* weiter mit dem <video>-Element */ }
  const v = document.createElement('video'), u = URL.createObjectURL(file);
  v.muted = true; v.preload = 'auto'; v.src = u;
  await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('Dieses Video kann der Browser nicht abspielen. MP4 (H.264) und WebM funktionieren am zuverlässigsten.')); });
  const c = document.createElement('canvas'); c.width = w; c.height = Math.round((w * v.videoHeight) / v.videoWidth);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  try { for (let t = 0; t < dur; t += step) { v.currentTime = t; await new Promise((ok) => (v.onseeked = ok)); g.drawImage(v, 0, 0, c.width, c.height); yield { t, c }; } } finally { URL.revokeObjectURL(u); }
}

export interface VideoImport { video: VideoRef; asset: AssetMeta; sound: AssetMeta | null }
export async function importVideo(file: File): Promise<VideoImport> {
  const v = document.createElement('video'), u = URL.createObjectURL(file);
  v.preload = 'metadata'; v.muted = true; v.src = u;
  await new Promise((ok, no) => { v.onloadedmetadata = ok; v.onerror = () => no(new Error('Dieses Video kann der Browser nicht abspielen. MP4 (H.264) und WebM funktionieren am zuverlässigsten.')); });
  let dur = v.duration, fps = 25;
  const width = v.videoWidth, height = v.videoHeight;
  URL.revokeObjectURL(u);
  try {
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS }), t = await input.getPrimaryVideoTrack();
    if (t) { const s = await t.computePacketStats(120); if (s.averagePacketRate > 1) fps = Math.round(s.averagePacketRate * 1000) / 1000; dur = Math.round((await t.computeDuration()) * fps) / fps; } // Bildspur zählt, der Ton ist oft etwas länger
  } catch { /* Metadaten des <video>-Elements genügen */ }
  if (!Number.isFinite(dur) || dur <= 0) throw new Error('Die Länge des Videos lässt sich nicht lesen.');
  const id = uid();
  blobs.set(id, file); await dbPut('blobs', id, file);
  let sound: AssetMeta | null = null;
  try { sound = await addAsset(file, { name: 'Originalton', source: 'import', license: 'Tonspur deines Videos' }); } catch { /* stummes Video */ }
  return { video: { asset: id, name: file.name, dur, offset: 0, width, height, fps }, asset: { id, name: file.name, source: 'video', license: 'Dein Video', dur }, sound };
}

export async function buildThumbs(v: VideoRef, onStep?: () => void) {
  if (thumbs.has(v.asset)) return;
  const file = blobs.get(v.asset) ?? (await dbGet<Blob>('blobs', v.asset)), list: HTMLCanvasElement[] = [];
  if (!file) return;
  thumbs.set(v.asset, list);
  for await (const f of frames(file, 120, Math.max(0.25, v.dur / 60), v.dur)) {
    const c = document.createElement('canvas'); c.width = f.c.width; c.height = f.c.height; c.getContext('2d')!.drawImage(f.c, 0, 0); list.push(c);
    if (list.length % 6 === 0) onStep?.();
  }
  onStep?.();
}

export async function detectCuts(v: VideoRef, progress: (x: number) => void): Promise<number[]> {
  const file = blobs.get(v.asset) ?? (await dbGet<Blob>('blobs', v.asset));
  if (!file) throw new Error('Die Videodatei ist nicht mehr da. Bitte lade sie noch einmal.');
  const W = 40, H = 24, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!, step = 1 / Math.min(30, Math.max(12, v.fps));
  let prev: Uint8ClampedArray | null = null;
  const diff: { t: number; d: number }[] = [];
  for await (const f of frames(file, 80, step, v.dur)) {
    g.drawImage(f.c, 0, 0, W, H);
    const px = g.getImageData(0, 0, W, H).data;
    if (prev) { let d = 0; for (let i = 0; i < px.length; i += 4) d += Math.abs(px[i] - prev[i]) + Math.abs(px[i + 1] - prev[i + 1]) + Math.abs(px[i + 2] - prev[i + 2]); diff.push({ t: f.t, d: d / (W * H * 3) }); }
    prev = px.slice() as Uint8ClampedArray;
    if (diff.length % 15 === 0) progress(f.t / v.dur);
  }
  return pickCuts(diff);
}
