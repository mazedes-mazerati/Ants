import { describe, expect, it } from 'vitest';
import { STYLES, applySpot, chooseTempo, generateSpot } from '../src/generator';
import { inScale, newProject } from '../src/model';
import { bpmFromName } from '../src/audio/assets';
import { fitTempo, onBeat, pickCuts } from '../src/tempofit';

describe('Spot-Assistent', () => {
  const cases = STYLES.flatMap((s) => [6, 10, 15, 20, 30, 45, 60, 90].map((l) => [s.id, l] as const));
  it.each(cases)('%s, %i s: lückenlos, exakte Länge, saubere Noten', (style, length) => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = generateSpot({ style, length, seed, energy: 0.6 }), T = (length * s.bpm) / 60;
      expect(s.sections[0].start).toBe(0);
      s.sections.forEach((x, i) => { expect(x.len).toBeGreaterThan(0); if (i) expect(x.start).toBeCloseTo(s.sections[i - 1].start + s.sections[i - 1].len, 6); });
      expect(s.sections.at(-1)!.name).toBe('Logo');
      expect(Math.max(...s.arr.map((a) => a.start + a.len))).toBeCloseTo(T, 4);
      for (const t of s.tracks) { const a = s.arr.filter((x) => x.track === t.id).sort((x, y) => x.start - y.start); for (let i = 1; i < a.length; i++) expect(a[i].start).toBeGreaterThanOrEqual(a[i - 1].start + a[i - 1].len - 1e-6); }
      for (const a of s.arr) for (const n of a.clip.notes!) {
        expect(n.l).toBeGreaterThan(0); expect(n.v).toBeGreaterThan(0); expect(n.v).toBeLessThanOrEqual(1); expect(n.s).toBeLessThan(a.clip.len);
        const t = s.tracks.find((x) => x.id === a.track)!;
        if (t.kind === 'synth' && !t.preset.startsWith('fx-') && style !== 'techno') expect(inScale(n.p, s.root, s.scale), `${t.name} ${n.p}`).toBe(true);
        if (t.kind === 'synth') { expect(n.p).toBeGreaterThan(23); expect(n.p).toBeLessThan(100); }
      }
    }
  });
  it('gleicher Seed ergibt den gleichen Spot', () => {
    const n = (x: ReturnType<typeof generateSpot>) => JSON.stringify(x.arr.map((a) => [a.start, a.len, a.clip.notes]));
    const o = { style: 'house', length: 30, energy: 0.6 };
    expect(n(generateSpot({ ...o, seed: 7 }))).toBe(n(generateSpot({ ...o, seed: 7 })));
    expect(n(generateSpot({ ...o, seed: 7 }))).not.toBe(n(generateSpot({ ...o, seed: 8 })));
  });
  it('ohne Schnitte endet jeder Spot auf einem vollen Takt (ganz kurze und House, das im Tempo seines Stils bleibt, auch auf einem halben)', () => {
    for (const s of STYLES) for (const l of [10, 15, 20, 30, 45, 60]) { const bars = (l * chooseTempo(l, s.bpm, 0.5)) / 240; const g = l <= 10 || s.house ? 2 : 1; expect(Math.abs(bars * g - Math.round(bars * g)), `${s.id} ${l}`).toBeLessThan(0.02); }
  });
  it('Logo landet auf dem Marker', () => {
    const s = generateSpot({ style: 'house', length: 30, seed: 1, energy: 0.5, logoAt: 26.2, cuts: [26.2] });
    expect(Math.abs((s.sections.at(-1)!.start * 60) / s.bpm - 26.2)).toBeLessThan(0.05);
  });
  it('behält Sprecher-Spuren und deren Bildposition', () => {
    const p = newProject({ bpm: 100 }), s = generateSpot({ style: 'upbeat', length: 20, seed: 1, energy: 0.5 });
    p.tracks = [{ ...structuredClone(s.tracks[0]), id: 'vo', kind: 'audio', role: 'voice' }];
    p.arr = [{ id: 'a', track: 'vo', start: 10, len: 5, clip: { id: 'c', name: 'VO', color: 0, len: 5, loop: false, audio: { asset: 'x', offset: 0, gain: 0, mode: 'off', bpm: 120, semis: 0, fadeIn: 0, fadeOut: 0 } } }];
    const q = applySpot(p, s), a = q.arr.find((x) => x.track === 'vo')!;
    expect((a.start * 60) / q.bpm).toBeCloseTo(6, 5);
  });
});

describe('Tempo an Schnitte', () => {
  it('findet das Tempo wieder, aus dem die Schnitte stammen', () => {
    for (const bpm of [96, 112, 124, 128]) {
      const cuts = [4, 8, 12, 14, 20, 24, 28, 32, 40, 44].map((b, i) => (b * 60) / bpm + (i % 2 ? 0.012 : -0.012));
      const f = fitTempo(cuts, 30, 90, 134);
      expect(f.slice(0, 3).some((x) => Math.abs(x.bpm - bpm) < 0.5 && x.hits === x.total), `${bpm}: ${JSON.stringify(f)}`).toBe(true);
    }
  });
  it('erkennt Treffer mit Toleranz', () => { expect(onBeat(2.03, 120)).toBe(true); expect(onBeat(2.2, 120)).toBe(false); });
  it('unterscheidet Schnitte von Bewegung', () => {
    const d = Array.from({ length: 250 }, (_, i) => ({ t: i / 25, d: 3 + Math.sin(i) * 2 + (i > 150 && i < 200 ? 14 : 0) }));
    d[50].d = 60; d[120].d = 45; d[175].d = 90;
    expect(pickCuts(d)).toEqual([2, 4.8, 7]);
  });
  it('liest Tempo aus Sample-Namen', () => { expect(bpmFromName('TH_126bpm_Loop.wav')).toBe(126); expect(bpmFromName('Bass Loop 124 Am.wav')).toBe(124); expect(bpmFromName('Kick 01.wav')).toBeUndefined(); expect(bpmFromName('SP_909_Kick.wav')).toBeUndefined(); });
});
