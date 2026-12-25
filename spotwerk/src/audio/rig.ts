/** Mischpult und Noten-Planung. Derselbe Code läuft live (AudioContext) und beim Export (OfflineAudioContext). */
import { type Clip, MOVES, type MoveId, type Note, type Placement, type Project, type SpaceId, type Track, clamp, dbToGain, dice, grooveAt, rng } from '../model';
import { Unit, analogReady, loadAnalog } from './analog/node';
import { ANALOG } from './analog/presets';
import { getBuffer, speechOf, warped } from './assets';
import { PAD_MIX, drumBuffer } from './drums';
import { SAMPLED, SAMPLED_KITS, kitHit, loadSpace, playSampled, spaceBuffer } from './sampler';
import { PATCHES, type VoiceHandle, playVoice } from './synth';

/** Vorlauf der Kompressoren im Browser (6 ms je Stufe). Wird beim Export abgeschnitten. */
export const COMP_LATENCY = 0.006;

function impulse(ctx: BaseAudioContext, sec = 2.4) {
  const n = Math.floor(sec * ctx.sampleRate), b = ctx.createBuffer(2, n, ctx.sampleRate), pre = Math.floor(0.018 * ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c), r = rng(101 + c * 17);
    let lp = 0, hp = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / ctx.sampleRate, k = 0.72 * Math.exp(-t * 1.9) + 0.06; // Höhen klingen schneller ab
      lp += k * (r() * 2 - 1 - lp); hp += 0.02 * (lp - hp);
      d[i] = (lp - hp) * Math.exp((-6.2 * t) / sec) * Math.min(1, t / 0.012 + 0.25);
    }
    for (const [ms, g] of [[11, 0.5], [17, -0.4], [23, 0.34], [31, -0.27], [43, 0.2]]) d[Math.floor((ms + c * 2.3) * 0.001 * ctx.sampleRate)] += g * 0.7;
  }
  return b;
}
const curves = new Map<number, Float32Array<ArrayBuffer>>();
function driveCurve(a: number) {
  const k = Math.round(a * 50) / 50;
  let c = curves.get(k);
  if (!c) { const g = 1 + k * 14; c = Float32Array.from({ length: 2049 }, (_, i) => { const x = i / 1024 - 1; return Math.tanh(x * g) / Math.tanh(g); }); curves.set(k, c); }
  return c;
}

/** Schaltet zwischen unverändertem Signal und Effekt um. In Ruhe geht die Musik unangetastet durch. */
class Stage {
  in: GainNode; out: GainNode; dry: GainNode; wet: GainNode;
  constructor(g: (v?: number) => GainNode) { this.in = g(); this.out = g(); this.dry = g(); this.wet = g(0); this.in.connect(this.dry).connect(this.out); this.wet.connect(this.out); }
  set(on: boolean, t: number, fade = 0.005) { for (const [p, v] of [[this.dry.gain, on ? 0 : 1], [this.wet.gain, on ? 1 : 0]] as const) { p.cancelScheduledValues(t); p.setTargetAtTime(v, t, fade / 3); } }
}
/** Die Live-Griffe. Sie sitzen hinter dem Musik-Bus und werden live und beim Export gleich gesteuert. */
class Hands {
  private a: Stage[]; private b: Stage[]; private rep: Stage; private tape: Stage; private hp: BiquadFilterNode[]; private lp: BiquadFilterNode[];
  private line: DelayNode; private feed: GainNode; private loop: GainNode; private gate: GainNode; private slow: DelayNode; private body: GainNode; private thr: GainNode; private rev: GainNode;
  constructor(ctx: BaseAudioContext, g: (v?: number) => GainNode, f: (type: BiquadFilterType, freq: number, q?: number) => BiquadFilterNode, two: <N extends AudioNode>(n: N) => N, src: AudioNode, wet: AudioNode, dst: AudioNode, echo: AudioNode, hall: AudioNode) {
    // Filter gibt es zweimal: für die Musik selbst und für ihren Hall und ihr Echo. So taucht beides gemeinsam ab, ohne dass sich Effekte selbst füttern
    const lanes = [src, wet]; this.a = lanes.map(() => new Stage(g)); this.b = lanes.map(() => new Stage(g)); this.rep = new Stage(g); this.tape = new Stage(g); this.hp = []; this.lp = [];
    lanes.forEach((from, i) => {
      const h = [f('highpass', 30, 0), f('highpass', 30, 3)], l = [f('lowpass', 18000, 0), f('lowpass', 18000, 4)], a = this.a[i], b = this.b[i]; this.hp.push(...h); this.lp.push(...l);
      from.connect(a.in); a.in.connect(h[0]).connect(h[1]).connect(a.wet); a.out.connect(b.in); b.in.connect(l[0]).connect(l[1]).connect(b.wet);
    });
    this.b[1].out.connect(dst);
    // Stottern: Die Schleife hört immer mit; beim Umschalten kreist, was zuletzt hineinlief
    this.line = two(ctx.createDelay(1)); this.feed = g(1); this.loop = g(0); this.gate = g(1);
    this.b[0].out.connect(this.rep.in); this.rep.in.connect(this.feed).connect(this.line); this.line.connect(this.gate); this.gate.connect(this.rep.wet); this.line.connect(this.loop).connect(this.line);
    this.slow = two(ctx.createDelay(3)); this.rep.out.connect(this.tape.in); this.tape.in.connect(this.slow).connect(this.tape.wet);
    this.body = g(); this.tape.out.connect(this.body).connect(dst);
    this.thr = g(0); this.rev = g(0); this.tape.out.connect(this.thr).connect(echo); this.tape.out.connect(this.rev).connect(hall);
  }
  /** Griff von t bis `end` (Infinity: bis off kommt). `over` = Sekunden bis zum Ziel, `x` = so weit ist die Fahrt schon. */
  on(kind: MoveId, t: number, over: number, beat: number, x = 0, end = Infinity) {
    const go = (ps: AudioParam[], from: number, to: number) => { for (const p of ps) { p.cancelScheduledValues(t); p.setValueAtTime(from * (to / from) ** x, t); if (x < 1) p.exponentialRampToValueAtTime(to, t + Math.max(0.02, over * (1 - x))); } };
    if (kind === 'low') { go(this.hp.map((n) => n.frequency), 60, 260); this.a.forEach((s) => s.set(true, t)); }
    else if (kind === 'rise') { go(this.hp.map((n) => n.frequency), 45, 2400); this.a.forEach((s) => s.set(true, t, 0.03)); }
    else if (kind === 'close') { go(this.lp.map((n) => n.frequency), 16000, 300); this.b.forEach((s) => s.set(true, t, 0.03)); }
    else if (kind === 'echo') { this.level(this.thr, 0.85, t, 0.01); this.level(this.body, 0.35, t, over / 2); }
    else if (kind === 'wash') { this.level(this.rev, 0.75, t, over / 3); this.level(this.body, 0.3, t, over / 2); }
    else if (kind === 'brake') {
      const d = this.slow.delayTime, D = Math.min(over, 5), T = Math.max(0.02, Math.min(D, end - t - 0.004)), n = 128; d.cancelScheduledValues(t); d.setValueAtTime(0, t);
      d.setValueCurveAtTime(Float32Array.from({ length: n }, (_, i) => ((i / (n - 1)) * T) ** 2 / (2 * D)), t + 0.001, T); this.tape.set(true, t); this.tape.wet.gain.setTargetAtTime(0, t + D * 0.93, 0.02);
    } else { // erst eine Runde mitschreiben, dann kreisen lassen
      const L = beat * (kind === 'eighth' ? 0.5 : 0.25), s = t + L, q = this.gate.gain;
      this.line.delayTime.setValueAtTime(L, t); this.feed.gain.cancelScheduledValues(t); this.loop.gain.cancelScheduledValues(t);
      this.feed.gain.setValueAtTime(1, t); this.feed.gain.setValueAtTime(0, s); this.loop.gain.setValueAtTime(0, t); this.loop.gain.setValueAtTime(1, s); this.rep.set(true, s, 0.002);
      q.cancelScheduledValues(t); for (let k = 0, b = s; k < 96 && b < end; k++, b += L) { q.setValueAtTime(0, b); q.linearRampToValueAtTime(1, b + 0.0015); q.setValueAtTime(1, b + L - 0.004); q.linearRampToValueAtTime(0, b + L - 0.0005); }
    }
    if (end < Infinity) this.off(kind, end);
  }
  off(kind: MoveId, t: number) {
    if (kind === 'low' || kind === 'rise') this.a.forEach((s) => s.set(false, t));
    else if (kind === 'close') this.b.forEach((s) => s.set(false, t));
    else if (kind === 'echo') { this.level(this.thr, 0, t, 0.004); this.level(this.body, 1, t, 0.004); }
    else if (kind === 'wash') { this.level(this.rev, 0, t, 0.03); this.level(this.body, 1, t, 0.004); }
    else if (kind === 'brake') { this.tape.set(false, t); const d = this.slow.delayTime; if (d.cancelAndHoldAtTime) d.cancelAndHoldAtTime(t); else d.cancelScheduledValues(t); try { d.setValueAtTime(0, t + 0.03); } catch { /* Fahrt läuft noch zu Ende, hört man nicht */ } }
    else { this.rep.set(false, t, 0.002); for (const [p, v] of [[this.feed.gain, 1], [this.loop.gain, 0], [this.gate.gain, 1]] as const) { p.cancelScheduledValues(t); p.setValueAtTime(v, t + 0.01); } }
  }
  private level(n: GainNode, v: number, t: number, tau: number) { n.gain.cancelScheduledValues(t); n.gain.setTargetAtTime(v, t, tau); }
  reset(t: number) { (Object.keys(MOVES) as MoveId[]).forEach((k) => this.off(k, t)); }
}

export class Strip {
  input: GainNode; sweep: BiquadFilterNode; low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode; lp: BiquadFilterNode; hp: BiquadFilterNode;
  pre: GainNode; shaper: WaveShaperNode; post: GainNode; comp: DynamicsCompressorNode; makeup: GainNode; pump: GainNode; ramp: GainNode; fader: GainNode; pan: StereoPannerNode; out: GainNode;
  rev: GainNode; dly: GainNode; meter: AnalyserNode | null = null;
  turns = new Map<number, number>(); unit: Unit | null = null;
  voices: VoiceHandle[] = []; hat: VoiceHandle | null = null; last: { pitch: number; end: number; v: VoiceHandle } | null = null;
  constructor(public ctx: BaseAudioContext, rig: Rig, live: boolean) {
    const g = () => ctx.createGain(), f = (type: BiquadFilterType, freq: number, q = 0.7) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.automationRate = 'k-rate'; n.frequency.value = freq; n.Q.value = q; return n; };
    // Immer zweikanalig: Wechselt die Kanalzahl mitten im Klang, setzt der Browser alle Filter zurück (Knackser) und der Panner springt um 3 dB
    this.input = g(); this.input.channelCount = 2; this.input.channelCountMode = 'explicit'; this.sweep = f('lowpass', 20000, 1); this.low = f('lowshelf', 140); this.mid = f('peaking', 1100, 0.7); this.high = f('highshelf', 5200);
    this.lp = f('lowpass', 20000, 1.5); this.hp = f('highpass', 10, 1.5); this.pre = g(); this.shaper = ctx.createWaveShaper(); this.post = g();
    this.comp = ctx.createDynamicsCompressor(); this.makeup = g(); this.pump = g(); this.ramp = g(); this.fader = g(); this.pan = ctx.createStereoPanner(); this.out = g(); this.rev = g(); this.dly = g();
    this.comp.knee.value = 0;
    const chain: AudioNode[] = [this.input, this.sweep, this.low, this.mid, this.high, this.lp, this.hp, this.pre, this.shaper, this.post, this.comp, this.makeup, this.pump, this.ramp, this.fader, this.pan, this.out];
    chain.reduce((a, b) => a.connect(b));
    this.out.connect(this.rev).connect(rig.reverbIn); this.out.connect(this.dly).connect(rig.delayIn);
    if (live) { this.meter = ctx.createAnalyser(); this.meter.fftSize = 1024; this.out.connect(this.meter); }
  }
  bus: AudioNode | null = null;
  route(to: AudioNode) { if (this.bus === to) return; if (this.bus) this.out.disconnect(this.bus); this.out.connect(to); this.bus = to; }
  stopAll(t: number) {
    if (this.unit) this.unit.panic(t); else this.voices.forEach((v) => v.stop(t));
    this.voices = []; this.hat = null; this.last = null;
    for (const p of [this.pump.gain, this.ramp.gain]) { p.cancelScheduledValues(t); p.setTargetAtTime(1, t, 0.01); }
    this.sweep.frequency.cancelScheduledValues(t); this.sweep.frequency.setTargetAtTime(20000, t, 0.01);
  }
  dispose() { this.stopAll(this.ctx.currentTime); this.unit?.dispose(); this.out.disconnect(); this.rev.disconnect(); this.dly.disconnect(); }
}

/** Spieler treffen nie alle exakt zugleich: 0 bis 9 ms später, je Ton verschieden, aber bei jedem Durchlauf gleich. */
const loose = (beat: number, pitch: number) => { const x = Math.sin(beat * 91.7 + pitch * 47.3) * 43758.5453; return (x - Math.floor(x)) * 0.009; };

type Extra = Pick<Note, 'm' | 'gl' | 'tune'>;
export interface Span { track: Track; clip: Clip; origin: number; from: number; to: number; stop: number; first: boolean; place?: Placement }

export class Rig {
  strips = new Map<string, Strip>();
  reverbIn: GainNode; delayIn: GainNode; music: GainNode; other: GainNode; duck: GainNode; duckEq: BiquadFilterNode; sum: GainNode;
  private conv: ConvolverNode; private wet: GainNode; private space: SpaceId | null = null;
  private dL: DelayNode; dLoop: DelayNode; private dR: DelayNode; private tLow: BiquadFilterNode; private tHigh: BiquadFilterNode; private glue: DynamicsCompressorNode; private glueGain: GainNode;
  master: GainNode; hands: Hands;
  /** Zeitbezug: Beat b0 erklingt zur Kontextzeit t0. */
  t0 = 0; b0 = 0; bpm = 120; project!: Project;

  constructor(public ctx: BaseAudioContext, private live: boolean) {
    // Auch hier überall fest zweikanalig, sonst verliert das Echo bei jedem Kanalwechsel seinen Speicher und zwei Exporte klingen verschieden
    const two = <N extends AudioNode>(n: N) => { n.channelCount = 2; n.channelCountMode = 'explicit'; return n; };
    const g = (v = 1) => { const n = two(ctx.createGain()); n.gain.value = v; return n; };
    const f = (type: BiquadFilterType, freq: number, q = 0.7) => { const n = two(ctx.createBiquadFilter()); n.type = type; n.frequency.value = freq; n.Q.value = q; return n; };
    const wetBus = g();
    this.reverbIn = g(); this.delayIn = g(); this.music = g(); this.other = g(); this.duck = g(); this.sum = g(); this.duckEq = f('peaking', 2600, 0.6);
    const ret = g(0.9), rhp = f('highpass', 160, 0.5);
    this.conv = two(ctx.createConvolver()); this.wet = ret;
    this.reverbIn.connect(rhp).connect(this.conv).connect(ret).connect(wetBus);
    // Ping-Pong-Delay im Tempo. Die Schleife hat genau einen Ausgang (echo): Bei zweien wählt der Browser die Rechenreihenfolge
    // zufällig und die Echos sitzen von Export zu Export um 2,7 ms anders
    this.dL = two(ctx.createDelay(2)); this.dR = two(ctx.createDelay(2)); this.dLoop = two(ctx.createDelay(4));
    const echo = g(), fb = g(0.42), dhp = f('highpass', 320), dlp = f('lowpass', 4200), pl = two(ctx.createStereoPanner()), pr = two(ctx.createStereoPanner());
    pl.pan.value = -0.75; pr.pan.value = 0.75;
    this.delayIn.connect(dhp).connect(dlp).connect(echo); echo.connect(this.dLoop).connect(fb).connect(echo); echo.connect(this.dL).connect(this.dR);
    this.dL.connect(pl).connect(wetBus); this.dR.connect(pr).connect(wetBus);
    const dr = g(0.12); this.dR.connect(dr).connect(this.reverbIn);
    const back = g(); this.hands = new Hands(ctx, g, f, two, this.music, wetBus, back, this.delayIn, this.reverbIn);
    back.connect(this.duckEq).connect(this.duck).connect(this.sum); this.other.connect(this.sum);
    this.tLow = f('lowshelf', 180); this.tHigh = f('highshelf', 4500); this.glue = ctx.createDynamicsCompressor(); this.glueGain = g(); this.master = g();
    this.glue.knee.value = 0; this.glue.attack.value = 0.012; this.glue.release.value = 0.16;
    // Bass in die Mitte: Die Seiten verlieren alles unter 110 Hz, so bleibt der Tiefton überall stabil
    const sp = ctx.createChannelSplitter(2), mg = ctx.createChannelMerger(2), mid = g(0.5), side = g(0.5), neg = g(-1), shp = f('highpass', 110, 0.5), inv = g(-1);
    for (const n of [mid, side, neg, shp, inv]) { n.channelCount = 1; n.channelCountMode = 'explicit'; }
    this.sum.connect(sp); sp.connect(mid, 0); sp.connect(mid, 1); sp.connect(side, 0); sp.connect(neg, 1); neg.connect(side); side.connect(shp);
    mid.connect(mg, 0, 0); shp.connect(mg, 0, 0); mid.connect(mg, 0, 1); shp.connect(inv).connect(mg, 0, 1);
    mg.connect(this.tLow).connect(this.tHigh).connect(this.glue).connect(this.glueGain).connect(this.master);
  }

  /** Raumklang wechseln. Bis die Aufnahme geladen ist, springt ein berechneter Raum ein. */
  private setSpace(id: SpaceId) {
    if (id === this.space) return;
    const s = spaceBuffer(id);
    if (s) { this.conv.buffer = s.buf; this.wet.gain.value = { studio: 0.75, saal: 1, weite: 1.1 }[id]; this.space = id; return; }
    if (!this.conv.buffer) this.conv.buffer = impulse(this.ctx);
    if (this.live) void loadSpace(id).then((x) => { if (x && (this.project.master.space ?? 'saal') === id) this.setSpace(id); });
  }

  sync(p: Project, solo?: string) {
    const t = this.ctx.currentTime, smooth = this.live;
    const set = (a: AudioParam, v: number) => (smooth ? a.setTargetAtTime(v, t, 0.015) : a.setValueAtTime(v, 0));
    this.project = p; this.bpm = p.bpm;
    this.setSpace(p.master.space ?? 'saal');
    const anySolo = p.tracks.some((x) => x.solo);
    for (const [id, s] of this.strips) if (!p.tracks.some((x) => x.id === id)) { s.dispose(); this.strips.delete(id); }
    for (const x of p.tracks) {
      let s = this.strips.get(x.id);
      if (!s) this.strips.set(x.id, (s = new Strip(this.ctx, this, this.live)));
      s.route(x.role === 'music' ? this.music : this.other); this.unit(s, x);
      set(s.low.gain, x.fx.low); set(s.mid.gain, x.fx.mid); set(s.high.gain, x.fx.high);
      set(s.lp.frequency, x.fx.filter < -0.02 ? 20000 * 2 ** (x.fx.filter * 8) : 20000);
      set(s.hp.frequency, x.fx.filter > 0.02 ? 20 * 2 ** (x.fx.filter * 8.5) : 10);
      if (x.fx.drive > 0.005) { s.shaper.curve = driveCurve(x.fx.drive); s.shaper.oversample = '2x'; set(s.post.gain, 1 - x.fx.drive * 0.62); } else { if (s.shaper.curve) s.shaper.curve = null; set(s.post.gain, 1); }
      const c = x.fx.comp, thr = c > 0.01 ? -8 - 22 * c : 0, ratio = c > 0.01 ? 2 + 2.5 * c : 1;
      set(s.comp.threshold, thr); set(s.comp.ratio, ratio); set(s.comp.attack, 0.01); set(s.comp.release, 0.12);
      set(s.makeup.gain, dbToGain(thr * (1 - 1 / ratio) * 0.25)); // Browser hebt selbst an, hier teilweise zurücknehmen
      set(s.fader.gain, dbToGain(x.vol)); set(s.pan.pan, x.pan);
      set(s.out.gain, solo ? (solo === x.id ? 1 : 0) : x.mute || (anySolo && !x.solo) ? 0 : 1);
      set(s.rev.gain, x.rev ** 1.5); set(s.dly.gain, x.dly ** 1.5);
    }
    const spb = 60 / p.bpm;
    set(this.dL.delayTime, Math.min(1.9, spb * 0.75)); set(this.dR.delayTime, Math.min(1.9, spb * 0.75)); set(this.dLoop.delayTime, 2 * Math.min(1.9, spb * 0.75));
    set(this.tLow.gain, -p.master.tone * 4); set(this.tHigh.gain, p.master.tone * 4);
    const g = p.master.glue, th = -6 - 20 * g, ra = 1 + 2 * g;
    set(this.glue.threshold, th); set(this.glue.ratio, ra); set(this.glueGain.gain, dbToGain(th * (1 - 1 / ra) * 0.45)); set(this.master.gain, dbToGain(p.master.vol));
  }

  /** Pulte leben dauerhaft auf ihrer Spur. Fehlt der Klangkern noch, wird er live nachgeladen. */
  private unit(s: Strip, t: Track): Unit | null {
    const want = t.kind === 'synth' && !t.sample && ANALOG[t.preset]?.machine;
    if (s.unit && s.unit.machine !== want) { s.unit.panic(this.ctx.currentTime); s.unit.dispose(); s.unit = null; }
    if (!want) return null;
    if (s.unit) s.unit.set(t, this.bpm);
    else if (analogReady(this.ctx)) s.unit = new Unit(this.ctx, s.input, t, this.bpm);
    else if (this.live) void loadAnalog(this.ctx).then((ok) => { if (ok) this.sync(this.project); });
    return s.unit;
  }

  timeOf = (beat: number) => this.t0 + ((beat - this.b0) * 60) / this.bpm;
  beatAt = (time: number) => this.b0 + ((time - this.t0) * this.bpm) / 60;

  schedule(s: Span) {
    const strip = this.strips.get(s.track.id);
    if (!strip || s.clip.len <= 0) return;
    const now = this.ctx.currentTime;
    strip.voices = strip.voices.filter((v) => v.end > now);
    if (s.place) this.shape(strip, s);
    if (s.clip.audio) this.audio(strip, s); else this.notes(strip, s);
  }

  /** Filterfahrt und Lautstärke-Verlauf eines Arrangement-Clips. */
  private shape(strip: Strip, s: Span) {
    const pl = s.place!, start = s.stop - pl.len;
    if (!(s.first || (start >= s.from && start < s.to))) return;
    const b = Math.max(start, s.from), x = (b - start) / pl.len, t = Math.max(this.timeOf(b), this.ctx.currentTime), e = Math.max(t + 0.01, this.timeOf(s.stop) - 0.002), clear = Math.max(0, t - 0.001);
    const F = (v: number) => 90 * 2 ** (clamp(v, 0, 1) * 7.8), sw = strip.sweep.frequency, ra = strip.ramp.gain;
    // Die Fahrt davor endet 2 ms vor dem Clipwechsel und darf hier nicht mit gelöscht werden, sonst springt sie zurück
    sw.cancelScheduledValues(clear); ra.cancelScheduledValues(clear);
    if (pl.sweep) { sw.setValueAtTime(F(pl.sweep[0] + (pl.sweep[1] - pl.sweep[0]) * x), t); sw.exponentialRampToValueAtTime(F(pl.sweep[1]), e); } else sw.setValueAtTime(20000, t);
    if (pl.ramp) { ra.setValueAtTime(Math.max(0.001, dbToGain(pl.ramp[0] + (pl.ramp[1] - pl.ramp[0]) * x)), t); ra.exponentialRampToValueAtTime(Math.max(0.001, dbToGain(pl.ramp[1])), e); } else ra.setValueAtTime(1, t);
  }

  private notes(strip: Strip, s: Span) {
    const { clip, track } = s, k0 = clip.loop ? Math.floor((s.from - s.origin) / clip.len) : 0, k1 = clip.loop ? Math.floor((s.to - s.origin - 1e-9) / clip.len) : 0, real = !track.sample && !!SAMPLED[track.preset] && !SAMPLED[track.preset].end;
    const base = s.place ? s.place.start : 0, amt = this.project.swing, groove = this.project.groove ?? 'swing', drums = track.kind === 'drums';
    for (let k = Math.max(0, k0); k <= k1; k++) for (const n of clip.notes ?? []) {
      if (n.s >= clip.len) continue;
      const b = s.origin + k * clip.len + n.s;
      if (b < s.from - 1e-9 || b >= s.to - 1e-9 || b >= s.stop - 1e-9) continue;
      if (n.every && (k % n.every[1]) + 1 !== n.every[0]) continue;
      if (n.prob !== undefined && dice(base + k * clip.len + n.s, n.p) >= n.prob) continue;
      const [sw, gv] = grooveAt(groove, amt, n.s, n.p, drums && n.p === 36), len = Math.min(n.l, s.stop - b, clip.len - n.s), R = clamp(Math.round(n.rep ?? 1), 1, 8), each = len / R, sl = n.slope ?? 0;
      for (let i = 0; i < R; i++) {
        const x = R > 1 ? i / (R - 1) : 0, v = clamp(n.v * gv * (sl >= 0 ? 1 - sl * (1 - x) * 0.8 : 1 + sl * x * 0.8), 0.02, 1);
        this.hit(strip, track, n.p, v, Math.max(0, this.timeOf(b + (n.off ?? 0) + sw + i * each) + (real ? loose(b, n.p) : 0)), (each * 60) / this.bpm, n);
      }
    }
  }

  /** Eine Note auf einer Spur: Drum-Pad, Sampler oder Synth. */
  hit(strip: Strip, track: Track, pitch: number, vel: number, t: number, dur: number, x: Extra = {}, held = false): VoiceHandle | null {
    const mac = x.m ? { ...track.macros, ...x.m } : track.macros, turn = strip.turns.get(pitch) ?? Math.abs(Math.round(pitch * 7)) % 5;
    strip.turns.set(pitch, turn + 1);
    if (track.kind === 'drums') {
      const own = track.pads[pitch], real = own ? null : kitHit(track.preset, pitch, vel, turn), buf = own ? getBuffer(own) : (real?.buf ?? drumBuffer(this.ctx, SAMPLED_KITS[track.preset]?.base ?? track.preset, pitch));
      if (pitch === 36) this.pumpAt(t);
      if (!buf) return null;
      const [mg, mp] = PAD_MIX[pitch] ?? [0.6, 0], rate = 2 ** (((mac.tune ?? 0.5) - 0.5) * 2 + (x.tune ?? 0) / 12), full = buf.duration / rate, dec = mac.dec ?? 1;
      const dur = dec < 0.98 ? Math.max(0.02, Math.min(full, (pitch === 36 ? 0.5 : 0.7) * 2 ** ((dec - 1) * 6))) : full, v = this.sample(strip.input, buf, t, 0, dur, rate, (0.18 + 0.82 * vel ** 1.5) * mg * (real?.gain ?? 1), mp, 0, dec < 0.98 ? dur * 0.7 : 0.004);
      if (pitch === 42 || pitch === 46) { strip.hat?.stop(t); strip.hat = pitch === 46 ? v : null; }
      strip.voices.push(v);
      return v;
    }
    if (!track.sample && ANALOG[track.preset]) { const v = strip.unit?.play(t, dur, pitch + (x.tune ?? 0), vel, x.m, x.gl, held) ?? null; if (v) strip.voices.push(v); return v; }
    if (!track.sample && SAMPLED[track.preset]) {
      const v = playSampled(this.ctx, strip.input, track.preset, mac, pitch, vel, t, dur, turn, x.gl);
      if (v) strip.voices.push(v);
      return v;
    }
    let v: VoiceHandle;
    if (track.sample && getBuffer(track.sample.asset)) {
      const b = getBuffer(track.sample.asset)!, rate = 2 ** ((pitch - track.sample.root) / 12), rel = 0.04 * 2 ** (((mac.rel ?? 0.5) - 0.5) * 8), atk = 0.002 + Math.max(0, (mac.atk ?? 0.5) - 0.5) * 0.8;
      v = this.sample(strip.input, b, t, 0, Math.min(dur + rel, b.duration / rate), rate, vel * 0.8, 0, atk, rel);
    } else {
      const patch = PATCHES[track.preset] ?? PATCHES['keys-rhodes'];
      const legato = patch.mono && strip.last && strip.last.end > t - 0.005 ? strip.last : null;
      if (legato) legato.v.stop(t);
      v = playVoice(this.ctx, strip.input, patch, mac, pitch, vel, t, dur, x.gl ? pitch + x.gl : patch.glide ? legato?.pitch : undefined);
      strip.last = { pitch, end: t + dur, v };
    }
    strip.voices.push(v);
    return v;
  }

  private sample(out: AudioNode, buf: AudioBuffer, t: number, offset: number, dur: number, rate: number, gain: number, pan = 0, fi = 0, fo = 0.004): VoiceHandle {
    const src = this.ctx.createBufferSource(), g = this.ctx.createGain(), end = t + Math.max(dur, 0.01);
    src.buffer = buf; src.playbackRate.value = rate;
    if (fi > 0) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, Math.min(t + fi, end)); } else g.gain.setValueAtTime(gain, t);
    if (fo > 0) { const at = Math.max(t + fi, end - fo); g.gain.setValueAtTime(gain, at); g.gain.linearRampToValueAtTime(0, Math.max(at + 0.001, end)); }
    let n: AudioNode = src.connect(g);
    if (pan) { const p = this.ctx.createStereoPanner(); p.pan.value = pan; n = n.connect(p); }
    n.connect(out);
    src.start(t, Math.max(0, offset)); src.stop(end + 0.005);
    src.onended = () => n.disconnect();
    return { end, stop(at) { g.gain.cancelScheduledValues(at); g.gain.setTargetAtTime(0, at, 0.008); try { src.stop(at + 0.05); } catch { /* schon beendet */ } } };
  }

  /** Sidechain-Pumpen: jede Kick drückt die Spuren mit „Pumpen" kurz weg. */
  private pumpAt(t: number) {
    for (const x of this.project.tracks) {
      if (!x.pump) continue;
      const p = this.strips.get(x.id)?.pump.gain;
      if (!p) continue;
      p.setTargetAtTime(1 - x.pump * 0.94, t, 0.004);
      p.setTargetAtTime(1, t + 0.045, 0.075);
    }
  }

  private audio(strip: Strip, s: Span) {
    const { clip, track } = s, a = clip.audio!, spb = 60 / this.bpm;
    const k0 = clip.loop ? Math.floor((s.from - s.origin) / clip.len + 1e-9) : 0, k1 = clip.loop ? Math.floor((s.to - s.origin - 1e-9) / clip.len) : 0;
    for (let k = Math.max(0, k0); k <= k1; k++) {
      const start = s.origin + k * clip.len;
      let b = start;
      if (start < s.from - 1e-9) { if (!s.first) continue; b = s.from; }
      const endB = Math.min(start + clip.len, s.stop);
      if (b >= s.to || b >= endB - 1e-6) continue;
      const pos = (b - start) * spb, P = 2 ** (a.semis / 12), speed = a.mode === 'off' ? 1 : this.bpm / a.bpm;
      const buf = a.mode === 'repitch' ? getBuffer(a.asset) : warped(a.asset, speed, a.semis);
      if (!buf) continue;
      const rate = a.mode === 'repitch' ? speed : P, off = a.mode === 'repitch' ? a.offset + pos * rate : (a.offset * P) / speed + pos * P;
      const dur = Math.min((endB - b) * spb, (buf.duration - off) / rate);
      if (dur <= 0.002) continue;
      const t = this.timeOf(b);
      strip.voices.push(this.sample(strip.input, buf, t, off, dur, rate, dbToGain(a.gain), 0, b === start ? a.fadeIn : 0.003, Math.max(0.003, a.fadeOut)));
      if (track.role === 'voice' && !track.mute) this.duckFor(speechOf(a.asset).map(([x, y]) => [t + (x - a.offset) / speed - pos, t + (y - a.offset) / speed - pos]), t, t + dur);
    }
  }

  /** Senkt die Musik unter Sprache ab und macht bei 2,6 kHz Platz für Verständlichkeit. */
  private duckFor(seg: number[][], from: number, to: number) {
    const depth = dbToGain(this.project.master.duck), g = this.duck.gain, eq = this.duckEq.gain, now = this.ctx.currentTime;
    for (const [x, y] of seg) {
      if (y <= from || x >= to) continue;
      const a = Math.max(now, Math.max(x, from) - 0.12), b = Math.min(y, to) + 0.18;
      g.setTargetAtTime(depth, a, 0.06); eq.setTargetAtTime(this.project.master.duck / 3, a, 0.06);
      g.setTargetAtTime(1, b, 0.22); eq.setTargetAtTime(0, b, 0.22);
    }
  }

  stopAll(t = this.ctx.currentTime) {
    this.hands.reset(t);
    this.strips.forEach((s) => s.stopAll(t));
    for (const [p, v] of [[this.duck.gain, 1], [this.duckEq.gain, 0]] as const) { p.cancelScheduledValues(t); p.setTargetAtTime(v, t, 0.05); }
  }

  /** Plant die Griffe, die zwischen `from` und `to` (Beats des Zeitbezugs) beginnen. `songOff` = Song-Beat minus Zeitbezug. */
  moves(p: Project, from: number, to: number, songOff = 0, first = false, stop = Infinity) {
    for (const m of p.moves ?? []) {
      const a = m.start - songOff, e = Math.min(a + m.len, stop), at = Math.max(a, from), over = m.over ?? MOVES[m.kind].over;
      if (e <= from + 1e-6 || a >= to - 1e-9 || (a < from - 1e-9 && !first)) continue;
      if (at > a + 1e-6 && ['eighth', 'sixteenth', 'brake'].includes(m.kind)) continue; // mitten hinein ergibt keinen Sinn
      this.hands.on(m.kind, Math.max(0, this.timeOf(at)), (over * 60) / this.bpm, 60 / this.bpm, over > 0 ? clamp((at - a) / over, 0, 1) : 1, this.timeOf(e));
    }
  }

  /** Plant einen Ausschnitt des Arrangements (für den Export). */
  range(p: Project, from: number, to: number) {
    this.moves(p, from, to, 0, from <= 1e-9);
    for (const track of p.tracks) for (const pl of p.arr) {
      if (pl.track !== track.id || pl.start + pl.len <= from + 1e-9 || pl.start >= to - 1e-9) continue;
      this.schedule({ track, clip: pl.clip, origin: pl.start - (pl.shift ?? 0), from: Math.max(pl.start, from), to: Math.min(pl.start + pl.len, to), stop: pl.start + pl.len, first: pl.start >= from - 1e-9, place: pl });
    }
  }
}
