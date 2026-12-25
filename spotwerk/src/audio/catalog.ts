/** Alle Klänge an einer Stelle: aufgenommene Instrumente zuerst, danach Synthesizer. */
import { ANALOG } from './analog/presets';
import { MACHINES, type MachineId } from './analog/panel';
import { KITS } from './drums';
import { SAMPLED, SAMPLED_KITS } from './sampler';
import { PATCHES } from './synth';

export const CATS = ['Tasten', 'Streicher', 'Lead', 'Fläche', 'Bass', 'Effekt'] as const;
export interface Sound { name: string; cat: string; hint: string; range?: [number, number]; real: boolean; sampled: boolean; once: boolean; machine?: MachineId; glas?: boolean } // real: aufgenommen, sampled: spielt aus Dateien (auch vorab gerechnete Klänge)
export const SOUNDS: Record<string, Sound> = Object.fromEntries([
  ...Object.entries(SAMPLED).map(([id, s]) => [id, { name: s.name, cat: s.cat, hint: s.hint, range: s.range, real: !s.made, sampled: true, once: !!s.end, glas: s.glas }]),
  ...Object.entries(ANALOG).map(([id, a]) => [id, { name: a.name, cat: a.cat, hint: a.hint, range: a.range, real: false, sampled: false, once: false, machine: a.machine }]),
  ...Object.entries(PATCHES).map(([id, p]) => [id, { name: p.name, cat: p.cat, hint: p.hint, range: p.range, real: false, sampled: false, once: !!p.rise }]),
]);
export const DRUMKITS: Record<string, { name: string; hint: string; real: boolean; mixed?: boolean }> = Object.fromEntries([
  ...Object.entries(SAMPLED_KITS).map(([id, k]) => [id, { name: k.name, hint: k.hint, real: true, mixed: k.mixed }]),
  ...Object.entries(KITS).map(([id, k]) => [id, { name: k.name, hint: k.hint, real: false }]),
]);
/** Überschriften für Auswahllisten: Glas, aufgenommen, die beiden Pulte, übrige Synthesizer. */
export const groupOf = (id: string) => { const s = SOUNDS[id]; return s.glas ? 'Glas' : s.real ? 'Echte Instrumente' : s.machine ? `${MACHINES[s.machine].name}, nach ${MACHINES[s.machine].after}` : 'Synthesizer'; };
export const GROUPS = ['Glas', 'Echte Instrumente', ...Object.values(MACHINES).map((m) => `${m.name}, nach ${m.after}`), 'Synthesizer'];
/** Fertig gegliedert für Auswahllisten. */
const all = Object.keys(SOUNDS), part = (name: string, f: (s: Sound) => boolean): [string, string[]] => [name, all.filter((k) => f(SOUNDS[k]))], plain = (s: Sound) => !s.glas && !s.machine;
export const SOUND_GROUPS: [string, string[]][] = [
  part('Glas', (s) => !!s.glas), ...CATS.map((c) => part(`${c}, aufgenommen`, (s) => plain(s) && s.real && s.cat === c)),
  ...(Object.keys(MACHINES) as MachineId[]).map((m) => part(`${MACHINES[m].name}, nach ${MACHINES[m].after}`, (s) => s.machine === m)), ...CATS.map((c) => part(`${c}, Synthesizer`, (s) => plain(s) && !s.real && s.cat === c)),
].filter(([, l]) => l.length) as [string, string[]][];
