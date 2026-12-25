import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DRUMKITS, SOUND_GROUPS, SOUNDS, groupOf } from '../src/audio/catalog';
import { SAMPLED, SAMPLED_KITS, type Zone } from '../src/audio/sampler';
import { PADS } from '../src/model';

const dir = 'public/instruments/', inst = (JSON.parse(readFileSync(`${dir}index.json`, 'utf8')) as { inst: Record<string, Zone[]> }).inst;
const glas = Object.entries(SAMPLED).filter(([, s]) => s.glas);

describe('Glasklänge', () => {
  it('stehen als eigene Gruppe in jeder Auswahl', () => {
    expect(glas.length).toBe(9);
    const g = SOUND_GROUPS.find(([n]) => n === 'Glas')!; expect(g[1].sort()).toEqual(glas.map(([id]) => id).sort());
    for (const [id] of glas) expect(groupOf(id)).toBe('Glas');
    expect(SOUND_GROUPS.flatMap(([, l]) => l).sort()).toEqual(Object.keys(SOUNDS).sort());
  });
  it('haben für jeden Ton im Umfang eine nahe Aufnahme in jeder Schicht', () => {
    for (const [id, s] of glas) for (let v = 0; v <= s.split.length; v++) for (let p = s.range[0]; p <= s.range[1]; p++) {
      const near = Math.min(...inst[s.inst].filter((z) => z.v === v).map((z) => Math.abs(z.p - p))); expect(near, `${id}, Schicht ${v}, Ton ${p}`).toBeLessThanOrEqual(2);
    }
  });
  it('jede Datei ist da, Schleifen liegen innerhalb der Aufnahme', () => {
    for (const i of [...glas.map(([, s]) => s.inst), 'kit-glas']) for (const z of inst[i]) {
      expect(existsSync(`${dir}${i}/${z.f}`), `${i}/${z.f}`).toBe(true);
      if (z.b !== undefined) { expect(z.a!).toBeLessThan(z.b); expect(z.b).toBeLessThanOrEqual(z.d + 0.001); }
    }
  });
  it('das Glas Kit belegt jedes Pad selbst', () => {
    expect(DRUMKITS['kit-glas'].name).toBe('Glas Kit'); const have = new Set(inst[SAMPLED_KITS['kit-glas'].inst].map((z) => z.p));
    for (const p of PADS) expect(have.has(p.p), p.name).toBe(true);
  });
});
