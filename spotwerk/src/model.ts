/** Datenmodell. Musik wird in Beats gerechnet, Bild (Marker, Video) in Sekunden. */
export type Id = string;

/** Tonhöhe, Start, Länge (Beats), Stärke 0..1. Die Zusätze machen aus einem kurzen Muster eines, das sich über viele Takte verändert. */
export interface Note {
  p: number; s: number; l: number; v: number;
  rep?: number; // Wiederholen: so oft schnell hintereinander (2 bis 8)
  slope?: number; // Wiederholungen werden lauter (bis 1) oder leiser (bis -1)
  prob?: number; // Chance 0..1, dass der Schlag kommt
  every?: [number, number]; // [2, 4] = nur in der zweiten von je vier Runden
  off?: number; // vor (-) oder hinter (+) dem Raster, in Beats
  gl?: number; // Gleiten: beginnt so viele Halbtöne daneben und rutscht auf den Ton
  tune?: number; // Schlagzeug: Tonhöhe in Halbtönen
  m?: Record<string, number>; // Klangregler nur für diesen Schritt
}

export interface AudioRef {
  asset: Id;
  offset: number; // Startpunkt in der Quelle (s)
  gain: number; // dB
  /** stretch = Tempo folgt dem Projekt, Tonhöhe bleibt · repitch = wie Schallplatte · off = Originaltempo */
  mode: 'off' | 'stretch' | 'repitch';
  bpm: number; // Tempo der Quelle (nur für stretch/repitch)
  semis: number;
  fadeIn: number;
  fadeOut: number;
}

export interface Clip {
  id: Id; name: string; color: number; len: number; loop: boolean; notes?: Note[]; audio?: AudioRef;
  of?: string; // gehört zu diesem Muster (sonst zählt der Name): Änderungen am Muster wandern im Arrangement mit
}

/** Ein Clip an einer Stelle im Arrangement. Ist `len` länger als der Clip, wird er wiederholt. */
export interface Placement {
  id: Id; track: Id; start: number; len: number; clip: Clip;
  shift?: number; // so viele Beats sind am Clip-Anfang weggeschnitten
  sweep?: [number, number]; // Filterfahrt: 0 = zu, 1 = offen
  ramp?: [number, number]; // Lautstärke-Verlauf in dB
}

export type Kind = 'drums' | 'synth' | 'audio';
export type Role = 'music' | 'voice' | 'sfx'; // voice senkt die Musik automatisch ab

export interface Fx { low: number; mid: number; high: number; filter: number; drive: number; comp: number }

export interface Track {
  id: Id; name: string; color: number; kind: Kind; role: Role;
  preset: string;
  macros: Record<string, number>; // 0..1, 0.5 = wie im Preset
  pads: Record<number, Id>; // eigene Samples auf Drum-Pads
  sample?: { asset: Id; root: number }; // Synth-Spur als Sampler
  synth?: { p?: Record<string, number>; c?: [string, string][] }; // Pulte: eigene Reglerstellungen und Kabel über dem Klang
  fx: Fx; vol: number; pan: number; mute: boolean; solo: boolean; rev: number; dly: number; pump: number;
  slots: (Clip | null)[];
}

export interface Marker { id: Id; time: number; label: string; kind: 'cut' | 'cue' | 'logo' }
export interface VideoRef { asset: Id; name: string; dur: number; offset: number; width: number; height: number; fps: number }
export type Source = 'spotwerk' | 'cc0' | 'import' | 'elevenlabs' | 'artlist' | 'video';
export interface AssetMeta { id: Id; name: string; source: Source; license: string; url?: string; dur: number; bpm?: number; prompt?: string; builtin?: string }

/** Live-Griff auf die ganze Musik, z. B. „Bass raus" vor dem Höhepunkt. Sprache und Effekte bleiben unberührt. */
export interface Move { id: Id; kind: MoveId; start: number; len: number; over?: number } // over: Beats, bis eine Fahrt am Ziel ist

export interface Project {
  version: 1; name: string; bpm: number; swing: number; root: number; scale: ScaleId; length: number;
  tracks: Track[]; scenes: string[]; arr: Placement[]; markers: Marker[]; video: VideoRef | null;
  assets: Record<Id, AssetMeta>;
  master: { vol: number; glue: number; tone: number; target: TargetId; duck: number; space?: SpaceId };
  loop: { on: boolean; start: number; end: number };
  style: string; seed: number;
  groove?: GrooveId; moves?: Move[];
}

export const SCALES = {
  minor: { name: 'Moll', steps: [0, 2, 3, 5, 7, 8, 10] },
  major: { name: 'Dur', steps: [0, 2, 4, 5, 7, 9, 11] },
  dorian: { name: 'Dorisch', steps: [0, 2, 3, 5, 7, 9, 10] },
  phrygian: { name: 'Phrygisch', steps: [0, 1, 3, 5, 7, 8, 10] },
  mixolydian: { name: 'Mixolydisch', steps: [0, 2, 4, 5, 7, 9, 10] },
} as const;
export type ScaleId = keyof typeof SCALES;
export const NOTES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'H'];
export const noteName = (p: number) => NOTES[((p % 12) + 12) % 12] + (Math.floor(p / 12) - 1);

/** Griffe, die man gedrückt hält oder ins Arrangement schreibt. */
export const MOVES = {
  low: { name: 'Bass raus', hint: 'Nimmt alles Tiefe weg. Kommt es zurück, wirkt der Einsatz doppelt so groß', over: 0 },
  close: { name: 'Zudrehen', hint: 'Die Musik taucht langsam ab, wie durch eine Wand', over: 8 },
  rise: { name: 'Hochziehen', hint: 'Dünnt von unten aus und baut Spannung auf', over: 8 },
  echo: { name: 'Echo-Wurf', hint: 'Wirft die Musik ins Echo, das nach dem Loslassen weiterläuft', over: 1 },
  wash: { name: 'Weite', hint: 'Lässt alles in den Raum davonschweben', over: 2 },
  eighth: { name: 'Stottern', hint: 'Wiederholt die letzte Achtel', over: 0 },
  sixteenth: { name: 'Wirbel', hint: 'Wiederholt das letzte Sechzehntel', over: 0 },
  brake: { name: 'Bremse', hint: 'Bremst wie ein Plattenspieler bis zum Stillstand', over: 2 },
} as const;
export type MoveId = keyof typeof MOVES;

/** Wie sich das Raster bewegt. Die Stärke kommt aus `swing`. Kicks auf dem Schlag bleiben immer gerade. */
export const GROOVES = {
  swing: { name: 'Swing', hint: 'Jedes zweite Sechzehntel kommt später: der klassische Drumcomputer-Swing' },
  jack: { name: 'Jack', hint: 'Ungleicher Swing mit leiseren Zwischenschlägen, funky und federnd' },
  lean: { name: 'Zurückgelehnt', hint: 'Clap, Hi-Hats und Töne sitzen einen Hauch hinter der Kick' },
  push: { name: 'Schub', hint: 'Off-Beats kommen etwas früher und kräftiger, das treibt' },
  hand: { name: 'Handgespielt', hint: 'Kleine Ungenauigkeiten in Zeit und Stärke, wie von echten Händen' },
} as const;
export type GrooveId = keyof typeof GROOVES;
/** Fester Zufall 0..1 aus Zahlen: Was man hört, wird auch genau so exportiert. */
export const dice = (...n: number[]) => { let x = 0.137; for (const v of n) { x = Math.sin((x + v) * 127.1 + 311.7) * 43758.5453; x -= Math.floor(x); } return x; };
/** Verschiebung (Beats) und Stärke-Faktor für einen Schlag auf Beat `b`. */
export function grooveAt(id: GrooveId, a: number, b: number, p: number, kick: boolean): [number, number] {
  const six = Math.round(b * 4), on = Math.abs(b * 4 - six) < 0.05, k = ((six % 4) + 4) % 4, odd = on && k % 2 === 1;
  if (a <= 0 || (kick && !odd)) return [0, 1];
  if (id === 'jack') return odd ? [a * (k === 3 ? 0.14 : 0.1), 1 - a * (k === 1 ? 0.32 : 0.16)] : [0, k === 2 ? 1 + a * 0.08 : 1];
  if (id === 'lean') return [a * (odd ? 0.1 : 0.026), 1];
  if (id === 'push') return odd ? [a * 0.05, 1 - a * 0.15] : k === 2 ? [-a * 0.018, 1 + a * 0.14] : [0, 1];
  if (id === 'hand') return [(odd ? a * 0.045 : 0) + (dice(b, p) - 0.4) * a * 0.034, 1 + (dice(p, b) - 0.5) * a * 0.36];
  return [odd ? a * 0.125 : 0, 1];
}

/** Lautheitsziele. TV folgt EBU R128 / R128 s1 (Kurzform). Online-Werte sind übliche Praxis, keine Norm. */
export const TARGETS = {
  tv: { name: 'TV Europa (EBU R128)', lufs: -23, peak: -1, broadcast: true },
  us: { name: 'TV USA (ATSC A/85)', lufs: -24, peak: -2, broadcast: true },
  web: { name: 'YouTube & Social', lufs: -14, peak: -1, broadcast: false },
  podcast: { name: 'Web-Player & Podcast', lufs: -16, peak: -1, broadcast: false },
} as const;
export type TargetId = keyof typeof TARGETS;

/** Der gemeinsame Raum für alle Hall-Anteile. */
export const SPACES = {
  studio: { name: 'Studio', hint: 'Kurz und nah, gut unter Sprache' },
  saal: { name: 'Konzertsaal', hint: 'Warm und groß, für echte Instrumente' },
  weite: { name: 'Weite', hint: 'Sehr lang, schwebend, für ruhige Bilder' },
} as const;
export type SpaceId = keyof typeof SPACES;

export const COLORS = ['#ff7a5c', '#ffb14a', '#f2d64b', '#a9d65c', '#5fcf9a', '#55c6d9', '#6fa8ff', '#a48bff', '#e58bdc', '#c9b79c'];
export const LENGTHS = [6, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 360];
export const lengthName = (s: number) => (s >= 120 && s % 60 === 0 ? `${s / 60} min` : `${String(+s.toFixed(2)).replace('.', ',')} s`);

export const PADS: { p: number; name: string }[] = [
  { p: 36, name: 'Kick' }, { p: 38, name: 'Snare' }, { p: 39, name: 'Clap' }, { p: 42, name: 'Hi-Hat zu' },
  { p: 46, name: 'Hi-Hat offen' }, { p: 70, name: 'Shaker' }, { p: 37, name: 'Rim' }, { p: 56, name: 'Perc' },
  { p: 45, name: 'Tom' }, { p: 51, name: 'Ride' }, { p: 49, name: 'Crash' }, { p: 60, name: 'Impact' },
];

/** Farbe für eine neue Spur: die bisher am seltensten benutzte. */
export const trackColor = (tracks: Track[]) => COLORS.map((_, i) => [tracks.filter((t) => t.color === i).length, i]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][1];

let counter = 0;
export const uid = (): Id => Date.now().toString(36) + (counter++).toString(36) + Math.random().toString(36).slice(2, 6);
export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const dbToGain = (db: number) => (db <= -60 ? 0 : 10 ** (db / 20));
export const gainToDb = (g: number) => (g <= 1e-7 ? -140 : 20 * Math.log10(g));

/** Reproduzierbarer Zufall (mulberry32): gleicher Seed, gleicher Spot. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SCENES = 8;
export const flatFx = (): Fx => ({ low: 0, mid: 0, high: 0, filter: 0, drive: 0, comp: 0 });

export function newTrack(kind: Kind, over: Partial<Track> = {}): Track {
  return {
    id: uid(), name: kind === 'drums' ? 'Drums' : kind === 'synth' ? 'Synth' : 'Audio', color: 0, kind, role: 'music',
    preset: kind === 'drums' ? 'kit-house' : kind === 'synth' ? 'keys-rhodes' : '', macros: {}, pads: {}, fx: flatFx(),
    vol: -6, pan: 0, mute: false, solo: false, rev: 0, dly: 0, pump: 0, slots: Array(SCENES).fill(null), ...over,
  };
}

/** Neuer Klang auf einer Spur. Eigene Einstellungen des alten Klangs gehen mit ihm. */
export function setPreset(t: Track, id: string) { if (t.preset === id && !t.sample) return; t.preset = id; delete t.sample; delete t.synth; }
export function newProject(over: Partial<Project> = {}): Project {
  return {
    version: 1, name: 'Neuer Spot', bpm: 120, swing: 0, root: 9, scale: 'minor', length: 30, tracks: [],
    scenes: Array.from({ length: SCENES }, (_, i) => `Szene ${i + 1}`), arr: [], markers: [], video: null, assets: {},
    master: { vol: 0, glue: 0.4, tone: 0, target: 'web', duck: -9 }, loop: { on: false, start: 0, end: 16 }, style: '', seed: 1, ...over,
  };
}

export const endBeat = (p: Project) => (p.length * p.bpm) / 60;
export const contentEnd = (p: Project) => p.arr.reduce((m, a) => Math.max(m, a.start + a.len), 0);
export const cloneClip = (c: Clip, over: Partial<Clip> = {}): Clip => ({ ...structuredClone(c), id: uid(), ...over });

export function inScale(p: number, root: number, scale: ScaleId) {
  return (SCALES[scale].steps as readonly number[]).includes((((p - root) % 12) + 12) % 12);
}
export function snapToScale(p: number, root: number, scale: ScaleId) {
  for (const d of [0, -1, 1, -2, 2]) if (inScale(p + d, root, scale)) return p + d;
  return p;
}
export function fmtTime(s: number) {
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${m}:${r.toFixed(2).padStart(5, '0').replace('.', ',')}`;
}
