/** Live-Wiedergabe: Transport, Session-Clips, Aufnahme, Messung. */
import { type Clip, MOVES, type MoveId, type Project, type Track, clamp, cloneClip, contentEnd, endBeat, uid } from '../model';
import { edit, project, subscribe, toast } from '../store';
import { loadAnalog } from './analog/node';
import { ANALOG } from './analog/presets';
import { getBuffer, loadAll, warped } from './assets';
import { kWeighting } from './dsp';
import { COMP_LATENCY, Rig } from './rig';
import { SAMPLED, SAMPLED_KITS, loadInstruments, warmUp } from './sampler';
import type { VoiceHandle } from './synth';

const LOOK = 0.14;
interface Live { scene: number; origin: number }
interface Queued { scene: number | null; at: number }

class Engine {
  ctx!: AudioContext; rig!: Rig;
  playing = false; recording = false; position = 0;
  /** Session: welcher Clip läuft je Spur. `null` heißt gestoppt, fehlt der Eintrag, spielt das Arrangement. */
  live = new Map<string, Live | null>(); queued = new Map<string, Queued>();
  private next = 0; private seg: { abs: number; song: number }[] = []; private fresh = true; private timer = 0;
  private listeners = new Set<() => void>(); private kL!: AnalyserNode; private kR!: AnalyserNode; private last: Project | null = null; private restartTimer = 0; private loadTimer = 0;
  private rec = new Map<string, { clip: Clip; start: number }>(); private held = new Map<number, { v: VoiceHandle | null; beat: number; track: string }>(); private armed: { clip: string } | null = null;
  private preview: AudioBufferSourceNode | null = null; private metro = false;

  /** Muss aus einem Klick heraus aufgerufen werden (Autoplay-Regel der Browser). */
  init() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
      this.rig = new Rig(this.ctx, true); void loadAnalog(this.ctx).then((ok) => { if (ok) this.rig.sync(project()); });
      const c = this.ctx, lim = c.createDynamicsCompressor(), post = c.createGain();
      lim.threshold.value = -2; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.08; post.gain.value = 10 ** ((-0.6 * 2 * 0.95) / 20);
      this.rig.master.connect(lim).connect(post).connect(c.destination);
      // Lautheitsmessung: K-Filter vor zwei Analysern
      const [a, b] = kWeighting(c.sampleRate), f1 = c.createIIRFilter(a.b, a.a), f2 = c.createIIRFilter(b.b, b.a), sp = c.createChannelSplitter(2);
      this.kL = c.createAnalyser(); this.kR = c.createAnalyser(); this.kL.fftSize = this.kR.fftSize = 16384;
      this.rig.master.connect(f1).connect(f2).connect(sp); sp.connect(this.kL, 0); sp.connect(this.kR, 1);
      this.rig.sync(project()); this.last = project();
      subscribe(() => this.changed());
    }
    void this.ctx.resume();
  }
  on(l: () => void) { this.listeners.add(l); return () => void this.listeners.delete(l); }
  private emit() { this.listeners.forEach((l) => l()); }

  private changed() {
    const p = project(), o = this.last;
    if (p === o || !this.rig) return;
    this.last = p;
    this.rig.sync(o && this.playing && o.bpm !== p.bpm ? { ...p, bpm: o.bpm } : p);
    if (o && (o.arr !== p.arr || o.tracks !== p.tracks)) { clearTimeout(this.loadTimer); this.loadTimer = window.setTimeout(() => { void loadInstruments(project()); for (const t of project().tracks) if (o.tracks.find((x) => x.id === t.id)?.preset !== t.preset && (SAMPLED[t.preset] || SAMPLED_KITS[t.preset])) void warmUp(t.preset); }, 60); }
    if (o && this.playing && o.bpm !== p.bpm) { clearTimeout(this.restartTimer); this.restartTimer = window.setTimeout(() => { if (this.playing) { const s = this.songBeat(); this.stopSound(); this.rig.sync(project()); this.start(s); } }, 120); }
    for (const [id, l] of this.live) { const t = p.tracks.find((x) => x.id === id); if (!t || (l && !t.slots[l.scene])) this.live.delete(id); }
  }

  private lag = () => (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0) + 3 * COMP_LATENCY;
  private absNow = () => this.rig.beatAt(this.ctx.currentTime - this.lag());
  private songAt(abs: number) { let s = this.seg[0]; for (const x of this.seg) if (x.abs <= abs + 1e-9) s = x; return s ? s.song + (abs - s.abs) : this.position; }
  /** Aktuelle Position im Song in Beats, passend zu dem, was gerade zu hören ist. */
  songBeat() { return this.playing ? Math.max(0, this.songAt(Math.max(this.absNow(), this.seg[0]?.abs ?? 0))) : this.position; }

  /** Rechnet Tempo-Anpassungen vor, damit der Start nicht stockt. */
  private prepare(p: Project) {
    const clips = [...p.arr.map((a) => a.clip), ...p.tracks.flatMap((t) => t.slots)];
    for (const c of clips) if (c?.audio && c.audio.mode !== 'repitch') warped(c.audio.asset, c.audio.mode === 'off' ? 1 : p.bpm / c.audio.bpm, c.audio.semis);
  }
  async play() {
    this.init();
    if (this.playing) return;
    const p = project();
    if (Object.keys(p.assets).some((id) => p.assets[id].source !== 'video' && !getBuffer(id))) { const miss = await loadAll(p); if (miss.length) toast(`Datei fehlt: ${miss.join(', ')}`, 'error'); }
    await Promise.all([loadInstruments(p), p.tracks.some((t) => ANALOG[t.preset] && !t.sample) && loadAnalog(this.ctx).then((ok) => { if (ok) this.rig.sync(project()); else toast('Dieser Browser kann die Pulte nicht abspielen. Chrome, Edge, Firefox und Safari in aktueller Fassung können es.', 'error'); })]);
    if (this.playing) return;
    this.prepare(p);
    const end = Math.max(endBeat(p), contentEnd(p));
    if (!this.live.size && this.position >= end - 0.05) this.position = 0;
    this.start(this.position); this.emit();
  }
  private start(at: number) {
    this.playing = true; this.fresh = true;
    this.rig.t0 = this.ctx.currentTime + 0.06; this.rig.b0 = 0; this.next = 0; this.seg = [{ abs: 0, song: at }];
    // laufende Session-Clips beginnen gemeinsam von vorn
    for (const [k, l] of this.live) if (l) this.live.set(k, { ...l, origin: 0 });
    for (const [k, q] of this.queued) this.queued.set(k, { ...q, at: 0 });
    clearInterval(this.timer); this.timer = window.setInterval(() => this.tick(), 25); this.tick();
  }
  private stopSound() { clearInterval(this.timer); this.rig.stopAll(); this.playing = false; }
  pause() { if (!this.playing) return; this.finishRecording(); this.position = this.songBeat(); this.stopSound(); this.emit(); }
  stop() { if (this.playing) this.finishRecording(); if (this.rig) this.stopSound(); this.position = 0; this.recording = false; this.queued.clear(); this.emit(); }
  toggle() { if (this.playing) this.pause(); else void this.play(); }
  seek(beat: number) { beat = Math.max(0, beat); if (this.playing) { this.stopSound(); this.start(beat); } else this.position = beat; this.emit(); }

  private tick() {
    const p = project(), horizon = this.rig.beatAt(this.ctx.currentTime + LOOK), end = Math.max(endBeat(p), contentEnd(p));
    let guard = 0;
    while (this.next < horizon - 1e-6 && guard++ < 64) {
      const seg = this.seg[this.seg.length - 1], song = seg.song + this.next - seg.abs, looping = p.loop.on && p.loop.end - p.loop.start >= 0.25 && song < p.loop.end + 1e-6;
      let to = horizon;
      for (const q of this.queued.values()) if (q.at > this.next + 1e-6) to = Math.min(to, q.at);
      if (looping) {
        const left = p.loop.end - song;
        if (left < 1e-6) { this.seg.push({ abs: this.next, song: p.loop.start }); if (this.seg.length > 8) this.seg.shift(); this.fresh = true; continue; }
        to = Math.min(to, this.next + left);
      }
      this.launchDue(p, song);
      this.range(p, this.next, to, song - this.next, looping ? p.loop.end : Infinity);
      this.next = to; this.fresh = false;
    }
    if (!this.live.size && !p.loop.on && this.songBeat() >= end) { this.finishRecording(); this.stopSound(); this.position = 0; this.emit(); }
  }

  private range(p: Project, from: number, to: number, songOff: number, loopEnd: number) {
    if (!this.live.size) this.rig.moves(p, from, to, songOff, this.fresh, loopEnd - songOff);
    for (const track of p.tracks) {
      if (this.live.has(track.id)) {
        const l = this.live.get(track.id), clip = l && track.slots[l.scene];
        if (l && clip) this.rig.schedule({ track, clip, origin: l.origin, from, to, stop: clip.loop ? Infinity : l.origin + clip.len, first: this.fresh || Math.abs(l.origin - from) < 1e-6 });
        continue;
      }
      for (const pl of p.arr) {
        if (pl.track !== track.id) continue;
        const a = pl.start - songOff, e = a + pl.len;
        if (e <= from + 1e-9 || a >= to - 1e-9) continue;
        this.rig.schedule({ track, clip: pl.clip, origin: a - (pl.shift ?? 0), from: Math.max(a, from), to: Math.min(e, to), stop: Math.min(e, loopEnd - songOff), first: this.fresh || a >= from - 1e-9, place: pl });
      }
    }
    if (this.metro) for (let b = Math.ceil(from - 1e-9); b < to - 1e-9; b++) this.click(this.rig.timeOf(b), (b + songOff) % 4 === 0);
  }
  private click(t: number, accent: boolean) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.value = accent ? 1760 : 1175; g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + 0.06);
  }
  /* ---------- Griffe ---------- */
  /** Gedrückte Griffe mit ihrem Beginn (Song-Beat). */
  pressed = new Map<MoveId, { at: number; song: number }>();
  /** Drückt einen Griff. Stottern rastet auf dem nächsten Sechzehntel ein. Läuft die Aufnahme, landet er beim Loslassen im Arrangement. */
  hold(kind: MoveId) {
    this.init();
    if (this.pressed.has(kind)) return;
    const now = this.ctx.currentTime + 0.004, b = this.rig.beatAt(now), snap = this.playing && (kind === 'eighth' || kind === 'sixteenth'), at = snap ? this.rig.timeOf(Math.ceil(b * 4 - 0.05) / 4) : now;
    this.rig.hands.on(kind, Math.max(now, at), (MOVES[kind].over * 60) / this.rig.bpm, 60 / this.rig.bpm, MOVES[kind].over ? 0 : 1);
    this.pressed.set(kind, { at, song: this.playing ? this.songAt(this.rig.beatAt(at)) : -1 }); this.emit();
  }
  release(kind: MoveId) {
    const h = this.pressed.get(kind);
    if (!h) return;
    this.pressed.delete(kind);
    const t = this.ctx.currentTime + 0.004, end = this.playing ? this.songAt(this.rig.beatAt(t)) : -1;
    this.rig.hands.off(kind, t);
    if (this.recording && h.song >= 0 && end - h.song > 0.1) edit((p) => { (p.moves ??= []).push({ id: uid(), kind, start: Math.round(h.song * 16) / 16, len: Math.max(0.125, Math.round((end - h.song) * 16) / 16) }); }, 'rec');
    this.emit();
  }
  releaseAll() { [...this.pressed.keys()].forEach((k) => this.release(k)); }

  /** Hält fest, was gerade läuft: Der Stand wird kopiert, die Musik läuft in der Kopie weiter. Das Original bleibt unangetastet. */
  commit(from: number): number | null {
    const p = project(), free = p.scenes.findIndex((_, i) => i !== from && p.tracks.every((t) => !t.slots[i]));
    if (free < 0) return null;
    const use = (t: Track) => { const l = this.live.get(t.id); return l ? l.scene : l === null ? null : from; };
    const src = new Map(p.tracks.map((t) => [t.id, use(t)]));
    edit((d) => { for (const [i, t] of d.tracks.entries()) { const s = src.get(t.id), c = s === null || s === undefined ? null : p.tracks[i].slots[s]; if (c) t.slots[free] = cloneClip(c, { of: uid() }); } const base = d.scenes[from].replace(/ \d+$/, ''), n = d.scenes.filter((x) => x === base || x.startsWith(`${base} `)).length; d.scenes[free] = `${base} ${n + 1}`.slice(0, 40); });
    for (const [id, l] of this.live) if (l && project().tracks.find((t) => t.id === id)?.slots[free]) this.live.set(id, { ...l, scene: free });
    this.emit(); return free;
  }
  setMetronome(on: boolean) { this.metro = on; this.emit(); }
  get metronome() { return this.metro; }

  /* ---------- Session ---------- */
  /** Startet einen Clip im Takt. `null` stoppt die Spur. */
  launch(track: string, scene: number | null) {
    this.init();
    const bar = this.playing ? Math.ceil((this.next - 1e-6) / 4) * 4 : 0;
    this.queued.set(track, { scene, at: bar });
    if (!this.playing) void this.play(); else this.emit();
  }
  /** Ein gerade erst angelegter Clip steigt sofort in die laufende Szene ein, passend zur Position der anderen. */
  join(track: string, scene: number) {
    const o = [...this.live.values()].find((l) => l && l.scene === scene);
    if (o && !this.live.get(track)) { this.live.set(track, { scene, origin: o.origin }); this.emit(); }
  }
  launchScene(scene: number) {
    this.init();
    const at = this.playing ? Math.ceil((this.next - 1e-6) / 4) * 4 : 0;
    for (const t of project().tracks) if (t.kind !== 'audio' || t.slots[scene]) this.queued.set(t.id, { scene: t.slots[scene] ? scene : null, at });
    if (!this.playing) void this.play(); else this.emit();
  }
  /** Session-Clips verlassen, alle Spuren folgen wieder dem Arrangement. */
  backToArrangement() {
    this.finishRecording();
    const now = this.ctx?.currentTime ?? 0;
    this.live.forEach((_, id) => this.rig?.strips.get(id)?.stopAll(now));
    this.live.clear(); this.queued.clear(); this.fresh = true; this.emit();
  }
  private launchDue(p: Project, song: number) {
    let any = false;
    for (const [id, q] of this.queued) {
      if (q.at > this.next + 1e-6) continue;
      this.queued.delete(id); any = true;
      this.closeRecord(id, song);
      this.rig.strips.get(id)?.stopAll(this.rig.timeOf(this.next));
      const clip = q.scene === null ? null : p.tracks.find((t) => t.id === id)?.slots[q.scene];
      this.live.set(id, clip && q.scene !== null ? { scene: q.scene, origin: this.next } : null);
      if (this.recording && clip) this.rec.set(id, { clip, start: song });
    }
    if (any) this.emit();
  }

  /* ---------- Aufnahme ---------- */
  setRecording(on: boolean) { if (!on) this.finishRecording(); this.recording = on; if (on && !this.playing) void this.play(); this.emit(); }
  private closeRecord(id: string, end: number) {
    const r = this.rec.get(id);
    this.rec.delete(id);
    if (!r || end - r.start < 0.25) return;
    edit((p) => {
      p.arr = p.arr.filter((a) => a.track !== id || a.start + a.len <= r.start + 1e-6 || a.start >= end - 1e-6);
      p.arr.push({ id: uid(), track: id, start: r.start, len: end - r.start, clip: cloneClip(r.clip) });
    }, 'rec');
  }
  private finishRecording() { const s = Math.round(this.songBeat() * 4) / 4; [...this.rec.keys()].forEach((id) => this.closeRecord(id, s)); }

  /** Welche Stelle im Clip gerade klingt (für Abspiellinie und Live-Einspielen). */
  clipBeat(track: string, clip: Clip, placeStart?: number): number | null {
    if (!this.playing) return null;
    const l = this.live.get(track);
    let b: number;
    if (placeStart === undefined) { if (!l || project().tracks.find((t) => t.id === track)?.slots[l.scene]?.id !== clip.id) return null; b = this.absNow() - l.origin; }
    else { if (this.live.has(track)) return null; b = this.songBeat() - placeStart; const pl = project().arr.find((a) => a.clip.id === clip.id); if (!pl || b > pl.len) return null; if (b >= 0) b += pl.shift ?? 0; }
    return b < 0 ? null : clip.loop ? b % clip.len : b;
  }
  arm(clip: string | null) { this.armed = clip ? { clip } : null; this.emit(); }
  get armedClip() { return this.armed?.clip ?? null; }

  noteOn(track: Track, pitch: number, vel = 0.8) {
    this.init();
    this.noteOff(pitch);
    const strip = this.rig.strips.get(track.id);
    if (!strip) return;
    const v = this.rig.hit(strip, track, pitch, vel, this.ctx.currentTime + 0.003, track.kind === 'drums' ? 1 : 12, {}, true);
    let beat = -1;
    if (this.armed) for (const [clip, start] of [...track.slots.map((c) => [c, undefined] as const), ...project().arr.filter((a) => a.track === track.id).map((a) => [a.clip, a.start] as const)]) if (clip?.id === this.armed.clip) { const b = this.clipBeat(track.id, clip, start); if (b !== null) beat = b; }
    this.held.set(pitch, { v, beat, track: track.id });
  }
  noteOff(pitch: number) {
    const h = this.held.get(pitch);
    if (!h) return;
    this.held.delete(pitch);
    const drums = project().tracks.find((t) => t.id === h.track)?.kind === 'drums';
    if (!drums) h.v?.stop(this.ctx.currentTime);
    const id = this.armed?.clip;
    if (h.beat < 0 || !id) return;
    edit((p) => {
      const c = p.arr.find((a) => a.clip.id === id)?.clip ?? p.tracks.flatMap((t) => t.slots).find((x) => x?.id === id);
      if (!c?.notes) return;
      const s = (Math.round(h.beat * 4) / 4) % c.len, now = this.clipBeat(h.track, c, p.arr.find((a) => a.clip.id === id)?.start) ?? h.beat + 0.25;
      const l = drums ? 0.25 : clamp(Math.round(((now - h.beat + c.len) % c.len) * 4) / 4, 0.25, c.len - s);
      c.notes = c.notes.filter((n) => n.p !== pitch || Math.abs(n.s - s) > 0.01); c.notes.push({ p: pitch, s, l, v: 0.8 });
    }, 'live');
  }
  /** Kurzer Ton zum Vorhören beim Klicken. */
  blip(track: Track, pitch: number, vel = 0.8) { this.init(); const s = this.rig.strips.get(track.id); if (s) this.rig.hit(s, track, pitch, vel, this.ctx.currentTime + 0.003, 0.25); }

  playPreview(buf: AudioBuffer, onEnd?: () => void) {
    this.init(); this.stopPreview();
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain();
    s.buffer = buf; g.gain.value = 0.7; s.connect(g).connect(this.ctx.destination); s.start(); s.onended = () => { if (this.preview === s) this.preview = null; onEnd?.(); }; this.preview = s;
  }
  stopPreview() { try { this.preview?.stop(); } catch { /* schon beendet */ } this.preview = null; }

  /* ---------- Anzeigen ---------- */
  private tmp = new Float32Array(16384);
  level(track: string) {
    const m = this.rig?.strips.get(track)?.meter;
    if (!m) return 0;
    const b = this.tmp.subarray(0, 1024); m.getFloatTimeDomainData(b);
    let x = 0; for (const v of b) x = Math.max(x, Math.abs(v));
    return x;
  }
  /** Wellenform einer Spur für die Anzeige, 1024 Werte. */
  wave(track: string) { const m = this.rig?.strips.get(track)?.meter, b = this.tmp.subarray(0, 1024); if (!m) return null; m.getFloatTimeDomainData(b); return b; }
  /** Momentane Lautheit (≈ 340 ms) in LUFS. */
  momentary() {
    if (!this.kL) return -Infinity;
    let s = 0;
    for (const a of [this.kL, this.kR]) { a.getFloatTimeDomainData(this.tmp); let e = 0; for (const v of this.tmp) e += v * v; s += e / this.tmp.length; }
    return s > 1e-10 ? -0.691 + 10 * Math.log10(s) : -Infinity;
  }
}
export const engine = new Engine();
