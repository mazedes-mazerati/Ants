/** Der Teil, der im Audio-Thread läuft. Wird getrennt gebündelt (siehe node.ts). */
import { type Ctl, type Machine, type Setup, make } from './core';

declare const sampleRate: number;
declare class AudioWorkletProcessor { readonly port: MessagePort; constructor(o?: unknown); }
declare function registerProcessor(name: string, c: unknown): void;

registerProcessor('spotwerk-pult', class extends AudioWorkletProcessor {
  static get parameterDescriptors() { return ['on', 'off', 'pitch', 'vel', 'tie', 'from', 'l0', 'l1', 'l2', 'l3', 'l4', 'l5'].map((name) => ({ name, defaultValue: 0, automationRate: 'a-rate' })); }
  private m: Machine; private done = false;
  constructor(o: { processorOptions: Setup }) { super(); this.m = make(o.processorOptions, sampleRate); this.port.onmessage = (e: MessageEvent<Setup | 'end'>) => { if (e.data === 'end') this.done = true; else this.m.set(e.data); }; }
  process(_: unknown, out: Float32Array[][], c: Ctl) { if (this.done) return false; const [L, R] = out[0]; this.m.run(L, R ?? L, c); return true; }
});
