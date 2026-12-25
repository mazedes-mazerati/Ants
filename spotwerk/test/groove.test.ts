import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { type Clip, GROOVES, type GrooveId, MOVES, type Note, type Project, dice, endBeat, grooveAt, inScale, newProject, newTrack } from '../src/model';
import { STYLES, applySpot, generateSpot } from '../src/generator';
import { EVERY, appendScene, chordOn, linked, mirror, padNotes, resized, sceneAt, sectionsOf, setKey, spread, stepNotes, suggest, toggleStep, tuneStep } from '../src/groove';
import { SOUNDS } from '../src/audio/catalog';
import { clubLayout } from '../src/house';
import { readNotes } from '../src/remote';

const HOUSE = STYLES.filter((s) => s.house).map((s) => s.id), track = (style: string, length = 180, seed = 4) => applySpot(newProject(), generateSpot({ style, length, seed, energy: 0.65 }));
const clip = (notes: Note[], len = 4, over: Partial<Clip> = {}): Clip => ({ id: 'c', name: 'Muster', color: 0, len, loop: true, notes, ...over }), hit = (p: number, s: number, v = 0.8): Note => ({ p, s, l: 0.25, v });

describe('House', () => {
  it('gibt es in vier Richtungen mit eigenem Tempo, Drumkit und Bass', () => {
    expect(HOUSE).toEqual(['house', 'deephouse', 'techhouse', 'afrohouse']);
    const all = HOUSE.map((s) => track(s)); expect(new Set(all.map((p) => p.tracks[0].preset)).size).toBe(4);
    for (const p of all) expect(p.bpm).toBeGreaterThan(116), expect(p.bpm).toBeLessThan(130);
  });
  it('die Kick steht im Höhepunkt auf jedem Schlag, der Bass lässt ihr Platz', () => {
    for (const id of HOUSE) for (const seed of [1, 2, 3]) {
      const p = track(id, 180, seed), i = p.scenes.indexOf('Höhepunkt'), kick = p.tracks.find((t) => t.name === 'Kick')!.slots[i]!, bass = p.tracks.find((t) => t.name === 'Bass')!.slots[i]!;
      for (let b = 0; b < kick.len; b++) expect(kick.notes!.some((n) => n.p === 36 && Math.abs(n.s - b) < 0.01), `${id} ${seed} Schlag ${b}`).toBe(true);
      expect(bass.notes!.filter((n) => n.s % 1 < 0.01).length / bass.notes!.length, `${id} ${seed}`).toBeLessThan(0.7); expect(p.tracks.find((t) => t.name === 'Bass')!.pump, id).toBeGreaterThan(0.3); // liegt er doch auf der Kick, duckt er sich weg
    }
  });
  it('baut ganze Tracks mit Intro, Break, zwei Höhepunkten und Outro, lückenlos bis zum Ende', () => {
    for (const len of [120, 180, 240, 360]) for (const id of HOUSE) {
      const s = generateSpot({ style: id, length: len, seed: 2, energy: 0.65 }), k = s.sections.map((x) => x.sec), end = (len * s.bpm) / 60;
      expect(k[0]).toBe('intro'); expect(k).toContain('break'); expect(k.filter((x) => x === 'peak').length, `${id} ${len}`).toBeGreaterThan(len < 180 ? 0 : 1); expect(k).toContain('outro');
      s.sections.forEach((x, i) => expect(x.start, `${id} ${len} ${i}`).toBeCloseTo(i ? s.sections[i - 1].start + s.sections[i - 1].len : 0, 5)); expect(s.sections.at(-1)!.start + s.sections.at(-1)!.len).toBeCloseTo(end, 1);
      for (const x of s.sections.slice(1, -1)) expect(x.start % 16, `${id} ${len}`).toBe(0);
    }
    expect(clubLayout(96).reduce((n, x) => n + x.len, 0)).toBe(384);
  });
  it('Clips einer Spur überlappen nie und Griffe liegen im Track', () => {
    for (const id of HOUSE) for (const len of [10, 15, 30, 60, 180]) {
      const p = track(id, len, 7);
      for (const t of p.tracks) { const l = p.arr.filter((a) => a.track === t.id).sort((a, b) => a.start - b.start); l.slice(1).forEach((a, i) => expect(a.start, `${id} ${len} ${t.name}`).toBeGreaterThanOrEqual(l[i].start + l[i].len - 1e-6)); }
      for (const m of p.moves!) { expect(m.start).toBeGreaterThanOrEqual(0); expect(m.start + m.len).toBeLessThanOrEqual(endBeat(p) + 0.01); expect(m.len).toBeGreaterThan(0); }
    }
  });
  it('alle Töne liegen in der Tonart', () => { for (const id of HOUSE) { const p = track(id); for (const t of p.tracks) if (t.kind === 'synth' && !/^(fx-|real-stab)/.test(t.preset)) for (const a of p.arr.filter((x) => x.track === t.id)) for (const n of a.clip.notes!) expect(inScale(n.p, p.root, p.scale), `${id} ${t.name} ${n.p}`).toBe(true); } });
  it('jedes Instrument spielt nur in seinem natürlichen Umfang', () => { const out = new Set<string>(); for (const id of HOUSE) for (let seed = 1; seed < 40; seed++) { const p = track(id, 60, seed); for (const t of p.tracks) { const r = t.kind === 'synth' && !/^fx-/.test(t.preset) ? SOUNDS[t.preset].range : undefined; if (r) for (const a of p.arr.filter((x) => x.track === t.id)) for (const n of a.clip.notes!) if (n.p < r[0] || n.p > r[1]) out.add(`${id} ${t.preset} ${n.p}`); } } expect([...out]).toEqual([]); });
  it('ein anderer Stil räumt Griffe und Groove wieder weg', () => { const p = applySpot(track('techhouse'), generateSpot({ style: 'signature', length: 30, seed: 1, energy: 0.5 })); expect(p.moves).toEqual([]); expect(p.groove).toBe('swing'); });
});

describe('Groove', () => {
  it('lässt Kicks auf dem Schlag immer gerade und ändert bei Stärke 0 nichts', () => { for (const g of Object.keys(GROOVES) as GrooveId[]) { for (const b of [0, 1, 2, 3, 7]) expect(grooveAt(g, 1, b, 36, true)).toEqual([0, 1]); for (let b = 0; b < 4; b += 0.25) expect(grooveAt(g, 0, b, 42, false)).toEqual([0, 1]); } });
  it('bleibt klein genug, dass die Reihenfolge der Schritte stimmt', () => { for (const g of Object.keys(GROOVES) as GrooveId[]) { let last = -1; for (let b = 0; b < 16; b += 0.25) { const t = b + grooveAt(g, 1, b, 42, false)[0]; expect(t, `${g} ${b}`).toBeGreaterThan(last); last = t; } } });
  it('Zufall ist fest: gleiche Stelle, gleicher Wert, gut verteilt', () => { expect(dice(3, 5)).toBe(dice(3, 5)); const x = Array.from({ length: 2000 }, (_, i) => dice(i * 0.25, 42)); expect(Math.min(...x)).toBeGreaterThanOrEqual(0); expect(Math.max(...x)).toBeLessThan(1); expect(x.reduce((a, b) => a + b) / x.length).toBeCloseTo(0.5, 1); });
});

describe('Schritte und Muster', () => {
  it('setzt, löscht und verändert nur das gewählte Pad', () => {
    const c = clip([hit(36, 0), hit(42, 0)]); toggleStep(c, 0, [], 42); expect(c.notes).toEqual([hit(36, 0)]); toggleStep(c, 2, [hit(42, 0.5)], 42); toggleStep(c, 2, [hit(42, 0.5)], 42, true); expect(c.notes!.length).toBe(2);
    tuneStep(c, 2, 42, { prob: 0.5, rep: 3 }); expect(stepNotes(c, 2, 42)[0]).toMatchObject({ prob: 0.5, rep: 3 }); tuneStep(c, 2, 42, { rep: undefined }); expect('rep' in stepNotes(c, 2, 42)[0]).toBe(false); expect(stepNotes(c, 0, 36)[0]).toEqual(hit(36, 0));
  });
  it('neue Schritte übernehmen den Akkord davor', () => { const c = clip([hit(60, 0), hit(64, 0), hit(67, 0), hit(72, 2)]); expect(suggest(c, 5, 48).map((n) => n.p)).toEqual([60, 64, 67]); expect(suggest(c, 12, 48).map((n) => n.p)).toEqual([72]); expect(suggest(clip([]), 3, 48)).toMatchObject([{ p: 48, s: 0.75 }]); });
  it('verdoppeln wiederholt, halbieren kürzt', () => { const c = clip([hit(36, 0), { ...hit(50, 3), l: 1 }]); expect(resized(c, 2).notes!.map((n) => n.s)).toEqual([0, 3, 4, 7]); expect(resized(c, 0.5)).toMatchObject({ len: 2, notes: [hit(36, 0)] }); });
  it('„Runde“ kennt jede Stellung genau einmal', () => expect(new Set(EVERY.map((x) => String(x))).size).toBe(EVERY.length));
});

describe('Arrangement zieht mit', () => {
  const base = (): Project => { const t = newTrack('drums', { id: 't' }), a = clip([hit(36, 0), hit(42, 2)]); t.slots[0] = a; return newProject({ tracks: [t], arr: [{ id: 'a', track: 't', start: 0, len: 16, clip: { ...a, id: 'x' } }, { id: 'b', track: 't', start: 16, len: 16, clip: { ...a, id: 'y', name: 'Mit Becken', of: 'Muster', notes: [...a.notes!, hit(49, 0)] } }, { id: 'c', track: 't', start: 32, len: 16, clip: { ...a, id: 'z', name: 'Anderes' } }] }); };
  it('ändert alle Stellen mit demselben Muster, Varianten behalten ihre Extras', () => {
    const p = base(), before = p.tracks[0].slots[0]!, after = produce(before, (c) => { c.notes = [hit(36, 0, 0.5), hit(42, 1)]; }); expect(mirror(p, 't', before, after)).toBe(2);
    expect(p.arr[0].clip.notes!.map((n) => [n.p, n.s, n.v])).toEqual([[36, 0, 0.5], [42, 1, 0.8]]); expect(p.arr[1].clip.notes!.map((n) => [n.p, n.s]).sort()).toEqual([[36, 0], [42, 1], [49, 0]]); expect(p.arr[2].clip.notes).toEqual(before.notes);
  });
  it('verdoppelte Muster werden überall verdoppelt', () => { const p = base(), before = p.tracks[0].slots[0]!; mirror(p, 't', before, produce(before, (c) => { Object.assign(c, resized(before, 2)); })); expect(p.arr[0].clip).toMatchObject({ len: 8 }); expect(p.arr[1].clip.notes!.filter((n) => n.p === 49).map((n) => n.s)).toEqual([0, 4]); expect(p.arr[2].clip.len).toBe(4); });
  it('im House-Track hängen Szene und Arrangement zusammen', () => { for (const id of HOUSE) { const p = track(id), i = p.scenes.indexOf('Höhepunkt'); for (const t of p.tracks) { const c = t.slots[i]; if (c?.notes) expect(linked(p, t.id, c).length, `${id} ${t.name}`).toBeGreaterThan(0); } } });
  it('ein neues Muster landet in allen freien Abschnitten der Szene', () => { const p = track('house'), i = p.scenes.indexOf('Höhepunkt'), n = sectionsOf(p, i); p.tracks.push(newTrack('drums', { id: 'neu' })); expect(n.length).toBeGreaterThan(1); expect(spread(p, 'neu', i, clip([hit(56, 0)]))).toBe(n.length); expect(p.arr.filter((a) => a.track === 'neu').map((a) => a.start)).toEqual(n.map((x) => x[0])); expect(spread(p, 'neu', i, clip([hit(56, 0)]))).toBe(0); });
  it('Szenen anhängen verlängert den Track taktgenau', () => { const p = track('techhouse', 30), end = Math.ceil(endBeat(p) / 4) * 4, at = appendScene(p, p.scenes.indexOf('Höhepunkt'), 32); expect(at).toBe(end); expect(endBeat(p)).toBeCloseTo(end + 32, 1); expect(appendScene(p, 7, 32)).toBe(-1); });
  it('findet die passende Szene zur Abspielstelle', () => { const p = track('house'), s = p.markers.find((m) => m.label === 'Atempause')!; expect(p.scenes[sceneAt(p, ((s.time + 1) * p.bpm) / 60)]).toBe('Atempause'); expect(p.tracks.filter((t) => t.slots[sceneAt(p, 0)]).length).toBeGreaterThan(6); });
});

describe('Tonart', () => {
  it('nimmt alle Töne mit und bleibt in der Tonart, hin und zurück ohne Verlust', () => {
    const p = track('deephouse'), old = JSON.stringify(p.arr.map((a) => a.clip.notes)), from = [p.root, p.scale] as const, drums = JSON.stringify(p.tracks[0].slots);
    setKey(p, (p.root + 3) % 12, 'major'); for (const t of p.tracks) if (t.kind === 'synth' && !/^fx-/.test(t.preset)) for (const a of p.arr.filter((x) => x.track === t.id)) for (const n of a.clip.notes!) expect(inScale(n.p, p.root, 'major'), t.name).toBe(true);
    expect(JSON.stringify(p.tracks[0].slots)).toBe(drums); setKey(p, ...from); expect(JSON.stringify(p.arr.map((a) => a.clip.notes))).toBe(old);
  });
  it('Pads und Akkorde liegen in der Tonart', () => { const k = { root: 9, scale: 'minor' } as const; expect(padNotes(k, 57, 8)).toEqual([57, 59, 60, 62, 64, 65, 67, 69]); expect(chordOn(k, 57)).toEqual([57, 60, 64, 67]); expect(chordOn(k, 62, 3)).toEqual([62, 65, 69]); });
});

describe('Fernsteuerung kennt die Zusätze', () => {
  it('liest Wirbel, Chance, Runde und Klang je Schritt', () => { expect(readNotes([['Hi-Hat zu', 0.5, 0.25, 0.6, { wirbel: 3, chance: 0.5, runde: [2, 4], klang: { dec: 0.4 } }]], true, 4)).toEqual([{ p: 42, s: 0.5, l: 0.25, v: 0.6, rep: 3, prob: 0.5, every: [2, 4], m: { dec: 0.4 } }]); });
  it('lehnt Unsinn verständlich ab', () => { expect(() => readNotes([['C4', 0, 1, 0.5, { quatsch: 1 }]], false, 4)).toThrow(/Zusatz „quatsch“/); expect(() => readNotes([['C4', 0, 1, 0.5, { runde: [5, 4] }]], false, 4)).toThrow(/1 bis 4/); });
  it('alle Griffe haben Namen und Erklärung', () => { expect(Object.keys(MOVES).length).toBe(8); for (const m of Object.values(MOVES)) expect(m.hint.length).toBeGreaterThan(10); });
});
