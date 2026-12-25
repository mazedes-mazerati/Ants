import { describe, expect, it } from 'vitest';
import { type Zone, SAMPLED, SAMPLED_KITS, chooseZone } from '../src/audio/sampler';
import { DRUMKITS, SOUNDS } from '../src/audio/catalog';
import { STYLES, generateSpot } from '../src/generator';
import { pitch, readGrid, readNotes } from '../src/remote';

describe('Eingaben der Fernsteuerung', () => {
  it('versteht Tonnamen, Nummern und Pads', () => {
    expect([pitch('C4', false), pitch(60, false), pitch('60', false), pitch('F#3', false), pitch('Gb3', false), pitch('Bb2', false), pitch('E♭4', false), pitch('h3', false)]).toEqual([60, 60, 60, 54, 54, 46, 63, 59]);
    expect(pitch('Kick', true)).toBe(36);
  });
  it('erklärt Fehler, statt zu raten', () => {
    expect(() => pitch('X9', false)).toThrow(/unklar/); expect(() => pitch('Gong', true)).toThrow(/Möglich: Kick/); expect(() => pitch(200, false)).toThrow(/0 bis 127/);
    expect(() => readNotes('C4', false, 4)).toThrow(/Liste/); expect(() => readNotes([['C4', 4]], false, 4)).toThrow(/nur 4 Beats/); expect(() => readNotes([['C4', 0, 1, 90]], false, 4)).toThrow(/Stärke/); expect(() => readGrid({ Kick: 'x?' }, 4)).toThrow(/unbekannt/);
  });
  it('kürzt Noten am Clipende und sortiert sie', () => expect(readNotes([['E4', 3, 4], ['C4', 0]], false, 4)).toEqual([{ p: 60, s: 0, l: 0.25, v: 0.75 }, { p: 64, s: 3, l: 1, v: 0.75 }]));
  it('liest Schlagraster und wiederholt kurze Zeilen', () => {
    const n = readGrid({ Kick: 'X... x...', Clap: '.... o...' }, 4);
    expect(n.filter((x) => x.p === 36).map((x) => [x.s, x.v])).toEqual([[0, 0.95], [1, 0.75], [2, 0.95], [3, 0.75]]); expect(n.length).toBe(6);
  });
});

describe('Aufgenommene Instrumente', () => {
  const z = (p: number, v: number, f: string): Zone => ({ p, v, f }) as Zone, set = [z(60, 0, 'a'), z(60, 0, 'b'), z(62, 0, 'c'), z(72, 0, 'd'), z(60, 1, 'laut')];
  it('nimmt die nächste Aufnahme und wechselt bei Wiederholung', () => {
    expect([0, 1, 2].map((t) => chooseZone(set, 60, 0, t)!.f)).toEqual(['a', 'b', 'a']);
    expect(chooseZone(set, 70, 0, 0)!.f).toBe('d'); expect(chooseZone(set, 60, 1, 0)!.f).toBe('laut'); expect(chooseZone([], 60, 0, 0)).toBeNull();
  });
  it('weicht aus, solange eine Aufnahme noch lädt', () => expect(chooseZone(set, 60, 1, 0, (x) => x.v === 0)!.v).toBe(0));
  it('jeder Stil nutzt nur Klänge, die es gibt', () => {
    for (const s of STYLES) for (const t of generateSpot({ style: s.id, length: 30, seed: 5, energy: 0.6 }).tracks) expect(t.kind === 'drums' ? DRUMKITS[t.preset] : SOUNDS[t.preset], `${s.id}: ${t.name} ${t.preset}`).toBeTruthy();
  });
  it('Premium-Stile bestehen überwiegend aus Aufnahmen', () => {
    for (const style of ['signature', 'keynote', 'couture']) { const t = generateSpot({ style, length: 30, seed: 2, energy: 0.6 }).tracks; expect(t.filter((x) => x.preset in SAMPLED || x.preset in SAMPLED_KITS).length, style).toBeGreaterThan(t.length * 0.6); }
  });
});
