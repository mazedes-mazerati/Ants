/** Spot-Assistent: baut aus Stil, Länge und Schnitten ein komplett editierbares Arrangement. Läuft lokal, ohne KI. */
import { type Clip, type Marker, type Note, type Placement, type Project, SCALES, SCENES, type ScaleId, type SpaceId, type Track, clamp, newTrack, rng, uid } from './model';
import { type HouseId, clubLayout, composeHouse } from './house';
import { type Sec, compose } from './premium';
import { fitTempo, TOLERANCE } from './tempofit';

type Role = 'drums' | 'perc' | 'bass' | 'chords' | 'pad' | 'lead' | 'fx';
const SEC_NAME: Record<Sec, string> = { intro: 'Intro', groove: 'Groove', build: 'Aufbau', peak: 'Höhepunkt', break: 'Atempause', outro: 'Outro', logo: 'Logo' };
const ROLE_NAME: Record<Role, string> = { drums: 'Drums', perc: 'Percussion', bass: 'Bass', chords: 'Akkorde', pad: 'Fläche', lead: 'Melodie', fx: 'Übergänge' };

interface Style {
  id: string; name: string; hint: string; good: string; bpm: [number, number]; swing: number; scales: ScaleId[]; progs: number[][]; ext: number; // ext: 3 = Dreiklang, 4 = Septakkord, 5 = None
  kit: string; bass: string; chords: string; pad: string; lead: string;
  drums: Record<'intro' | 'build' | 'peak' | 'break', Record<number, string>>;
  perc: Record<number, string>; bassPat: string[]; chordPat: string[]; bassOct?: number;
  mix: Partial<Record<Role, Partial<Track>>>; arp?: boolean; motif?: string[]; roll?: boolean; braam?: boolean;
  house?: boolean; // komponiert in house.ts, auch als ganzer Track
  premium?: boolean; space?: SpaceId; tone?: number; // premium: durchkomponiert in premium.ts, mit echten Instrumenten
}
const composed = { premium: true, kit: '', bass: '', chords: '', pad: '', lead: '', drums: { intro: {}, build: {}, peak: {}, break: {} }, perc: {}, bassPat: [], chordPat: [], progs: [], ext: 3, mix: {} };
// Muster: 16 Schritte je Takt. X = betont, x = normal, o = leise, r = Doppelschlag
const F4 = 'X...X...X...X...', CL = '....X.......X...', OH = '..x...x...x...x.';
export const STYLES: Style[] = [
  { ...composed, id: 'signature', name: 'Signature', hint: 'Filz-Klavier, echte Streicher, viel Gefühl', good: 'Markenfilm, Schmuck, Uhren, Immobilien', bpm: [68, 88], swing: 0, scales: ['major', 'major', 'dorian', 'minor'], space: 'saal', tone: 0.6 },
  { ...composed, id: 'keynote', name: 'Keynote', hint: 'Präzise, hell, modern: Marimba, Pizzicato, tiefe Kick', good: 'Produktfilm, Technik, App, Launch', bpm: [102, 118], swing: 0, scales: ['major', 'mixolydian'], space: 'studio', tone: 0.35 },
  { ...composed, id: 'couture', name: 'Couture', hint: 'Dunkel und sinnlich: tiefe Streicher, Sub, Uhrwerk', good: 'Parfum, Mode, Luxusauto', bpm: [84, 100], swing: 0.1, scales: ['minor', 'dorian', 'minor'], space: 'saal', tone: 0.35 },
  { ...composed, premium: false, house: true, id: 'house', name: 'House', hint: 'Klavier-Akkorde, Orgel, federnder Bass', good: 'Mode, Lifestyle, Gastronomie, Club', bpm: [121, 127], swing: 0, scales: ['minor', 'dorian', 'minor'], space: 'studio', tone: 0.15 },
  { ...composed, premium: false, house: true, id: 'deephouse', name: 'Deep House', hint: 'FM-E-Piano, runder Bass, viel Luft und Echo', good: 'Hotel, Beauty, Abendstimmung, Bar', bpm: [118, 123], swing: 0, scales: ['minor', 'dorian'], space: 'studio', tone: 0.1 },
  { ...composed, premium: false, house: true, id: 'techhouse', name: 'Tech House', hint: 'Trocken und druckvoll, der Bass ist der Star', good: 'Sneaker, Technik, Auto, Club', bpm: [124, 129], swing: 0, scales: ['minor', 'phrygian', 'minor'], space: 'studio', tone: 0.15 },
  { ...composed, premium: false, house: true, id: 'afrohouse', name: 'Afro House', hint: 'Echte Trommeln, Kalimba, Marimba, warm', good: 'Reise, Natur, Mode, Sonnenuntergang', bpm: [118, 122], swing: 0, scales: ['minor', 'dorian'], space: 'saal', tone: 0.15 },
  { id: 'techno', name: 'Techno', hint: 'Treibend, dunkel, präzise', good: 'Auto, Technik, Gaming', bpm: [126, 136], swing: 0, scales: ['minor', 'phrygian'], progs: [[0, 0, 0, 1], [0, 0, 5, 0], [0, 0, 0, 0]], space: 'studio', ext: 4,
    kit: 'kit-techno', bass: 'bass-rumble', chords: 'keys-stab', pad: 'pad-warm', lead: 'bass-acid', bassOct: 0,
    drums: { intro: { 36: F4 }, build: { 36: F4, 42: 'x.xox.xox.xox.xo', 46: OH }, peak: { 36: F4, 39: CL, 46: OH, 42: 'xoxxxoxxxoxxxoxx', 51: 'x.x.x.x.x.x.x.x.' }, break: { 42: 'o.o.o.o.o.o.o.o.' } },
    perc: { 56: '...x..x....x..x.', 37: 'o..o..o.o..o..o.', 45: '..........x..o..' }, bassPat: ['.xxx.xxx.xxx.xxx', '..xx..xx..xx..xx'], chordPat: ['...x..x.........', 'x..x......x.....', '......x...x.....'],
    motif: ['x.xx.xx.x.xx.x.x', 'xx.x.xx.xx.x.xxx'], mix: { chords: { rev: 0.35, dly: 0.55, pump: 0.3 }, pad: { pump: 0.7, rev: 0.45, fx: { low: -3, mid: 0, high: -3, filter: -0.15, drive: 0, comp: 0 } }, bass: { pump: 0.85 }, lead: { dly: 0.3, fx: { low: -4, mid: 0, high: 0, filter: 0, drive: 0.35, comp: 0.2 } } } },
  { id: 'energy', name: 'Energie & Sport', hint: 'Groß, laut, euphorisch', good: 'Sport, Events, Launches', bpm: [122, 132], swing: 0, scales: ['minor'], progs: [[5, 6, 0, 2], [0, 5, 2, 6], [5, 2, 6, 0]], space: 'saal', ext: 3,
    kit: 'kit-house', bass: 'bass-reese', chords: 'pad-super', pad: 'real-strings', lead: 'lead-saw',
    drums: { intro: { 36: 'X.......X.......', 42: 'o...o...o...o...' }, build: { 36: F4, 39: CL, 42: 'x.x.x.x.x.x.x.x.' }, peak: { 36: F4, 38: CL, 39: CL, 46: OH, 42: 'x.xxx.xxx.xxx.xx' }, break: { 42: 'o...o...o...o...' } },
    perc: { 70: 'xoxoxoxoxoxoxoxo', 45: '...........x..x.' }, bassPat: ['x.xxx.xxx.xxx.xx', '..xx..xx..xx..xx'], chordPat: ['x..x..x.x..x..x.', 'x..x..x...x...x.'],
    mix: { chords: { pump: 0.7, rev: 0.3 }, pad: { pump: 0.6, rev: 0.35 }, bass: { pump: 0.75, fx: { low: 0, mid: 0, high: 0, filter: 0, drive: 0.2, comp: 0.3 } }, lead: { rev: 0.3, dly: 0.35, pump: 0.3 } } },
  { id: 'upbeat', name: 'Frisch & positiv', hint: 'Hell, freundlich, optimistisch', good: 'Apps, Erklärvideos, Handel', bpm: [104, 122], swing: 0.1, scales: ['major'], progs: [[0, 4, 5, 3], [0, 3, 5, 4], [3, 0, 4, 5], [0, 5, 3, 4]], space: 'studio', ext: 3,
    kit: 'kit-studio', bass: 'bass-pop', chords: 'real-piano', pad: 'cloud-glass', lead: 'real-marimba', arp: true,
    drums: { intro: { 39: '....o.......o...' }, build: { 36: 'X.......X.x.....', 39: CL, 42: 'x.x.x.x.x.x.x.x.' }, peak: { 36: 'X..x..x.X..x....', 38: CL, 39: CL, 42: 'x.xox.xox.xox.xo', 46: '..............x.' }, break: { 39: CL } },
    perc: { 70: 'o.xoo.xoo.xoo.xo', 37: '..x..x....x..x..' }, bassPat: ['x..x..x.x..x....', 'x.....x.x.....x.'], chordPat: ['x...x...x...x...', 'x..x..x...x...x.'],
    mix: { chords: { rev: 0.22 }, pad: { rev: 0.3, pump: 0.35 }, lead: { rev: 0.25, dly: 0.15 } } },
  { id: 'cinematic', name: 'Kino & Trailer', hint: 'Episch, mit großem Spannungsbogen', good: 'Imagefilm, Trailer, Auto', bpm: [80, 104], swing: 0, scales: ['minor'], progs: [[0, 5, 2, 6], [0, 5, 3, 4], [0, 2, 5, 6]], space: 'saal', ext: 3,
    kit: 'kit-orch', bass: 'bass-sub', chords: 'real-spic', pad: 'real-strings', lead: 'real-felt', braam: true,
    drums: { intro: {}, build: { 36: 'X.......X.......', 45: '......x.......xx' }, peak: { 36: 'X..x..X...x.X...', 38: '....X..x....X.xx', 45: '..xx..xx..xx..xx', 42: 'x.x.x.x.x.x.x.x.' }, break: { 36: 'X...............' } },
    perc: { 70: 'xoxoxoxoxoxoxoxo', 37: '....o.......o...' }, bassPat: ['x...............', 'x.......x.......'], chordPat: ['xoxoxoxoxoxoxoxo', 'x.xx.xx.x.xx.xx.'],
    mix: { chords: { rev: 0.4 }, pad: { rev: 0.5 }, drums: { rev: 0.25 }, lead: { rev: 0.5, dly: 0.15 }, bass: {} } },
  { id: 'hiphop', name: 'Hip-Hop & Trap', hint: 'Lässig, selbstbewusst, tiefer Bass', good: 'Streetwear, Social, Food', bpm: [132, 150], swing: 0.08, scales: ['minor', 'phrygian'], progs: [[0, 0, 5, 6], [0, 3, 0, 4], [0, 0, 5, 4]], space: 'studio', ext: 4,
    kit: 'kit-808', bass: 'bass-808', chords: 'keys-rhodes', pad: 'cloud-haze', lead: 'real-vibes', roll: true,
    drums: { intro: { 42: 'x...x...x...x...' }, build: { 36: 'X.........x.....', 39: '........X.......', 42: 'x.x.x.x.x.x.x.x.' }, peak: { 36: 'X.....x...x..x..', 38: '........X.......', 39: '........X.......', 42: 'x.x.x.xrx.x.xrx.', 46: '......x.........' }, break: { 39: '........X.......' } },
    perc: { 37: '...o......o..o..', 70: '..o...o...o...o.' }, bassPat: ['x.....x...x.....', 'x.........x..x..'], chordPat: ['x...............', 'x.....x.........'],
    mix: { chords: { rev: 0.3 }, pad: { rev: 0.4 }, lead: { rev: 0.35, dly: 0.35 }, bass: { fx: { low: 0, mid: 0, high: 0, filter: 0, drive: 0.25, comp: 0 } } } },
  { id: 'luxury', name: 'Elegant & ruhig', hint: 'Schwebend, hochwertig, viel Raum', good: 'Beauty, Schmuck, Immobilien', bpm: [84, 104], swing: 0.12, scales: ['dorian', 'major'], progs: [[0, 3, 0, 4], [0, 5, 3, 4], [3, 4, 0, 5]], space: 'saal', ext: 5,
    kit: 'kit-soft', bass: 'bass-sub', chords: 'real-felt', pad: 'cloud-glass', lead: 'real-chimes',
    drums: { intro: {}, build: { 36: 'x.........x.....', 42: '..o...o...o...o.' }, peak: { 36: 'X.....x...x.....', 37: '....x.......x...', 42: 'o.x.o.x.o.x.o.xo' }, break: {} },
    perc: { 70: '..o...o...o...oo' }, bassPat: ['x.........x.....', 'x...............'], chordPat: ['x..x..x..x..x...', 'x..x...x..x.....'],
    mix: { chords: { rev: 0.45, dly: 0.2 }, pad: { rev: 0.5 }, lead: { rev: 0.55, dly: 0.4 } } },
];

/** Grundpegel in dB je Rolle; je Stil feinjustiert (gemessen mit test/balance.mjs). */
const LEVEL: Record<Role, number> = { drums: -5, perc: -7, bass: -6, chords: -7, pad: -11, lead: -8, fx: -10 };
const TRIM: Record<string, Partial<Record<Role, number>>> = {
  techno: { lead: -4, chords: 1, perc: 2, pad: 1 },
  energy: { chords: 3.5, bass: -1.5, lead: 2, perc: 1, pad: 3.5 },
  upbeat: { perc: 0.5, chords: -1.5, pad: 3.5, drums: -2, lead: 2.5 },
  cinematic: { chords: 1, pad: 4.5, perc: -2, fx: 2 },
  hiphop: { bass: -3, chords: 2.5, lead: 7, perc: 5 },
  luxury: { drums: -2, chords: -2.5, perc: 3.5, pad: 4.5, lead: 3 },
};

export interface SpotOptions { style: string; length: number; seed: number; energy: number; cuts?: number[]; logoAt?: number; bpm?: number; root?: number; scale?: ScaleId }
export interface Spot extends Pick<Project, 'bpm' | 'swing' | 'groove' | 'moves' | 'root' | 'scale' | 'length' | 'tracks' | 'scenes' | 'arr' | 'style' | 'seed'> { space?: SpaceId; sections: { sec: Sec; name: string; start: number; len: number }[]; hits: number; cuts: number }

/** Tempo, bei dem der Spot auf einem vollen Takt endet; mit Schnitten zusätzlich passend zum Bild. */
export function chooseTempo(length: number, [lo, hi]: [number, number], energy: number, cuts: number[] = []): number {
  const usable = cuts.filter((c) => c > 0.2 && c < length - 0.05);
  if (usable.length) return fitTempo(usable, length, lo, hi)[0].bpm;
  let best = (lo + hi) / 2, bs = -Infinity;
  for (let half = 2; half < 400; half++) {
    const bars = half / 2, bpm = (bars * 240) / length;
    if (bpm < lo - 3 || bpm > hi + 3) continue;
    const s = (bars % 4 === 0 ? 1.2 : bars % 2 === 0 ? 0.9 : bars % 1 === 0 ? 0.6 : 0) - Math.abs(bpm - (lo + (hi - lo) * (0.25 + energy * 0.6))) / (hi - lo);
    if (s > bs) { bs = s; best = bpm; }
  }
  return Math.round(best * 100) / 100;
}

function layout(bars: number, length: number, spb: number, cuts: number[], logoBeat?: number): { sec: Sec; start: number; len: number }[] {
  const T = bars * 4;
  let logo = logoBeat ?? (Math.ceil(bars - 1e-6) - (length <= 12 ? 1 : length <= 50 ? 2 : 3)) * 4;
  if (T - logo < 2) logo -= 4; // ein Logo braucht mindestens zwei Schläge zum Ausklingen
  logo = clamp(logo, 0, T - 1);
  const body = logo / 4, plan: [Sec, number][] =
    body < 3.5 ? [['peak', body]] : body < 6 ? [['build', Math.floor(body / 2)], ['peak', 0]] : body < 10 ? [['intro', 2], ['build', 2], ['peak', 0]]
      : body < 20 ? [['intro', body >= 13 ? 4 : 2], ['build', 4], ['peak', 0]] : body < 34 ? [['intro', 4], ['build', 4], ['peak', 8], ['break', 4], ['peak', 0]]
        : [['intro', 8], ['build', 8], ['peak', 8], ['break', 4], ['build', 4], ['peak', 0]];
  const out: { sec: Sec; start: number; len: number }[] = [];
  let at = 0;
  plan.forEach(([sec, n], i) => {
    let end = i === plan.length - 1 ? logo : (at / 4 + n) * 4;
    // Abschnittswechsel auf einen nahen Schnitt legen, wenn der auf einer Taktgrenze liegt
    if (i < plan.length - 1) { const near = [0, -4, 4].map((d) => end + d).find((b) => b > at + 3 && b < logo - 3 && cuts.some((c) => Math.abs(c - b * spb) <= TOLERANCE)); if (near) end = near; }
    if (end > at) out.push({ sec, start: at, len: end - at });
    at = end;
  });
  out.push({ sec: 'logo', start: logo, len: T - logo });
  return out;
}

export function generateSpot(o: SpotOptions): Spot {
  const st = STYLES.find((s) => s.id === o.style) ?? STYLES[0], r = rng(o.seed * 7919 + 13), pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const bpm = o.bpm ?? chooseTempo(o.length, st.bpm, o.energy, o.cuts), spb = 60 / bpm, T = o.length / spb;
  const root = o.root ?? pick([9, 0, 2, 4, 5, 7, 11]), scale = o.scale ?? pick(st.scales), steps = SCALES[scale].steps;
  const logoBeat = o.logoAt !== undefined && o.logoAt > 1 && o.logoAt < o.length - 0.4 ? Math.round(o.logoAt / spb) : undefined;
  const club = !!st.house && o.length >= 120 && o.logoAt === undefined, secs = club ? clubLayout(T / 4) : layout(T / 4, o.length, spb, o.cuts ?? [], logoBeat);

  const cuts = (o.cuts ?? []).filter((c) => c > 0.2 && c < o.length - 0.05), sceneOf: Sec[] = st.house ? ['intro', 'groove', 'build', 'peak', 'break', 'outro', 'logo'] : ['intro', 'build', 'peak', 'break', 'logo'];
  const done = (tracks: Track[], arr: Placement[], x: Partial<Spot> = {}): Spot => ({ bpm, swing: st.swing, groove: 'swing', moves: [], root, scale, length: o.length, tracks, scenes: Array.from({ length: SCENES }, (_, i) => (sceneOf[i] ? SEC_NAME[sceneOf[i]] : `Szene ${i + 1}`)), arr, style: st.id, seed: o.seed, space: st.space, sections: secs.map((s) => ({ ...s, name: SEC_NAME[s.sec] })), hits: cuts.filter((c) => Math.abs(c - Math.round(c / spb) * spb) <= TOLERANCE).length, cuts: cuts.length, ...x });
  if (st.house) { const { tracks, arr, ...x } = composeHouse({ id: st.id as HouseId, secs, root, scale, energy: o.energy, r }); return done(tracks, arr, x); }
  if (st.premium) { const { tracks, arr } = compose({ id: st.id, secs, root, scale, energy: o.energy, r }); return done(tracks, arr); }

  const deg = (d: number, oct: number) => root + steps[((d % 7) + 7) % 7] + 12 * (Math.floor(d / 7) + oct);
  const prog = pick(st.progs);
  /** Akkord mit möglichst kleiner Bewegung zum vorherigen (Stimmführung). */
  let prev: number[] | null = null;
  const voice = (d: number, n: number, center: number) => {
    const pcs = [0, 2, 4, 6, 8].slice(0, n).filter((_, i) => !(n === 5 && i === 0)).map((x) => deg(d + x, 0) % 12);
    let best: number[] = [], bs = Infinity;
    for (let low = center - 9; low <= center + 3; low++) {
      if (!pcs.includes(((low % 12) + 12) % 12)) continue;
      const v = pcs.map((pc) => low + ((((pc - low) % 12) + 12) % 12)).sort((a, b) => a - b), mid = v.reduce((a, b) => a + b, 0) / v.length;
      const s = Math.abs(mid - center) * 0.5 + (prev ? v.reduce((a, x) => a + Math.min(...prev!.map((y) => Math.abs(x - y))), 0) : 0);
      if (s < bs) { bs = s; best = v; }
    }
    return (prev = best);
  };
  const chords = prog.map((d) => voice(d, st.ext, 62));
  prev = null;
  const wide = prog.map((d) => voice(d, 3, 67));
  const bassNote = (d: number) => { let p = deg(d, 2); while (p > 43) p -= 12; while (p < 31) p += 12; return p + (st.bassOct ?? 0) * 12; };
  const hv = (v: number) => clamp(v * (0.94 + r() * 0.12), 0.05, 1), V: Record<string, number> = { X: 0.98, x: 0.76, o: 0.42, r: 0.62 };
  const hits = (pat: string, bars: number, f: (s: number, v: number, bar: number, ch: string) => void) => { for (let b = 0; b < bars; b++) for (let i = 0; i < 16; i++) { const c = pat[i % pat.length]; if (c && c !== '.') f(b * 4 + i / 4, hv(V[c]), b, c); } };

  const drumClip = (m: Record<number, string>, bars: number) => {
    const n: Note[] = [];
    for (const [p, pat] of Object.entries(m)) hits(pat, bars, (s, v, _b, c) => { if (c === 'r') for (let k = 0; k < 3; k++) n.push({ p: +p, s: s + k / 12, l: 0.08, v: v * (0.7 + k * 0.12) }); else n.push({ p: +p, s, l: 0.25, v }); });
    return n;
  };
  const bassPat = pick(st.bassPat), chordPat = pick(st.chordPat), quietPat = st.id === 'techno' ? chordPat : 'x...............';
  const bassClip = (pat: string, busy: boolean) => {
    const n: Note[] = [];
    hits(pat, 4, (s, v, b) => {
      const i = Math.round((s % 4) * 4), next = [...pat].findIndex((c, k) => k > i && c !== '.'), gap = ((next < 0 ? 16 : next) - i) / 4;
      const jump = busy && i % 8 >= 5 && r() < 0.3;
      n.push({ p: bassNote(prog[b]) + (jump ? 12 : 0), s, l: Math.min(gap, st.id === 'cinematic' || st.id === 'luxury' || st.id === 'hiphop' ? gap : 0.42), v });
    });
    return n;
  };
  const chordClip = (pat: string, set: number[][], hold: boolean, soft = 1) => {
    const n: Note[] = [];
    hits(pat, 4, (s, v, b) => {
      const i = Math.round((s % 4) * 4), next = [...pat].findIndex((c, k) => k > i && c !== '.'), gap = ((next < 0 ? 16 : next) - i) / 4;
      if (st.id === 'luxury' && pat !== 'x...............') { const c = set[b], k = [...pat.slice(0, i)].filter((x) => x !== '.').length; n.push({ p: c[k % c.length] + (k >= c.length ? 12 : 0), s, l: 4 - (s % 4), v: v * soft }); return; }
      for (const p of set[b]) n.push({ p, s, l: hold ? gap : Math.min(gap, 0.4), v: v * soft });
    });
    return n;
  };

  // Melodie: ein Takt-Motiv, das über die Akkorde wandert (A A' A B)
  const motifs = st.motif ?? ['x..x..x.x.......', 'x.x..x..x..x....', 'x...x.x...x.x...', '..x.x..x..x.x...', 'x.....x.x.x.....'];
  const mA = pick(motifs), mB = pick(motifs), shape = Array.from({ length: 16 }, () => Math.floor(r() * 5) - 1);
  const melody = (oct: number, len: number) => {
    const n: Note[] = [];
    for (let b = 0; b < 4; b++) {
      const pat = b === 3 ? mB : mA;
      let k = 0;
      for (let i = 0; i < 16; i++) {
        if (pat[i] === '.') continue;
        const strong = i % 4 === 0, d = prog[b], step = strong ? [0, 2, 4, 7][(shape[k % 16] + 1) % 4] : shape[k % 16] + (b === 1 ? 1 : 0) + 2;
        let p = deg(d + step, oct);
        while (p > oct * 12 + 26) p -= 12;
        n.push({ p, s: b * 4 + i / 4, l: len, v: hv(strong ? 0.85 : 0.68) }); k++;
      }
    }
    return n;
  };
  const arp = (oct: number) => { const n: Note[] = [], order = pick([[0, 1, 2, 1], [0, 2, 1, 2], [2, 1, 0, 1]]); for (let b = 0; b < 4; b++) for (let i = 0; i < 16; i += 1) { if (i % 4 === 3 && r() < 0.6) continue; const c = wide[b], up = i >= 8 && i % 4 === 2 ? 12 : 0; n.push({ p: c[order[i % 4] % c.length] + oct * 12 + up, s: b * 4 + i / 4, l: 0.22, v: hv(i % 4 === 0 ? 0.82 : 0.55) }); } return n; };
  const acid = () => { const n: Note[] = [], pat = pick(st.motif!); hits(pat, 2, (s, v) => { const i = Math.round(s * 4); n.push({ p: bassNote(0) + 12 + [0, 0, 12, 0, 3, 0, 7, 12, 0, 10, 0, 3][(i * 5 + shape[i % 16] + 1) % 12], s, l: r() < 0.25 ? 0.3 : 0.18, v: r() < 0.3 ? 0.98 : v * 0.8 }); }); return n; };

  const tracks = {} as Record<Role, Track>, arr: Placement[] = [];
  const presets: Record<Role, string> = { drums: st.kit, perc: st.kit, bass: st.bass, chords: st.chords, pad: st.pad, lead: st.lead, fx: 'fx-riser' };
  (Object.keys(ROLE_NAME) as Role[]).forEach((k, i) => {
    tracks[k] = newTrack(k === 'drums' || k === 'perc' ? 'drums' : 'synth', { name: ROLE_NAME[k], color: i, preset: presets[k], ...structuredClone(st.mix[k] ?? {}), vol: LEVEL[k] + (TRIM[st.id]?.[k] ?? 0), ...(k === 'fx' ? { rev: 0.4 } : {}) });
  });
  const mkClip = (role: Role, sec: Sec, notes: Note[], len: number, loop = true, name = ''): Clip => ({ id: uid(), name: name || `${ROLE_NAME[role]} ${SEC_NAME[sec]}`, color: tracks[role].color, len, loop, notes });
  const memo = new Map<string, Clip>();
  const put = (role: Role, sec: Sec, start: number, len: number, clip: Clip, extra: Partial<Placement> = {}, slot = true) => {
    if (len <= 0.01) return;
    arr.push({ id: uid(), track: tracks[role].id, start, len, clip: { ...structuredClone(clip), id: uid() }, ...extra });
    const i = sceneOf.indexOf(sec);
    if (slot && !tracks[role].slots[i]) tracks[role].slots[i] = structuredClone(clip);
  };
  const once = (key: string, f: () => Clip) => { let c = memo.get(key); if (!c) memo.set(key, (c = f())); return c; };
  const E = o.energy, cine = st.id === 'cinematic';

  secs.forEach(({ sec, start, len }, i) => {
    const next = secs[i + 1]?.sec, prevSec = secs[i - 1]?.sec, end = start + len;
    if (sec === 'logo') {
      // Schlussakkord, Impact und ein kurzes Klang-Logo aus Akkordtönen
      const ring = Math.max(1, len - 0.05), home = scale === 'major' || prog.includes(0) ? 0 : prog[0], tonic = voice(home, st.ext === 3 ? 3 : 4, 62), g = Math.min(0.5, len / 8);
      put('drums', sec, start, len, mkClip('drums', sec, [{ p: 36, s: 0, l: 0.25, v: 1 }, { p: 60, s: 0, l: 1, v: 0.9 }, { p: 49, s: 0, l: 1, v: 0.7 }], Math.ceil(len), false));
      put('bass', sec, start, len, mkClip('bass', sec, [{ p: bassNote(home), s: 0, l: Math.min(ring, 3), v: 0.9 }], Math.ceil(len), false), { ramp: [0, -10] });
      put('chords', sec, start, len, mkClip('chords', sec, tonic.map((p) => ({ p, s: 0, l: ring, v: 0.85 })), Math.ceil(len), false), { ramp: [0, -8] });
      put('pad', sec, start, len, mkClip('pad', sec, wide[0].map((_, k) => ({ p: deg(home + k * 2, 5) - (deg(home + k * 2, 5) > 74 ? 12 : 0), s: 0, l: ring, v: 0.7 })), Math.ceil(len), false), { ramp: [0, -6] });
      const seq = pick([[4, 7, 9], [0, 4, 7], [7, 4, 9], [2, 4, 7, 9]]), bell = seq.map((d, k) => ({ p: deg(home + d, 5), s: g + k * g, l: k === seq.length - 1 ? Math.max(0.5, len - g * (k + 1) - 0.1) : g, v: 0.7 + k * 0.08 })).filter((n) => n.s < len - 0.2);
      put('lead', sec, start, len, mkClip('lead', sec, st.id === 'techno' ? bell.map((n) => ({ ...n, p: n.p - 12 })) : bell, Math.ceil(len), false, 'Klang-Logo'));
      return;
    }
    const fill = next === 'peak' || (next === 'logo' && len >= 8) ? 4 : 0, base = st.drums[sec as 'intro' | 'build' | 'peak' | 'break'], ramped = sec === 'intro' || sec === 'build';
    if (Object.keys(base).length) {
      const dc = once(`d${sec}`, () => mkClip('drums', sec, drumClip(base, 2), 8));
      put('drums', sec, start, len - fill, dc);
      if (fill) {
        const n = drumClip(base, 1).filter((x) => x.s < (next === 'peak' ? 3 : 4) || x.p !== 36);
        const sn = cine ? 45 : 38;
        if (next === 'peak') for (let k = 0; k < (E > 0.35 ? 12 : 8); k++) { const s = E > 0.35 ? 1 + k / 4 : 2 + k / 4; if (s < 4) n.push({ p: sn, s, l: 0.2, v: 0.35 + (s / 4) * 0.5 }); }
        else { n.push({ p: sn, s: 3.25, l: 0.2, v: 0.6 }, { p: sn, s: 3.5, l: 0.2, v: 0.75 }, { p: sn, s: 3.75, l: 0.2, v: 0.9 }); }
        put('drums', sec, end - fill, fill, mkClip('drums', sec, n, 4, false, 'Drum-Fill'), {}, false);
      }
      if (sec === 'peak') { const hit = arr[arr.length - (fill ? 2 : 1)]; if (hit) { hit.clip.notes!.push({ p: 49, s: 0, l: 1, v: 0.7 }); if (hit.len > 8) { hit.clip.notes = [...hit.clip.notes!, ...drumClip(base, 2).map((x) => ({ ...x, s: x.s + 8 }))]; hit.clip.len = 16; } if (prevSec === 'build' || cine) hit.clip.notes!.push({ p: 60, s: 0, l: 1, v: 0.6 }); } }
    }
    if (sec === 'peak' || (sec === 'build' && E > 0.55)) put('perc', sec, start, len, once('perc', () => mkClip('perc', sec, drumClip(st.perc, 2), 8, true, 'Percussion')), sec === 'build' ? { ramp: [-12, -2] } : {});
    if (sec === 'peak') put('bass', sec, start, len, once('bp', () => mkClip('bass', sec, bassClip(bassPat, true), 16)));
    else if (sec === 'build') put('bass', sec, start, len - (fill ? 1 : 0), once('bb', () => mkClip('bass', sec, bassClip(bassPat, false), 16)), { sweep: [0.35, 0.8] });
    if (sec === 'intro' || sec === 'break') put('chords', sec, start, len, once('ci', () => mkClip('chords', sec, st.id === 'luxury' ? chordClip(chordPat, chords, true, 0.7) : cine ? chordClip('x...............', chords, true, 0.6) : chordClip(quietPat, chords, st.id !== 'techno', 0.75), 16)), { sweep: sec === 'intro' ? [0.38, 0.72] : [0.75, 0.5] });
    else if (cine) put('chords', sec, start, len, once(`c${sec}`, () => mkClip('chords', sec, (() => { const n: Note[] = []; hits(sec === 'peak' ? chordPat : 'x.x.x.x.x.x.x.x.', 4, (s, v, b) => { const c = chords[b]; n.push({ p: c[Math.round(s * 4) % 4 === 0 ? 0 : 1], s, l: 0.2, v }); if (sec === 'peak') n.push({ p: c[2 % c.length] + 12, s, l: 0.2, v: v * 0.8 }); }); return n; })(), 16)), ramped ? { ramp: [-9, 0], sweep: [0.5, 0.95] } : {});
    else put('chords', sec, start, len, once(`c${sec}`, () => mkClip('chords', sec, chordClip(chordPat, chords, st.id === 'hiphop'), 16)), ramped ? { sweep: [0.45, 0.92] } : {});
    const padOn = sec === 'intro' || sec === 'break' || sec === 'peak' || cine || st.id === 'luxury' || st.id === 'techno';
    if (padOn) put('pad', sec, start, len, once(`p${sec === 'peak' ? 1 : 0}`, () => mkClip('pad', sec, chordClip('x...............', sec === 'peak' ? wide : chords, true, sec === 'peak' ? 0.85 : 0.7), 16)), sec === 'intro' ? { ramp: [-10, 0], sweep: [0.4, 0.75] } : sec === 'build' ? { sweep: [0.5, 0.85] } : {});
    const leadOn = sec === 'peak' || (sec === 'intro' && (st.arp || cine || st.id === 'luxury' || st.id === 'hiphop')) || (sec === 'build' && (st.arp || st.id === 'techno' || E > 0.5)) || sec === 'break';
    if (leadOn && !(cine && sec === 'peak')) put('lead', sec, start, len, once(`l${st.id === 'techno' ? '' : sec === 'peak' ? 1 : 0}`, () => st.id === 'techno' ? mkClip('lead', sec, acid(), 8) : st.arp ? mkClip('lead', sec, arp(sec === 'peak' ? 1 : 0), 16) : mkClip('lead', sec, melody(sec === 'peak' ? 5 : cine ? 4 : 5, st.id === 'luxury' || cine ? 1 : st.id === 'energy' ? 0.45 : 0.25), 16)), ramped ? { ramp: [-9, -2], sweep: [0.4, 0.85] } : {});
    if (cine && sec === 'peak') { tracks.lead.slots[2] ??= mkClip('lead', sec, melody(5, 1), 16); put('lead', sec, start, len, tracks.lead.slots[2]!); }
    if (fill && next === 'peak' || (sec === 'peak' && next === 'logo' && len >= 8)) { const rl = Math.min(8, len); put('fx', sec, end - rl, rl, mkClip('fx', sec, [{ p: 57 + (root % 12) - 9, s: 0, l: rl - 0.05, v: 0.8 }], rl, false, 'Riser')); }
  });

  // Trailer-Schläge: großer Akkord zum Beginn von Aufbau und Höhepunkt
  if (st.braam) {
    const b = newTrack('synth', { name: 'Braam', color: 7, preset: 'lead-braam', vol: -10 + (TRIM[st.id]?.fx ?? 0), rev: 0.45 });
    secs.forEach(({ sec, start, len }) => { if (sec === 'build' || sec === 'peak' || sec === 'logo') { const c: Clip = { id: uid(), name: 'Braam', color: 7, len: Math.min(8, Math.ceil(len)), loop: false, notes: [{ p: bassNote(0), s: 0, l: Math.min(3.5, len), v: sec === 'build' ? 0.6 : 0.95 }, { p: bassNote(0) + 12, s: 0, l: Math.min(3.5, len), v: 0.6 }] }; arr.push({ id: uid(), track: b.id, start, len: Math.min(8, len), clip: c }); b.slots[sceneOf.indexOf(sec)] ??= structuredClone(c); } });
    (tracks as Record<string, Track>).braam = b;
  }
  return done(Object.values(tracks).filter((t) => arr.some((a) => a.track === t.id)), arr);
}

/** Übernimmt den Spot ins Projekt. Sprache, Effekte und Video bleiben erhalten. */
export function applySpot(p: Project, s: Spot): Project {
  const keep = p.tracks.filter((t) => t.kind === 'audio' && (p.arr.some((a) => a.track === t.id) || t.slots.some(Boolean)));
  const ratio = s.bpm / p.bpm; // Audio-Clips bleiben an derselben Bildstelle
  const kept = p.arr.filter((a) => keep.some((t) => t.id === a.track)).map((a) => (a.clip.audio?.mode === 'off' ? { ...a, start: a.start * ratio, len: a.len * ratio, ...(a.shift ? { shift: a.shift * ratio } : {}), clip: { ...a.clip, len: a.clip.len * ratio } } : { ...a, start: Math.round(a.start * ratio) }));
  const marks: Marker[] = p.markers.filter((m) => m.kind !== 'cue');
  const { sections, hits: _h, cuts: _c, space, ...rest } = s;
  marks.push(...sections.map((x): Marker => ({ id: uid(), time: (x.start * 60) / s.bpm, label: x.name, kind: 'cue' })));
  return { ...p, ...rest, master: { ...p.master, space: space ?? 'saal', tone: STYLES.find((x) => x.id === s.style)?.tone ?? 0 }, tracks: [...s.tracks, ...keep], arr: [...s.arr, ...kept], markers: marks.sort((a, b) => a.time - b.time), loop: { on: false, start: 0, end: 16 } };
}
