/** Audiodateien: laden, speichern (IndexedDB), dekodieren, an Tempo und Tonhöhe anpassen. */
import { type AssetMeta, type Id, type Project, uid } from '../model';
import { activity, stretch } from './dsp';

export const RATE = 48000;
const buffers = new Map<Id, AudioBuffer>(), warps = new Map<string, AudioBuffer>(), peaksCache = new Map<Id, Float32Array>(), speech = new Map<Id, [number, number][]>();
export const blobs = new Map<Id, Blob>();

const idb = new Promise<IDBDatabase | null>((ok) => {
  try {
    const r = indexedDB.open('spotwerk', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('blobs'); r.result.createObjectStore('state'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ok(null);
  } catch { ok(null); }
});
export async function dbPut(store: 'blobs' | 'state', key: string, val: unknown) {
  const db = await idb;
  if (!db) return;
  await new Promise<void>((ok) => { try { const t = db.transaction(store, 'readwrite'); t.objectStore(store).put(val, key); t.oncomplete = () => ok(); t.onerror = t.onabort = () => ok(); } catch { ok(); } });
}
export async function dbGet<T>(store: 'blobs' | 'state', key: string): Promise<T | undefined> {
  const db = await idb;
  if (!db) return undefined;
  return new Promise((ok) => { try { const r = db.transaction(store).objectStore(store).get(key); r.onsuccess = () => ok(r.result as T); r.onerror = () => ok(undefined); } catch { ok(undefined); } });
}
export async function dbPrune(keep: Set<string>) {
  const db = await idb;
  if (!db) return;
  const s = db.transaction('blobs', 'readwrite').objectStore('blobs'), r = s.getAllKeys();
  r.onsuccess = () => r.result.forEach((k) => { if (!keep.has(String(k))) s.delete(k); });
}

let decoder: OfflineAudioContext | null = null;
export async function decode(blob: Blob): Promise<AudioBuffer> {
  decoder ??= new OfflineAudioContext(2, 1, RATE); // dekodiert und wandelt gleich nach 48 kHz
  return decoder.decodeAudioData(await blob.arrayBuffer());
}

export interface LibItem { id: string; file: string; name: string; cat: string; tags: string[]; dur: number; bpm?: number; beats?: number; src: string }
let lib: Promise<LibItem[]> | null = null;
export const library = () => (lib ??= fetch('sounds/index.json').then((r) => (r.ok ? r.json() : [])).catch(() => []));
export const builtinUrl = (file: string) => `sounds/${encodeURIComponent(file)}`;

export const getBuffer = (id: Id) => buffers.get(id);
export async function loadAsset(meta: AssetMeta): Promise<AudioBuffer | null> {
  const hit = buffers.get(meta.id);
  if (hit) return hit;
  try {
    let blob = blobs.get(meta.id);
    if (!blob && meta.builtin) { const r = await fetch(builtinUrl(meta.builtin)); if (!r.ok) throw new Error(String(r.status)); blob = await r.blob(); }
    if (!blob) blob = await dbGet<Blob>('blobs', meta.id);
    if (!blob) return null;
    if (!meta.builtin) blobs.set(meta.id, blob);
    const b = await decode(blob);
    buffers.set(meta.id, b);
    return b;
  } catch { return null; }
}
/** Lädt alles, was das Projekt braucht. Liefert die Namen fehlender Dateien. */
export async function loadAll(p: Project): Promise<string[]> {
  const res = await Promise.all(Object.values(p.assets).filter((a) => a.source !== 'video').map(async (a) => ((await loadAsset(a)) ? null : a.name)));
  return res.filter((x): x is string => !!x);
}
export async function addAsset(blob: Blob, meta: Omit<AssetMeta, 'id' | 'dur'>): Promise<AssetMeta> {
  const b = await decode(blob), id = uid();
  buffers.set(id, b); blobs.set(id, blob);
  await dbPut('blobs', id, blob);
  return { ...meta, id, dur: b.duration };
}
export async function builtinAsset(i: LibItem): Promise<AssetMeta | null> {
  const meta: AssetMeta = { id: `cc0-${i.id}`, name: i.name, source: 'cc0', license: 'CC0 1.0 (gemeinfrei)', url: i.src.startsWith('http') ? i.src : undefined, dur: i.dur, bpm: i.bpm, builtin: i.file };
  return (await loadAsset(meta)) ? meta : null;
}

/** Liest Tempoangaben aus Dateinamen von Sample-Packs, z. B. „Tech_Loop_126bpm_Am.wav". */
export function bpmFromName(name: string): number | undefined {
  const m = name.match(/(\d{2,3}(?:[.,]\d+)?)\s*[-_ ]?bpm/i) ?? name.match(/bpm\s*[-_ ]?(\d{2,3}(?:[.,]\d+)?)/i) ?? name.match(/(?:^|[ _-])(\d{2,3})(?=[ _-])/);
  const v = m ? parseFloat(m[1].replace(',', '.')) : NaN;
  return v >= 60 && v <= 190 ? v : undefined;
}

const toBuffer = (ch: Float32Array[], rate: number) => { const b = new AudioBuffer({ numberOfChannels: ch.length, length: ch[0].length, sampleRate: rate }); ch.forEach((c, i) => b.copyToChannel(c as Float32Array<ArrayBuffer>, i)); return b; };
/** Puffer, der mit playbackRate = 2^(semis/12) abgespielt im Zieltempo läuft. */
export function warped(id: Id, speed: number, semis: number): AudioBuffer | undefined {
  const src = buffers.get(id);
  if (!src) return undefined;
  const s = speed / 2 ** (semis / 12);
  if (Math.abs(s - 1) < 0.0008) return src;
  const key = `${id}|${s.toFixed(4)}`;
  let w = warps.get(key);
  if (!w) {
    if (warps.size > 40) warps.delete(warps.keys().next().value!);
    w = toBuffer(stretch(Array.from({ length: src.numberOfChannels }, (_, i) => src.getChannelData(i)), s, src.sampleRate), src.sampleRate);
    warps.set(key, w);
  }
  return w;
}

export const PEAK_RATE = 200; // Werte pro Sekunde
export function peaks(id: Id): Float32Array | null {
  const hit = peaksCache.get(id), b = buffers.get(id);
  if (hit || !b) return hit ?? null;
  const step = Math.round(b.sampleRate / PEAK_RATE), out = new Float32Array(Math.ceil(b.length / step));
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) { const k = (i / step) | 0, v = Math.abs(d[i]); if (v > out[k]) out[k] = v; } }
  peaksCache.set(id, out);
  return out;
}
export function speechOf(id: Id): [number, number][] {
  const hit = speech.get(id), b = buffers.get(id);
  if (hit || !b) return hit ?? [];
  const s = activity(Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)), b.sampleRate);
  speech.set(id, s);
  return s;
}
