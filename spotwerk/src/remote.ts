/** Fernsteuerung: führt Befehle der MCP-Steuerung (server/mcp.mjs) im offenen Fenster aus.
 *  Alles läuft über dieselben Aktionen wie die Oberfläche und lässt sich mit Strg+Z zurücknehmen. */
import { type Clip, type Fx, GROOVES, type GrooveId, MOVES, type MoveId, type Note, PADS, type Placement, SCALES, SPACES, type ScaleId, type SpaceId, TARGETS, type TargetId, type Track, endBeat, inScale, newTrack, noteName, setPreset, trackColor, uid } from './model';
import { type AIKind, LAYERS, createAI, needsKey } from './ai';
import { api } from './api';
import { buildSpot, cutTimes, dropFiles, editPattern, findCuts, importAudio, loadVideo, makeRoom, newSeed, pickScene, placeAudio, setBpm, show } from './actions';
import { MACHINES } from './audio/analog/panel';
import { ANALOG } from './audio/analog/presets';
import { DRUMKITS, SOUNDS } from './audio/catalog';
import { type LibItem, builtinAsset, library } from './audio/assets';
import { bands, measure } from './audio/dsp';
import { engine } from './audio/engine';
import { fileBase, finish, master, mixdown, rights, rightsWarnings, stems, videoWithMusic, wavBlob } from './audio/render';
import { MACROS } from './audio/synth';
import { STYLES } from './generator';
import { appendScene, linked, setKey } from './groove';
import { edit, get, project, projectFile, redo, select, toast, trackById, ui, undo } from './store';
import { refreshStatus } from './ui/status';

type Args = Record<string, any>;
const r1 = (x: number) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : -100), r3 = (x: number) => Math.round(x * 1000) / 1000;
const fail = (m: string): never => { throw new Error(m); };
const num = (v: unknown, lo: number, hi: number, what: string) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) fail(`${what}: erlaubt ist ${lo} bis ${hi}, bekommen: ${JSON.stringify(v)}`); return n; };
const oneOf = <T extends string>(v: unknown, list: readonly T[], what: string): T => (list as readonly unknown[]).includes(v) ? (v as T) : fail(`${what} „${v}“ gibt es nicht. Möglich: ${list.join(', ')}`);

const STEP: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, h: 11 };
/** Versteht 60, „C4“, „F#3“, „Bb2“, „E♭4“ und Pad-Namen wie „Kick“. */
export function pitch(v: unknown, drums: boolean): number {
  if (typeof v === 'number' || /^\d+$/.test(String(v))) return num(v, 0, 127, 'Tonhöhe');
  const s = String(v).trim(), pad = PADS.find((x) => x.name.toLowerCase() === s.toLowerCase());
  if (drums) return pad?.p ?? fail(`Pad „${s}“ gibt es nicht. Möglich: ${PADS.map((x) => x.name).join(', ')}`);
  const m = s.match(/^([a-hA-H])([#♯b♭]?)(-?\d)$/);
  if (!m) return fail(`Ton „${s}“ ist unklar. Beispiele: C4 (= 60), F#3, Bb2`);
  return num((+m[3] + 1) * 12 + STEP[m[1].toLowerCase()] + (/[#♯]/.test(m[2]) ? 1 : m[2] ? -1 : 0), 0, 127, 'Tonhöhe');
}
const EXTRA: Record<string, [keyof Note, number, number]> = { wirbel: ['rep', 1, 8], verlauf: ['slope', -1, 1], chance: ['prob', 0, 1], versatz: ['off', -0.5, 0.5], gleiten: ['gl', -24, 24], tonhoehe: ['tune', -24, 24] };
/** Zusätze eines Schritts: { wirbel, verlauf, chance, runde: [k, n], versatz, gleiten, tonhoehe, klang: { cut: 0.8 } }. */
function readExtra(x: any, at: string, drums: boolean): Partial<Note> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(x ?? {})) {
    if (k === 'runde') { const [a, b] = Array.isArray(v) ? v : [], n = Math.round(num(b, 2, 16, `${at}, Runde`)); o.every = [Math.round(num(a, 1, n, `${at}, Runde`)), n]; }
    else if (k === 'klang') o.m = Object.fromEntries(Object.entries(v as object).map(([m, w]) => [oneOf(m, macroIds(drums), `${at}, Regler`), num(w, 0, 1, `${at}, ${m}`)]));
    else { const e = EXTRA[k] ?? fail(`${at}: Zusatz „${k}“ gibt es nicht. Möglich: ${[...Object.keys(EXTRA), 'runde', 'klang'].join(', ')}`), w = num(v, e[1], e[2], `${at}, ${k}`); o[e[0]] = k === 'wirbel' ? Math.round(w) : w; }
  }
  return o as Partial<Note>;
}
const showExtra = (n: Note) => { const o: Record<string, unknown> = {}; for (const [k, [f]] of Object.entries(EXTRA)) if (n[f] !== undefined) o[k] = r3(n[f] as number); if (n.every) o.runde = n.every; if (n.m) o.klang = n.m; return Object.keys(o).length ? [o] : []; };
const macroIds = (drums: boolean) => (drums ? ['tune', 'dec'] : MACROS.map((m) => m.id));
/** Noten kommen kompakt als [Ton, Start, Länge, Stärke, Zusätze]. */
export function readNotes(list: unknown, drums: boolean, len: number): Note[] {
  if (!Array.isArray(list)) return fail('„noten“ muss eine Liste sein.');
  if (list.length > 4000) fail('Höchstens 4000 Noten je Clip.');
  return list.map((x: any, i) => {
    const [p, s, l = 0.25, v = 0.75, more] = Array.isArray(x) ? x : [x?.ton, x?.start, x?.laenge, x?.staerke, x?.zusatz], at = `Note ${i + 1}`;
    const start = num(s, 0, 100000, `${at}, Start`);
    if (start >= len) fail(`${at} beginnt bei Beat ${start}, der Clip ist aber nur ${len} Beats lang.`);
    return { p: pitch(p, drums), s: r3(start), l: r3(Math.min(num(l, 0.01, 1000, `${at}, Länge`), len - start)), v: num(v, 0.01, 1, `${at}, Stärke`), ...readExtra(more, at, drums) };
  }).sort((a, b) => a.s - b.s || a.p - b.p);
}
/** Schlagraster je Pad: ein Zeichen pro Sechzehntel, X = Akzent, x = normal, o = leise, Punkt = Pause. */
export function readGrid(grid: Record<string, string>, len: number): Note[] {
  const out: Note[] = [], V: Record<string, number> = { X: 0.95, x: 0.75, o: 0.42 };
  for (const [name, row] of Object.entries(grid)) {
    const p = pitch(name, true), cells = String(row).replace(/[\s|]/g, '');
    if (!cells) fail(`Das Raster für „${name}“ ist leer.`);
    for (let i = 0; i < len * 4; i++) { const c = cells[i % cells.length]; if (c === '.' || c === '-') continue; out.push({ p, s: i / 4, l: 0.25, v: V[c] ?? fail(`Zeichen „${c}“ im Raster ist unbekannt. Erlaubt: X x o .`) }); }
  }
  return out.sort((a, b) => a.s - b.s);
}

const track = (id: unknown): Track => trackById(project(), String(id)) ?? project().tracks.find((t) => t.name.toLowerCase() === String(id).toLowerCase()) ?? fail(`Spur „${id}“ gibt es nicht. Vorhanden: ${project().tracks.map((t) => t.name).join(', ') || 'keine'}`);
const soundName = (t: Track) => (t.kind === 'drums' ? DRUMKITS : SOUNDS)[t.preset]?.name;
const noteList = (t: Track, c: Clip) => (c.notes ?? []).map((n) => [t.kind === 'drums' ? PADS.find((q) => q.p === n.p)?.name ?? n.p : noteName(n.p).replace('♯', '#').replace('♭', 'b').replace('H', 'B').replace(/^Bb/, 'Bb'), r3(n.s), r3(n.l), Math.round(n.v * 100) / 100, ...showExtra(n)]);
/** Szene als Nummer ab 1 oder als Name. */
const sceneOf = (v: unknown): number => { const p = project(), i = typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) - 1 : p.scenes.findIndex((s) => s.toLowerCase() === String(v).toLowerCase()); return p.scenes[i] !== undefined ? i : fail(`Szene „${v}“ gibt es nicht. Vorhanden: ${p.scenes.join(', ')}`); };
const clipInfo = (a: Placement) => ({ clip: a.id, name: a.clip.name, start: r3(a.start), laenge: r3(a.len), ...(a.clip.loop ? { wiederholt_alle: a.clip.len } : {}), ...(a.clip.notes ? { noten: a.clip.notes.length } : { audio: project().assets[a.clip.audio!.asset]?.name }), ...(a.sweep ? { filterfahrt: a.sweep } : {}), ...(a.ramp ? { verlauf_db: a.ramp } : {}) });
const trackInfo = (t: Track) => ({ spur: t.id, name: t.name, art: t.kind === 'drums' ? 'drums' : t.kind === 'synth' ? 'instrument' : 'audio', aufgabe: t.role, ...(t.kind === 'audio' ? {} : { klang: t.preset, klang_name: t.sample ? 'eigenes Sample' : soundName(t) }), pegel: t.vol, seite: r3(t.pan), hall: r3(t.rev), echo: r3(t.dly), pumpen: r3(t.pump), effekte: t.fx, ...(Object.keys(t.macros).length ? { regler: t.macros } : {}), ...(t.mute ? { stumm: true } : {}), ...(t.solo ? { solo: true } : {}), clips: project().arr.filter((a) => a.track === t.id).length });
function overview() {
  const p = project(), secs: { name: string; start: number; ende: number }[] = [];
  for (const a of [...p.arr].sort((x, y) => x.start - y.start)) if (!secs.some((s) => Math.abs(s.start - a.start) < 0.01)) secs.push({ name: '', start: r3(a.start), ende: r3(a.start + a.len) });
  return { projekt: p.name, bpm: p.bpm, tonart: `${noteName(p.root).replace(/-?\d+$/, '')} ${SCALES[p.scale].name}`, grundton: p.root, tonleiter: p.scale, laenge_s: p.length, laenge_beats: r3(endBeat(p)), stil: p.style || null, seed: p.seed, swing: p.swing, groove: p.groove ?? 'swing', griffe: p.moves?.length ?? 0, szenen: p.scenes.map((s, i) => ({ szene: i + 1, name: s, spuren: p.tracks.filter((t) => t.slots[i]).length })).filter((s) => s.spuren), raum: p.master.space ?? 'saal', ziel: p.master.target, master: { pegel: p.master.vol, zusammenhalt: p.master.glue, klangfarbe: p.master.tone, absenkung_db: p.master.duck }, video: p.video ? { name: p.video.name, dauer_s: r3(p.video.dur) } : null, marker: p.markers.map((m) => ({ marker: m.id, art: m.kind, zeit_s: r3(m.time), name: m.label })), clip_grenzen_beats: secs.map((s) => s.start), spuren: p.tracks.map(trackInfo), wiedergabe: engine.playing ? 'läuft' : 'steht' };
}

const FXMAP: Record<string, keyof Fx> = { baesse: 'low', mitten: 'mid', hoehen: 'high', filter: 'filter', zerre: 'drive', druck: 'comp' };
function applyTrack(t: Track, a: Args) {
  if (a.name !== undefined) t.name = String(a.name).trim().slice(0, 40) || t.name;
  if (a.klang !== undefined) { const list = t.kind === 'drums' ? DRUMKITS : t.kind === 'synth' ? SOUNDS : fail('Audiospuren haben keinen Klang.'); setPreset(t, oneOf(a.klang, Object.keys(list), 'Klang')); }
  if (a.aufgabe !== undefined) t.role = oneOf(a.aufgabe, ['music', 'voice', 'sfx'], 'Aufgabe');
  if (a.pegel !== undefined) t.vol = num(a.pegel, -60, 6, 'Pegel');
  if (a.seite !== undefined) t.pan = num(a.seite, -1, 1, 'Seite');
  if (a.hall !== undefined) t.rev = num(a.hall, 0, 1, 'Hall');
  if (a.echo !== undefined) t.dly = num(a.echo, 0, 1, 'Echo');
  if (a.pumpen !== undefined) t.pump = num(a.pumpen, 0, 1, 'Pumpen');
  if (a.stumm !== undefined) t.mute = !!a.stumm;
  if (a.solo !== undefined) t.solo = !!a.solo;
  for (const [k, v] of Object.entries(a.effekte ?? {})) { const f = FXMAP[k] ?? fail(`Effekt „${k}“ gibt es nicht. Möglich: ${Object.keys(FXMAP).join(', ')}`); t.fx[f] = f === 'low' || f === 'mid' || f === 'high' ? num(v, -12, 12, k) : num(v, f === 'filter' ? -1 : 0, 1, k); }
  for (const [k, v] of Object.entries(a.regler ?? {})) t.macros[oneOf(k, macroIds(t.kind === 'drums'), 'Regler')] = num(v, 0, 1, k);
}
const said = (t: string) => toast(`Claude: ${t} Strg+Z macht es rückgängig.`);
async function upload(blob: Blob, name: string): Promise<string> {
  const r = await fetch(`/api/remote/file?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'x-spotwerk': '1', 'content-type': 'application/octet-stream' }, body: blob });
  if (!r.ok) fail((await r.json().catch(() => null))?.error ?? `Speichern fehlgeschlagen (${r.status})`);
  return (await r.json()).path;
}
async function pickup(ticket: string, name: string): Promise<File> {
  const r = await fetch(`/api/remote/offer?ticket=${encodeURIComponent(ticket)}`);
  if (!r.ok) fail('Die Datei ist nicht angekommen.');
  const b = await r.blob();
  return new File([b], name, { type: b.type });
}

export const commands: Record<string, (a: Args) => unknown> = {
  status: async () => { const s = await refreshStatus(); return { ...overview(), elevenlabs: s?.elevenlabs ? 'bereit' : 'kein Schlüssel hinterlegt', artlist: s?.artlistApi || s?.artlistMcp ? 'verbunden' : 'nicht verbunden' }; },

  klaenge: async (a) => {
    const q = String(a.suche ?? '').toLowerCase().split(/\s+/).filter(Boolean), ok = (...x: (string | undefined)[]) => { const h = x.join(' ').toLowerCase(); return q.every((w) => h.includes(w)); };
    return {
      instrumente: Object.entries(SOUNDS).filter(([id, s]) => ok(id, s.name, s.cat, s.hint, s.glas ? 'glas' : '')).map(([id, s]) => ({ klang: id, name: s.name, art: s.cat, aufnahme: s.real, ...(s.machine ? { pult: MACHINES[s.machine].name } : {}), ...(s.glas ? { glas: true } : {}), umfang: s.range?.map(noteName).join(' bis '), hinweis: s.hint })),
      drumkits: Object.entries(DRUMKITS).filter(([id, k]) => ok(id, k.name, k.hint, 'drumkit')).map(([id, k]) => ({ klang: id, name: k.name, aufnahme: k.mixed ? 'Kick synthetisch, sonst Aufnahmen' : k.real, hinweis: k.hint })),
      samples: (await library()).filter((i: LibItem) => ok(i.id, i.name, i.cat, ...i.tags)).slice(0, q.length ? 60 : 0).map((i: LibItem) => ({ sample: i.id, name: i.name, art: i.cat, sekunden: r1(i.dur), bpm: i.bpm })),
      ...(q.length ? {} : { hinweis_samples: 'Mit „suche“ erscheinen auch passende CC0-Samples.', pads: PADS.map((x) => x.name), regler: MACROS.map((m) => ({ regler: m.id, name: m.name, hinweis: m.hint })), stile: STYLES.map((s) => ({ stil: s.id, name: s.name, hinweis: s.hint, gut_fuer: s.good, bpm: s.bpm, durchkomponiert: !!(s.premium || s.house), ganzer_track: !!s.house })), grooves: Object.entries(GROOVES).map(([id, g]) => ({ groove: id, name: g.name, hinweis: g.hint })), griffe: Object.entries(MOVES).map(([id, m]) => ({ griff: id, name: m.name, hinweis: m.hint })), regler_drums: [{ regler: 'tune', name: 'Tonhöhe, 0.5 ist neutral' }, { regler: 'dec', name: 'Ausklang, 1 ist voll' }], raeume: Object.entries(SPACES).map(([id, s]) => ({ raum: id, ...s })), ziele: Object.entries(TARGETS).map(([id, t]) => ({ ziel: id, name: t.name, lufs: t.lufs })), ki_bausteine: LAYERS.map((l) => ({ baustein: l.id, name: l.name })) }),
    };
  },

  spot: (a) => {
    const p = project(), style = oneOf(a.stil, STYLES.map((s) => s.id), 'Stil'), length = num(a.laenge ?? p.length, 3, 420, 'Länge'), seed = a.seed === undefined ? newSeed() : Math.round(num(a.seed, 0, 1e9, 'Seed')), cuts = a.an_schnitte ?? cutTimes(p).length > 0;
    buildSpot({ style, length, seed, energy: num(a.energie ?? 0.65, 0, 1, 'Energie'), ...(a.bpm !== undefined ? { bpm: num(a.bpm, 50, 200, 'Tempo') } : {}), ...(a.grundton !== undefined ? { root: num(a.grundton, 0, 11, 'Grundton') } : {}), ...(a.tonleiter !== undefined ? { scale: oneOf(a.tonleiter, Object.keys(SCALES) as ScaleId[], 'Tonleiter') } : {}) }, !!cuts, false);
    return overview();
  },

  projekt: (a) => {
    edit((p) => {
      if (a.name !== undefined) p.name = String(a.name).trim().slice(0, 80) || p.name;
      if (a.bpm !== undefined) setBpm(p, num(a.bpm, 40, 220, 'Tempo'));
      if (a.swing !== undefined) p.swing = num(a.swing, 0, 1, 'Swing');
      if (a.groove !== undefined) p.groove = oneOf(a.groove, Object.keys(GROOVES) as GrooveId[], 'Groove');
      const root = a.grundton !== undefined ? Math.round(num(a.grundton, 0, 11, 'Grundton')) : p.root, scale = a.tonleiter !== undefined ? oneOf(a.tonleiter, Object.keys(SCALES) as ScaleId[], 'Tonleiter') : p.scale;
      if (a.toene_mitnehmen) setKey(p, root, scale); else { p.root = root; p.scale = scale; }
      if (a.laenge !== undefined) p.length = num(a.laenge, 1, 600, 'Länge');
      if (a.raum !== undefined) p.master.space = oneOf(a.raum, Object.keys(SPACES) as SpaceId[], 'Raum');
      if (a.ziel !== undefined) p.master.target = oneOf(a.ziel, Object.keys(TARGETS) as TargetId[], 'Ziel');
      const m = a.master ?? {};
      if (m.pegel !== undefined) p.master.vol = num(m.pegel, -24, 6, 'Master-Pegel');
      if (m.zusammenhalt !== undefined) p.master.glue = num(m.zusammenhalt, 0, 1, 'Zusammenhalt');
      if (m.klangfarbe !== undefined) p.master.tone = num(m.klangfarbe, -1, 1, 'Klangfarbe');
      if (m.absenkung_db !== undefined) p.master.duck = num(m.absenkung_db, -24, 0, 'Absenkung');
    });
    said('Projekt angepasst.');
    return overview();
  },

  spur: (a) => {
    let id: string, list = '';
    if (a.spur === undefined) {
      const kind = a.art === 'drums' ? 'drums' : 'synth', t = newTrack(kind, { color: trackColor(project().tracks), preset: kind === 'drums' ? 'kit-studio' : 'real-felt', rev: kind === 'drums' ? 0.1 : 0.3 });
      applyTrack(t, a); if (a.name === undefined) t.name = soundName(t) ?? t.name;
      id = t.id; list = 'angelegt'; edit((p) => { p.tracks.push(t); });
    } else { const t = track(a.spur); id = t.id; const probe = structuredClone(t); applyTrack(probe, a); list = 'geändert'; edit((p) => applyTrack(trackById(p, id)!, a)); }
    const t = trackById(project(), id)!;
    said(`Spur „${t.name}“ ${list}.`);
    return trackInfo(t);
  },
  spur_loeschen: (a) => { const t = track(a.spur); edit((p) => { p.tracks = p.tracks.filter((x) => x.id !== t.id); p.arr = p.arr.filter((x) => x.track !== t.id); }); said(`Spur „${t.name}“ gelöscht.`); return { geloescht: t.name }; },

  pult: (a) => {
    const t = track(a.spur); if (a.klang !== undefined && !ANALOG[String(a.klang)]) fail(`„${a.klang}“ ist kein Klang der Pulte. Möglich: ${Object.keys(ANALOG).join(', ')}`);
    if (a.klang === undefined && (!ANALOG[t.preset] || t.sample)) fail(`Spur „${t.name}“ spielt kein Pult. Gib „klang“ an, z. B. p26-bass oder p20-acid.`); if (t.kind !== 'synth') fail('Pulte laufen nur auf Synth-Spuren.');
    const M = MACHINES[ANALOG[String(a.klang ?? t.preset)].machine], outs = M.outs.map((o) => o.id), ins = M.ins.map((i) => i.id), p: Record<string, number> = {}, plug: [string, string][] = [];
    for (const [k, v] of Object.entries((a.regler ?? {}) as Record<string, unknown>)) { const x = M.params.find((q) => q.id === k) ?? fail(`Regler „${k}“ gibt es am ${M.name} nicht. Möglich: ${M.params.map((q) => q.id).join(', ')}`); p[k] = x.sw && typeof v === 'string' ? x.sw.indexOf(oneOf(v, x.sw, x.n)) : num(v, x.min, x.max, x.n); if (x.sw) p[k] = Math.round(p[k]); }
    for (const c of (a.stecken ?? []) as unknown[]) { const [f, i] = Array.isArray(c) ? c : fail('Kabel sind Paare [Ausgang, Eingang].'); plug.push([oneOf(f, outs, 'Ausgang'), oneOf(i, ins, 'Eingang')]); }
    const pull = ((a.ziehen ?? []) as unknown[]).map((i) => oneOf(i, ins, 'Eingang')), touch = a.klang !== undefined || a.zuruecksetzen || a.alle_kabel_ab || pull.length || plug.length || Object.keys(p).length;
    if (touch) {
      edit((d) => {
        const x = trackById(d, t.id)!; if (a.klang !== undefined) setPreset(x, String(a.klang)); if (a.zuruecksetzen) delete x.synth;
        if (Object.keys(p).length) { const s = (x.synth ??= {}); s.p = { ...s.p, ...p }; }
        if (a.alle_kabel_ab || pull.length || plug.length) { const s = (x.synth ??= {}), old = a.alle_kabel_ab ? [] : (s.c ?? ANALOG[x.preset].c ?? []); s.c = [...old.filter((c) => !pull.includes(c[1]) && !plug.some((n) => n[1] === c[1])), ...plug]; }
      });
      select({ track: t.id }); said(`${M.name} auf „${t.name}“ eingestellt.`);
    }
    const n = track(t.id), q = ANALOG[n.preset], cables = n.synth?.c ?? q.c ?? [];
    return { spur: trackInfo(n), pult: M.name, nach: M.after, klang: n.preset, kabel: cables,
      regler: M.params.map((x) => { const v = n.synth?.p?.[x.id] ?? q.p[x.id] ?? x.def; return a.kurz ? { regler: x.id, wert: r3(v) } : { regler: x.id, name: x.n, wert: r3(v), anzeige: x.sw ? x.sw[Math.round(v)] : x.fmt(v), ...(x.sw ? { stufen: x.sw } : { min: x.min, max: x.max }), hinweis: x.tip }; }),
      ...(a.kurz ? {} : { ausgaenge: M.outs.map((o) => ({ buchse: o.id, name: o.n, hinweis: o.tip })), eingaenge: M.ins.map((i) => ({ buchse: i.id, name: i.n, ohne_kabel: i.norm || null, hinweis: i.tip })) }) };
  },

  clips: (a) => {
    if (a.szene !== undefined) { const t = track(a.spur), c = t.slots[sceneOf(a.szene)]; return { spur: trackInfo(t), szene: project().scenes[sceneOf(a.szene)], muster: c ? { name: c.name, laenge: c.len, noten: noteList(t, c), stellen_im_arrangement: linked(project(), t.id, c).length } : null }; }
    const t = track(a.spur), von = num(a.von ?? 0, 0, 1e6, 'von'), bis = num(a.bis ?? 1e6, 0, 1e6, 'bis');
    return { spur: trackInfo(t), clips: project().arr.filter((x) => x.track === t.id && x.start < bis && x.start + x.len > von).sort((x, y) => x.start - y.start).map((x) => ({ ...clipInfo(x), ...(a.noten === false || !x.clip.notes ? {} : { noten: noteList(t, x.clip) }) })) };
  },
  clip_schreiben: (a) => {
    const old = a.clip === undefined ? undefined : project().arr.find((x) => x.id === a.clip) ?? fail(`Clip „${a.clip}“ gibt es nicht.`), t = old ? trackById(project(), old.track)! : track(a.spur);
    if (t.kind === 'audio') fail('Auf Audiospuren liegen Dateien, keine Noten.');
    if (a.szene !== undefined) { // Muster in einer Szene, wahlweise mit allen Stellen im Arrangement
      const i = sceneOf(a.szene), have = t.slots[i], len = num(a.muster ?? a.laenge ?? have?.len ?? 8, 1, 64, 'Muster'), notes = a.raster ? [...readGrid(t.kind === 'drums' ? a.raster : fail('„raster“ geht nur auf Drum-Spuren.'), len), ...(a.noten ? readNotes(a.noten, true, len) : [])] : readNotes(a.noten ?? fail('Es fehlen „noten“ oder „raster“.'), t.kind === 'drums', len), was = get().ui.link;
      if (have?.audio) fail('In dieser Szene liegt auf der Spur eine Audiodatei.');
      ui({ link: a.arrangement !== false }); try { editPattern(t.id, i, (c) => { c.notes = structuredClone(notes); c.len = len; if (a.name) c.name = String(a.name).slice(0, 40); }); } finally { ui({ link: was }); }
      const c = trackById(project(), t.id)!.slots[i]!; if (get().ui.view === 'groove') ui({ scene: i }); said(`Muster „${c.name}“ in „${project().scenes[i]}“ geschrieben.`);
      return { muster: c.name, szene: project().scenes[i], noten: c.notes?.length ?? 0, laenge: c.len, stellen_im_arrangement: a.arrangement === false ? 0 : linked(project(), t.id, c).length };
    }
    const start = num(a.start ?? old?.start, 0, 1e5, 'Start'), len = num(a.laenge ?? old?.len, 0.25, 1e4, 'Länge'), loop = a.muster !== undefined || (!!old?.clip.loop && a.noten === undefined && a.raster === undefined), clen = a.muster !== undefined ? num(a.muster, 0.25, len, 'Muster') : loop ? old!.clip.len : len;
    const notes = a.raster ? [...readGrid(t.kind === 'drums' ? a.raster : fail('„raster“ geht nur auf Drum-Spuren.'), clen), ...(a.noten ? readNotes(a.noten, true, clen) : [])] : a.noten ? readNotes(a.noten, t.kind === 'drums', clen) : old?.clip.notes ?? fail('Es fehlen „noten“ oder „raster“.');
    if (!notes.length) fail('Der Clip wäre leer. Zum Entfernen gibt es clip_loeschen.');
    const clip: Clip = { id: old?.clip.id ?? uid(), name: String(a.name ?? old?.clip.name ?? t.name).slice(0, 40), color: old?.clip.color ?? t.color, len: clen, loop, notes: structuredClone(notes), ...(old?.clip.of ? { of: old.clip.of } : {}) }, pair = (v: unknown, lo: number, hi: number, w: string): [number, number] | undefined => v === null || v === undefined ? undefined : Array.isArray(v) && v.length === 2 ? [num(v[0], lo, hi, w), num(v[1], lo, hi, w)] : fail(`${w} braucht zwei Werte: [Anfang, Ende]`);
    const pl: Placement = { id: old?.id ?? uid(), track: t.id, start, len, clip, sweep: a.filterfahrt === undefined ? old?.sweep : pair(a.filterfahrt, 0, 1, 'Filterfahrt'), ramp: a.verlauf_db === undefined ? old?.ramp : pair(a.verlauf_db, -60, 12, 'Verlauf') };
    edit((p) => { const i = p.arr.findIndex((x) => x.id === pl.id); if (i >= 0) p.arr[i] = pl; else p.arr.push(pl); makeRoom(p, pl.id); });
    ui({ view: 'arrange', sel: { track: t.id, slot: null, place: pl.id }, detail: 'clip' });
    said(`Clip „${clip.name}“ auf „${t.name}“ geschrieben.`);
    const p = project(), rg = SOUNDS[t.preset]?.range, warn: string[] = [], off = t.kind === 'synth' ? notes.filter((n) => !inScale(n.p, p.root, p.scale)) : [], out = rg && t.kind === 'synth' ? notes.filter((n) => n.p < rg[0] || n.p > rg[1]) : [];
    if (off.length) warn.push(`${off.length} Noten liegen außerhalb von ${noteName(p.root).replace(/-?\d+$/, '')} ${SCALES[p.scale].name}: ${[...new Set(off.map((n) => noteName(n.p)))].slice(0, 8).join(', ')}`);
    if (out.length) warn.push(`${out.length} Noten liegen außerhalb des natürlichen Umfangs (${rg!.map(noteName).join(' bis ')}) und klingen dort unecht.`);
    if (start + len > endBeat(p) + 0.01) warn.push(`Der Clip reicht über das Spot-Ende (Beat ${r3(endBeat(p))}) hinaus.`);
    return { ...clipInfo(p.arr.find((x) => x.id === pl.id)!), ...(warn.length ? { hinweise: warn } : {}) };
  },
  clip_loeschen: (a) => { const ids = new Set<string>([a.clips].flat().map(String)), n = project().arr.filter((x) => ids.has(x.id)).length; if (!n) fail('Keiner dieser Clips existiert.'); edit((p) => { p.arr = p.arr.filter((x) => !ids.has(x.id)); }); said(`${n} Clip${n > 1 ? 's' : ''} gelöscht.`); return { geloescht: n }; },

  griffe: (a) => {
    edit((p) => {
      const gone = a.loeschen === 'alle' ? null : new Set([a.loeschen ?? []].flat().map(String)); p.moves = (p.moves ?? []).filter((m) => gone && !gone.has(m.id));
      for (const m of a.setzen ?? []) p.moves.push({ id: uid(), kind: oneOf(m.griff, Object.keys(MOVES) as MoveId[], 'Griff'), start: num(m.start, 0, 1e5, 'Start'), len: num(m.laenge, 0.125, 256, 'Länge'), ...(m.fahrt !== undefined ? { over: num(m.fahrt, 0, 256, 'Fahrt') } : {}) });
      p.moves.sort((x, y) => x.start - y.start);
    });
    if (a.setzen?.length || a.loeschen) said('Griffe angepasst.');
    return { griffe: (project().moves ?? []).map((m) => ({ id: m.id, griff: m.kind, name: MOVES[m.kind].name, start: r3(m.start), laenge: r3(m.len), fahrt: m.over ?? MOVES[m.kind].over })) };
  },
  szene: async (a) => {
    const art = oneOf(a.aktion, ['starten', 'festhalten', 'anhaengen'], 'Aktion'), i = sceneOf(a.szene), p = project(), name = p.scenes[i];
    if (!p.tracks.some((t) => t.slots[i])) fail(`Die Szene „${name}“ ist leer.`);
    if (art === 'festhalten') { const n = engine.commit(i); if (n === null) return fail('Alle acht Szenen sind belegt.'); if (get().ui.view === 'groove') ui({ scene: n }); said(`„${name}“ festgehalten.`); return { szene: n + 1, name: project().scenes[n], original: name }; }
    if (art === 'anhaengen') { let at = -1; const beats = num(a.takte ?? 8, 1, 128, 'Takte') * 4; edit((d) => { at = appendScene(d, i, beats, a.ab === undefined ? undefined : num(a.ab, 0, 1e5, 'ab')); }); said(`„${name}“ ins Arrangement gesetzt.`); return { szene: name, ab_beat: at, bis_beat: at + beats, laenge_s: project().length }; }
    show('groove'); pickScene(i); if (!engine.playing) engine.launchScene(i); await new Promise((r) => setTimeout(r, 400));
    if (engine.ctx.state !== 'running') { engine.stop(); engine.backToArrangement(); return { laeuft: false, hinweis: 'Der Browser erlaubt Ton erst nach einem Klick ins Spotwerk-Fenster. Bitte den Nutzer, dort einmal auf Abspielen zu klicken.' }; }
    return { laeuft: engine.playing, szene: name };
  },

  marker: (a) => {
    edit((p) => {
      if (a.loeschen) p.markers = p.markers.filter((m) => ![a.loeschen].flat().includes(m.id));
      for (const m of a.setzen ?? []) { const kind = oneOf(m.art ?? 'cue', ['cut', 'cue', 'logo'] as const, 'Marker'); if (kind === 'logo') p.markers = p.markers.filter((x) => x.kind !== 'logo'); p.markers.push({ id: uid(), time: num(m.zeit_s, 0, 3600, 'Zeit'), kind, label: String(m.name ?? { cut: 'Schnitt', cue: 'Marker', logo: 'Logo' }[kind]).slice(0, 40) }); }
      p.markers.sort((x, y) => x.time - y.time);
    });
    return { marker: overview().marker };
  },
  schnitte: async () => { if (!project().video) fail('Es ist kein Video geladen.'); await findCuts(); return { schnitte_s: cutTimes(project()).map(r3) }; },

  wiedergabe: async (a) => {
    const art = oneOf(a.aktion, ['start', 'pause', 'stopp'], 'Aktion');
    if (a.ab !== undefined) engine.seek(num(a.ab, 0, 1e5, 'ab'));
    if (art === 'stopp') engine.stop(); else if (art === 'pause') engine.pause();
    else { await engine.play(); await new Promise((r) => setTimeout(r, 300)); if (engine.ctx.state !== 'running') { engine.stop(); return { laeuft: false, hinweis: 'Der Browser erlaubt Ton erst nach einem Klick ins Spotwerk-Fenster. Bitte den Nutzer, dort einmal auf Abspielen zu klicken.' }; } }
    return { laeuft: engine.playing, beat: r3(engine.songBeat()) };
  },

  messen: async (a) => {
    const p = project(), T = p.length, spb = 60 / p.bpm, t = oneOf(a.ziel ?? p.master.target, Object.keys(TARGETS) as TargetId[], 'Ziel');
    if (!p.arr.length) fail('Das Arrangement ist leer.');
    const raw = await mixdown(p, T), m = finish(raw.map((c) => c.slice()), T, t), cut = (c: Float32Array[], von: number, bis: number) => c.map((x) => x.subarray(Math.round(von * 48000), Math.round(bis * 48000)));
    const von = num(a.von ?? 0, 0, 1e5, 'von') * spb, bis = Math.min(T, num(a.bis ?? endBeat(p), 0, 1e5, 'bis') * spb);
    if (bis - von < 0.4) fail('Der Messbereich ist zu kurz (mindestens 0,4 Sekunden).');
    const edges = [...new Set([0, ...p.arr.filter((x) => x.len >= 8 && x.start * spb < T - 1).map((x) => r3(x.start))])].sort((x, y) => x - y).filter((x, i, l) => !i || x - l[i - 1] >= 4);
    let lr = 0, l2 = 0, r2 = 0; for (let i = 0; i < raw[0].length; i += 2) { lr += raw[0][i] * raw[1][i]; l2 += raw[0][i] ** 2; r2 += raw[1][i] ** 2; }
    const spuren: object[] = [];
    if (a.spuren) for (const x of p.tracks) { if (x.mute || !p.arr.some((q) => q.track === x.id)) continue; const c = cut(await mixdown(p, T, x.id), von, bis), l = measure(c, 48000); spuren.push({ name: x.name, lufs: r1(l.integrated), spitze_dbtp: r1(l.truePeak), baender_db: bands(c, 48000) }); }
    return { ziel: `${TARGETS[t].name}, ${TARGETS[t].lufs} LUFS`, vor_dem_master: { lufs: r1(m.before.integrated), spitze_dbtp: r1(m.before.truePeak), lautester_3s_abschnitt: r1(m.before.shortMax) }, export: { lufs: r1(m.after.integrated), spitze_dbtp: r1(m.after.truePeak), begrenzer_db: r1(m.reduction) }, stereo_korrelation: Math.round((lr / Math.sqrt(l2 * r2 || 1)) * 100) / 100, baender_db: bands(cut(raw, von, bis), 48000), verlauf: edges.map((e, i) => ({ ab_beat: e, lufs: r1(measure(cut(raw, e * spb, Math.min(T, (edges[i + 1] ?? 1e6) * spb)), 48000).integrated) })), ...(spuren.length ? { spuren } : {}), rechte_hinweise: rightsWarnings(p, t) };
  },

  export: async (a) => {
    const p = project(), art = oneOf(a.art, ['wav', 'video', 'spuren', 'rechte', 'projekt'], 'Art'), t = oneOf(a.ziel ?? p.master.target, Object.keys(TARGETS) as TargetId[], 'Ziel'), base = `${fileBase(p)}_${String(Math.round(p.length * 100) / 100).replace('.', '-')}s`;
    if (!p.arr.length && art !== 'projekt') fail('Das Arrangement ist leer.');
    const out: Args = { hinweise: rightsWarnings(p, t) };
    if (art === 'wav' || art === 'video') { const m = await master(p, p.length, t); Object.assign(out, { lufs: r1(m.after.integrated), spitze_dbtp: r1(m.after.truePeak) }); if (art === 'wav') out.datei = await upload(wavBlob(m.ch), `${base}_${t}.wav`); else { const v = await videoWithMusic(p, m.ch, p.length); out.datei = await upload(v.blob, `${base}_${t}.${v.ext}`); } }
    else if (art === 'spuren') out.datei = await upload(await stems(p, p.length, (s) => ui({ busy: `${s} wird gerechnet …` })), `${base}_Spuren.zip`);
    else if (art === 'rechte') out.datei = await upload(new Blob([rights(p, p.length)]), `${base}_Rechte.txt`);
    else out.datei = await upload(await projectFile(p), `${fileBase(p)}.spotwerk`);
    return out;
  },

  datei: async (a) => {
    const f = await pickup(String(a.ticket), String(a.name)), before = new Set(project().tracks.map((t) => t.id));
    if (/^video\//.test(f.type)) { await loadVideo(f); const v = project().video ?? fail('Das Video lässt sich nicht lesen.'); return { video: v.name, dauer_s: r3(v.dur), schnitte_s: cutTimes(project()).map(r3) }; }
    if (a.herkunft === 'artlist') await dropFiles([f], { beat: a.start ?? 0, role: a.aufgabe ?? 'music', loop: false }, 'artlist');
    else await importAudio([f], { beat: a.start ?? 0, role: a.aufgabe ?? 'music', loop: a.wiederholen });
    const neu = project().tracks.filter((t) => !before.has(t.id));
    if (!neu.length) fail('Die Audiodatei lässt sich nicht lesen.');
    return { spuren: neu.map(trackInfo), clips: project().arr.filter((x) => neu.some((t) => t.id === x.track)).map(clipInfo) };
  },
  sample: async (a) => {
    const i = (await library()).find((x: LibItem) => x.id === a.sample) ?? fail(`Sample „${a.sample}“ gibt es nicht. klaenge mit „suche“ zeigt die Liste.`), m = (await builtinAsset(i)) ?? fail('Das Sample lässt sich nicht laden.'), t = a.spur === undefined ? undefined : track(a.spur).id;
    const id = placeAudio(m, { beat: num(a.start ?? 0, 0, 1e5, 'Start'), track: t, role: a.aufgabe ?? (i.bpm ? 'music' : 'sfx') });
    return trackInfo(trackById(project(), id)!);
  },

  stimmen: async (a) => { const no = needsKey(await refreshStatus()); if (no) fail(no); const q = String(a.suche ?? '').toLowerCase(); return { stimmen: (await api.voices()).map((v) => ({ stimme: v.id, name: v.name, merkmale: Object.values(v.labels).join(', ') })).filter((v) => `${v.name} ${v.merkmale}`.toLowerCase().includes(q)).slice(0, 60) }; },
  ki: async (a) => {
    const no = needsKey(await refreshStatus()); if (no) fail(no);
    const art = oneOf(a.art, ['musik', 'baustein', 'effekt', 'sprecher', 'zum_video'], 'Art'), kind = ({ musik: 'music', baustein: 'layer', effekt: 'sfx', sprecher: 'voice', zum_video: 'video' } as const)[art] as AIKind, layer = LAYERS.find((l) => l.id === a.baustein);
    if (a.baustein !== undefined && !layer) fail(`Baustein „${a.baustein}“ gibt es nicht. Möglich: ${LAYERS.map((l) => l.id).join(', ')}`);
    const text = String(a.text ?? layer?.prompt ?? ''); if (!text.trim() && kind !== 'video') fail('Es fehlt „text“.');
    if (kind === 'voice' && !a.stimme) fail('Es fehlt „stimme“. ki_stimmen zeigt die Auswahl.');
    const { asset, track: id } = await createAI({ kind, text, seconds: a.sekunden, vocals: a.gesang ?? layer?.vocal, loop: a.wiederholbar, voice: a.stimme, lively: a.ausdrucksstark, name: a.name ?? (kind === 'layer' ? layer?.name : undefined), beat: a.start });
    said(`„${asset.name}“ mit ElevenLabs erzeugt.`);
    return { ...trackInfo(trackById(project(), id)!), dauer_s: r3(asset.dur), lizenz: asset.license };
  },

  verlauf: (a) => { const art = oneOf(a.aktion, ['zurueck', 'wiederholen'], 'Aktion'), n = Math.round(num(a.schritte ?? 1, 1, 50, 'Schritte')); let done = 0; for (let i = 0; i < n; i++) { if (art === 'zurueck' ? !get().canUndo : !get().canRedo) break; if (art === 'zurueck') undo(); else redo(); done++; } return { schritte: done, ...overview() }; },
};

let on = false;
/** Verbindet das Fenster mit dem lokalen Dienst. Bricht die Verbindung ab, versucht es der Browser von selbst wieder. */
export function connectRemote() {
  if (on || typeof EventSource === 'undefined') return;
  on = true;
  let queue: Promise<unknown> = Promise.resolve();
  const src = new EventSource('/api/remote/events');
  src.onmessage = (e) => {
    const { id, cmd, args } = JSON.parse(e.data) as { id: string; cmd: string; args: Args };
    queue = queue.then(async () => {
      let r: Args;
      const slow = ['messen', 'export', 'ki', 'datei'].includes(cmd), was = get().ui.busy;
      try { const f = Object.hasOwn(commands, cmd) ? commands[cmd] : fail(`Befehl „${cmd}“ gibt es nicht.`); if (slow) ui({ busy: { messen: 'Claude misst den Mix …', export: 'Claude exportiert …', ki: 'Claude lässt etwas erzeugen …', datei: 'Claude lädt eine Datei …' }[cmd] }); r = { id, ok: true, result: await f(args) }; } catch (x) { r = { id, ok: false, error: x instanceof Error ? x.message : String(x) }; } finally { if (slow) ui({ busy: was }); }
      await fetch('/api/remote/result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-spotwerk': '1' }, body: JSON.stringify(r) }).catch(() => {});
    });
  };
}
