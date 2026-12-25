/** Drum-Synthese: jeder Klang wird als Puffer berechnet. Keine Samples, keine Lizenzfragen. */
import { rng } from '../model';

const SR = 48000;
type Buf = Float32Array<ArrayBuffer>;
const mk = (sec: number): Buf => new Float32Array(Math.ceil(sec * SR));

class Biquad {
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  constructor(type: 'lp' | 'hp' | 'bp', f: number, q = 0.707) { this.set(type, f, q); }
  set(type: 'lp' | 'hp' | 'bp', f: number, q = 0.707) {
    const w = (2 * Math.PI * Math.min(f, SR * 0.45)) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
    if (type === 'lp') { this.b1 = (1 - c) / a0; this.b0 = this.b2 = this.b1 / 2; }
    else if (type === 'hp') { this.b1 = -(1 + c) / a0; this.b0 = this.b2 = -this.b1 / 2; }
    else { this.b0 = al / a0; this.b1 = 0; this.b2 = -al / a0; }
    this.a1 = (-2 * c) / a0; this.a2 = (1 - al) / a0;
  }
  run(x: number) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

function finish(b: Buf, peak: number): Buf {
  let m = 1e-9;
  for (const x of b) m = Math.max(m, Math.abs(x));
  const g = peak / m, fade = Math.min(480, b.length);
  for (let i = 0; i < b.length; i++) b[i] *= g;
  for (let i = 0; i < fade; i++) b[b.length - 1 - i] *= i / fade;
  return b;
}

interface KickP { f0: number; f1: number; sweep: number; decay: number; click: number; drive: number; hold?: number }
function kick({ f0, f1, sweep, decay, click, drive, hold = 0.02 }: KickP): Buf {
  const b = mk(hold + decay * 5), r = rng(3), hp = new Biquad('bp', 3800, 0.6);
  let ph = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR;
    const f = f1 + (f0 - f1) * (0.75 * Math.exp(-t / sweep) + 0.25 * Math.exp(-t / (sweep * 4)));
    ph += (2 * Math.PI * f) / SR;
    const amp = t < hold ? 1 : Math.exp(-(t - hold) / decay);
    const body = Math.tanh(Math.sin(ph) * (1 + drive * 5)) / Math.tanh(1 + drive * 5);
    b[i] = body * amp + hp.run(r() * 2 - 1) * click * 3 * Math.exp(-t / 0.004);
  }
  return finish(b, 0.95);
}

function clap(tone: number, tail: number, seed = 5): Buf {
  const b = mk(tail * 6 + 0.05), r = rng(seed), bp = new Biquad('bp', tone, 1.3), hp = new Biquad('hp', 600);
  for (let i = 0; i < b.length; i++) {
    const t = i / SR;
    let e = 0;
    for (const d of [0, 0.0105, 0.021]) if (t >= d) e = Math.max(e, Math.exp(-(t - d) / 0.0045));
    if (t >= 0.03) e = Math.max(e, 0.75 * Math.exp(-(t - 0.03) / tail));
    b[i] = Math.tanh(hp.run(bp.run(r() * 2 - 1)) * e * 5);
  }
  return finish(b, 0.8);
}

function snare(tone: number, noise: number, decay: number, bright: number): Buf {
  const b = mk(decay * 6), r = rng(8), hp = new Biquad('hp', 1400), lp = new Biquad('lp', bright);
  let p1 = 0, p2 = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR, bend = 1 + 0.9 * Math.exp(-t / 0.012);
    p1 += (2 * Math.PI * tone * bend) / SR; p2 += (2 * Math.PI * tone * 1.62 * bend) / SR;
    const body = (Math.sin(p1) + 0.5 * Math.sin(p2)) * Math.exp(-t / 0.07);
    const n = lp.run(hp.run(r() * 2 - 1)) * noise * (0.7 * Math.exp(-t / decay) + 0.5 * Math.exp(-t / 0.018));
    b[i] = Math.tanh((body * 0.7 + n) * 1.6);
  }
  return finish(b, 0.85);
}

/** Metallischer Klang aus sechs Rechteck-Oszillatoren plus Rauschen (Prinzip der klassischen Drumcomputer). */
function metal(decay: number, hpf: number, noise: number, tune = 1, seed = 11, hit = 0): Buf {
  const b = mk(Math.min(decay * 6, 4)), r = rng(seed), hp = new Biquad('hp', hpf, 0.8), hp2 = new Biquad('hp', hpf * 0.9), bp = new Biquad('bp', 9500, 0.5);
  const fr = [205.3, 304.4, 369.6, 522.7, 540, 800].map((f) => f * tune * 1.9), ph = fr.map(() => r());
  for (let i = 0; i < b.length; i++) {
    const t = i / SR;
    let s = 0;
    for (let k = 0; k < 6; k++) { ph[k] += fr[k] / SR; if (ph[k] >= 1) ph[k] -= 1; s += ph[k] < 0.5 ? 1 : -1; }
    const n = r() * 2 - 1;
    const x = (s / 6) * (1 - noise) + n * noise;
    const e = Math.min(1, t / 0.0006) * (Math.exp(-t / decay) + hit * Math.exp(-t / 0.012));
    b[i] = (hp2.run(hp.run(x)) + 0.35 * bp.run(x)) * e;
  }
  return finish(b, 0.6);
}

function shaker(decay: number): Buf {
  const b = mk(decay * 5), r = rng(21), bp = new Biquad('bp', 7200, 0.9);
  for (let i = 0; i < b.length; i++) {
    const t = i / SR, e = t < 0.018 ? (t / 0.018) ** 2 : Math.exp(-(t - 0.018) / decay);
    b[i] = bp.run(r() * 2 - 1) * e;
  }
  return finish(b, 0.45);
}

function tone(f: number, decay: number, bend: number, partials: [number, number][], noise = 0, seed = 31): Buf {
  const b = mk(decay * 6), r = rng(seed), bp = new Biquad('bp', f * 6, 1), ph = partials.map(() => 0);
  for (let i = 0; i < b.length; i++) {
    const t = i / SR, k = 1 + bend * Math.exp(-t / 0.025);
    let s = 0;
    partials.forEach(([m, a], j) => { ph[j] += (2 * Math.PI * f * m * k) / SR; s += Math.sin(ph[j]) * a * Math.exp((-t / decay) * (1 + j * 0.6)); });
    b[i] = s + bp.run(r() * 2 - 1) * noise * Math.exp(-t / 0.008);
  }
  return finish(b, 0.7);
}

/** Impact: tiefer Schlag, Rauschfahne und Sub-Drop. Für Logo und Übergänge. */
function impact(size: number, dark: number): Buf {
  const b = mk(size * 4), r = rng(77), lp = new Biquad('lp', 6000), hp = new Biquad('hp', 28);
  let ph = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR;
    if (i % 64 === 0) lp.set('lp', 180 + dark * 7000 * Math.exp(-t / (size * 0.35)));
    ph += (2 * Math.PI * (30 + 75 * Math.exp(-t / 0.14))) / SR;
    const s = Math.tanh(Math.sin(ph) * 2.2) * Math.exp(-t / (size * 0.75));
    b[i] = hp.run(s + lp.run(r() * 2 - 1) * 1.1 * (Math.exp(-t / 0.05) + 0.45 * Math.exp(-t / size)));
  }
  return finish(b, 0.95);
}

type Voice = () => Buf;
type Kit = Record<number, Voice>;
const common: Kit = {
  37: () => tone(1720, 0.018, 0.1, [[1, 1], [1.51, 0.6]], 0.8),
  45: () => tone(118, 0.17, 0.55, [[1, 1], [1.6, 0.25]], 0.25),
  49: () => metal(0.95, 4200, 0.62, 1.13, 14, 1.2),
  51: () => metal(0.42, 5200, 0.22, 1.42, 15, 0.8),
  56: () => tone(330, 0.09, 0.28, [[1, 1], [1.48, 0.35], [2.4, 0.18]], 0.35),
  60: () => impact(0.9, 0.7),
  70: () => shaker(0.035),
};
export const KITS: Record<string, { name: string; hint: string; kit: Kit }> = {
  'kit-house': { name: 'House Kit', hint: 'Runde Kick, breite Clap, offene Hats', kit: { ...common,
    36: () => kick({ f0: 235, f1: 49, sweep: 0.018, decay: 0.15, click: 0.35, drive: 0.22, hold: 0.045 }), 38: () => snare(196, 0.9, 0.09, 9500), 39: () => clap(1250, 0.095), 42: () => metal(0.03, 7600, 0.38), 46: () => metal(0.17, 7000, 0.42) } },
  'kit-techno': { name: 'Techno Kit', hint: 'Harte, verzerrte Kick und metallische Hats', kit: { ...common,
    36: () => kick({ f0: 330, f1: 46, sweep: 0.014, decay: 0.17, click: 0.55, drive: 0.75, hold: 0.06 }), 38: () => snare(220, 1.2, 0.07, 12000), 39: () => clap(1700, 0.06, 6), 42: () => metal(0.022, 8600, 0.2, 1.2), 46: () => metal(0.13, 8000, 0.25, 1.2), 56: () => tone(510, 0.06, 0.5, [[1, 1], [1.41, 0.7], [2.76, 0.4]], 0.5) } },
  'kit-808': { name: '808 Kit', hint: 'Langer Sub-Boom, knackige Snare', kit: { ...common,
    36: () => kick({ f0: 165, f1: 43, sweep: 0.016, decay: 0.36, click: 0.28, drive: 0.3, hold: 0.05 }), 38: () => snare(178, 1.1, 0.12, 11000), 39: () => clap(1050, 0.13), 42: () => metal(0.02, 8200, 0.3, 1.05), 46: () => metal(0.24, 7600, 0.35, 1.05), 56: () => tone(545, 0.13, 0, [[1, 1], [1.48, 0.9]], 0.1) } },
  'kit-pop': { name: 'Pop Kit', hint: 'Trocken und klar, mischt sich gut unter Sprache', kit: { ...common,
    36: () => kick({ f0: 190, f1: 56, sweep: 0.012, decay: 0.09, click: 0.5, drive: 0.12, hold: 0.025 }), 38: () => snare(212, 1.0, 0.11, 10500), 39: () => clap(1450, 0.075, 7), 42: () => metal(0.026, 7000, 0.55), 46: () => metal(0.15, 6400, 0.55) } },
  'kit-cine': { name: 'Cinematic Kit', hint: 'Große Trommeln, Taiko-Schläge, Impacts', kit: { ...common,
    36: () => kick({ f0: 120, f1: 41, sweep: 0.03, decay: 0.42, click: 0.45, drive: 0.35, hold: 0.03 }), 38: () => tone(92, 0.3, 0.6, [[1, 1], [1.58, 0.45], [2.24, 0.2]], 1.4), 39: () => snare(130, 1.3, 0.22, 5200), 42: () => shaker(0.05), 46: () => metal(0.4, 5000, 0.7, 0.8), 45: () => tone(72, 0.42, 0.5, [[1, 1], [1.5, 0.3]], 0.9), 60: () => impact(1.5, 1) } },
  'kit-lofi': { name: 'Lo-Fi Kit', hint: 'Weich und gedämpft', kit: { ...common,
    36: () => kick({ f0: 130, f1: 52, sweep: 0.016, decay: 0.12, click: 0.12, drive: 0.35 }), 38: () => snare(185, 0.7, 0.1, 4200), 39: () => clap(900, 0.07, 9), 42: () => metal(0.024, 5200, 0.7, 0.9), 46: () => metal(0.12, 5000, 0.7, 0.9) } },
};
/** Mischungsverhältnis und Stereo-Position der Pads. */
export const PAD_MIX: Record<number, [gain: number, pan: number]> = {
  36: [1, 0], 38: [0.72, 0], 39: [0.66, 0], 42: [0.52, 0.12], 46: [0.52, 0.12], 70: [0.8, -0.35], 37: [0.68, 0.25], 56: [0.62, -0.25], 45: [0.72, -0.15], 51: [0.4, 0.3], 49: [0.5, -0.1], 60: [0.9, 0],
};

const cache = new Map<string, AudioBuffer>();
export function drumBuffer(ctx: BaseAudioContext, kit: string, pad: number): AudioBuffer | null {
  const key = `${kit}:${pad}`, hit = cache.get(key);
  if (hit) return hit;
  const make = (KITS[kit] ?? KITS['kit-house']).kit[pad];
  if (!make) return null;
  const data = make(), buf = ctx.createBuffer(1, data.length, SR);
  buf.copyToChannel(data, 0);
  cache.set(key, buf);
  return buf;
}
