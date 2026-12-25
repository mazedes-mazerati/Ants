/** Mischpult und Noten-Planung. Derselbe Code läuft live (AudioContext) und beim Export (OfflineAudioContext). */
import { type Clip, type Placement, type Project, type SpaceId, type Track, clamp, dbToGain, rng } from '../model';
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

export class Strip {
  input: GainNode; sweep: BiquadFilterNode; low: BiquadFilterNode; mid: BiquadFilterNode; high: BiquadFilterNode; lp: BiquadFilterNode; hp: BiquadFilterNode;
  pre: GainNode; shaper: WaveShaperNode; post: GainNode; comp: DynamicsCompressorNode; makeup: GainNode; pump: GainNode; ramp: GainNode; fader: GainNode; pan: StereoPannerNode; out: GainNode;
  rev: GainNode; dly: GainNode; meter: AnalyserNode | null = null;
  turns = new Map<number, number>();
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
    this.voices.forEach((v) => v.stop(t)); this.voices = []; this.hat = null; this.last = null;
    for (const p of [this.pump.gain, this.ramp.gain]) { p.cancelScheduledValues(t); p.setTargetAtTime(1, t, 0.01); }
    this.sweep.frequency.cancelScheduledValues(t); this.sweep.frequency.setTargetAtTime(20000, t, 0.01);
  }
  dispose() { this.stopAll(this.ctx.currentTime); this.out.disconnect(); this.rev.disconnect(); this.dly.disconnect(); }
}

/** Spieler treffen nie alle exakt zugleich: 0 bis 9 ms später, je Ton verschieden, aber bei jedem Durchlauf gleich. */
const loose = (beat: number, pitch: number) => { const x = Math.sin(beat * 91.7 + pitch * 47.3) * 43758.5453; return (x - Math.floor(x)) * 0.009; };

export interface Span { track: Track; clip: Clip; origin: number; from: number; to: number; stop: number; first: boolean; place?: Placement }

export class Rig {
  strips = new Map<string, Strip>();
  reverbIn: GainNode; delayIn: GainNode; music: GainNode; other: GainNode; duck: GainNode; duckEq: BiquadFilterNode; sum: GainNode;
  private conv: ConvolverNode; private wet: GainNode; private space: SpaceId | null = null;
  private dL: DelayNode; dLoop: DelayNode; private dR: DelayNode; private tLow: BiquadFilterNode; private tHigh: BiquadFilterNode; private glue: DynamicsCompressorNode; private glueGain: GainNode;
  master: GainNode;
  /** Zeitbezug: Beat b0 erklingt zur Kontextzeit t0. */
  t0 = 0; b0 = 0; bpm = 120; project!: Project;

  constructor(public ctx: BaseAudioContext, private live: boolean) {
    // Auch hier überall fest zweikanalig, sonst verliert das Echo bei jedem Kanalwechsel seinen Speicher und zwei Exporte klingen verschieden
    const two = <N extends AudioNode>(n: N) => { n.channelCount = 2; n.channelCountMode = 'explicit'; return n; };
    const g = (v = 1) => { const n = two(ctx.createGain()); n.gain.value = v; return n; };
    const f = (type: BiquadFilterType, freq: number, q = 0.7) => { const n = two(ctx.createBiquadFilter()); n.type = type; n.frequency.value = freq; n.Q.value = q; return n; };
    this.reverbIn = g(); this.delayIn = g(); this.music = g(); this.other = g(); this.duck = g(); this.sum = g(); this.duckEq = f('peaking', 2600, 0.6);
    const ret = g(0.9), rhp = f('highpass', 160, 0.5);
    this.conv = two(ctx.createConvolver()); this.wet = ret;
    this.reverbIn.connect(rhp).connect(this.conv).connect(ret).connect(this.music);
    // Ping-Pong-Delay im Tempo. Die Schleife hat genau einen Ausgang (echo): Bei zweien wählt der Browser die Rechenreihenfolge
    // zufällig und die Echos sitzen von Export zu Export um 2,7 ms anders
    this.dL = two(ctx.createDelay(2)); this.dR = two(ctx.createDelay(2)); this.dLoop = two(ctx.createDelay(4));
    const echo = g(), fb = g(0.42), dhp = f('highpass', 320), dlp = f('lowpass', 4200), pl = two(ctx.createStereoPanner()), pr = two(ctx.createStereoPanner());
    pl.pan.value = -0.75; pr.pan.value = 0.75;
    this.delayIn.connect(dhp).connect(dlp).connect(echo); echo.connect(this.dLoop).connect(fb).connect(echo); echo.connect(this.dL).connect(this.dR);
    this.dL.connect(pl).connect(this.music); this.dR.connect(pr).connect(this.music);
    const dr = g(0.12); this.dR.connect(dr).connect(this.reverbIn);
    this.music.connect(this.duckEq).connect(this.duck).connect(this.sum); this.other.connect(this.sum);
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
      s.route(x.role === 'music' ? this.music : this.other);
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
    for (let k = Math.max(0, k0); k <= k1; k++) for (const n of clip.notes ?? []) {
      if (n.s >= clip.len) continue;
      const b = s.origin + k * clip.len + n.s;
      if (b < s.from - 1e-9 || b >= s.to - 1e-9 || b >= s.stop - 1e-9) continue;
      const six = Math.round(n.s * 4), sw = Math.abs(n.s * 4 - six) < 0.05 && six % 2 ? this.project.swing * 0.125 : 0;
      this.hit(strip, track, n.p, n.v, this.timeOf(b + sw) + (real ? loose(b, n.p) : 0), (Math.min(n.l, s.stop - b, clip.len - n.s) * 60) / this.bpm);
    }
  }

  /** Eine Note auf einer Spur: Drum-Pad, Sampler oder Synth. */
  hit(strip: Strip, track: Track, pitch: number, vel: number, t: number, dur: number): VoiceHandle | null {
    const turn = strip.turns.get(pitch) ?? Math.abs(Math.round(pitch * 7)) % 5;
    strip.turns.set(pitch, turn + 1);
    if (track.kind === 'drums') {
      const own = track.pads[pitch], real = own ? null : kitHit(track.preset, pitch, vel, turn), buf = own ? getBuffer(own) : (real?.buf ?? drumBuffer(this.ctx, SAMPLED_KITS[track.preset]?.base ?? track.preset, pitch));
      if (pitch === 36) this.pumpAt(t);
      if (!buf) return null;
      const [mg, mp] = PAD_MIX[pitch] ?? [0.6, 0], v = this.sample(strip.input, buf, t, 0, buf.duration, 1, (0.18 + 0.82 * vel ** 1.5) * mg * (real?.gain ?? 1), mp);
      if (pitch === 42 || pitch === 46) { strip.hat?.stop(t); strip.hat = pitch === 46 ? v : null; }
      strip.voices.push(v);
      return v;
    }
    if (!track.sample && SAMPLED[track.preset]) {
      const v = playSampled(this.ctx, strip.input, track.preset, track.macros, pitch, vel, t, dur, turn);
      if (v) strip.voices.push(v);
      return v;
    }
    let v: VoiceHandle;
    if (track.sample && getBuffer(track.sample.asset)) {
      const b = getBuffer(track.sample.asset)!, rate = 2 ** ((pitch - track.sample.root) / 12), rel = 0.04 * 2 ** (((track.macros.rel ?? 0.5) - 0.5) * 8), atk = 0.002 + Math.max(0, (track.macros.atk ?? 0.5) - 0.5) * 0.8;
      v = this.sample(strip.input, b, t, 0, Math.min(dur + rel, b.duration / rate), rate, vel * 0.8, 0, atk, rel);
    } else {
      const patch = PATCHES[track.preset] ?? PATCHES['keys-rhodes'];
      const legato = patch.mono && strip.last && strip.last.end > t - 0.005 ? strip.last : null;
      if (legato) legato.v.stop(t);
      v = playVoice(this.ctx, strip.input, patch, track.macros, pitch, vel, t, dur, legato?.pitch);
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
    this.strips.forEach((s) => s.stopAll(t));
    for (const [p, v] of [[this.duck.gain, 1], [this.duckEq.gain, 0]] as const) { p.cancelScheduledValues(t); p.setTargetAtTime(v, t, 0.05); }
  }

  /** Plant einen Ausschnitt des Arrangements (für den Export). */
  range(p: Project, from: number, to: number) {
    for (const track of p.tracks) for (const pl of p.arr) {
      if (pl.track !== track.id || pl.start + pl.len <= from + 1e-9 || pl.start >= to - 1e-9) continue;
      this.schedule({ track, clip: pl.clip, origin: pl.start - (pl.shift ?? 0), from: Math.max(pl.start, from), to: Math.min(pl.start + pl.len, to), stop: pl.start + pl.len, first: pl.start >= from - 1e-9, place: pl });
    }
  }
}
