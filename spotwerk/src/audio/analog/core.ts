/** Zwei halbmodulare Synthesizer als Schaltungsmodell, Abtastwert für Abtastwert gerechnet. Läuft im Audio-Thread (worklet.ts) und in Tests.
 *  „26“ folgt dem Aufbau des ARP 2600: drei Oszillatoren, Ringmodulator, 24-dB-Leiterfilter, zwei Hüllkurven, Sample & Hold, Federhall.
 *  „20“ folgt dem Aufbau des Korg MS-20: zwei Oszillatoren, Hochpass (6 dB) vor Tiefpass (12 dB), beide mit Diodenbegrenzung in der Rückkopplung.
 *  Alles Hörbare läuft mit vierfacher Abtastrate, damit weder Kanten noch Sättigung spiegeln.
 *  Steuerspannungen: 1 = 5 Volt = 5 Oktaven. Ein Kabel ersetzt die Vorverdrahtung einer Buchse, wie bei den Vorbildern. */
import { type Cable, type MachineId, MACHINES, resolve } from './panel';

export const OS = 4;
/** Einstellung einer Spur: Reglerwerte in Tafelreihenfolge, Kabel, Klangregler (Versatz −0,5…0,5) und Tempo. */
export interface Setup { machine: MachineId; p: number[]; c: Cable[]; m: number[]; bpm: number; seed: number }
/** Zeitgenaue Steuerung: je Wert ein Array über den Block, bei Stillstand mit nur einem Eintrag. */
export type Ctl = Record<'on' | 'off' | 'pitch' | 'vel' | 'tie' | 'from' | 'l0' | 'l1' | 'l2' | 'l3' | 'l4' | 'l5', Float32Array>;

const P2 = Float64Array.from({ length: 97 }, (_, i) => 2 ** (i - 48));
export function exp2(x: number) { if (x > 40) x = 40; else if (x < -40) x = -40; const i = Math.round(x), f = (x - i) * 0.6931471805599453; return P2[i + 48] * (1 + f * (1 + f * (0.5 + f * (0.16666666666666666 + f * (0.041666666666666664 + f * 0.008333333333333333))))); }
/** tanh(x) / x */
const sat = (x: number) => { const a = x * x; return a > 9 ? 1 / Math.abs(x) : (27 + a) / (27 + 9 * a); };
/** Rundet eine Kante über zwei Abtastwerte ab. */
const blep = (p: number, d: number) => { if (p < d) { const t = p / d; return t + t - t * t - 1; } if (p > 1 - d) { const t = (p - 1) / d; return t * t + t + t + 1; } return 0; };
const tan = (x: number) => { const a = x * x; return x * (1 + a * (0.3333333 + a * (0.1333333 + a * 0.0539683))); };
/** Stellung 0…1 → Zeit in Sekunden */
export const secs = (x: number, lo: number, hi: number) => lo * (hi / lo) ** x;
const pole = (sec: number, fs: number) => 1 - Math.exp(-1 / (Math.max(sec, 1e-5) * fs));

class Env {
  v = 0; stage = 0; wait = 0; ka = 1; kd = 1; s = 1; kr = 1; hold = 0; delay = 0; private left = 0;
  set(a: number, d: number, s: number, r: number, fs: number, delay = 0, hold = 0) { this.ka = pole(a / 1.609, fs); this.kd = pole(d / 3.2, fs); this.s = s; this.kr = pole(r / 3.2, fs); this.delay = delay * fs; this.hold = hold * fs; }
  open() { this.off = false; this.wait = this.delay; this.stage = 1; }
  close() { if (this.stage && this.stage < 3) { this.left = this.hold; this.stage = this.stage === 1 && this.wait > 0 ? 3 : this.stage; this.off = true; } }
  off = false;
  step() {
    if (this.off && this.stage && this.stage < 3) { if (this.left > 0) this.left--; else { this.stage = 3; this.off = false; } }
    if (this.stage === 1) { if (this.wait > 0) this.wait--; else { this.v += (1.25 - this.v) * this.ka; if (this.v >= 1) { this.v = 1; this.stage = 2; } } }
    else if (this.stage === 2) this.v += (this.s - this.v) * this.kd;
    else if (this.stage === 3) { this.v -= (this.v + 0.0004) * this.kr; if (this.v <= 0) { this.v = 0; this.stage = 0; } }
    return this.v;
  }
}

/** Federhall: Zwei Federn, in denen hohe Töne langsamer laufen als tiefe. Daher das typische „Pjuu“. */
class Spring {
  private N = 84; private a = [0.62, 0.6]; private K = [5, 6]; private D: number[]; private ap: Float32Array[]; private pos = [0, 0]; private dl: Float32Array[]; private at = 0; private lp = new Float64Array(8); private lvl = 0;
  constructor(private fs: number) { this.D = [Math.round(0.0367 * fs), Math.round(0.0431 * fs)]; this.ap = this.K.map((k) => new Float32Array(this.N * k)); this.dl = this.D.map(() => new Float32Array(4096)); }
  out = new Float64Array(2);
  get quiet() { return this.lvl < 1e-5; }
  step(x: number) {
    const lp = this.lp, k = 0.38 * (48000 / this.fs), M = 4095;
    lp[0] += k * (x - lp[0]); lp[1] += k * (lp[0] - lp[1]); // die Wandler übertragen kaum Höhen
    lp[7] += 0.012 * (lp[1] - lp[7]); const inp = lp[1] - lp[7]; // und keine Tiefen
    for (let s = 0; s < 2; s++) {
      const ap = this.ap[s], K = this.K[s], a = this.a[s], d = this.dl[s]; let i = this.pos[s];
      const back = d[(this.at - this.D[s]) & M]; lp[2 + s] += 0.55 * (back - lp[2 + s]);
      let y = inp * (s ? -0.7 : 0.7) - 0.66 * lp[2 + s];
      for (let n = 0, o = 0; n < this.N; n++, o += K) { const z = ap[o + i], v = y - a * z; ap[o + i] = v; y = z + a * v; }
      this.pos[s] = i + 1 >= K ? 0 : i + 1; d[this.at & M] = y;
      lp[4 + s] += 0.5 * (y - lp[4 + s]); this.out[s] = lp[4 + s];
    }
    this.at++; this.lvl = Math.max(this.lvl * 0.9999, Math.abs(this.out[0]), Math.abs(inp));
  }
}

/** Tiefpass vor dem Zurückrechnen auf die normale Abtastrate. */
const TAPS = 96, FIR = (() => { const h = new Float64Array(TAPS), b = (x: number) => { let s = 1, t = 1; for (let k = 1; k < 24; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; }; let sum = 0; for (let i = 0; i < TAPS; i++) { const x = i - (TAPS - 1) / 2, c = 0.1225, w = b(7.2 * Math.sqrt(1 - ((2 * x) / (TAPS - 1)) ** 2)) / b(7.2); h[i] = 2 * c * (Math.sin(2 * Math.PI * c * x) / (2 * Math.PI * c * x)) * w; sum += h[i]; } return h.map((v) => v / sum); })();
class Down {
  private z = new Float64Array(TAPS * 2); private i = 0;
  push(x: number) { this.z[this.i] = this.z[this.i + TAPS] = x; this.i = this.i + 1 === TAPS ? 0 : this.i + 1; }
  read() { let s = 0; const z = this.z, o = this.i; for (let k = 0; k < TAPS; k++) s += FIR[k] * z[o + k]; return s; }
}

const TICK = 16;
export abstract class Machine {
  protected src: Float64Array; protected inp: Int32Array; protected p: Float64Array; private goal: Float64Array; private snap: boolean[]; protected mac = new Float64Array(6); private mb = new Float64Array(6); protected lock = new Float64Array(6);
  protected f4: number; protected bpm = 120; private ko: number; private trig: number;
  private lastOn = 0; private lastOff = 0; private cur = 0; protected gate = 0; protected fresh = false; protected vel = 1; protected mute = 0; protected awake = false; private count = 0; private idle = 0;
  protected note = 60; private to = 60; protected glide = 1;
  private r: number; protected drift = new Float64Array(4); private dGoal = new Float64Array(4); private trim = new Float64Array(4); private dc = 0; private dc1 = 0; protected down = new Down(); protected pk = new Float64Array(3);
  constructor(s: Setup, protected fs: number) {
    const M = MACHINES[s.machine]; this.f4 = fs * OS; this.ko = Math.log2(440 / this.f4); this.src = new Float64Array(M.outs.length + 1); this.inp = new Int32Array(M.ins.length);
    this.goal = Float64Array.from(s.p); this.p = Float64Array.from(s.p); this.snap = M.params.map((x) => !!x.sw); this.trig = M.params.findIndex((x) => x.id === 'trig'); this.r = (s.seed | 0) || 1; for (let i = 0; i < 9; i++) this.rand();
    for (let i = 0; i < 4; i++) { this.trim[i] = this.rand() * 0.6; this.drift[i] = this.trim[i]; } this.set(s, true);
  }
  set(s: Setup, first = false) { for (let i = 0; i < this.goal.length; i++) { const v = s.p[i]; if (Number.isFinite(v)) { this.goal[i] = v; if (first || this.snap[i]) this.p[i] = v; } } this.mb.set(s.m); this.bpm = s.bpm; this.inp.set(resolve(s.machine, s.c)); }
  /** Weißes Rauschen, −1 bis 1 */
  protected rand() { let r = this.r; r ^= r << 13; r ^= r >>> 17; r ^= r << 5; this.r = r; return r / 2147483648; }
  protected freq(semi: number) { return (this.note + semi - 69) / 12 + this.ko; }
  /** Tasten-Takt in Hz: frei oder an das Tempo gekoppelt. */
  protected rate(x: number, sync: number, lo: number, hi: number) { return sync ? (this.bpm / 60) * [0.25, 0.5, 1, 2, 3, 4, 6, 8][Math.min(7, Math.floor(x * 7.999))] : secs(x, lo, hi); }
  protected abstract tick(): void;
  protected abstract trigger(hard: boolean): void;
  protected abstract sample(): number;
  protected abstract port(): number;
  protected abstract level(): number;
  protected abstract quiet(): boolean;
  protected stereo: Float64Array | null = null;

  run(L: Float32Array, R: Float32Array, c: Ctl) {
    const n = L.length, at = (a: Float32Array, i: number) => (a.length > 1 ? a[i] : a[0]);
    if (!this.awake && c.on.length === 1 && c.on[0] === this.lastOn) { L.fill(0); R.fill(0); this.lastOff = at(c.off, n - 1); return; }
    for (let i = 0; i < n; i++) {
      const on = at(c.on, i), off = at(c.off, i);
      if (on !== this.lastOn) {
        this.lastOn = on; this.cur = on; const tie = at(c.tie, i) > 0.5 && this.gate > 0, pitch = at(c.pitch, i), from = at(c.from, i), gt = secs(this.port(), 0.001, 3);
        for (let k = 0; k < 6; k++) this.lock[k] = at(c[`l${k}` as 'l0'], i);
        if (!this.awake || this.mute || (this.p[this.trig] > 0.5 && !tie) || (this.port() < 0.01 && !from)) { this.note = pitch; this.glide = 1; } else this.glide = pole(gt / 3, this.fs);
        if (from) { this.note = pitch + from; this.glide = pole(Math.max(gt, 0.07) / 3, this.fs); }
        this.to = pitch; this.vel = at(c.vel, i); this.gate = 1; this.mute = 0; this.idle = 0; if (!this.awake) { this.awake = true; this.count = 0; }
        for (let k = 0; k < 6; k++) this.mac[k] = this.mb[k] + this.lock[k];
        this.tick(); if (!tie) { this.fresh = true; this.trigger(true); }
      }
      if (off !== this.lastOff) { this.lastOff = off; if (off < 0) { this.gate = 0; this.mute = Math.max(this.mute, 1e-6); } else if (off === this.cur) this.gate = 0; }
      if (!this.awake) { L[i] = R[i] = 0; continue; }
      if (this.count-- <= 0) {
        this.count = TICK - 1; const g = this.goal, p = this.p;
        for (let k = 0; k < p.length; k++) if (!this.snap[k]) p[k] += (g[k] - p[k]) * 0.09;
        for (let k = 0; k < 6; k++) this.mac[k] += (this.mb[k] + this.lock[k] - this.mac[k]) * 0.09;
        for (let k = 0; k < 4; k++) { if (Math.abs(this.dGoal[k] - this.drift[k]) < 0.02) this.dGoal[k] = this.trim[k] + this.rand() * 0.5; this.drift[k] += (this.dGoal[k] - this.drift[k]) * 0.00035; }
        this.tick();
      }
      this.note += (this.to - this.note) * this.glide;
      let y = this.sample();
      this.dc += (y - this.dc1) - this.dc * 0.0016; this.dc1 = y; y = this.dc; // Kondensator am Ausgang
      if (this.mute) { this.mute = Math.min(1, this.mute + 1 / (0.006 * this.fs)); y *= 1 - this.mute; }
      const g = this.level(), s = this.stereo; L[i] = (y + (s ? s[0] : 0)) * g; R[i] = (y + (s ? s[1] : 0)) * g;
      if (this.mute >= 1 || (this.gate === 0 && this.quiet())) { if (++this.idle > this.fs * 0.25 && (!s || (Math.abs(s[0]) < 1e-5 && Math.abs(s[1]) < 1e-5))) this.awake = false; } else this.idle = 0;
    }
  }
  /** Rosa Rauschen (Kellet) */
  protected pink(w: number) { const b = this.pk; b[0] = 0.99765 * b[0] + w * 0.099046; b[1] = 0.963 * b[1] + w * 0.2965164; b[2] = 0.57 * b[2] + w * 1.0526913; return (b[0] + b[1] + b[2] + w * 0.1848) * 0.32; }
}
const ix = (m: MachineId) => ({ P: Object.fromEntries(MACHINES[m].params.map((x, i) => [x.id, i])), S: Object.fromEntries(MACHINES[m].outs.map((x, i) => [x.id, i + 1])), I: Object.fromEntries(MACHINES[m].ins.map((x, i) => [x.id, i])) });
const sq = (x: number) => x * x;

/* ================= 26 ================= */
const A = ix('26'), a = A.P, as = A.S, ai = A.I;
class M26 extends Machine {
  private ph = new Float64Array(3); private z = new Float64Array(4); private ar = new Env(); private ad = new Env(); private spring = new Spring(this.fs);
  private clk = 0; private clkWas = 0; private flip = 0; private lagV = 0; private gA = 0; private gD = 0; private brown = 0; private fb = 0; private cR = 0; private kLag = 1; private lastX = 0;
  private L = new Float64Array(3); private lf = new Uint8Array(3); private A = new Float64Array(24); private shR = 1;
  protected port() { return this.p[a.port]; }
  protected level() { return exp2(this.p[a.lv] / 6.0206) * 0.5; }
  /** Sind Verstärker oder Hüllkurven umgesteckt, darf der Klang auch ohne Taste weiterlaufen. */
  protected quiet() { const i = this.inp; return this.ar.v < 1e-4 && this.ad.v < 1e-3 && this.p[a.vi] < 0.001 && i[ai.arg] === as.gate && i[ai.adg] === as.gate && i[ai.e1] === as.ar && i[ai.e2] === as.adsr; }
  protected trigger(hard: boolean) { if (hard) { if (this.gA && this.inp[ai.arg] === as.gate) this.ar.open(); if (this.gD && this.inp[ai.adg] === as.gate) this.ad.open(); if (this.p[a.ss]) { this.clk = 0.999999; this.clkWas = 0; } } }
  protected tick() {
    const p = this.p, m = this.mac, fs = this.fs, A = this.A, at = 2 ** (m[3] * 8), re = 2 ** (m[4] * 6), de = 2 ** (m[4] * 3), dr = p[a.drift] * 0.09, w = m[5] * 0.5;
    this.ar.set(Math.max(0.0008, secs(p[a.aa], 0.002, 3) * at), 1, 1, secs(p[a.ar], 0.008, 8) * re, fs); this.ad.set(Math.max(0.0006, secs(p[a.a], 0.001, 3) * at), secs(p[a.d], 0.008, 8) * de, p[a.s], secs(p[a.r], 0.008, 8) * re, fs);
    for (let k = 0; k < 3; k++) { const q = [a.o1c, a.o2c, a.o3c][k], lf = p[[a.o1r, a.o2r, a.o3r][k]] ? 1 : 0, semi = p[q] + (p[q + 1] + (k ? (k === 1 ? 1 : -1) * w * 40 : 0)) / 100 + this.drift[k] * dr; this.lf[k] = lf; this.L[k] = lf ? 1 + semi / 12 - Math.log2(this.f4) : semi; }
    A[0] = 5 * sq(p[a.o1m1]); A[1] = 5 * sq(p[a.o1m2]); A[2] = 5 * sq(p[a.o1m3]); A[3] = 5 * sq(p[a.o2m1]); A[4] = 5 * sq(p[a.o2m2]); A[5] = 5 * sq(p[a.o2m3]); A[6] = 5 * sq(p[a.o3m1]); A[7] = 5 * sq(p[a.o3m2]); A[8] = 5 * sq(p[a.o3m3]);
    A[9] = sq(p[a.fr]); A[10] = sq(p[a.f1]); A[11] = sq(p[a.f2]); A[12] = sq(p[a.f3]); A[13] = sq(p[a.fn]) * 0.9; A[14] = 5 * p[a.fk]; A[15] = 8 * p[a.fe] * (1 + m[2] * 2) * (1 - p[a.velo] * 0.45 * (1 - this.vel)); A[16] = 5 * sq(p[a.fm]);
    A[17] = Math.log2(10 / this.f4) + p[a.cut] + m[0] * 7 + this.drift[3] * p[a.drift] * 0.02; A[18] = (p[a.res] + m[1] * 0.9 < 0 ? 0 : Math.min(1.02, p[a.res] + m[1] * 0.9)) * 4.9; A[17] += Math.max(0, A[18] - 4) * (p[a.fver] ? 0.083 : 0.06); A[19] = 1 - p[a.velo] * (1 - this.vel);
    A[20] = p[a.fver] ? Math.log2(12500 / this.f4) : Math.log2(20500 / this.f4); A[21] = p[a.o2w] * 0.46; A[22] = p[a.o3w] * 0.46; A[23] = 0.55 + 0.45 * Math.min(1, A[18] / 4);
    this.shR = this.rate(p[a.sr], p[a.ss], 0.2, 40) / fs; this.kLag = pole(secs(p[a.lg], 0.0008, 1.6), fs); this.cR = sq(p[a.rv]) * 2.2;
  }
  protected sample() {
    const { src, inp, p, A, ph, z, lf, L } = this;
    // Tasten, Hüllkurven, Takt
    src[as.kbd] = (this.note - 60) / 60; src[as.gate] = this.gate; src[as.vel] = this.vel;
    const gA = src[inp[ai.arg]] > 0.1 ? 1 : 0, gD = src[inp[ai.adg]] > 0.1 ? 1 : 0;
    if (gA !== this.gA) { this.gA = gA; if (gA) this.ar.open(); else this.ar.close(); } if (gD !== this.gD) { this.gD = gD; if (gD) this.ad.open(); else this.ad.close(); }
    const ar = (src[as.ar] = this.ar.step()), ad = (src[as.adsr] = this.ad.step());
    this.clk += this.shR; if (this.clk >= 1) this.clk -= Math.floor(this.clk); src[as.clock] = this.clk < 0.5 ? 1 : 0;
    const ck = src[inp[ai.shc]] > 0.1 ? 1 : 0; if (ck && !this.clkWas) { src[as.sh] = Math.max(-1.6, Math.min(1.6, src[inp[ai.shi]])) * p[a.sl]; this.flip ^= 1; } this.clkWas = ck;
    this.lagV += (src[inp[ai.lagi]] - this.lagV) * this.kLag; src[as.lag] = this.lagV; src[as.inv] = -src[inp[ai.invi]]; src[as.sw] = src[inp[this.flip ? ai.swa : ai.swb]];
    const n0 = this.rand(), pk = this.pink(n0); this.brown += (n0 - this.brown) * 0.0035; const nc = p[a.nc] * 2, L0 = lf[0] ? L[0] : this.freq(L[0]), L1 = lf[1] ? L[1] : this.freq(L[1]), L2 = lf[2] ? L[2] : this.freq(L[2]), sync = p[a.sync], late = p[a.fver] > 0.5, kr = A[18];
    const vca = Math.max(0, p[a.vi] + p[a.va] * ar + p[a.ve] * ad * ad) * A[19], w2b = p[a.o2p], w3b = p[a.o3p], vr = p[a.vr] * p[a.vr], cb = A[17] + A[15] * (inp[ai.fc2] === as.adsr ? ad : 0), own = inp[ai.fc2] === as.adsr;
    const i11 = inp[ai.f11], i12 = inp[ai.f12], i13 = inp[ai.f13], i21 = inp[ai.f21], i22 = inp[ai.f22], i23 = inp[ai.f23], i31 = inp[ai.f31], i32 = inp[ai.f32], i33 = inp[ai.f33], iw2 = inp[ai.w2], iw3 = inp[ai.w3], ra = inp[ai.ra], rb = inp[ai.rb], x1 = inp[ai.x1], x2 = inp[ai.x2], x3 = inp[ai.x3], x4 = inp[ai.x4], x5 = inp[ai.x5], c1 = inp[ai.fc1], c2 = inp[ai.fc2], c3 = inp[ai.fc3], v1 = inp[ai.v1], v2 = inp[ai.v2], e1 = inp[ai.e1], e2 = inp[ai.e2], amp = e1 === as.ar && e2 === as.adsr;
    for (let s = 0; s < OS; s++) {
      const w = this.rand() * 2, noise = nc < 1 ? w * (1 - nc) + pk * 1.6 * nc : pk * 1.6 * (2 - nc) + this.brown * 14 * (nc - 1); src[as.noise] = noise;
      // Oszillator 1: Säge und Rechteck
      let d1 = exp2(L0 + src[i11] * A[0] + src[i12] * A[1] + src[i13] * A[2]); if (d1 > 0.4) d1 = 0.4; let q1 = ph[0] + d1, reset = -1; if (q1 >= 1) { q1 -= 1; reset = q1 / d1; } ph[0] = q1;
      src[as.o1saw] = 2 * q1 - 1 - blep(q1, d1); let q = q1 + 0.5; if (q >= 1) q -= 1; src[as.o1sqr] = (q1 < 0.5 ? 1 : -1) + blep(q1, d1) - blep(q, d1);
      const soon = sync > 0 && q1 + d1 >= 1 ? (1 - q1) / d1 : -1;
      // Oszillator 2: Sinus, Dreieck, Säge, Puls
      let d2 = exp2(L1 + src[i21] * A[3] + src[i22] * A[4] + src[i23] * A[5]); if (d2 > 0.4) d2 = 0.4; let q2 = ph[1], fix = 0;
      if (sync > 0 && reset >= 0) { let o = q2 + d2 * (1 - reset); o -= Math.floor(o); fix = o * (1 - reset) * (1 - reset); q2 = reset * d2; } else { q2 += d2; if (q2 >= 1) q2 -= 1; } ph[1] = q2;
      if (soon >= 0) { let o = q2 + soon * d2; o -= Math.floor(o); fix -= o * (1 - soon) * (1 - soon); }
      let pw = w2b + src[iw2] * A[21]; if (pw < 0.04) pw = 0.04; else if (pw > 0.96) pw = 0.96; const t2 = q2 < 0.25 ? 4 * q2 : q2 < 0.75 ? 2 - 4 * q2 : 4 * q2 - 4, tt = t2 * t2;
      src[as.o2tri] = t2; src[as.o2sin] = t2 * (1.5707963 + tt * (-0.6459641 + tt * (0.0796926 - tt * 0.0046818))) + 0.004 * tt; src[as.o2saw] = 2 * q2 - 1 - blep(q2, d2) + fix; q = q2 - pw; if (q < 0) q += 1; src[as.o2pul] = (q2 < pw ? 1 : -1) + blep(q2, d2) - blep(q, d2) - (2 * pw - 1);
      // Oszillator 3: Säge, Puls
      let d3 = exp2(L2 + src[i31] * A[6] + src[i32] * A[7] + src[i33] * A[8]); if (d3 > 0.4) d3 = 0.4; let q3 = ph[2]; fix = 0;
      if (sync > 1 && reset >= 0) { let o = q3 + d3 * (1 - reset); o -= Math.floor(o); fix = o * (1 - reset) * (1 - reset); q3 = reset * d3; } else { q3 += d3; if (q3 >= 1) q3 -= 1; } ph[2] = q3;
      if (soon >= 0 && sync > 1) { let o = q3 + soon * d3; o -= Math.floor(o); fix -= o * (1 - soon) * (1 - soon); }
      pw = w3b + src[iw3] * A[22]; if (pw < 0.04) pw = 0.04; else if (pw > 0.96) pw = 0.96; src[as.o3saw] = 2 * q3 - 1 - blep(q3, d3) + fix; q = q3 - pw; if (q < 0) q += 1; src[as.o3pul] = (q3 < pw ? 1 : -1) + blep(q3, d3) - blep(q, d3) - (2 * pw - 1);
      src[as.ring] = src[ra] * src[rb];
      // Filter: vier Stufen mit Sättigung, die Rückkopplung ohne Verzögerung aufgelöst
      let fc = cb + src[c1] * A[14] + (own ? 0 : src[c2] * A[15]) + src[c3] * A[16]; if (fc > A[20]) fc = A[20]; const g = tan(Math.PI * exp2(fc));
      const x = (src[x1] * A[9] + src[x2] * A[10] + src[x3] * A[11] + src[x4] * A[12] + src[x5] * A[13]) * 0.62 * (1 + kr * 0.2) + 1e-5 * w;
      const s0 = z[0], s1 = z[1], s2 = z[2], s3 = z[3]; let b0, b1, b2, b3, h1, h2, h3, h4; const k = late ? kr * sat(this.fb * 1.25) : kr, e = this.lastX - k * this.fb;
      if (late) { h1 = b0 = sat((e - s0) * 0.3); h2 = b1 = sat((s0 - s1) * 0.3); h3 = b2 = sat((s1 - s2) * 0.3); h4 = b3 = sat((s2 - s3) * 0.3); } else { b0 = sat(e); h1 = b1 = sat(s0); h2 = b2 = sat(s1); h3 = b3 = sat(s2); h4 = sat(s3); }
      const n1 = 1 / (1 + g * h1), n2 = 1 / (1 + g * h2), n3 = 1 / (1 + g * h3), n4 = 1 / (1 + g * h4), g1 = g * b1 * n2, g2 = g * b2 * n3, g3 = g * b3 * n4, B = g * b0 * n1 * g1 * g2 * g3, C = ((s0 * n1 * g1 + s1 * n2) * g2 + s2 * n3) * g3 + s3 * n4;
      const y4 = (C + B * x) / (1 + k * B), y1 = (s0 + g * b0 * (x - k * y4)) * n1, y2 = s1 * n2 + g1 * y1, y3 = s2 * n3 + g2 * y2; z[0] = 2 * y1 - s0; z[1] = 2 * y2 - s1; z[2] = 2 * y3 - s2; z[3] = 2 * y4 - s3; this.fb = y4; this.lastX = x;
      src[as.vcf] = y4 * 1.5;
      const o = (src[v1] + src[v2] * vr) * (amp ? vca : Math.max(0, p[a.vi] + p[a.va] * src[e1] + p[a.ve] * src[e2] * Math.abs(src[e2])) * A[19]), out = o * sat(o * 0.7); src[as.vca] = out; this.down.push(out);
    }
    const y = this.down.read();
    if (this.cR > 0.0005 || !this.spring.quiet) { this.spring.step(this.cR > 0.0005 ? y * (1 - this.mute) : 0); const o = this.spring.out; this.wetOut[0] = o[0] * this.cR; this.wetOut[1] = o[1] * this.cR; this.stereo = this.wetOut; } else this.stereo = null;
    return y;
  }
  private wetOut = new Float64Array(2);
}

/* ================= 20 ================= */
const K = ix('20'), b = K.P, bs = K.S, bi = K.I;
const CLIP = 0.8, C2 = 1 / (CLIP * CLIP);
class M20 extends Machine {
  private ph = new Float64Array(2); private hz = new Float64Array(3); private lz = new Float64Array(4); private e1 = new Env(); private e2 = new Env(); private mg = 0; private g1 = 0; private g2 = 0; private ckWas = 0; private A = new Float64Array(20); private mr = 1; private out = 0;
  protected port() { return this.p[b.port]; }
  protected level() { return exp2(this.p[b.lv] / 6.0206) * 0.5; }
  protected quiet() { return this.e2.v < 1e-3 && !this.inp[bi.vca] && this.inp[bi.t2] === bs.gate; }
  protected trigger(hard: boolean) { if (hard) { if (this.g1 && this.inp[bi.t1] === bs.gate) this.e1.open(); if (this.g2 && this.inp[bi.t2] === bs.gate) this.e2.open(); if (this.p[b.ms]) { this.mg = 0; this.ckWas = 0; } } }
  protected tick() {
    const p = this.p, m = this.mac, A = this.A, fs = this.fs, at = 2 ** (m[3] * 8), re = 2 ** (m[4] * 6), de = 2 ** (m[4] * 3), dr = p[b.drift] * 0.11, t = (x: number) => secs(x, 0.0012, 10);
    this.e1.set(Math.max(0.0006, t(p[b.e1a]) * at), 1, 1, t(p[b.e1r]) * re, fs, p[b.e1d] < 0.01 ? 0 : t(p[b.e1d])); this.e2.set(Math.max(0.0006, t(p[b.e2a]) * at), t(p[b.e2d]) * de, p[b.e2s], Math.max(0.004, t(p[b.e2r]) * re), fs, 0, p[b.e2h] < 0.01 ? 0 : t(p[b.e2h]));
    A[0] = (p[b.o1o] - 2) * 12 + p[b.tune] / 100 + this.drift[0] * dr; A[1] = (p[b.o2o] - 1) * 12 + p[b.o2t] + p[b.tune] / 100 + m[5] * 0.3 + this.drift[1] * dr; A[2] = sq(p[b.m1]) * 0.85; A[3] = sq(p[b.m2]) * 0.85; A[4] = 5 * sq(p[b.fg]); A[5] = 5 * sq(p[b.fe]);
    const lo = Math.log2(50 / this.f4), pk = (x: number) => Math.max(0, Math.min(1, x)) ** 0.8 * 2.55, ve = 1 - p[b.velo] * 0.45 * (1 - this.vel);
    A[6] = lo + p[b.hc] + this.drift[2] * p[b.drift] * 0.02; A[7] = pk(p[b.hp]); A[8] = 5 * sq(p[b.hm]); A[9] = 8 * p[b.he] * (1 + m[2] * 2) * ve; A[10] = lo + p[b.lc] + m[0] * 7 + this.drift[3] * p[b.drift] * 0.02; A[11] = pk(p[b.lp] + m[1] * 0.9); A[12] = 5 * sq(p[b.lm]); A[13] = 8 * p[b.le] * (1 + m[2] * 2) * ve;
    A[14] = 1 - p[b.velo] * (1 - this.vel); A[15] = Math.min(0.96, 0.5 + p[b.o1p] * 0.46); A[16] = Math.log2(21000 / this.f4); A[17] = sq(p[b.xl]) * 1.6; this.mr = this.rate(p[b.mf], p[b.ms], 0.05, 40) / fs;
  }
  protected sample() {
    const { src, inp, p, A, ph, hz, lz } = this;
    src[bs.kbd] = (this.note - 60) / 60; src[bs.gate] = this.gate; src[bs.wheel] = p[b.wh]; src[bs.vel] = this.vel;
    const g1 = src[inp[bi.t1]] > 0.1 ? 1 : 0, g2 = src[inp[bi.t2]] > 0.1 ? 1 : 0; if (g1 !== this.g1) { this.g1 = g1; if (g1) this.e1.open(); else this.e1.close(); } if (g2 !== this.g2) { this.g2 = g2; if (g2) this.e2.open(); else this.e2.close(); }
    const e1 = this.e1.step(), e2 = this.e2.step(); src[bs.eg1] = e1; src[bs.eg1r] = -e1; src[bs.eg2] = e2; src[bs.eg2r] = -e2;
    // Modulationsgenerator: Dreieck, das sich bis zur Säge neigen lässt
    this.mg += this.mr; if (this.mg >= 1) this.mg -= 1; const mw = Math.max(0.004, Math.min(0.996, p[b.mw])), mp = this.mg; src[bs.mgtri] = mp < mw ? -1 + (2 * mp) / mw : 1 - (2 * (mp - mw)) / (1 - mw); src[bs.mgpul] = mp < mw ? 1 : 0;
    const w0 = this.rand(); src[bs.white] = w0; src[bs.pink] = this.pink(w0) * 1.5;
    const ck = src[inp[bi.shc]] > 0.1 ? 1 : 0; if (ck && !this.ckWas) src[bs.sh] = Math.max(-1.5, Math.min(1.5, src[inp[bi.shi]])); this.ckWas = ck; src[bs.mv] = src[inp[bi.mvi]] * Math.max(0, src[inp[bi.mvc]]);
    const total = src[inp[bi.total]], bend = total * A[4] + e1 * A[5] + src[inp[bi.freq]] * 5, L1 = this.freq(A[0]) + bend, L2 = this.freq(A[1]) + bend + src[inp[bi.freq2]] * 5, w1 = p[b.o1w], w2 = p[b.o2w], old = p[b.fver] < 0.5;
    let d1 = exp2(L1), d2 = exp2(L2); if (d1 > 0.4) d1 = 0.4; if (d2 > 0.4) d2 = 0.4;
    let hc = A[6] + total * A[8] + e2 * A[9] + src[inp[bi.hcf]] * 5, lc = A[10] + total * A[12] + e2 * A[13] + src[inp[bi.lcf]] * 5; if (hc > A[16]) hc = A[16]; if (lc > A[16]) lc = A[16];
    const hg = tan(Math.PI * exp2(hc)), lg = tan(Math.PI * exp2(lc)), h1 = 1 / (1 + hg), hK = A[7], lK = A[11], amp = Math.max(0, e2 * e2 * 0.35 + e2 * 0.65 + src[inp[bi.vca]]) * A[14], xi = inp[bi.ext], pwx = w1 > 1.5 ? A[15] : 0.5;
    for (let s = 0; s < OS; s++) {
      let q1 = ph[0] + d1; if (q1 >= 1) q1 -= 1; ph[0] = q1; let q2 = ph[1] + d2; if (q2 >= 1) q2 -= 1; ph[1] = q2;
      let q = q1 - pwx; if (q < 0) q += 1; const pul1 = (q1 < pwx ? 1 : -1) + blep(q1, d1) - blep(q, d1), o1 = w1 < 0.5 ? (q1 < 0.5 ? 4 * q1 - 1 : 3 - 4 * q1) * 1.1 : w1 < 1.5 ? 2 * q1 - 1 - blep(q1, d1) : w1 < 2.5 ? pul1 - (2 * pwx - 1) : this.rand() * 2;
      const pw = w2 > 1.5 && w2 < 2.5 ? 0.84 : 0.5; q = q2 - pw; if (q < 0) q += 1; const pul2 = (q2 < pw ? 1 : -1) + blep(q2, d2) - blep(q, d2), o2 = w2 < 0.5 ? 2 * q2 - 1 - blep(q2, d2) : w2 < 2.5 ? pul2 - (2 * pw - 1) : pul1 * pul2;
      const x = o1 * A[2] + o2 * A[3] + (xi === bs.out ? this.out : src[xi]) * A[17] + 1e-5 * this.rand();
      // Hochpass: Das Signal greift am zweiten Kondensator an, die Rückkopplung am ersten
      let v = hz[2], f = 0; { const c0 = (x + hz[1] + hg * hz[0] * h1) * h1, c1 = hg * h1 * h1; for (let it = 0; it < 4; it++) { const r = 1 / Math.sqrt(1 + v * v * C2); f = hK * (0.9 * v * r + 0.1 * v); const F = v - c0 - c1 * f, dv = F / (1 - c1 * hK * (0.9 * r * r * r + 0.1)); v -= dv; if (dv < 1e-6 && dv > -1e-6) break; } const r = 1 / Math.sqrt(1 + v * v * C2); f = hK * (0.9 * v * r + 0.1 * v); const v1 = (hz[0] + f) * h1; hz[0] = 2 * (v1 - f) - hz[0]; hz[1] = 2 * (v - x) - hz[1]; hz[2] = v; }
      const y = old ? 0.9 * v / Math.sqrt(1 + v * v * C2) + 0.1 * v : v;
      // Tiefpass: gleiche Bauteile, anders angeschlossen. Die zweite Stufe begrenzt ihren Strom
      let u = lz[2]; { const l2 = lg * sat((lz[3] - u) * 0.45), n1 = 1 / (1 + lg), n2 = 1 / (1 + l2), c0 = (lz[1] + l2 * (lz[0] + lg * y) * n1) * n2, c1 = l2 * n1 * n2; for (let it = 0; it < 4; it++) { const r = 1 / Math.sqrt(1 + u * u * C2); f = lK * (0.9 * u * r + 0.1 * u); const F = u - c0 - c1 * f, du = F / (1 - c1 * lK * (0.9 * r * r * r + 0.1)); u -= du; if (du < 1e-6 && du > -1e-6) break; } const r = 1 / Math.sqrt(1 + u * u * C2); f = lK * (0.9 * u * r + 0.1 * u); const v1 = (lz[0] + f + lg * y) * n1; lz[0] = 2 * (v1 - f) - lz[0]; lz[1] = 2 * u - lz[1]; lz[2] = u; lz[3] = v1; }
      const t = (old ? 0.9 * u / Math.sqrt(1 + u * u * C2) + 0.1 * u : u) * amp * 1.5; this.out = t * sat(t * 0.6); this.down.push(this.out);
    }
    const y = this.down.read(); src[bs.out] = y; return y;
  }
}
export const make = (s: Setup, fs: number): Machine => (s.machine === '26' ? new M26(s, fs) : new M20(s, fs));
