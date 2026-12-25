/** Aufgenommene Instrumente: viele Einzelaufnahmen je Instrument, gestaffelt nach Tonhöhe und Anschlag.
 *  Gebaut mit tools/instrumente.py aus gemeinfreien Aufnahmen. Geladen wird nur, was gerade gebraucht wird. */
import { type Project, type SpaceId, clamp } from '../model';
import { decode } from './assets';
import type { VoiceHandle } from './synth';

export interface Zone { p: number; v: number; r?: number; f: string; d: number; t?: number; g?: number; a?: number; b?: number; n?: number; e?: number }
interface Index { inst: Record<string, Zone[]>; raum: Record<string, { f: string; g: number; d: number }>; pack?: Record<string, [number, number]> }

export interface Sampled {
  made?: boolean; // vorab gerechnet statt aufgenommen
  name: string; cat: 'Tasten' | 'Streicher' | 'Lead' | 'Fläche' | 'Bass' | 'Effekt'; hint: string; inst: string;
  gain: number; // dB zur Bezugslautheit
  dyn: number; // dB zwischen leisestem und lautestem Anschlag
  split: number[]; // Anschlagstärken, ab denen die nächste Schicht spielt
  atk: number; rel: number;
  soft?: number; // Oktaven, um die leise Töne dumpfer werden
  swell?: number; // langer Ton wächst an (dB), damit gehaltene Akkorde atmen
  end?: boolean; // Aufnahme endet mit der Note (Rückwärts- und Schwell-Effekte)
  glas?: boolean; // gehört zur Glasfamilie
  ring?: boolean; // klingt frei aus, egal wie kurz die Note ist
  range: [number, number];
}
export const SAMPLED: Record<string, Sampled> = {
  'real-piano': { name: 'Konzertflügel', cat: 'Tasten', hint: 'Echter Steinway B, drei Anschlagstärken, klingt natürlich aus', inst: 'piano', gain: 9, dyn: 26, split: [0.5, 0.8], atk: 0, rel: 0.45, soft: 1.6, range: [36, 91] },
  'real-felt': { name: 'Filz-Flügel', cat: 'Tasten', hint: 'Echtes Klavier, leise gespielt und mit Filz gedämpft: nah und intim', inst: 'felt', gain: 10, dyn: 20, split: [], atk: 0, rel: 0.6, soft: 1.2, range: [36, 86] },
  'real-strings': { name: 'Streicherensemble', cat: 'Streicher', hint: 'Echte Geigen, Bratschen, Celli und Bass, lang gestrichen', inst: 'strings', gain: 8, dyn: 20, split: [0.62], atk: 0.09, rel: 0.55, soft: 1.2, swell: 4, range: [36, 88] },
  'real-spic': { name: 'Streicher, kurz', cat: 'Streicher', hint: 'Springender Bogen: treibende Achtel und Sechzehntel', inst: 'spic', gain: 9, dyn: 18, split: [0.62], atk: 0, rel: 0.35, soft: 1, ring: true, range: [36, 88] },
  'real-pizz': { name: 'Streicher, gezupft', cat: 'Streicher', hint: 'Pizzicato: leicht, präzise, neugierig', inst: 'pizz', gain: 9, dyn: 18, split: [0.62], atk: 0, rel: 0.5, soft: 0.8, ring: true, range: [40, 88] },
  'real-horns': { name: 'Hörner', cat: 'Streicher', hint: 'Drei echte Waldhörner für Größe und Wärme', inst: 'horns', gain: 8, dyn: 18, split: [0.65], atk: 0.04, rel: 0.4, soft: 1.4, swell: 3, range: [40, 72] },
  'real-harp': { name: 'Konzertharfe', cat: 'Lead', hint: 'Echte Harfe, schön für Arpeggien und Übergänge', inst: 'harp', gain: 8, dyn: 20, split: [0.6], atk: 0, rel: 1.2, soft: 0.8, ring: true, range: [40, 96] },
  'real-vibes': { name: 'Vibraphon', cat: 'Lead', hint: 'Weich angeschlagen, metallisch schimmernd', inst: 'vibes', gain: 7, dyn: 20, split: [0.6], atk: 0, rel: 0.7, soft: 0.8, range: [53, 89] },
  'real-marimba': { name: 'Marimba, echt', cat: 'Lead', hint: 'Warmes Rosenholz, der Klassiker für Produktfilme', inst: 'marimba', gain: 9, dyn: 18, split: [0.45, 0.8], atk: 0, rel: 0.5, soft: 0.6, ring: true, range: [45, 96] },
  'real-chimes': { name: 'Klangröhren', cat: 'Lead', hint: 'Handchimes: rund und gläsern, ideal fürs Logo', inst: 'chimes', gain: 7, dyn: 18, split: [], atk: 0, rel: 1.4, soft: 1, ring: true, range: [58, 96] },
  'real-glock': { name: 'Glockenspiel', cat: 'Lead', hint: 'Feines Funkeln ganz oben', inst: 'glock', gain: 4, dyn: 20, split: [0.45, 0.8], atk: 0, rel: 1, soft: 0.8, ring: true, range: [76, 103] },
  'cloud-silk': { name: 'Seide', cat: 'Fläche', hint: 'Klangwolke aus echten Streichern und Horn', inst: 'cloud-silk', gain: 7, dyn: 16, split: [], atk: 0.7, rel: 1.6, soft: 1.5, swell: 2, range: [40, 88] },
  'cloud-glass': { name: 'Glas & Licht', cat: 'Fläche', hint: 'Klangwolke aus gestrichenem Vibraphon, Weingläsern und Chimes', inst: 'cloud-glass', glas: true, gain: 6, dyn: 16, split: [], atk: 0.9, rel: 2.2, soft: 1.2, swell: 2, range: [52, 92] },
  'cloud-haze': { name: 'Nebel', cat: 'Fläche', hint: 'Eingefrorener Flügelklang, warm und weit', inst: 'cloud-haze', gain: 7, dyn: 16, split: [], atk: 0.8, rel: 2, soft: 1.5, swell: 2, range: [36, 88] },
  'real-epiano': { name: 'FM-E-Piano', cat: 'Tasten', hint: 'Aufnahmen eines Yamaha TX81Z: das glasige E-Piano aus unzähligen Deep-House-Platten', inst: 'fmp', gain: 9, dyn: 20, split: [0.5, 0.8], atk: 0, rel: 0.4, soft: 1.2, range: [40, 88] },
  'real-orgel': { name: 'House-Orgel', cat: 'Tasten', hint: 'Echte Orgelpfeifen mit hölzernem Anschlag: kurze Akkorde und Riffs, die durchkommen', inst: 'orgel', gain: 8, dyn: 14, split: [], atk: 0, rel: 0.09, soft: 0.8, range: [41, 82] },
  'real-stab': { name: 'Akkord-Stab', cat: 'Tasten', hint: 'Ein ganzer Moll-Akkord auf jeder Taste, wie aus dem alten Sampler. Liebt Echo', inst: 'stab', gain: 9, dyn: 18, split: [0.62], atk: 0, rel: 0.16, soft: 1.6, range: [41, 72] },
  'real-kalimba': { name: 'Kalimba', cat: 'Lead', hint: 'Echte Kalimba aus Tansania: erdig, für Afro House und warme Spots', inst: 'kalimba', gain: 9, dyn: 18, split: [], atk: 0, rel: 0.8, soft: 1, ring: true, range: [54, 83] },
  'real-glas': { name: 'Gläser', cat: 'Lead', hint: 'Echte Wassergläser, sanft bis kräftig angeschlagen: klar, hell, sofort als Glas zu erkennen', inst: 'glas', glas: true, gain: 8, dyn: 18, split: [0.45, 0.75], atk: 0, rel: 0.9, soft: 0.8, ring: true, range: [52, 96] },
  'glas-kristall': { name: 'Kristallglas', cat: 'Lead', hint: 'Echter Anschlag, langer berechneter Ausklang mit leisem Schweben: fürs Logo und für einzelne, kostbare Töne', inst: 'kristall', glas: true, made: true, gain: 7, dyn: 18, split: [0.45, 0.75], atk: 0, rel: 1.6, soft: 0.8, ring: true, range: [50, 98] },
  'real-glasharmonika': { name: 'Glasharmonika', cat: 'Fläche', hint: 'Echte Weingläser, mit nassem Finger gerieben: schwebend, fast wie eine Stimme', inst: 'harmonika', glas: true, gain: 7, dyn: 16, split: [], atk: 0.22, rel: 1.1, soft: 1, swell: 2, range: [51, 93] },
  'real-glasschale': { name: 'Glasschale', cat: 'Tasten', hint: 'Echtes Glas, zwei Oktaven tiefer: wie eine große Schale, ruhig und tief', inst: 'schale', glas: true, gain: 6, dyn: 18, split: [0.6], atk: 0, rel: 1.8, soft: 0.8, ring: true, range: [36, 65] },
  'glas-bass': { name: 'Glasbass', cat: 'Bass', hint: 'Runder Sinus mit gläsernem Anschlag: trägt, ohne den Glasklang zuzudecken', inst: 'glasbass', glas: true, made: true, gain: 9, dyn: 14, split: [0.65], atk: 0, rel: 0.12, soft: 0.6, range: [28, 53] },
  'cloud-klar': { name: 'Klares Glas', cat: 'Fläche', hint: 'Fläche nur aus angeschlagenem und geriebenem Glas: Licht ohne Kitsch', inst: 'cloud-klar', glas: true, gain: 6, dyn: 16, split: [], atk: 0.8, rel: 2.2, soft: 1.2, swell: 2, range: [44, 92] },
  'fx-glasregen': { name: 'Glasregen', cat: 'Effekt', hint: 'Hunderte kleine Glasschläge als Glitzern über Grundton, Quinte und None. Passt zu Dur und Moll', inst: 'glasregen', glas: true, gain: 4, dyn: 16, split: [], atk: 0.5, rel: 1.2, soft: 0.8, range: [48, 73] },
  'fx-glassog': { name: 'Rückwärts-Glas', cat: 'Effekt', hint: 'Gläserner Sog, der genau am Notenende ankommt', inst: 'glassog', glas: true, gain: 7, dyn: 16, split: [], atk: 0.05, rel: 0.02, end: true, range: [48, 84] },
  'bass-rund': { name: 'Bass, rund', cat: 'Bass', hint: 'Weicher Analogbass mit gesättigtem Filter: Deep House, Soul', inst: 'bass-rund', made: true, gain: 9, dyn: 14, split: [0.7], atk: 0, rel: 0.07, soft: 0.8, range: [28, 52] },
  'bass-fett': { name: 'Bass, fett', cat: 'Bass', hint: 'Drei Schwingkreise durch ein altes Vierpolfilter: klassischer House', inst: 'bass-fett', made: true, gain: 9, dyn: 14, split: [0.7], atk: 0, rel: 0.06, soft: 0.8, range: [28, 52] },
  'bass-tech': { name: 'Bass, knackig', cat: 'Bass', hint: 'Kurz, dunkel, mit Biss: Tech House', inst: 'bass-tech', made: true, gain: 9, dyn: 14, split: [0.7], atk: 0, rel: 0.05, soft: 0.8, range: [28, 52] },
  'fx-vinyl': { name: 'Plattenknistern', cat: 'Effekt', hint: 'Staub und Laufrauschen einer alten Platte, ganz leise darunter', inst: 'vinyl', made: true, gain: 6, dyn: 16, split: [], atk: 0.2, rel: 0.5, range: [60, 60] },
  'fx-reverse': { name: 'Rückwärts-Flügel', cat: 'Effekt', hint: 'Sog, der genau am Notenende ankommt', inst: 'reverse', gain: 8, dyn: 16, split: [], atk: 0.05, rel: 0.02, end: true, range: [48, 84] },
  'fx-swell': { name: 'Beckenschwellung', cat: 'Effekt', hint: 'Echtes Becken, schwillt bis zum Notenende an', inst: 'swell', gain: 6, dyn: 16, split: [], atk: 0.05, rel: 0.03, end: true, range: [60, 60] },
};
/** Aufgenommene Drumkits. Pads, die es nicht als Aufnahme gibt, kommen aus dem Ersatz-Kit. */
export const SAMPLED_KITS: Record<string, { name: string; hint: string; inst: string; base: string; mixed?: boolean }> = {
  'kit-glas': { name: 'Glas Kit', hint: 'Klirren, Ticken, Glitzern: jedes Pad aus echtem Glas, nur die Kick hat einen elektronischen Körper', inst: 'kit-glas', mixed: true, base: 'kit-house' },
  'kit-club': { name: 'Club Kit', hint: 'House, wie er im Club klingt: knackige Kick, echte Becken grob digitalisiert, dichter Clap', inst: 'kit-club', mixed: true, base: 'kit-house' },
  'kit-deep': { name: 'Deep Kit', hint: 'Rund und dunkel: weiche Kick, Fingerschnippen, warme Hi-Hats', inst: 'kit-deep', mixed: true, base: 'kit-house' },
  'kit-tech': { name: 'Tech Kit', hint: 'Kurz und hart, damit der Bass Platz hat', inst: 'kit-tech', mixed: true, base: 'kit-techno' },
  'kit-afro': { name: 'Afro Kit', hint: 'Trommeln, Hände und Holz über einer warmen Kick', inst: 'kit-afro', mixed: true, base: 'kit-house' },
  'kit-studio': { name: 'Studio Kit', hint: 'Tiefe Kick, echte Claps, Holz und Shaker: der Klang moderner Produktfilme', inst: 'kit-studio', base: 'kit-house' },
  'kit-soft': { name: 'Atelier Kit', hint: 'Leise, nah und weich: Herzschlag, Fingerspitzen, Hauch', inst: 'kit-soft', base: 'kit-lofi' },
  'kit-orch': { name: 'Orchester-Percussion', hint: 'Echte Konzerttrommeln, Toms und Becken im Raum', inst: 'kit-orch', base: 'kit-cine' },
};

const ROOT = 'instruments/', db = (x: number) => 10 ** (x / 20);
let index: Index = { inst: {}, raum: {} };
const ready = typeof fetch === 'function' && typeof document !== 'undefined' ? fetch(`${ROOT}index.json`).then((r) => (r.ok ? r.json() : index)).then((x: Index) => { index = x; }).catch(() => {}) : Promise.resolve();
const bufs = new Map<string, AudioBuffer>(), jobs = new Map<string, Promise<void>>();
let active = 0; const wait: (() => void)[] = [];
/** Höchstens acht Dateien gleichzeitig, damit der Start flüssig bleibt. */
async function gate<T>(f: () => Promise<T>) { if (active >= 8) await new Promise<void>((ok) => wait.push(ok)); active++; try { return await f(); } finally { active--; wait.shift()?.(); } }
const packs = new Map<string, Promise<Blob>>();
const get = async (path: string) => { const r = await fetch(ROOT + path); if (!r.ok) throw new Error(String(r.status)); return r.blob(); };
/** Eine Aufnahme als Datei. In der Online-Vorschau stecken alle Aufnahmen eines Instruments gebündelt in einer Datei (tools/vorschau.mjs). */
async function raw(path: string): Promise<Blob> {
  const at = index.pack?.[path], name = `${path.split('/')[0]}.bin`;
  if (!at) return get(path);
  let p = packs.get(name);
  if (!p) packs.set(name, (p = get(name).catch((e) => { packs.delete(name); throw e; })));
  return (await p).slice(at[0], at[0] + at[1]);
}
function fetchZone(path: string): Promise<void> {
  if (bufs.has(path)) return Promise.resolve();
  let j = jobs.get(path);
  if (!j) jobs.set(path, (j = gate(async () => { bufs.set(path, await decode(await raw(path))); }).catch(() => {}).finally(() => { jobs.delete(path); })));
  return j;
}

const layerOf = (split: number[], vel: number) => split.reduce((n, s) => n + (vel >= s ? 1 : 0), 0);
/** Beste Aufnahme für Ton und Anschlag. Wiederholte Töne wechseln zwischen Varianten oder Nachbar-Aufnahmen. */
export function chooseZone(zones: Zone[], pitch: number, layer: number, turn: number, have: (z: Zone) => boolean = () => true): Zone | null {
  const l = zones.filter(have);
  if (!l.length) return null;
  const lv = [...new Set(l.map((z) => z.v))].sort((a, b) => Math.abs(a - layer) - Math.abs(b - layer) || b - a)[0], same = l.filter((z) => z.v === lv);
  const dist = (z: Zone) => Math.abs(z.p - pitch), best = Math.min(...same.map(dist)), at = same.filter((z) => dist(z) === best && z.p === same.find((x) => dist(x) === best)!.p);
  if (at.length > 1) return at[turn % at.length];
  if (turn % 2) { const alt = same.filter((z) => z.p !== at[0].p && dist(z) <= 2).sort((a, b) => dist(a) - dist(b))[0]; if (alt) return alt; }
  return at[0];
}

const need = (inst: string, pitch: number, layer: number) => [0, 1, 2].map((k) => chooseZone(index.inst[inst] ?? [], pitch, layer, k)).filter((z): z is Zone => !!z).map((z) => `${inst}/${z.f}`);
/** Lädt alle Aufnahmen, die das Projekt spielt. Meldet die Instrumente, die auch im zweiten Anlauf nicht zu laden waren. */
export async function loadInstruments(p: Project): Promise<string[]> {
  await ready;
  const want = new Set<string>(), gone = new Set<string>();
  for (const t of p.tracks) {
    const clips = [...p.arr.filter((a) => a.track === t.id).map((a) => a.clip), ...t.slots], s = SAMPLED[t.preset], k = SAMPLED_KITS[t.preset];
    if (t.kind === 'audio' || t.sample || (!s && !k)) continue;
    const seen = new Set<string>();
    if (!index.inst[(k ?? s).inst]) { if (clips.some((c) => c?.notes?.length)) gone.add(t.name); continue; }
    for (const c of clips) for (const n of c?.notes ?? []) {
      const l = k ? (n.v >= 0.6 ? 1 : 0) : layerOf(s.split, n.v), key = `${n.p}|${l}`;
      if (seen.has(key)) continue;
      seen.add(key); need((k ?? s).inst, n.p, l).forEach((x) => want.add(x));
    }
  }
  const sp = index.raum[p.master.space ?? 'saal'];
  if (sp) want.add(`raum/${sp.f}`);
  await Promise.all([...want].map(fetchZone));
  const miss = [...want].filter((x) => !bufs.has(x));
  await Promise.all(miss.map(fetchZone));
  for (const x of miss) if (!bufs.has(x)) { const dir = x.split('/')[0]; gone.add(dir === 'raum' ? 'Raumklang' : (p.tracks.find((t) => (SAMPLED[t.preset] ?? SAMPLED_KITS[t.preset])?.inst === dir)?.name ?? dir)); }
  return [...gone];
}
/** Lädt ein Instrument zum Spielen: erst die mittlere Schicht, dann den Rest. */
export async function warmUp(preset: string): Promise<void> {
  await ready;
  const inst = (SAMPLED[preset] ?? SAMPLED_KITS[preset])?.inst, z = index.inst[inst ?? ''] ?? [], main = Math.max(...z.map((x) => x.v));
  if (!inst) return;
  await Promise.all(z.filter((x) => x.v === main).map((x) => fetchZone(`${inst}/${x.f}`)));
}
/** Rundet nur die Aufnahmen für diese Töne ab, z. B. zum Vorhören. */
export async function warmNotes(preset: string, notes: number[], vel = 0.8): Promise<void> {
  await ready;
  const s = SAMPLED[preset], k = SAMPLED_KITS[preset], inst = (s ?? k)?.inst;
  if (inst) await Promise.all(notes.flatMap((p) => need(inst, p, s ? layerOf(s.split, vel) : 1)).map(fetchZone));
}
export function spaceBuffer(id: SpaceId): { buf: AudioBuffer; gain: number } | null { const s = index.raum[id], buf = s && bufs.get(`raum/${s.f}`); return buf ? { buf, gain: db(s.g) } : null; }
export async function loadSpace(id: SpaceId) { await ready; const s = index.raum[id]; if (s) await fetchZone(`raum/${s.f}`); return spaceBuffer(id); }

/** Gestrichene und geblasene Töne schwellen langsam an. So viel Vorlauf überspringt der Sampler, damit der Einsatz auf dem Schlag liegt. */
const leads = new WeakMap<AudioBuffer, number>();
function lead(b: AudioBuffer): number {
  let s = leads.get(b);
  if (s === undefined) {
    const d = b.getChannelData(0), W = 480, env = Array.from({ length: Math.min(200, Math.floor(d.length / W)) }, (_, i) => { let e = 0; for (let k = i * W; k < (i + 1) * W; k++) e += d[k] * d[k]; return Math.sqrt(e / W); }), full = [...env].sort((x, y) => x - y)[Math.floor(env.length * 0.6)] ?? 0;
    leads.set(b, (s = Math.min(0.4, Math.max(0, env.findIndex((e) => e > full * 0.35) * 0.01 - 0.02))));
  }
  return s;
}
/** Kleiner, reproduzierbarer Zufall je Anschlag: kein Ton gleicht exakt dem vorigen. */
const jitter = (n: number, k: number) => { const x = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };

export function playSampled(ctx: BaseAudioContext, out: AudioNode, preset: string, macros: Record<string, number>, pitch: number, vel: number, t: number, dur: number, turn: number, glide = 0): VoiceHandle | null {
  const s = SAMPLED[preset], zones = index.inst[s.inst] ?? [], m = (k: string) => (macros[k] ?? 0.5) - 0.5;
  let z: Zone | null;
  if (s.inst === 'swell') z = zones.filter((x) => bufs.has(`swell/${x.f}`)).sort((a, b) => Math.abs((a.n ?? 9) - dur) - Math.abs((b.n ?? 9) - dur))[0] ?? null;
  else z = chooseZone(zones, pitch, layerOf(s.split, vel), turn, (x) => bufs.has(`${s.inst}/${x.f}`));
  const buf = z && bufs.get(`${s.inst}/${z.f}`);
  if (!z || !buf) { void warmUp(preset); return null; }
  const rate = s.inst === 'swell' ? 1 : 2 ** ((pitch - z.p - (z.t ?? 0) / 100 + jitter(turn, 1) * 0.02) / 12), src = ctx.createBufferSource(), g = ctx.createGain();
  src.buffer = buf; src.playbackRate.value = rate;
  if (glide) { src.playbackRate.setValueAtTime(rate * 2 ** (glide / 12), t); src.playbackRate.exponentialRampToValueAtTime(rate, t + 0.075); }
  const human = s.end ? 0 : jitter(turn, 2) * 0.8, peak = db(s.gain + (z.g ?? 0) - s.dyn * (1 - clamp(vel, 0, 1)) + human), atk = Math.max(0.0015, s.atk * 2 ** (m('atk') * 6) + Math.max(0, m('atk')) * 0.6), rel = s.rel * 2 ** (m('rel') * 5);
  const off = t + Math.max(dur, 0.03), loop = z.b !== undefined, natural = t + buf.duration / rate;
  let node: AudioNode = src;
  // leise Töne sind im Original dumpfer; der Filter gleicht die Stufen zwischen den Schichten aus
  const dark = (s.soft ?? 0) * (1 - vel) - m('cut') * 7;
  if (dark > 0.05) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = -3; f.frequency.value = clamp(15000 * 2 ** -dark * 2 ** (((pitch - 60) / 12) * 0.25), 120, 20000); node.connect(f); node = f; }
  else if (dark < -0.3) { const f = ctx.createBiquadFilter(); f.type = 'highshelf'; f.frequency.value = 3500; f.gain.value = Math.min(9, -dark * 2.6); node.connect(f); node = f; }
  node.connect(g).connect(out);
  if (s.end) { // Höhepunkt der Aufnahme fällt genau auf das Notenende
    const len = buf.duration / rate, start = Math.max(0, len - dur);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + Math.min(0.4 * dur, 0.5)); g.gain.setValueAtTime(peak, off); g.gain.linearRampToValueAtTime(0, off + s.rel);
    src.start(t + Math.max(0, dur - len), start * rate); src.stop(off + s.rel + 0.01); src.onended = () => g.disconnect();
    return { end: off + s.rel, stop(at) { g.gain.cancelScheduledValues(at); g.gain.setTargetAtTime(0, at, 0.02); try { src.stop(at + 0.12); } catch { /* schon beendet */ } } };
  }
  const swell = s.swell && dur > 0.9 ? db(-s.swell) : 1;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak * swell, t + Math.min(atk, Math.max(dur, 0.02)));
  if (swell < 1) g.gain.setTargetAtTime(peak, t + atk, dur * 0.3);
  if (loop) { src.loop = true; src.loopStart = z.a!; src.loopEnd = z.b!; }
  const letGo = s.ring ? Math.max(off, t + 0.25) : off, tail = s.ring ? Math.max(rel, 0.5) : rel, end = loop ? letGo + tail * 1.6 : Math.min(natural, letGo + tail * 1.6);
  if (loop || letGo < natural) g.gain.setTargetAtTime(0, letGo, tail / 3.2);
  src.start(t, s.atk > 0.02 && s.cat === 'Streicher' ? lead(buf) : 0); src.stop(Math.max(t + 0.03, end)); src.onended = () => g.disconnect();
  return { end, stop(at) { g.gain.cancelScheduledValues(at); g.gain.setTargetAtTime(0, at, 0.03); try { src.stop(at + 0.2); } catch { /* schon beendet */ } } };
}

/** Drum-Schlag aus einem aufgenommenen Kit: Schicht nach Anschlag, Varianten im Wechsel. */
export function kitHit(preset: string, pad: number, vel: number, turn: number): { buf: AudioBuffer; gain: number } | null {
  const inst = SAMPLED_KITS[preset]?.inst, z = inst ? index.inst[inst]?.filter((x) => x.p === pad) : undefined;
  if (!z?.length) return null;
  const hit = chooseZone(z, pad, vel >= 0.6 ? 1 : 0, turn, (x) => bufs.has(`${inst}/${x.f}`)), buf = hit && bufs.get(`${inst}/${hit.f}`);
  return buf ? { buf, gain: db(jitter(turn, 3) * 0.7) } : null;
}
export const hasPad = (preset: string, pad: number) => !!index.inst[SAMPLED_KITS[preset]?.inst ?? '']?.some((z) => z.p === pad);
