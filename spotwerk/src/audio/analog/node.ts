/** Verbindung zwischen Mischpult und Audio-Thread: ein Pult je Spur, einstimmig wie die Vorbilder. */
import type { Track } from '../../model';
import type { VoiceHandle } from '../synth';
import type { Setup } from './core';
import { type Cable, MACHINES } from './panel';
import { ANALOG, values } from './presets';
import code from './worklet.ts?worker&url';

const LOCKS = ['cut', 'res', 'env', 'atk', 'rel', 'wid'] as const;
const ready = new WeakMap<BaseAudioContext, Promise<boolean>>(), live = new WeakSet<BaseAudioContext>();
/** Lädt den Klangkern in diesen Audio-Kontext. false: Der Browser kann das nicht. */
export function loadAnalog(ctx: BaseAudioContext): Promise<boolean> {
  let p = ready.get(ctx);
  if (!p) { p = ctx.audioWorklet ? ctx.audioWorklet.addModule(code).then(() => { live.add(ctx); return true; }, (e) => { console.warn('Pulte nicht verfügbar:', e); ready.delete(ctx); return false; }) : Promise.resolve(false); ready.set(ctx, p); }
  return p;
}
export const analogReady = (ctx: BaseAudioContext) => live.has(ctx);

/** Was auf dieser Spur gerade eingestellt ist: Klang, eigene Änderungen, Klangregler. */
export function setupOf(t: Pick<Track, 'preset' | 'synth' | 'macros'>, bpm: number): Setup {
  const q = ANALOG[t.preset]; let seed = 17; for (const c of t.preset) seed = (seed * 31 + c.charCodeAt(0)) | 0;
  return { machine: q.machine, p: values(q.machine, q.p, t.synth?.p), c: (t.synth?.c ?? q.c ?? []) as Cable[], m: LOCKS.map((k) => (t.macros[k] ?? 0.5) - 0.5), bpm, seed };
}

interface Key { id: number; pitch: number; vel: number; m?: Record<string, number> }
const TRIG = (m: Setup['machine']) => MACHINES[m].params.findIndex((x) => x.id === 'trig');
export class Unit {
  private n: AudioWorkletNode; private id = 0; private stops = 0; private sent: string; private end = -1; private keys: Key[] = []; private macros: Record<string, number>; private bound = false;
  readonly machine: Setup['machine'];
  constructor(ctx: BaseAudioContext, out: AudioNode, t: Pick<Track, 'preset' | 'synth' | 'macros'>, bpm: number) {
    const s = setupOf(t, bpm); this.machine = s.machine; this.sent = JSON.stringify(s); this.macros = t.macros; this.bound = s.p[TRIG(s.machine)] > 0.5;
    this.n = new AudioWorkletNode(ctx, 'spotwerk-pult', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: s }); this.n.connect(out);
  }
  private at(k: string, v: number, t: number) { this.n.parameters.get(k)!.setValueAtTime(v, t); }
  /** Regler oder Kabel haben sich geändert. */
  set(t: Pick<Track, 'preset' | 'synth' | 'macros'>, bpm: number) { const s = setupOf(t, bpm), j = JSON.stringify(s); this.macros = t.macros; if (j === this.sent) return; this.sent = j; this.bound = s.p[TRIG(s.machine)] > 0.5; this.n.port.postMessage(s); }
  private fire(t: number, dur: number, k: Omit<Key, 'id'>, from: number, tie: boolean) {
    const id = (this.id = (this.id % 1e6) + 1);
    this.at('pitch', k.pitch, t); this.at('vel', k.vel, t); this.at('from', from, t); this.at('tie', tie ? 1 : 0, t);
    LOCKS.forEach((m, i) => this.at(`l${i}`, k.m?.[m] === undefined ? 0 : k.m[m] - (this.macros[m] ?? 0.5), t));
    this.at('on', id, t); this.at('off', id, t + Math.max(dur, 0.01)); this.end = t + dur; return id;
  }
  /** Eine Note. `held`: von Hand gespielt, das Ende kommt erst mit stop(). */
  play(t: number, dur: number, pitch: number, vel: number, m?: Record<string, number>, from = 0, held = false): VoiceHandle {
    t = Math.max(t, 0); const k: Key = { id: 0, pitch, vel, m }; k.id = this.fire(t, dur, k, from, this.bound && this.end > t + 0.005);
    if (held) this.keys.push(k);
    return { end: t + dur + 0.5, stop: (at) => {
      const x = Math.max(at, t + 0.002), i = this.keys.indexOf(k), top = i === this.keys.length - 1; if (i >= 0) this.keys.splice(i, 1); else if (held) return;
      if (held && !top) return;
      const back = held ? this.keys.at(-1) : undefined; // liegt noch ein Finger auf einer anderen Taste, klingt die weiter
      if (back) back.id = this.fire(x, 12, back, 0, true); else { this.at('off', k.id, x); if (held) this.end = x; }
    } };
  }
  /** Alles aus und alles Geplante vergessen. */
  panic(t: number) { this.keys = []; this.end = -1; this.n.parameters.forEach((p) => p.cancelScheduledValues(t)); this.at('off', -(++this.stops), t); }
  dispose() { this.n.port.postMessage('end'); this.n.disconnect(); }
}
