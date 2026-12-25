/** Alle Klänge an einer Stelle: aufgenommene Instrumente zuerst, danach Synthesizer. */
import { KITS } from './drums';
import { SAMPLED, SAMPLED_KITS } from './sampler';
import { PATCHES } from './synth';

export const CATS = ['Tasten', 'Streicher', 'Lead', 'Fläche', 'Bass', 'Effekt'] as const;
export interface Sound { name: string; cat: string; hint: string; range?: [number, number]; real: boolean; once: boolean }
export const SOUNDS: Record<string, Sound> = Object.fromEntries([
  ...Object.entries(SAMPLED).map(([id, s]) => [id, { name: s.name, cat: s.cat, hint: s.hint, range: s.range, real: true, once: !!s.end }]),
  ...Object.entries(PATCHES).map(([id, p]) => [id, { name: p.name, cat: p.cat, hint: p.hint, range: p.range, real: false, once: !!p.rise }]),
]);
export const DRUMKITS: Record<string, { name: string; hint: string; real: boolean }> = Object.fromEntries([
  ...Object.entries(SAMPLED_KITS).map(([id, k]) => [id, { name: k.name, hint: k.hint, real: true }]),
  ...Object.entries(KITS).map(([id, k]) => [id, { name: k.name, hint: k.hint, real: false }]),
]);
