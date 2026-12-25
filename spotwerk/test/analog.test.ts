/** Rechenkern der beiden Pulte: Stimmung, Filter, Kabel, Stabilität, Wiederholbarkeit. */
import { describe, expect, it } from 'vitest';
import { type Setup, make } from '../src/audio/analog/core';
import { type Cable, MACHINES, type MachineId, resolve } from '../src/audio/analog/panel';
import { ANALOG, values } from '../src/audio/analog/presets';
import { groupOf, SOUND_GROUPS, SOUNDS } from '../src/audio/catalog';
import { newTrack, setPreset } from '../src/model';

const FS = 48000, KEYS = ['on', 'off', 'pitch', 'vel', 'tie', 'from', 'l0', 'l1', 'l2', 'l3', 'l4', 'l5'] as const;
type Hit = [t: number, dur: number, pitch: number, vel?: number];
function render(machine: MachineId, preset: string | Record<string, number>, hits: Hit[], sec: number, o: { c?: Cable[]; own?: Record<string, number>; seed?: number; block?: number } = {}) {
  const base = typeof preset === 'string' ? ANALOG[preset] : { p: preset, c: [] as Cable[] }, s: Setup = { machine, p: values(machine, base.p, o.own), c: (o.c ?? base.c ?? []) as Setup['c'], m: [0, 0, 0, 0, 0, 0], bpm: 120, seed: o.seed ?? 7 };
  const m = make(s, FS), n = Math.round(sec * FS), L = new Float32Array(n), R = new Float32Array(n), ev: [number, Partial<Record<(typeof KEYS)[number], number>>][] = [];
  hits.forEach(([t, d, pitch, vel = 0.8], i) => ev.push([Math.round(t * FS), { on: i + 1, pitch, vel }], [Math.round((t + d) * FS), { off: i + 1 }])); ev.sort((a, b) => a[0] - b[0]);
  const cur = Object.fromEntries(KEYS.map((k) => [k, 0])) as Record<string, number>, B = o.block ?? 128; let e = 0;
  for (let i = 0; i < n; i += B) {
    const N = Math.min(B, n - i), ctl = Object.fromEntries(KEYS.map((k) => [k, new Float32Array(N)])) as Record<string, Float32Array>;
    for (let j = 0; j < N; j++) { while (e < ev.length && ev[e][0] <= i + j) Object.assign(cur, ev[e++][1]); for (const k of KEYS) ctl[k][j] = cur[k]; }
    m.run(L.subarray(i, i + N), R.subarray(i, i + N), ctl as never);
  }
  return [L, R];
}
const rms = (x: Float32Array, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)); };
const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0), fine = (x: Float32Array) => x.every(Number.isFinite);
const diff = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s / a.length) / (rms(a) + 1e-9); };
/** Grundfrequenz über Nulldurchgänge nach steilem Tiefpass bei 1,4-facher Erwartung. */
function freq(x: Float32Array, near: number) { const k = 1 - Math.exp((-2 * Math.PI * near * 1.2) / FS), z = [0, 0, 0, 0]; let first = -1, last = -1, n = -1, old = 0; for (let i = 0; i < x.length; i++) { let v = x[i]; for (let j = 0; j < 4; j++) v = z[j] += k * (v - z[j]); if (i > x.length / 4 && old < 0 && v >= 0) { const at = i - v / (v - old); if (first < 0) first = at; last = at; n++; } old = v; } return (n * FS) / (last - first); }

describe('Aufbau', () => {
  for (const id of ['26', '20'] as MachineId[]) it(`${MACHINES[id].name}: jeder Regler und jede Buchse steht genau einmal auf der Tafel`, () => {
    const M = MACHINES[id], ctl = M.sections.flatMap((s) => s.ctl), P = M.params.map((x) => x.id), O = M.outs.map((x) => x.id), I = M.ins.map((x) => x.id);
    expect(new Set(P).size).toBe(P.length); expect(new Set(O).size).toBe(O.length); expect(new Set(I).size).toBe(I.length); expect([...ctl].sort()).toEqual([...P].sort());
    if (id === '26') { const j = [...M.params.flatMap((x) => (x.jack ? [x.jack] : [])), ...M.sections.flatMap((s) => s.ins ?? [])]; expect(j.sort()).toEqual([...I].sort()); expect(M.sections.flatMap((s) => s.outs ?? []).sort()).toEqual([...O].sort()); }
    for (const i of M.ins) if (i.norm) expect(O, i.id).toContain(i.norm);
    for (const x of M.params) { expect(x.def, x.id).toBeGreaterThanOrEqual(x.min); expect(x.def, x.id).toBeLessThanOrEqual(x.max); expect(x.tip.length).toBeGreaterThan(5); }
  });
  it('Klänge nennen nur echte Regler, erlaubte Werte und echte Buchsen', () => {
    for (const [id, a] of Object.entries(ANALOG)) { const M = MACHINES[a.machine]; expect(id.startsWith(`p${a.machine}-`)).toBe(true);
      for (const [k, v] of Object.entries(a.p)) { const x = M.params.find((q) => q.id === k); expect(x, `${id} ${k}`).toBeTruthy(); expect(v, `${id} ${k}`).toBeGreaterThanOrEqual(x!.min); expect(v, `${id} ${k}`).toBeLessThanOrEqual(x!.max); }
      for (const [f, t] of a.c ?? []) { expect(M.outs.some((o) => o.id === f), `${id} ${f}`).toBe(true); expect(M.ins.some((i) => i.id === t), `${id} ${t}`).toBe(true); } }
  });
  it('ein Kabel ersetzt die Vorverdrahtung, sonst bleibt sie', () => { for (const id of ['26', '20'] as MachineId[]) { const M = MACHINES[id], i = M.ins.findIndex((x) => x.norm), to = M.ins[i], other = M.outs.find((o) => o.id !== to.norm)!, a = resolve(id, []), b = resolve(id, [[other.id, to.id]]); expect(a[i]).not.toEqual(b[i]); expect(a.filter((_, j) => j !== i)).toEqual(b.filter((_, j) => j !== i)); } });
  it('stehen in allen Klanglisten und verlieren eigene Einstellungen beim Klangwechsel', () => {
    const listed = SOUND_GROUPS.flatMap(([, l]) => l); expect(listed.sort()).toEqual(Object.keys(SOUNDS).sort()); expect(groupOf('p20-acid')).toContain('MS-20');
    const t = newTrack('synth', { preset: 'p26-bass' }); t.synth = { p: { lv: 0.5 }, c: [] }; setPreset(t, 'p26-bass'); expect(t.synth).toBeTruthy(); setPreset(t, 'p20-bass'); expect(t.synth).toBeUndefined();
  });
});

describe('Klang', () => {
  it('beide spielen über fast sechs Oktaven auf einen Cent genau', () => { // ein Oszillator, Filter offen, ohne Eigenleben
    const solo = { '26': { drift: 0, velo: 0, a: 0, s: 1, fe: 0, fk: 1, cut: 4.7, res: 0, f3: 0.3 }, '20': { drift: 0, velo: 0, le: 0, e2a: 0, e2s: 1, lp: 0, hp: 0, hc: 0, lc: 8.2, o1w: 0, m1: 0.5 } } as Record<MachineId, Record<string, number>>;
    for (const m of ['26', '20'] as MachineId[]) for (const p of [28, 48, 69, 84, 96]) { const f = 440 * 2 ** ((p - 69) / 12), got = freq(render(m, solo[m], [[0, 1.2, p, 1]], 1, { c: [] })[0], f); expect(Math.abs(1200 * Math.log2(got / f)), `Pult ${m}, Ton ${p}: ${got.toFixed(2)} statt ${f.toFixed(2)} Hz`).toBeLessThan(1); }
  }, 60000);
  for (const m of ['26', '20'] as MachineId[]) it(`${MACHINES[m].name}: alle Klänge sind hörbar, übersteuern nicht und enden`, () => {
    for (const [id, a] of Object.entries(ANALOG).filter(([, x]) => x.machine === m)) { const [L, R] = render(m, id, [[0, 0.7, Math.round((a.range[0] + a.range[1]) / 2)]], 1.1); expect(fine(L) && fine(R), id).toBe(true); const pk = Math.max(peak(L), peak(R)); expect(pk, id).toBeGreaterThan(0.03); expect(pk, id).toBeLessThan(2); }
  }, 60000);
  it('gleiche Noten ergeben auf den Abtastwert dasselbe, auch bei anderer Blockgröße', () => { for (const [m, id] of [['26', 'p26-robot'], ['20', 'p20-wobble']] as const) { const h: Hit[] = [[0, 0.2, 48], [0.25, 0.2, 55], [0.4, 0.3, 60]], a = render(m, id, h, 0.8)[0]; expect(render(m, id, h, 0.8)[0]).toEqual(a); expect(diff(a, render(m, id, h, 0.8, { block: 512 })[0])).toBeLessThan(0.02); } }, 60000);
  it('Kabel ändern den Klang hörbar', () => { for (const [m, id, c] of [['26', 'p26-bass', ['noise', 'fc3']], ['20', 'p20-bass', ['sh', 'lcf']]] as [MachineId, string, Cable][]) { const h: Hit[] = [[0, 0.5, 45]], own: Record<string, number> = m === '26' ? { kf3: 0.8 } : {}; const known = Object.fromEntries(Object.entries(own).filter(([k]) => MACHINES[m].params.some((x) => x.id === k))); const jack = MACHINES[m].params.find((x) => x.jack === c[1]); if (jack) known[jack.id] = jack.max; expect(diff(render(m, id, h, 0.5, { own: known })[0], render(m, id, h, 0.5, { own: known, c: [...((ANALOG[id].c ?? []) as Cable[]), c] })[0]), id).toBeGreaterThan(0.05); } }, 60000);
  for (const m of ['26', '20'] as MachineId[]) it(`${MACHINES[m].name}: bleibt bei wild gewürfelten Reglern und Kabeln stabil`, () => {
    let s = 4711; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, M = MACHINES[m];
    for (let k = 0; k < 40; k++) { const p = Object.fromEntries(M.params.map((x) => { const e = rnd() < 0.25 ? Math.round(rnd()) : rnd(); return [x.id, Math.round((x.min + e * (x.max - x.min)) / x.step) * x.step]; })), c = Array.from({ length: Math.floor(rnd() * 9) }, () => [M.outs[Math.floor(rnd() * M.outs.length)].id, M.ins[Math.floor(rnd() * M.ins.length)].id] as Cable).filter((x, i, l) => l.findIndex((y) => y[1] === x[1]) === i), [L, R] = render(m, p, [[0, 0.12, 24 + Math.floor(rnd() * 80), 1], [0.1, 0.1, 24 + Math.floor(rnd() * 80), 1]], 0.3, { c, seed: k + 1 }), what = `${k} ${JSON.stringify({ p, c })}`; expect(fine(L) && fine(R), what).toBe(true); expect(Math.max(peak(L), peak(R)), what).toBeLessThan(8); }
  }, 60000);
});
