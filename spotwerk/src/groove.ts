/** Logik der Groove-Ansicht: Muster bearbeiten, Arrangement mitziehen, Tonart verschieben, Szenen aneinanderreihen. */
import { produce } from 'immer';
import { type Clip, type Id, type Note, PADS, type Placement, type Project, SCALES, type ScaleId, type Track, clamp, contentEnd, endBeat, uid } from './model';

const near = (a: number, b: number) => Math.abs(a - b) < 0.01, same = (a: Note, b: Note) => a.p === b.p && near(a.s, b.s);
const copy = (n: Note, over: Partial<Note> = {}): Note => ({ ...n, ...(n.m ? { m: { ...n.m } } : {}), ...over });

/** Woran man erkennt, dass zwei Clips dasselbe Muster sind. */
export const patternKey = (c: Clip) => c.of ?? c.name;
export const linked = (p: Project, track: Id, c: Clip) => p.arr.filter((a) => a.track === track && !!a.clip.notes && near(a.clip.len, c.len) && patternKey(a.clip) === patternKey(c));

/** Überträgt genau die Änderung an einem Muster auf alle Stellen im Arrangement. Varianten behalten ihre Besonderheiten. */
export function mirror(p: Project, track: Id, before: Clip, after: Clip): number {
  const a = before.notes ?? [], b = after.notes ?? [], ratio = after.len / before.len, goal = linked(p, track, before);
  const base = ratio === 1 ? a : resized(before, ratio).notes!, gone = base.filter((n) => !b.some((m) => same(n, m))), next = b.filter((m) => { const n = base.find((x) => same(x, m)); return !n || JSON.stringify(n) !== JSON.stringify(m); });
  for (const { clip } of goal) {
    if (ratio !== 1) { const r = resized({ ...clip, notes: clip.notes!.map((n) => copy(n)) }, ratio); clip.len = r.len; clip.notes = r.notes; }
    clip.notes = [...clip.notes!.filter((n) => !gone.some((g) => same(g, n)) && !next.some((g) => same(g, n))).map((n) => copy(n)), ...next.map((n) => copy(n))];
  }
  return goal.length;
}

/** Muster verdoppeln (Inhalt wird wiederholt) oder halbieren (zweite Hälfte fällt weg). */
export function resized(c: Clip, ratio: number): Clip {
  const n = c.notes ?? [], len = c.len * ratio;
  return { ...c, len, notes: ratio > 1 ? Array.from({ length: ratio }, (_, k) => n.map((x) => copy(x, { s: x.s + k * c.len }))).flat() : n.filter((x) => x.s < len - 0.01).map((x) => copy(x, { l: Math.min(x.l, len - x.s) })) };
}

/** Bereiche im Arrangement, die zu einer Szene gehören (gleicher Name wie der Abschnitt). */
export function sectionsOf(p: Project, scene: number): [number, number][] {
  const cues = p.markers.filter((m) => m.kind === 'cue').sort((a, b) => a.time - b.time), k = p.bpm / 60, r = (x: number) => Math.round(x * 1000) / 1000;
  return cues.flatMap((m, i): [number, number][] => (m.label === p.scenes[scene] ? [[r(m.time * k), r(Math.min((cues[i + 1]?.time ?? p.length) * k, endBeat(p)))]] : []));
}
/** Ein neues Muster kommt in jeden Abschnitt der Szene, in dem die Spur noch frei ist. */
export function spread(p: Project, track: Id, scene: number, c: Clip): number {
  let n = 0;
  for (const [a, b] of sectionsOf(p, scene)) { if (b - a < 0.25 || p.arr.some((x) => x.track === track && x.start < b - 0.01 && x.start + x.len > a + 0.01)) continue; p.arr.push({ id: uid(), track, start: a, len: b - a, clip: { ...c, id: uid(), notes: c.notes?.map((x) => copy(x)) } }); n++; }
  return n;
}
/** Hängt eine Szene hinten an oder setzt sie an eine Stelle. Der Track wächst bei Bedarf mit. */
export function appendScene(p: Project, scene: number, beats: number, at?: number): number {
  const start = at ?? Math.ceil(contentEnd(p) / 4 - 1e-6) * 4, add: Placement[] = [], end = start + beats;
  for (const t of p.tracks) { const c = t.slots[scene]; if (c) add.push({ id: uid(), track: t.id, start, len: c.loop ? beats : Math.min(beats, c.len), clip: { ...c, id: uid(), ...(c.notes ? { notes: c.notes.map((n) => copy(n)) } : {}), ...(c.audio ? { audio: { ...c.audio } } : {}) } }); }
  if (!add.length) return -1;
  const ids = new Set(add.map((a) => a.track));
  p.arr = p.arr.filter((a) => { if (!ids.has(a.track) || a.start >= end - 1e-6 || a.start + a.len <= start + 1e-6) return true; if (a.start < start - 1e-6) { a.len = start - a.start; return true; } return false; });
  p.arr.push(...add); p.markers.push({ id: uid(), time: (start * 60) / p.bpm, label: p.scenes[scene], kind: 'cue' }); p.markers.sort((a, b) => a.time - b.time);
  if (end > endBeat(p) + 0.01) p.length = Math.round(((end * 60) / p.bpm) * 1000) / 1000;
  return start;
}

/** Wechselt die Tonart und nimmt alle gespielten Töne mit: Stufe für Stufe, damit Harmonien stimmen. Schlagzeug und Audio bleiben. */
export function setKey(p: Project, root: number, scale: ScaleId) {
  const from = SCALES[p.scale].steps as readonly number[], to = SCALES[scale].steps as readonly number[], shift = ((root - p.root + 18) % 12) - 6;
  const go = (n: Note) => { const d = (((n.p - p.root) % 12) + 12) % 12, i = from.indexOf(d); n.p = clamp(n.p + shift + (i < 0 ? 0 : to[i] - from[i]), 0, 127); };
  if (root !== p.root || scale !== p.scale) for (const t of p.tracks) if (t.kind === 'synth' && t.role === 'music') { for (const c of t.slots) c?.notes?.forEach(go); for (const a of p.arr) if (a.track === t.id) a.clip.notes?.forEach(go); }
  p.root = root; p.scale = scale;
}

/* ---------- Schritte ---------- */
/** Liegt der Ton in Schritt `c` (Sechzehntel ab Clip-Anfang)? */
export const inStep = (n: Note, c: number) => n.s >= c / 4 - 0.02 && n.s < (c + 1) / 4 - 0.02;
export const stepNotes = (c: Clip | null | undefined, step: number, pad?: number) => (c?.notes ?? []).filter((n) => inStep(n, step) && (pad === undefined || n.p === pad));
/** Welche Töne ein neuer Schritt bekommt: die des letzten gefüllten Schritts davor, sonst der Grundton. */
export function suggest(c: Clip | null | undefined, step: number, fallback: number): Note[] {
  const all = (c?.notes ?? []), before = all.filter((n) => n.s < step / 4 - 0.02), from = before.length ? before : all, last = from.reduce((m, n) => Math.max(m, n.s), -1), g = from.filter((n) => near(n.s, last));
  return g.length ? g.map((n) => ({ p: n.p, s: step / 4, l: Math.min(n.l, 1), v: n.v })) : [{ p: fallback, s: step / 4, l: 0.25, v: 0.8 }];
}
/** Schaltet einen Schritt um. `on` erzwingt an oder aus (zum Malen). */
export function toggleStep(c: Clip, step: number, put: Note[], pad?: number, on?: boolean) {
  const have = stepNotes(c, step, pad).length > 0;
  if (on !== undefined && on === have) return;
  if (have) c.notes = c.notes!.filter((n) => !(inStep(n, step) && (pad === undefined || n.p === pad)));
  else (c.notes ??= []).push(...put.map((n) => copy(n, { s: step / 4, l: Math.min(n.l, c.len - step / 4) })));
}
/** Setzt Werte auf alle Töne eines Schritts; `undefined` räumt den Zusatz wieder weg. */
export function tuneStep(c: Clip, step: number, pad: number | undefined, over: Partial<Note> | ((n: Note) => Partial<Note>)) {
  for (const n of c.notes ?? []) if (inStep(n, step) && (pad === undefined || n.p === pad)) for (const [k, v] of Object.entries(typeof over === 'function' ? over(n) : over)) { if (v === undefined) delete (n as unknown as Record<string, unknown>)[k]; else (n as unknown as Record<string, unknown>)[k] = v; }
}
/** „Jede x-te Runde" als eine Reglerstellung: aus, dann alle Paare bis acht. */
export const EVERY: ([number, number] | undefined)[] = [undefined, [1, 2], [2, 2], [1, 3], [3, 3], [1, 4], [2, 4], [3, 4], [4, 4], [1, 8], [4, 8], [8, 8]];

/** Das Pad, das auf einer Drum-Spur am meisten spielt. */
export const mainPad = (t: Track, c?: Clip | null) => { const n = (c ?? t.slots.find((s) => s?.notes?.length))?.notes ?? [], k = new Map<number, number>(); for (const x of n) k.set(x.p, (k.get(x.p) ?? 0) + 1); return [...k].sort((a, b) => b[1] - a[1])[0]?.[0] ?? PADS[0].p; };
/** Töne der Tonart ab einem Grundton nahe `low`, zum Spielen auf Pads. */
export function padNotes(p: Pick<Project, 'root' | 'scale'>, low: number, count: number): number[] {
  const st = SCALES[p.scale].steps, base = Math.ceil((low - p.root) / 12) * 12 + p.root;
  return Array.from({ length: count }, (_, i) => clamp(base + 12 * Math.floor(i / 7) + st[i % 7], 0, 127));
}
/** Drei- oder Vierklang der Tonart auf einem Ton. */
export function chordOn(p: Pick<Project, 'root' | 'scale'>, note: number, voices = 4): number[] {
  const st = SCALES[p.scale].steps as readonly number[], d = (((note - p.root) % 12) + 12) % 12, i = Math.max(0, st.indexOf(d)), base = note - st[i];
  return Array.from({ length: voices }, (_, k) => base + 12 * Math.floor((i + k * 2) / 7) + st[(i + k * 2) % 7]).filter((x) => x < 128);
}
/** Szene, mit der man am besten anfängt: die an der Abspielstelle, sonst die vollste. */
export function sceneAt(p: Project, beat: number): number {
  const t = (beat * 60) / p.bpm, cue = p.markers.filter((m) => m.kind === 'cue' && m.time <= t + 0.01).sort((a, b) => b.time - a.time)[0], full = p.scenes.map((_, i) => p.tracks.filter((x) => x.slots[i]).length), at = beat > 0.01 && cue ? p.scenes.indexOf(cue.label) : -1;
  return at >= 0 && full[at] ? at : Math.max(0, full.indexOf(Math.max(...full)));
}
export const freshClip = (t: Track, scene: string): Clip => ({ id: uid(), name: `${t.name} ${scene}`.slice(0, 60), color: t.color, len: 8, loop: true, notes: [], of: uid() });
export const changed = (c: Clip, fn: (d: Clip) => void) => produce(c, (d) => { fn(d as Clip); });
