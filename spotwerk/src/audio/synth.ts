/** Subtraktiver/FM-Synth: eine Stimme pro Note, komplett aus Web-Audio-Knoten (läuft live und offline gleich). */
import { clamp } from '../model';

interface Osc { w: OscillatorType | 'organ' | 'piano' | 'soft'; det?: number; oct?: number; semi?: number; g: number; uni?: number; spread?: number }
interface Env { a: number; d: number; s: number; r: number }
export interface Patch {
  name: string; cat: 'Bass' | 'Tasten' | 'Fläche' | 'Lead' | 'Effekt'; hint: string;
  osc: Osc[]; noise?: number;
  fm?: { ratio: number; depth: number; decay: number; sus: number }[];
  filter: { type?: BiquadFilterType; cut: number; q: number; env: number; key?: number; poles?: 1 | 2 } & Env;
  amp: Env; gain: number; vib?: { rate: number; depth: number; delay: number }; glide?: number; mono?: boolean; hp?: number;
  /** Übergangs-Effekte: Filter und Tonhöhe fahren über die ganze Notenlänge. */
  rise?: { from: number; to: number; pitch: number; fall?: boolean };
  range?: [number, number];
}

const env = (a: number, d: number, s: number, r: number): Env => ({ a, d, s, r });
export const PATCHES: Record<string, Patch> = {
  'bass-sub': { name: 'Sub Bass', cat: 'Bass', hint: 'Reiner Tiefbass, füllt das Fundament', osc: [{ w: 'sine', g: 1 }, { w: 'triangle', g: 0.22 }], filter: { cut: 420, q: 0.5, env: 0.6, ...env(0.004, 0.15, 0.5, 0.08) }, amp: env(0.006, 0.2, 0.85, 0.07), gain: 0.331, mono: true, glide: 0.03, range: [28, 48] },
  'bass-house': { name: 'House Bass', cat: 'Bass', hint: 'Kurz und federnd, klassischer Deep- und Tech-House', osc: [{ w: 'organ', g: 0.75 }, { w: 'square', g: 0.16 }, { w: 'sine', g: 0.5 }], filter: { cut: 380, q: 1.2, env: 2.2, ...env(0.002, 0.14, 0.15, 0.06) }, amp: env(0.003, 0.22, 0.55, 0.05), gain: 0.392, mono: true, range: [28, 50] },
  'bass-acid': { name: 'Acid Bass', cat: 'Bass', hint: 'Zwitschernder Filter, kurze Gleitnoten', osc: [{ w: 'sawtooth', g: 0.8 }], filter: { cut: 260, q: 11, env: 3.6, ...env(0.002, 0.17, 0.04, 0.05) }, amp: env(0.002, 0.24, 0.35, 0.03), gain: 0.71, mono: true, glide: 0.06, range: [31, 55] },
  'bass-reese': { name: 'Reese Bass', cat: 'Bass', hint: 'Breit schwebend und bedrohlich', osc: [{ w: 'sawtooth', g: 0.7, uni: 4, det: 22, spread: 0.5 }, { w: 'sine', g: 0.6 }], filter: { cut: 520, q: 1.4, env: 1, ...env(0.02, 0.5, 0.7, 0.2) }, amp: env(0.01, 0.3, 0.9, 0.14), gain: 0.421, mono: true, range: [26, 46] },
  'bass-rumble': { name: 'Techno Rumble', cat: 'Bass', hint: 'Dunkles Grollen zwischen den Kicks', osc: [{ w: 'sine', g: 1 }, { w: 'sawtooth', g: 0.16, det: 9, uni: 2 }], noise: 0.07, filter: { cut: 170, q: 1.1, env: 0.8, ...env(0.01, 0.12, 0.6, 0.08) }, amp: env(0.012, 0.15, 0.8, 0.08), gain: 0.352, range: [26, 42] },
  'bass-808': { name: '808 Bass', cat: 'Bass', hint: 'Langer Hip-Hop-Sub mit Gleiten', osc: [{ w: 'sine', g: 1 }, { w: 'triangle', g: 0.35 }], filter: { cut: 900, q: 0.6, env: 1.4, ...env(0.002, 0.25, 0.2, 0.2) }, amp: env(0.003, 1.3, 0.35, 0.18), gain: 0.3, mono: true, glide: 0.07, range: [28, 48] },
  'bass-pop': { name: 'Pop Bass', cat: 'Bass', hint: 'Warmer Allrounder, gut unter Sprache', osc: [{ w: 'triangle', g: 0.8 }, { w: 'sawtooth', g: 0.22 }, { w: 'sine', g: 0.4 }], filter: { cut: 520, q: 0.8, env: 1.6, ...env(0.003, 0.2, 0.3, 0.1) }, amp: env(0.004, 0.35, 0.6, 0.08), gain: 0.366, mono: true, range: [28, 50] },

  'keys-rhodes': { name: 'E-Piano', cat: 'Tasten', hint: 'Warmes, glockiges Rhodes', osc: [{ w: 'sine', g: 0.85 }, { w: 'triangle', g: 0.12, oct: 1 }], fm: [{ ratio: 1, depth: 0.9, decay: 0.7, sus: 0.25 }, { ratio: 14, depth: 0.22, decay: 0.06, sus: 0 }], filter: { cut: 3600, q: 0.4, env: 0.5, key: 0.4, ...env(0.001, 0.4, 0.4, 0.3) }, amp: env(0.003, 1.6, 0.25, 0.28), gain: 0.234, vib: { rate: 4.6, depth: 2, delay: 0.2 }, range: [48, 76] },
  'keys-piano': { name: 'House Piano', cat: 'Tasten', hint: 'Helles 90er-Klavier für Akkord-Stabs', osc: [{ w: 'piano', g: 0.8, uni: 2, det: 5, spread: 0.5 }], fm: [{ ratio: 3, depth: 0.35, decay: 0.05, sus: 0 }], filter: { cut: 2400, q: 0.3, env: 1.6, key: 0.6, ...env(0.001, 0.35, 0.2, 0.2) }, amp: env(0.002, 1.1, 0.12, 0.16), gain: 0.477, hp: 110, range: [48, 84] },
  'keys-felt': { name: 'Filz-Klavier', cat: 'Tasten', hint: 'Leise, intim, emotional', osc: [{ w: 'soft', g: 0.9, uni: 2, det: 4, spread: 0.4 }], noise: 0.012, filter: { cut: 1100, q: 0.3, env: 1.3, key: 0.6, ...env(0.004, 0.5, 0.2, 0.4) }, amp: env(0.007, 2.1, 0.06, 0.5), gain: 0.28, range: [43, 84] },
  'keys-organ': { name: 'Orgel', cat: 'Tasten', hint: 'Durchsetzungsfähige House-Orgel', osc: [{ w: 'organ', g: 0.7 }, { w: 'organ', g: 0.2, oct: 1 }], filter: { cut: 2600, q: 0.4, env: 0.6, ...env(0.001, 0.12, 0.6, 0.1) }, amp: env(0.003, 0.2, 0.75, 0.07), gain: 0.396, range: [48, 79] },
  'keys-stab': { name: 'Techno Stab', cat: 'Tasten', hint: 'Dunkler Akkord-Schlag, liebt Delay', osc: [{ w: 'sawtooth', g: 0.6, uni: 3, det: 14, spread: 0.7 }, { w: 'square', g: 0.2, oct: -1 }], filter: { cut: 420, q: 3, env: 2.6, ...env(0.002, 0.16, 0.05, 0.14) }, amp: env(0.002, 0.26, 0.05, 0.14), gain: 0.646, hp: 140, range: [48, 76] },

  'pad-warm': { name: 'Warme Fläche', cat: 'Fläche', hint: 'Weicher Teppich, trägt die Stimmung', osc: [{ w: 'sawtooth', g: 0.5, uni: 4, det: 15, spread: 0.9 }, { w: 'triangle', g: 0.3, oct: -1 }], filter: { cut: 850, q: 0.5, env: 0.9, key: 0.3, ...env(0.8, 1.5, 0.6, 1) }, amp: env(0.45, 1, 0.85, 0.9), gain: 0.464, hp: 130, range: [48, 79] },
  'pad-super': { name: 'Supersaw', cat: 'Fläche', hint: 'Breite Hymnen-Akkorde für den Höhepunkt', osc: [{ w: 'sawtooth', g: 0.6, uni: 7, det: 24, spread: 1 }, { w: 'sawtooth', g: 0.14, oct: 1, uni: 2, det: 12, spread: 1 }], filter: { cut: 3200, q: 0.4, env: 0.9, key: 0.3, ...env(0.004, 0.5, 0.6, 0.25) }, amp: env(0.006, 0.5, 0.8, 0.22), gain: 0.446, hp: 170, range: [52, 84] },
  'pad-strings': { name: 'Streicher', cat: 'Fläche', hint: 'Orchestral, für Emotion und Größe', osc: [{ w: 'sawtooth', g: 0.5, uni: 5, det: 13, spread: 0.9 }], filter: { cut: 1900, q: 0.4, env: 0.5, key: 0.5, ...env(0.25, 1, 0.8, 0.5) }, amp: env(0.16, 0.5, 0.92, 0.4), gain: 0.54, vib: { rate: 5.2, depth: 6, delay: 0.35 }, hp: 110, range: [43, 84] },
  'pad-air': { name: 'Luft & Glas', cat: 'Fläche', hint: 'Schwebend, edel, für Luxus und Beauty', osc: [{ w: 'sine', g: 0.6, uni: 3, det: 8, spread: 1 }, { w: 'triangle', g: 0.14, oct: 1, uni: 2, det: 9, spread: 1 }], noise: 0.028, fm: [{ ratio: 2, depth: 0.25, decay: 1.5, sus: 0.4 }], filter: { cut: 3000, q: 0.3, env: 0.5, ...env(0.9, 1, 0.8, 1.2) }, amp: env(0.6, 1, 0.85, 1.4), gain: 0.286, hp: 180, range: [55, 88] },

  'lead-pluck': { name: 'Pluck', cat: 'Lead', hint: 'Kurze, tanzende Töne für Melodien', osc: [{ w: 'sawtooth', g: 0.5, uni: 2, det: 9, spread: 0.6 }, { w: 'triangle', g: 0.4 }], filter: { cut: 700, q: 1.4, env: 3, key: 0.5, ...env(0.001, 0.13, 0.05, 0.16) }, amp: env(0.002, 0.32, 0.03, 0.2), gain: 1.03, hp: 160, range: [60, 91] },
  'lead-mallet': { name: 'Marimba', cat: 'Lead', hint: 'Holzig und freundlich, typisch für Produktspots', osc: [{ w: 'sine', g: 0.9 }, { w: 'sine', g: 0.16, oct: 2 }], fm: [{ ratio: 3.9, depth: 0.7, decay: 0.03, sus: 0 }], filter: { cut: 5000, q: 0.3, env: 0, ...env(0.001, 0.1, 1, 0.2) }, amp: env(0.002, 0.42, 0.01, 0.2), gain: 0.499, range: [55, 91] },
  'lead-bell': { name: 'Glocken', cat: 'Lead', hint: 'Klar und funkelnd, ideal fürs Logo', osc: [{ w: 'sine', g: 0.8, uni: 2, det: 4, spread: 0.7 }], fm: [{ ratio: 3.5, depth: 1.1, decay: 0.5, sus: 0.05 }, { ratio: 1, depth: 0.2, decay: 1, sus: 0.1 }], filter: { cut: 8000, q: 0.2, env: 0, ...env(0.001, 0.1, 1, 0.5) }, amp: env(0.002, 1.5, 0.02, 0.9), gain: 0.45, range: [60, 96] },
  'lead-saw': { name: 'Rave Lead', cat: 'Lead', hint: 'Laut und direkt, für Energie', osc: [{ w: 'sawtooth', g: 0.6, uni: 4, det: 17, spread: 0.6 }, { w: 'square', g: 0.16, oct: -1 }], filter: { cut: 1900, q: 1.6, env: 1.7, key: 0.4, ...env(0.003, 0.3, 0.4, 0.15) }, amp: env(0.004, 0.3, 0.7, 0.12), gain: 0.748, glide: 0.035, mono: true, vib: { rate: 5.4, depth: 9, delay: 0.25 }, hp: 200, range: [57, 88] },
  'lead-braam': { name: 'Trailer-Braam', cat: 'Lead', hint: 'Der große, düstere Trailer-Schlag', osc: [{ w: 'sawtooth', g: 0.7, uni: 6, det: 28, spread: 0.9 }, { w: 'sawtooth', g: 0.4, oct: -1, uni: 2, det: 12 }, { w: 'sine', g: 0.5, oct: -1 }], filter: { cut: 260, q: 1.2, env: 3.4, ...env(0.12, 1.1, 0.25, 0.8) }, amp: env(0.03, 1.4, 0.55, 0.9), gain: 0.581, range: [31, 55] },

  'fx-riser': { name: 'Riser', cat: 'Effekt', hint: 'Baut Spannung auf, über die ganze Notenlänge', osc: [{ w: 'sawtooth', g: 0.12, uni: 3, det: 30, spread: 1 }], noise: 0.5, rise: { from: 260, to: 9500, pitch: 12 }, filter: { type: 'bandpass', cut: 1000, q: 1.1, env: 0, poles: 1, ...env(0, 0, 1, 0.05) }, amp: env(0.01, 0, 1, 0.04), gain: 1.1, range: [48, 72] },
  'fx-fall': { name: 'Downlifter', cat: 'Effekt', hint: 'Fällt nach dem Höhepunkt ab', osc: [{ w: 'sine', g: 0.2 }], noise: 0.5, rise: { from: 8000, to: 180, pitch: -24, fall: true }, filter: { type: 'bandpass', cut: 1000, q: 0.8, env: 0, poles: 1, ...env(0, 0, 1, 0.1) }, amp: env(0.003, 0, 1, 0.1), gain: 1.09, range: [48, 72] },
};

export const MACROS: { id: string; name: string; hint: string }[] = [
  { id: 'cut', name: 'Helligkeit', hint: 'Öffnet oder schließt den Filter: links dumpf, rechts strahlend' },
  { id: 'res', name: 'Resonanz', hint: 'Betont die Filterfrequenz: rechts pfeift und zwitschert es' },
  { id: 'env', name: 'Biss', hint: 'Wie stark sich der Filter bei jedem Anschlag öffnet' },
  { id: 'atk', name: 'Anschlag', hint: 'Links sofort da, rechts weich eingeblendet' },
  { id: 'rel', name: 'Ausklang', hint: 'Wie lange der Ton nach dem Loslassen nachklingt' },
  { id: 'wid', name: 'Breite', hint: 'Verstimmung und Stereobreite: rechts wird es groß' },
];

const waves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>();
const PARTIALS: Record<string, number[]> = {
  organ: [0, 1, 0.75, 0.42, 0.28, 0, 0.12, 0, 0.1],
  piano: [0, 1, 0.62, 0.48, 0.34, 0.3, 0.2, 0.12, 0.14, 0.08, 0.07, 0.05, 0.05, 0.03],
  soft: [0, 1, 0.42, 0.16, 0.09, 0.05, 0.03, 0.015],
};
function wave(ctx: BaseAudioContext, id: string) {
  let m = waves.get(ctx);
  if (!m) waves.set(ctx, (m = new Map()));
  let w = m.get(id);
  if (!w) { const im = Float32Array.from(PARTIALS[id]); m.set(id, (w = ctx.createPeriodicWave(new Float32Array(im.length), im))); }
  return w;
}
const noiseBufs = new Map<number, AudioBuffer>();
export function noiseBuffer(ctx: BaseAudioContext) {
  let b = noiseBufs.get(ctx.sampleRate);
  if (!b) {
    b = ctx.createBuffer(2, ctx.sampleRate * 3, ctx.sampleRate);
    let s = 1234567;
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) { s = (Math.imul(s, 1103515245) + 12345) | 0; d[i] = ((s >>> 8) & 0xffff) / 32768 - 1; } }
    noiseBufs.set(ctx.sampleRate, b);
  }
  return b;
}

export interface VoiceHandle { stop(t: number): void; end: number }
const hz = (p: number) => 440 * 2 ** ((p - 69) / 12);

export function playVoice(ctx: BaseAudioContext, out: AudioNode, patch: Patch, macros: Record<string, number>, pitch: number, vel: number, t: number, dur: number, glideFrom?: number): VoiceHandle {
  const m = (k: string) => (macros[k] ?? 0.5) - 0.5; // -0.5..0.5
  const f = patch.filter, a = patch.amp;
  const cutMul = 2 ** (m('cut') * 7), q = clamp(f.q * 2 ** (m('res') * 5), 0.1, 22), envAmt = f.env * (1 + m('env') * 2);
  const atk = Math.max(0.001, a.a * 2 ** (m('atk') * 8) + Math.max(0, m('atk')) * 0.25), rel = Math.max(0.012, a.r * 2 ** (m('rel') * 6)), dec = a.d * 2 ** (m('rel') * 3);
  const wid = 1 + m('wid') * 1.8;
  const off = t + Math.max(dur, 0.02), nyq = ctx.sampleRate * 0.45, freq = hz(pitch);

  const amp = ctx.createGain(), peak = patch.gain * (0.25 + 0.75 * vel);
  amp.gain.setValueAtTime(0, t);
  const atkEnd = t + atk;
  // Hüllkurve: linearer Anstieg, exponentieller Abfall; Loslassen auch mitten im Anstieg knackfrei
  if (off > atkEnd) {
    amp.gain.linearRampToValueAtTime(peak, atkEnd);
    if (dec > 0) amp.gain.setTargetAtTime(peak * a.s, atkEnd, dec / 3);
  } else amp.gain.linearRampToValueAtTime(peak * ((off - t) / atk), off);
  amp.gain.setTargetAtTime(0, off, rel / 3.5);
  const end = off + rel * 2 + 0.02;

  const key = 2 ** (((pitch - 60) / 12) * (f.key ?? 0));
  const base = clamp(f.cut * cutMul * key, 30, nyq), top = clamp(base * 2 ** (envAmt * (0.55 + 0.45 * vel)), 30, nyq), sus = clamp(base * 2 ** (envAmt * f.s), 30, nyq);
  const filters = Array.from({ length: f.poles ?? 2 }, (_, i) => {
    const n = ctx.createBiquadFilter();
    n.type = f.type ?? 'lowpass';
    n.frequency.automationRate = 'k-rate'; // alle 2,7 ms neu berechnen statt je Sample: spart viel Rechenzeit
    n.Q.value = n.type === 'lowpass' ? (i === 0 ? 20 * Math.log10(Math.max(q, 0.5)) : -3) : q; // Tiefpass-Q ist in dB
    if (patch.rise) {
      const e = clamp(patch.rise.to * cutMul, 40, nyq);
      n.frequency.setValueAtTime(clamp(patch.rise.from * cutMul, 40, nyq), t);
      n.frequency.exponentialRampToValueAtTime(e, off);
    } else {
      n.frequency.setValueAtTime(f.a > 0.02 ? base : top, t);
      if (f.a > 0.02) n.frequency.exponentialRampToValueAtTime(top, t + f.a);
      n.frequency.setTargetAtTime(sus, t + f.a, Math.max(0.01, f.d / 3));
    }
    return n;
  });
  if (patch.rise) { // Lautstärke folgt der Fahrt
    amp.gain.cancelScheduledValues(t);
    amp.gain.setValueAtTime(patch.rise.fall ? peak : peak * 0.04, t);
    if (patch.rise.fall) amp.gain.setTargetAtTime(0, t, (off - t) / 3); else amp.gain.exponentialRampToValueAtTime(peak, off);
    amp.gain.setTargetAtTime(0, off, 0.012);
  }
  const mix = ctx.createGain();
  let node: AudioNode = mix;
  for (const n of filters) { node.connect(n); node = n; }
  if (patch.hp) { const h = ctx.createBiquadFilter(); h.type = 'highpass'; h.frequency.value = patch.hp; node.connect(h); node = h; }
  node.connect(amp).connect(out);

  const sources: AudioScheduledSourceNode[] = [];
  const pitchMods: AudioParam[] = [], detunes: AudioParam[] = [];
  let left: AudioNode | null = null, right: AudioNode | null = null;
  const side = (s: -1 | 1, spread: number) => {
    const have = s < 0 ? left : right;
    if (have) return have;
    const p = ctx.createStereoPanner(); p.pan.value = clamp(s * spread * wid, -1, 1); p.connect(mix);
    if (s < 0) left = p; else right = p;
    return p;
  };
  for (const o of patch.osc) {
    const n = o.uni ?? 1, target = freq * 2 ** ((o.oct ?? 0) + (o.semi ?? 0) / 12);
    for (let i = 0; i < n; i++) {
      const x = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
      const osc = ctx.createOscillator();
      if (o.w in PARTIALS) osc.setPeriodicWave(wave(ctx, o.w)); else osc.type = o.w as OscillatorType;
      if (glideFrom !== undefined && patch.glide) {
        osc.frequency.setValueAtTime(target * (hz(glideFrom) / freq), t);
        osc.frequency.exponentialRampToValueAtTime(target, t + patch.glide);
      } else osc.frequency.setValueAtTime(target, t);
      if (patch.rise) osc.frequency.exponentialRampToValueAtTime(target * 2 ** (patch.rise.pitch / 12), off);
      osc.detune.value = x * (o.det ?? 0) * wid + (n > 1 ? ((i * 7919) % 5) - 2 : 0);
      const g = ctx.createGain(); g.gain.value = o.g / Math.sqrt(n);
      osc.connect(g).connect(n > 1 && o.spread && Math.abs(x) > 0.01 ? side(x < 0 ? -1 : 1, o.spread) : mix);
      // Unison-Stimmen leicht versetzt starten, damit sie nicht im Gleichschritt loslaufen
      osc.start(t + (n > 1 ? ((i * 37) % 11) * 0.00021 : 0));
      sources.push(osc); pitchMods.push(osc.frequency); detunes.push(osc.detune);
    }
  }
  for (const x of patch.fm ?? []) {
    const mod = ctx.createOscillator(), g = ctx.createGain();
    mod.frequency.value = Math.min(freq * x.ratio, nyq);
    const depth = x.depth * freq * Math.min(x.ratio, 4) * (0.4 + 0.6 * vel) * 2 ** (m('env') * 2);
    g.gain.setValueAtTime(depth, t); g.gain.setTargetAtTime(depth * x.sus, t, x.decay / 2);
    mod.connect(g); pitchMods.forEach((p) => g.connect(p));
    mod.start(t); sources.push(mod);
  }
  if (patch.vib) {
    const l = ctx.createOscillator(), g = ctx.createGain();
    l.frequency.value = patch.vib.rate;
    g.gain.setValueAtTime(0, t); g.gain.setTargetAtTime(patch.vib.depth, t + patch.vib.delay, 0.2);
    l.connect(g); detunes.forEach((d) => g.connect(d)); l.start(t); sources.push(l);
  }
  if (patch.noise) {
    const n = ctx.createBufferSource(), g = ctx.createGain();
    n.buffer = noiseBuffer(ctx); n.loop = true; g.gain.value = patch.noise;
    n.connect(g).connect(mix); n.start(t, (pitch * 0.137) % 2); sources.push(n);
  }
  sources.forEach((s) => s.stop(end));
  sources[0].onended = () => amp.disconnect();
  return {
    end,
    stop(at) {
      amp.gain.cancelScheduledValues(at); amp.gain.setTargetAtTime(0, at, 0.012);
      sources.forEach((s) => { try { s.stop(at + 0.09); } catch { /* schon beendet */ } });
    },
  };
}
