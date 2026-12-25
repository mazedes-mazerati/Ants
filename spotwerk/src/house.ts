/** Komponist für House. Der Groove entsteht aus Schichten: gerade Kick, geschichteter Clap, geschobene Hi-Hats, Percussion,
 *  Bass in den Lücken. Kurze Muster tragen Varianten in sich (Chance, jede x-te Runde), damit auch sechs Minuten leben. */
import { type Clip, type Fx, type GrooveId, type Move, type MoveId, type Note, type Placement, SCALES, type ScaleId, type Track, clamp, flatFx, newTrack, uid } from './model';
import { SOUNDS } from './audio/catalog';
import type { Sec } from './premium';

export type HouseId = 'house' | 'deephouse' | 'techhouse' | 'afrohouse';
interface Job { id: HouseId; secs: { sec: Sec; start: number; len: number }[]; root: number; scale: ScaleId; energy: number; r: () => number }
export interface Composed { tracks: Track[]; arr: Placement[]; moves: Move[]; swing: number; groove: GrooveId }

type Layer = [pad: number, pattern: string, extra?: Partial<Note>];
/** Bass: [Sechzehntel, Stufe über dem Akkordgrundton, Länge in Sechzehnteln, Stärke, Gleiten]. */
type Riff = [number, number, number, number?, number?][];
interface Recipe {
  kit: string; swing: number; groove: GrooveId; progs: number[][]; hold: number; // hold: Takte je Akkord
  kick: Layer[]; clap: Layer[]; hats: Layer[]; more: Layer[]; perc: Layer[][]; // more: kommt in der zweiten Hälfte dazu
  bass: { preset: string; riffs: Riff[]; oct?: number };
  chords: { preset: string; pats: string[]; notes: number; center: number; len: number; macros?: Record<string, number> };
  body: { preset: string; pats: string[]; len: number; macros?: Record<string, number>; single?: boolean };
  pad: string; hook: { preset: string; center: number; rhythms: string[]; len: number }; vinyl?: boolean;
  mix: Record<Part, Partial<Track>>;
}
type Part = 'kick' | 'clap' | 'hats' | 'perc' | 'bass' | 'chords' | 'body' | 'pad' | 'hook' | 'fx' | 'air';
const NAME: Record<Part, string> = { kick: 'Kick', clap: 'Clap & Snare', hats: 'Hi-Hats', perc: 'Percussion', bass: 'Bass', chords: 'Akkorde', body: 'Akkorde, Körper', pad: 'Fläche', hook: 'Hook', fx: 'Übergänge', air: 'Knistern' };
const SECTION: Record<Sec, string> = { intro: 'Intro', groove: 'Groove', build: 'Aufbau', peak: 'Höhepunkt', break: 'Atempause', outro: 'Outro', logo: 'Logo' };
const fx = (o: Partial<Fx>): Fx => ({ ...flatFx(), ...o });
const V: Record<string, number> = { X: 1, x: 0.8, o: 0.55, '-': 0.3 };
const F4 = 'X...X...X...X...', BACK = '....X.......X...', OFF = '..X...X...X...X.';

const RECIPES: Record<HouseId, Recipe> = {
  // Klassisch: Klavier-Akkorde, Orgel, Bass auf den Off-Beats
  house: {
    kit: 'kit-club', swing: 0.34, groove: 'jack', hold: 1, progs: [[0, 0, 5, 6], [0, 2, 5, 6], [5, 6, 0, 0], [0, 3, 5, 4], [0, 6, 5, 6]],
    kick: [[36, F4 + F4], [36, '................' + '..............o.', { every: [4, 4] }]],
    clap: [[39, BACK + BACK], [38, '....x.......x...' + '....x.......x...'], [38, '.......-..-.....' + '.......-.-....-.', { prob: 0.7 }], [38, '................' + '..............ox', { every: [2, 2] }]],
    hats: [[46, OFF + OFF], [42, 'o-.xo-.xo-.xo-.x' + 'o-.xo-.xo-.xo-.x'], [42, '................' + '...............o', { rep: 2, every: [2, 2] }]],
    more: [[70, 'o-x-o-x-o-x-o-x-' + 'o-x-o-x-o-x-oox-'], [51, OFF.toLowerCase() + OFF.toLowerCase()]],
    perc: [[[37, '...o..x....o..x.' + '...o..x..o....x.'], [56, '......x...o.....' + '......x.....o..o', { prob: 0.85 }], [45, '................' + '..........x..o..', { every: [2, 2] }]], [[56, 'x..x..x...x.x...' + 'x..x..x...x.x...'], [37, '..o....o..o....o' + '..o....o..o..o..', { prob: 0.8 }], [45, '................' + '...........x.xo.', { every: [2, 2], tune: 2 }]]],
    bass: { preset: 'bass-fett', riffs: [
      [[2, 0, 1.6], [5, 0, 0.8, 0.6], [6, 0, 1.6], [10, 0, 1.6], [13, 6, 0.8, 0.7], [14, 7, 1.3], [18, 0, 1.6], [22, 0, 1.6], [24, 4, 0.8, 0.7], [26, 6, 1], [27, 7, 0.8, 0.7], [30, 0, 1.6]],
      [[0, 0, 1.4], [3, 7, 0.8, 0.75], [6, 0, 1.6], [9, 0, 0.8, 0.6], [10, 7, 1.2], [14, 6, 1.4, 0.8], [16, 0, 1.4], [19, 7, 0.8, 0.75], [22, 0, 1.6], [26, 4, 1.2], [28, 6, 0.8, 0.8], [30, 7, 1.4, 0.9]],
      [[2, 0, 1.4], [3, 0, 0.7, 0.55], [6, 7, 1.2, 0.85], [10, 0, 1.4], [11, 0, 0.7, 0.55], [14, 4, 1.2, 0.85, -2], [18, 0, 1.4], [19, 0, 0.7, 0.55], [22, 7, 1.2, 0.85], [26, 0, 1.4], [29, 6, 0.8, 0.75], [30, 7, 1.3]]] },
    chords: { preset: 'real-piano', pats: ['x..x..x...x..x..', 'x..x...x..x...x.', '..x..x....x..x..', 'x.....x..x....x.'], notes: 5, center: 64, len: 0.42, macros: { cut: 0.62, rel: 0.36 } },
    body: { preset: 'real-orgel', pats: ['x..x..x...x..x..', 'x..x...x..x...x.', '..x..x....x..x..', 'x.....x..x....x.'], len: 0.34, macros: { cut: 0.42 } },
    pad: 'cloud-silk', hook: { preset: 'real-orgel', center: 72, rhythms: ['x..x..x.........', '..x..x.x..x.....', 'x.xx..x...x.....', '...x..x..x......'], len: 0.3 },
    mix: { kick: {}, clap: { rev: 0.06 }, hats: { rev: 0.03 }, perc: { rev: 0.1, pan: 0.12 }, bass: { pump: 0.62, fx: fx({ comp: 0.35, drive: 0.12 }) }, chords: { pump: 0.4, rev: 0.16, fx: fx({ low: -5, high: 2, comp: 0.35 }) }, body: { pump: 0.4, rev: 0.12, fx: fx({ low: -4 }) }, pad: { pump: 0.65, rev: 0.3, fx: fx({ low: -6 }) }, hook: { pump: 0.3, rev: 0.18, dly: 0.24 }, fx: { rev: 0.3 }, air: {} } },
  // Deep: E-Piano, runder Bass, viel Luft und Echo
  deephouse: {
    kit: 'kit-deep', swing: 0.42, groove: 'swing', hold: 2, progs: [[0, 3], [0, 4], [0, 5], [3, 0], [0, 6]],
    kick: [[36, F4 + F4], [36, '................' + '...............-', { every: [4, 4] }]],
    clap: [[39, '....x.......x...' + '....x.......x...'], [37, '..........-.....' + '.......-......o.', { prob: 0.6 }], [38, '................' + '...........-..-.', { every: [2, 2] }]],
    hats: [[42, '..x-..xo..x-..xo' + '..x-..xo..x-..x-'], [46, '................' + '..............x.', { every: [2, 2] }], [42, '-...-..-....-...' + '-...-....-..-..-', { prob: 0.6 }]],
    more: [[70, '-o-x-o-x-o-x-o-x' + '-o-x-o-x-o-x-oox'], [46, '..x.......x.....' + '..x.......x.....']],
    perc: [[[37, '...o......o.....' + '...o......o..o..', { prob: 0.85 }], [45, '..........-..o..' + '.......o......-.', { every: [1, 2] }], [45, '.....o....x.....' + '..........o..x..', { every: [2, 2], tune: 3 }]], [[56, '......o.....o...' + '......o....o..o.', { prob: 0.8 }], [45, '...o......x.....' + '...o..o.....x...', { tune: -2 }], [37, '................' + '.............o.o', { every: [2, 2] }]]],
    bass: { preset: 'bass-rund', riffs: [
      [[0, 0, 2.6], [3, 0, 0.9, 0.6], [6, 7, 1.4, 0.75], [10, 0, 2.4], [14, 4, 1.4, 0.75, -2], [16, 0, 2.6], [22, 0, 1.4, 0.7], [26, 4, 1.6, 0.8], [29, 6, 0.9, 0.7], [30, 7, 1.4, 0.8, -2]],
      [[0, 0, 3.4], [6, 0, 1, 0.65], [8, 4, 1.6, 0.8], [11, 6, 0.9, 0.7], [12, 7, 2.4, 0.8], [16, 0, 3.4], [22, 6, 1.2, 0.7], [24, 4, 1.8, 0.8], [27, 2, 0.9, 0.7], [28, 0, 2.4, 0.85, 3]],
      [[2, 0, 2.4], [5, 0, 0.8, 0.55], [7, 7, 0.9, 0.7], [10, 0, 2.6], [15, 6, 0.9, 0.65], [18, 0, 2.4], [22, 4, 1.4, 0.8, -2], [26, 0, 1.4], [28, 2, 0.9, 0.7], [30, 4, 1.4, 0.8]]] },
    chords: { preset: 'real-epiano', pats: ['x......x..x.....', '..x....x........', 'x..x......x.....', '...x..x.....x...'], notes: 4, center: 62, len: 0.8, macros: { cut: 0.5, rel: 0.52 } },
    body: { preset: 'real-stab', pats: ['..............x.', '......x.........', '...x............', '..........x.....'], len: 0.35, macros: { cut: 0.4 }, single: true },
    pad: 'cloud-haze', hook: { preset: 'real-vibes', center: 74, rhythms: ['..x..x....x.....', '....x..x..x.....', 'x..x......x.....', '......x..x..x...'], len: 0.7 }, vinyl: true,
    mix: { kick: {}, clap: { rev: 0.14 }, hats: { rev: 0.05, fx: fx({ high: -1 }) }, perc: { rev: 0.18, dly: 0.1, pan: -0.12 }, bass: { pump: 0.5, fx: fx({ comp: 0.3 }) }, chords: { pump: 0.32, rev: 0.24, dly: 0.2, fx: fx({ low: -4 }) }, body: { pump: 0.3, rev: 0.25, dly: 0.55, fx: fx({ low: -6 }) }, pad: { pump: 0.55, rev: 0.35, fx: fx({ low: -5, high: -2 }) }, hook: { rev: 0.35, dly: 0.4, pump: 0.2 }, fx: { rev: 0.4 }, air: {} } },
  // Tech: trocken, wenige Töne, der Bass ist der Star
  techhouse: {
    kit: 'kit-tech', swing: 0.2, groove: 'push', hold: 4, progs: [[0], [0], [0, 1], [0, 6]],
    kick: [[36, F4 + F4], [36, '................' + '..........o..o..', { every: [4, 4] }], [36, '...............-' + '................', { prob: 0.3 }]],
    clap: [[39, BACK + BACK], [38, '....o.......o...' + '....o.......o...'], [38, '................' + '.............-xo', { every: [4, 4] }]],
    hats: [[46, OFF + OFF], [42, '...x..-x...x..-x' + '...x..-x...x.x-x'], [42, '-.o.-.o.-.o.-.o.' + '-.o.-.o.-.o.-.o.', { prob: 0.75 }]],
    more: [[70, 'o-X-o-X-o-X-o-X-' + 'o-X-o-X-o-X-o-Xo'], [51, 'o.x.o.x.o.x.o.x.' + 'o.x.o.x.o.x.o.x.']],
    perc: [[[56, '..x..x.....x..x.' + '..x..x..x..x....'], [37, 'o......o..o.....' + 'o......o..o..o..', { prob: 0.8 }], [45, '................' + '..........x.xo..', { every: [2, 2], tune: -3 }]], [[37, '...x..x...x..x..' + '...x..x...x..x.x'], [56, '.......o......o.' + '.......o....o.o.', { prob: 0.75, tune: 5 }], [45, '.........x......' + '.............x..', { tune: -2 }]]],
    bass: { preset: 'bass-tech', riffs: [
      [[2, 0, 0.9], [3, 0, 0.7, 0.6], [6, 0, 0.9], [7, 2, 0.7, 0.75], [10, 0, 0.9], [11, 0, 0.7, 0.6], [14, 0, 0.9], [15, 6, 0.7, 0.75], [18, 0, 0.9], [19, 0, 0.7, 0.6], [22, 0, 0.9], [23, 2, 0.7, 0.75], [26, 0, 0.9], [28, 2, 0.8, 0.8], [30, 0, 0.9, 0.9, -3]],
      [[0, 0, 0.8], [3, 0, 0.8, 0.8], [6, 0, 1.6, 0.9], [11, 0, 0.8, 0.7], [14, 2, 1.4, 0.9, -2], [16, 0, 0.8], [19, 0, 0.8, 0.8], [22, 0, 1.6, 0.9], [27, 6, 0.8, 0.8], [30, 7, 1.2, 0.8]],
      [[2, 0, 1.4], [5, 0, 0.7, 0.6], [7, 0, 0.8, 0.8], [10, 0, 1.4], [13, 0, 0.7, 0.6], [14, 2, 0.8, 0.85], [15, 0, 0.7, 0.7], [18, 0, 1.4], [21, 0, 0.7, 0.6], [23, 0, 0.8, 0.8], [26, 0, 1.4], [29, 2, 0.8, 0.8], [31, 1, 0.7, 0.8]]] },
    chords: { preset: 'real-stab', pats: ['...x............', '......x..x......', '..........x.....', '...x..x.........'], notes: 1, center: 53, len: 0.3, macros: { cut: 0.46, rel: 0.4 } },
    body: { preset: 'keys-stab', pats: ['...x............', '......x..x......', '..........x.....', '...x..x.........'], len: 0.2, macros: { cut: 0.52 }, single: true },
    pad: 'pad-warm', hook: { preset: 'lead-pluck', center: 70, rhythms: ['x..x..x..x..x...', '..xx....x.x.....', 'x.x...x..x......', '....x.xx........'], len: 0.16 },
    mix: { kick: {}, clap: { rev: 0.05 }, hats: { rev: 0.05 }, perc: { rev: 0.08, dly: 0.08, pan: -0.1 }, bass: { pump: 0.72, fx: fx({ comp: 0.45, drive: 0.22 }) }, chords: { pump: 0.35, rev: 0.16, dly: 0.45, fx: fx({ low: -8 }) }, body: { pump: 0.35, rev: 0.12, dly: 0.3, fx: fx({ low: -8 }) }, pad: { pump: 0.7, rev: 0.35, fx: fx({ low: -8, filter: -0.18 }) }, hook: { pump: 0.3, rev: 0.14, dly: 0.35, fx: fx({ low: -6, drive: 0.15 }) }, fx: { rev: 0.35 }, air: {} } },
  // Afro: Trommeln erzählen, Kalimba singt, alles warm
  afrohouse: {
    kit: 'kit-afro', swing: 0.4, groove: 'hand', hold: 2, progs: [[0, 5], [0, 6], [0, 3], [5, 6], [0, 5, 6, 0]],
    kick: [[36, F4 + F4], [36, '................' + '...........-....', { every: [2, 2] }]],
    clap: [[39, '............o...' + '....o.......o...', { prob: 0.9 }], [37, 'x..x..x...x.x...' + 'x..x..x...x.x...'], [38, '................' + '..............ox', { every: [4, 4] }]],
    hats: [[70, 'X-o-X-ooX-o-X-oo' + 'X-o-X-ooX-o-Xooo'], [42, '..x...x...x...x.' + '..x...x...x...xo'], [46, '..............x.' + '................', { every: [2, 2] }]],
    more: [[42, '-..o-..o-..o-..o' + '-..o-..o-..o-oo-'], [51, OFF.toLowerCase() + OFF.toLowerCase()]],
    perc: [[[45, 'x..o....x.o.....' + 'x..o....x.o..x..'], [45, '......x.......x.' + '......x.........', { tune: 4 }], [56, '..o..x..o..x..oo' + '..o..x..o..x.o..', { prob: 0.9 }], [56, '................' + '............xxxx', { every: [4, 4], tune: 3 }]], [[56, 'o..x..o..x..o.x.' + 'o..x..o..x.xo...'], [45, '..x.......x..x..' + '..x.......x.....', { tune: 2 }], [45, '........X.......' + '........X...x...', { tune: -4 }], [45, '................' + '..........xoxox.', { every: [2, 2], tune: 5 }]]],
    bass: { preset: 'bass-rund', riffs: [
      [[0, 0, 1.6], [3, 0, 0.9, 0.7], [6, 0, 2.4, 0.9], [10, 4, 1.4, 0.8], [13, 6, 1.4, 0.75], [16, 0, 1.6], [19, 0, 0.9, 0.7], [22, 0, 2.4, 0.9], [26, 6, 1.4, 0.8], [28, 7, 1, 0.75], [30, 4, 1.4, 0.75]],
      [[3, 0, 1.4, 0.85], [6, 0, 1.8], [11, 0, 1.4, 0.85], [14, 4, 1.6, 0.85, -2], [19, 0, 1.4, 0.85], [22, 0, 1.8], [25, 6, 0.9, 0.7], [27, 7, 1.4, 0.8], [30, 4, 1.4, 0.8]],
      [[0, 0, 2.6], [6, 4, 1.4, 0.8], [8, 0, 1, 0.75], [11, 0, 2.2, 0.85], [16, 0, 2.6], [22, 7, 1.4, 0.8], [24, 6, 1, 0.75], [27, 4, 1.4, 0.8], [30, 2, 1.2, 0.75]]] },
    chords: { preset: 'real-epiano', pats: ['x.....x.........', '...x......x.....', 'x..x..x.........', '......x...x.....'], notes: 4, center: 60, len: 1.1, macros: { cut: 0.46, rel: 0.56 } },
    body: { preset: 'real-marimba', pats: ['x..x..x..x..x.x.', '..x..x..x..x..x.', 'x..x..x...x.x...', '...x..x..x..x..x'], len: 0.4, macros: { cut: 0.5 } },
    pad: 'cloud-silk', hook: { preset: 'real-kalimba', center: 73, rhythms: ['x..x..x..x..x.x.', '..x..x.x..x..x..', 'x.x..x.x..x.....', 'x..x.x..x..x....'], len: 0.6 },
    mix: { kick: {}, clap: { rev: 0.16 }, hats: { rev: 0.06 }, perc: { rev: 0.14, fx: fx({ comp: 0.3 }) }, bass: { pump: 0.48, fx: fx({ comp: 0.3 }) }, chords: { pump: 0.35, rev: 0.3, dly: 0.15, fx: fx({ low: -5 }) }, body: { pump: 0.2, rev: 0.24, dly: 0.15, fx: fx({ low: -3 }) }, pad: { pump: 0.55, rev: 0.4, fx: fx({ low: -6 }) }, hook: { rev: 0.3, dly: 0.3, pump: 0.15 }, fx: { rev: 0.4 }, air: {} } },
};
/** Grundpegel in dB, je Stil feinjustiert (gemessen mit test/balance.mjs). */
const LEVEL: Record<Part, number> = { kick: -5, clap: -7, hats: -10, perc: -10, bass: -7, chords: -9, body: -14, pad: -14, hook: -11, fx: -12, air: -20 };
const TRIM: Record<HouseId, Partial<Record<Part, number>>> = {
  house: { clap: 4, hats: 3.5, perc: 8.5, bass: 2.5, chords: 4.5, body: 9, pad: 8, hook: 12, fx: 4 },
  deephouse: { clap: 9, hats: 4.5, perc: 10.5, bass: 5, chords: 4, body: 13, pad: 9, hook: 8, air: 15, fx: 3 },
  techhouse: { clap: 4, hats: 2, perc: 7, bass: 5.5, chords: 9, body: 8, pad: 4, hook: -2.5, fx: 4 },
  afrohouse: { clap: 4, perc: 8, bass: 5.5, chords: 2, body: 4, pad: 8, hook: 6, fx: 3 },
};

/** Aufbau eines ganzen Tracks in Blöcken zu acht Takten, mit langem Ein- und Ausstieg zum Mischen. */
export function clubLayout(bars: number): { sec: Sec; start: number; len: number }[] {
  const n = Math.floor(bars / 8 + 1e-6), two = n >= 10;
  const plan: [Sec, number][] = two ? [['intro', 1], ['groove', 1], ['break', 0.5], ['build', 0.5], ['peak', 2], ['groove', 0], ['break', 0.5], ['build', 0.5], ['peak', 2], ['outro', 1]] : [['intro', 1], ['groove', 1], ['break', 0.5], ['build', 0.5], ['peak', 2], ['outro', 1]];
  const order = two ? [1, 5, 9, 0, 6, 8, 4, 2, 5, 9, 0, 1, 8, 6, 4] : [1, 4, 0, 2, 5];
  for (let left = n - (two ? 9 : 6), i = 0; left > 0; left--, i++) plan[order[i % order.length]][1] += 1;
  const out: { sec: Sec; start: number; len: number }[] = []; let at = 0;
  plan.filter(([, k]) => k > 0).forEach(([sec, k], i, all) => { const end = i === all.length - 1 ? bars * 4 : at + k * 32; out.push({ sec, start: at, len: end - at }); at = end; });
  return out;
}

export function composeHouse({ id, secs, root, scale, energy: E, r }: Job): Composed {
  const R = RECIPES[id], steps = SCALES[scale].steps, pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const deg = (d: number, oct = 0) => root + steps[((d % 7) + 7) % 7] + 12 * (Math.floor(d / 7) + oct), hum = (v: number, x = 0.05) => clamp(v + (r() * 2 - 1) * x, 0.05, 1);
  const prog = pick(R.progs), at = (bar: number) => prog[Math.floor(bar / R.hold) % prog.length], CYC = Math.max(4, prog.length * R.hold) * (prog.length === 3 ? 3 : 1);

  /* ---------- Schlagzeug ---------- */
  const beat = (ls: Layer[], soft = 1) => ls.flatMap(([p, pat, x]) => [...pat].flatMap((c, i): Note[] => (V[c] ? [{ p, s: i / 4, l: 0.25, v: hum(V[c] * soft, 0.035), ...x }] : [])));
  const perc = pick(R.perc), riff = pick(R.bass.riffs), chordPat = pick(R.chords.pats), bodyPat = R.body.pats[R.chords.pats.indexOf(chordPat)];

  /* ---------- Bass ---------- */
  const low = (d: number) => { let p = deg(d); while (p >= 43) p -= 12; while (p < 31) p += 12; return p; };
  /** Ganze Stufen über dem Akkordton, aber immer im Bassbereich. `busy` nimmt die leisen Zwischentöne mit. */
  const bassLine = (busy: boolean) => {
    const n: Note[] = [];
    for (let b = 0; b < CYC; b += 2) for (const [s, st, len, v = 0.95, gl] of riff) {
      if (!busy && v < 0.72) continue;
      const d = at(b + (s >= 16 ? 1 : 0)); let p = low(d) + deg(d + st) - deg(d);
      if (p > 50) p -= 12;
      n.push({ p, s: b * 4 + s / 4, l: len / 4, v: hum(v, 0.03), ...(gl ? { gl } : {}), ...(id === 'techhouse' ? { m: { cut: 0.5 + 0.09 * Math.sin(((b * 16 + s) / (CYC * 16)) * Math.PI * 2 - 1.5) + (r() - 0.5) * 0.06 } } : {}) });
    }
    return n;
  };

  /* ---------- Akkorde ---------- */
  let prev: number[] | null = null;
  /** Septnonakkord mit kleinen Wegen vom vorigen; ohne Grundton, den spielt der Bass. */
  const voice = (d: number, count: number, center: number) => {
    const want = count >= 5 ? [0, 2, 4, 6, 8] : [2, 4, 6, 8].slice(0, count), flat = (x: number) => ((deg(d + x) - deg(d)) % 12 + 12) % 12 === 1; // kleine None klingt schief
    const pcs = [...new Set(want.map((x) => ((deg(d + (x === 8 && flat(8) ? 7 : x)) % 12) + 12) % 12))]; let best: number[] = [], bs = Infinity;
    for (let lo = center - 10; lo <= center + 2; lo++) {
      if (!pcs.includes(((lo % 12) + 12) % 12)) continue;
      const v = pcs.map((pc) => lo + ((((pc - lo) % 12) + 12) % 12)).sort((a, b) => a - b), mid = v.reduce((a, b) => a + b, 0) / v.length;
      const rub = v.some((x, i) => i > 0 && x - v[i - 1] === 1) ? 2.5 : 0, s = Math.abs(mid - center) * 0.6 + rub + (prev ? v.reduce((a, x) => a + Math.min(...prev!.map((y) => Math.abs(x - y))), 0) : 0);
      if (s < bs) { bs = s; best = v; }
    }
    return (prev = best);
  };
  const minor = (d: number) => deg(d + 2) - deg(d) === 3 && deg(d + 4) - deg(d) === 7; // darauf passt der fertige Moll-Stab
  const stabOn = (d: number) => { const q = minor(d) ? d : [0, 3, 4, 1].find((x) => minor(x)) ?? 0; let p = deg(q); while (p > 60) p -= 12; while (p < 48) p += 12; return p; };
  const isStab = (preset: string) => preset === 'real-stab';
  const chordLine = (preset: string, pat: string, count: number, center: number, len: number, soft = 1, single = false) => {
    prev = null; const n: Note[] = [], thin = isStab(preset) || single;
    for (let b = 0; b < CYC; b++) {
      const d = at(b), set = isStab(preset) ? [stabOn(d)] : voice(d, thin ? 3 : count, center);
      [...pat].forEach((c, i) => {
        if (!V[c]) return;
        const next = [...pat].findIndex((q, k) => k > i && V[q]), gap = ((next < 0 ? 16 : next) - i) / 4, late = b % 4 === 3 && i > 8, v = V[c] * soft * (i % 4 === 0 ? 1 : 0.9);
        set.forEach((p, k) => n.push({ p, s: b * 4 + i / 4, l: Math.min(len, gap), v: hum(v * (k === set.length - 1 ? 1 : 0.92), 0.04), ...(late && set.length === 1 ? { prob: 0.8 } : {}) }));
        if (late && set.length > 1 && i + 2 < 16 && !V[pat[i + 2]]) set.forEach((p) => n.push({ p, s: b * 4 + (i + 2) / 4, l: Math.min(len, 0.4), v: hum(v * 0.75, 0.04), every: [2, 2] }));
      });
    }
    return n;
  };
  const hold = (soft: number) => { prev = null; const n: Note[] = []; for (let b = 0; b < CYC; b += R.hold) for (const p of voice(at(b), 3, 67)) n.push({ p, s: b * 4, l: R.hold * 4 - 0.02, v: soft }); return n; };

  /* ---------- Hook: zwei Takte Frage, zwei Takte Antwort, fast nur fünf Töne ---------- */
  const tones = [0, 2, 3, 4, 6], near = (c: number) => { let q = 0; while (deg(q) < c) q++; return q; };
  const hookLine = () => {
    const a = pick(R.hook.rhythms), b = pick(R.hook.rhythms), n: Note[] = [], turn = Array.from({ length: 12 }, () => pick([-1, -1, 0, 1, 1, 2])), mid = near(R.hook.center); let q = mid;
    for (let bar = 0; bar < CYC; bar++) {
      const pat = bar % 4 === 3 ? b : a, d = at(bar); let k = 0;
      if (bar % 4 === 1 && id !== 'afrohouse') continue; // Luft holen
      if (bar % 4 === 0) q = mid;
      [...pat].forEach((c, i) => {
        if (!V[c]) return;
        q = clamp(q + turn[(k + (bar % 4 === 3 ? 5 : 0)) % 12], mid - 4, mid + 5);
        const chord = [0, 2, 4, 6].map((x) => ((d + x) % 7 + 7) % 7), ok = (x: number) => { const m = ((x % 7) + 7) % 7; return i % 8 === 0 ? chord.includes(m) : tones.includes(m); };
        let t = q; for (const o of [0, 1, -1, 2, -2]) if (ok(q + o)) { t = q + o; break; }
        n.push({ p: deg(t), s: bar * 4 + i / 4, l: R.hook.len, v: hum(i % 4 === 0 ? 0.84 : 0.66, 0.06), ...(k > 2 ? { prob: 0.85 } : {}) }); k++;
      });
    }
    return n;
  };

  /* ---------- Spuren ---------- */
  const T = {} as Record<Part, Track>, presets: Record<Part, string> = { kick: R.kit, clap: R.kit, hats: R.kit, perc: R.kit, bass: R.bass.preset, chords: R.chords.preset, body: R.body.preset, pad: R.pad, hook: R.hook.preset, fx: 'fx-riser', air: 'fx-vinyl' };
  (Object.keys(NAME) as Part[]).forEach((k, i) => {
    const mac = k === 'chords' ? R.chords.macros : k === 'body' ? R.body.macros : undefined;
    T[k] = newTrack(['kick', 'clap', 'hats', 'perc'].includes(k) ? 'drums' : 'synth', { name: NAME[k], color: i % 10, preset: presets[k], ...structuredClone(R.mix[k]), ...(mac ? { macros: { ...mac } } : {}), vol: LEVEL[k] + (TRIM[id][k] ?? 0) });
  });
  const swell = newTrack('synth', { name: 'Becken-Sog', color: 9, preset: 'fx-swell', vol: LEVEL.fx - 1 + (TRIM[id].fx ?? 0), rev: 0.2 }), fall = newTrack('synth', { name: 'Abfall', color: 9, preset: 'fx-fall', vol: LEVEL.fx - 3 + (TRIM[id].fx ?? 0), rev: 0.4 });
  const arr: Placement[] = [], moves: Move[] = [], all: Track[] = [...Object.values(T), swell, fall], ORDER: Sec[] = ['intro', 'groove', 'build', 'peak', 'break', 'outro', 'logo'];
  const clip = (t: Track, sec: Sec, notes: Note[], len: number, loop = true, name = ''): Clip => ({ id: uid(), name: name || `${t.name} ${SECTION[sec]}`, color: t.color, len, loop, notes });
  const put = (t: Track, sec: Sec, start: number, len: number, c: Clip, x: Partial<Placement> = {}, slot = true) => {
    if (len < 0.05) return;
    arr.push({ id: uid(), track: t.id, start, len, clip: { ...structuredClone(c), id: uid() }, ...x });
    const i = ORDER.indexOf(sec); if (slot && !t.slots[i]) t.slots[i] = structuredClone(c);
  };
  const move = (kind: MoveId, start: number, len: number, over?: number) => moves.push({ id: uid(), kind, start, len, ...(over !== undefined ? { over } : {}) });

  /* ---------- Bausteine, einmal erfunden und dann wiederverwendet ---------- */
  const N = {
    kick: beat(R.kick), clap: beat(R.clap), clapLite: beat(R.clap.slice(0, 1)), hats: beat(R.hats), hatsLite: beat(R.hats.slice(id === 'afrohouse' ? 0 : 1, id === 'afrohouse' ? 1 : 2)), hatsFull: beat([...R.hats, ...R.more]), hatsMid: beat([...R.hats, R.more[0]]), perc: beat(perc), percLite: beat(perc.slice(0, 1), 0.85),
    bass: bassLine(true), bassLite: bassLine(false), chords: chordLine(R.chords.preset, chordPat, R.chords.notes, R.chords.center, R.chords.len), sparse: chordLine(R.chords.preset, isStab(R.chords.preset) ? chordPat : 'x...............', R.chords.notes, R.chords.center, isStab(R.chords.preset) ? R.chords.len : R.hold * 4 - 0.1, 0.72),
    body: chordLine(R.body.preset, bodyPat, Math.min(4, R.chords.notes), R.chords.center - (R.body.single ? 0 : id === 'afrohouse' ? 0 : 12) + (id === 'afrohouse' ? 5 : 0), R.body.len, 0.9, R.body.single), pad: hold(0.72), hook: hookLine(),
  };
  const twoBar = (part: Part, sec: Sec, notes: Note[]) => clip(T[part], sec, notes, 8), cyc = (part: Part, sec: Sec, notes: Note[]) => clip(T[part], sec, notes, CYC * 4);
  /** Snare-Wirbel, der sich verdichtet: Viertel, Achtel, Sechzehntel, zum Schluss Zweiunddreißigstel. */
  const roll = (beats: number): Note[] => {
    const n: Note[] = [];
    for (let s = 0; s < beats - 1e-6;) { const x = s / beats, step = x < 0.4 ? 1 : x < 0.7 ? 0.5 : 0.25; n.push({ p: x > 0.55 && s % 1 === 0 ? 39 : 38, s, l: step, v: clamp(0.3 + x * 0.6, 0, 0.95), tune: Math.round(x * 5), ...(x >= 0.88 && step === 0.25 ? { rep: 2, slope: 0.3 } : {}) }); s += step; }
    return n;
  };

  secs.forEach(({ sec, start, len }, i) => {
    const next = secs[i + 1]?.sec, before = secs[i - 1]?.sec, end = start + len, bars = Math.round(len / 4), mode: Sec = sec === 'build' && before !== 'break' ? 'groove' : sec, lift = next === 'peak' || next === 'groove';
    const drop = (next === 'peak' ? (len >= 16 ? 4 : 2) : next === 'break' || next === 'logo' ? 1 : 0), short = len < 24;
    if (sec === 'logo') { // letzter Akkord: Kick, Impact, Becken und ein kurzes Klang-Logo
      const L = Math.ceil(len), ring = Math.max(1, len - 0.05), d = at(0) === 0 || prog.includes(0) ? 0 : prog[0], one = (t: Track, n: Note[], x: Partial<Placement> = {}, name = '') => put(t, sec, start, len, clip(t, sec, n, L, false, name), x);
      one(T.kick, [{ p: 36, s: 0, l: 0.25, v: 1 }, { p: 60, s: 0, l: 1, v: 0.8 }, { p: 49, s: 0, l: 1, v: 0.6 }]); one(T.clap, [{ p: 39, s: 0, l: 0.25, v: 0.8 }]); one(T.bass, [{ p: low(d), s: 0, l: Math.min(ring, 3), v: 0.9 }], { ramp: [0, -10] });
      prev = null; const last = voice(d, 5, R.chords.center); one(T.chords, isStab(R.chords.preset) ? [{ p: stabOn(d), s: 0, l: ring, v: 0.9 }] : last.map((p) => ({ p, s: 0, l: ring, v: 0.8 })), { ramp: [0, -8] }); one(T.pad, voice(d, 3, 67).map((p) => ({ p, s: 0, l: ring, v: 0.75 })), { ramp: [0, -8] });
      const g = Math.min(0.5, len / 8), c = near(R.hook.center), seq = pick([[0, 2, 4], [4, 2, 6], [2, 4, 7], [0, 4, 7]]).map((x) => d + x + Math.round((c - d) / 7) * 7);
      one(T.hook, seq.map((q, k) => ({ p: deg(q), s: g * (k + 1), l: k === 2 ? Math.max(0.5, len - g * 4) : g, v: 0.68 + k * 0.08 })).filter((x) => x.s < len - 0.2), {}, 'Klang-Logo'); return;
    }
    /* Kick und Bass zuerst: Sie entscheiden, wie groß ein Abschnitt wirkt */
    const kickOn = mode === 'groove' || mode === 'peak' || mode === 'outro' || (mode === 'intro' && !short);
    if (kickOn) put(T.kick, sec, start, len - drop, twoBar('kick', sec, N.kick)); else if (mode === 'intro') put(T.kick, sec, start, len - (lift ? 1 : 0), twoBar('kick', sec, N.kick), { sweep: [0.22, 0.6], ramp: [-8, -2] });
    if (mode === 'peak' || (sec === 'groove' && i > 1)) { put(fall, sec, start, Math.min(6, len), clip(fall, sec, [{ p: 60, s: 0, l: 5, v: 0.7 }], 6, false, 'Abfall')); }
    if (mode !== 'break') {
      const soft: Partial<Placement> = mode === 'intro' && short ? { sweep: [0.3, 0.85] } : {};
      const half = bars >= 16 ? 32 : bars >= 8 ? 16 : 0; // lange Abschnitte bekommen in der zweiten Hälfte eine Schicht mehr
      const hats = (a: Note[], b: Note[]) => { if (half) { put(T.hats, sec, start, half, twoBar('hats', sec, a), soft); put(T.hats, sec, start + half, len - half, twoBar('hats', sec, b), {}, false); } else put(T.hats, sec, start, len, twoBar('hats', sec, mode === 'peak' ? b : a), soft); };
      if (mode === 'intro') hats(N.hatsLite, N.hats); else if (mode === 'groove') hats(N.hats, N.hatsMid); else if (mode === 'peak') hats(N.hatsMid, N.hatsFull); else if (mode === 'outro') hats(N.hatsMid, N.hatsLite); else put(T.hats, sec, start, len - drop, twoBar('hats', sec, N.hatsLite), { sweep: [0.45, 1] });
      if (mode === 'groove' || mode === 'peak') put(T.clap, sec, start, len - (drop > 1 ? drop : 0), twoBar('clap', sec, N.clap)); else if (mode === 'outro') put(T.clap, sec, start, len > 32 ? len / 2 : len, twoBar('clap', sec, N.clap)); else if (mode === 'intro' && half) put(T.clap, sec, start + half, len - half, twoBar('clap', sec, N.clapLite));
      if (mode === 'peak') put(T.perc, sec, start, len, twoBar('perc', sec, N.perc)); else if (mode === 'outro') put(T.perc, sec, start, len, twoBar('perc', sec, N.perc), { ramp: [0, -9] });
      else if (mode === 'groove') put(T.perc, sec, start + (half && i < 2 ? half : 0), len - (half && i < 2 ? half : 0), twoBar('perc', sec, E > 0.4 || half ? N.perc : N.percLite)); else if (mode === 'intro' && (id === 'afrohouse' || half)) put(T.perc, sec, start + (id === 'afrohouse' ? 0 : half), len - (id === 'afrohouse' ? 0 : half), twoBar('perc', sec, N.percLite), { ramp: [-9, -1] });
    } else if (id === 'afrohouse') put(T.perc, sec, start, len, twoBar('perc', sec, N.percLite), { sweep: [0.7, 0.45] });
    else put(T.clap, sec, start, len - (next === 'peak' ? Math.min(8, len / 2) : 0), twoBar('clap', sec, beat([[39, '............o...' + '............o...']])));
    const bassEnd = len - (drop || 0);
    if (mode === 'peak') put(T.bass, sec, start, bassEnd, cyc('bass', sec, N.bass)); else if (mode === 'groove') put(T.bass, sec, start, bassEnd, cyc('bass', sec, i < 2 ? N.bassLite : N.bass), i < 2 ? { sweep: short ? [0.42, 0.85] : [0.5, 0.95] } : {}); else if (mode === 'outro') put(T.bass, sec, start, len > 32 ? len / 2 : len * 0.75, cyc('bass', sec, N.bassLite), { sweep: [0.9, 0.45] });

    /* Harmonie: kommt gefiltert, öffnet sich, trägt den Höhepunkt */
    if (mode === 'intro') put(T.chords, sec, start, len, cyc('chords', sec, N.sparse), { sweep: short ? [0.36, 0.74] : [0.18, 0.5], ...(short ? {} : { ramp: [-14, -3] as [number, number] }) });
    else if (mode === 'groove') put(T.chords, sec, start, len, cyc('chords', sec, N.chords), { sweep: i < 2 ? [0.42, 0.8] : [0.6, 0.95] });
    else if (mode === 'break') put(T.chords, sec, start, len, cyc('chords', sec, N.sparse), { sweep: [0.62, 0.9] });
    else if (mode === 'build') put(T.chords, sec, start, len - Math.min(1, drop), cyc('chords', sec, N.chords), { sweep: [0.45, 1] });
    else if (mode === 'peak') put(T.chords, sec, start, len, cyc('chords', sec, N.chords));
    if (mode === 'peak') put(T.body, sec, start, len, cyc('body', sec, N.body)); else if (mode === 'groove' && (i > 1 || (id === 'deephouse' && !short))) put(T.body, sec, start, len, cyc('body', sec, N.body), { ramp: [-8, -1] });
    if (mode === 'break' || mode === 'build') put(T.pad, sec, start, len, cyc('pad', sec, N.pad), mode === 'break' ? { ramp: [-7, 0] } : { sweep: [0.6, 1] }); else if (mode === 'peak' && (E > 0.45 || id === 'deephouse')) put(T.pad, sec, start, len, cyc('pad', sec, N.pad), { ramp: [-4, -4] }); else if (mode === 'intro' && !short) put(T.pad, sec, start + len / 2, len / 2, cyc('pad', sec, N.pad), { ramp: [-18, -6] });
    if (mode === 'peak') { const wait = len >= 64 ? 32 : 0; put(T.hook, sec, start + wait, len - wait, cyc('hook', sec, N.hook)); } else if (mode === 'break' && (id !== 'techhouse')) put(T.hook, sec, start, len, cyc('hook', sec, N.hook), { ramp: [-10, -3], sweep: [0.5, 0.8] }); else if (mode === 'intro' && short && (id === 'afrohouse' || id === 'deephouse')) put(T.hook, sec, start, len, cyc('hook', sec, N.hook), { ramp: [-12, -5], sweep: [0.4, 0.8] });
    if (R.vinyl && mode !== 'peak') put(T.air, sec, start, len, clip(T.air, sec, [{ p: 60, s: 0, l: 63.9, v: 0.7 }], 64, true, 'Knistern'));

    /* Übergänge */
    if (next === 'peak') {
      const L = Math.min(len, mode === 'build' ? 32 : len >= 32 ? 16 : 8), rl = mode === 'build' ? Math.min(16, len) : Math.min(8, len / 2);
      put(T.fx, sec, end - L, L, clip(T.fx, sec, [{ p: 57 + (root % 12) - 9, s: 0, l: L - 0.05, v: 0.8 }], L, false, 'Riser'));
      if (E > 0.25) put(T.clap, sec, end - rl, rl, clip(T.clap, sec, roll(rl), rl, false, 'Snare-Wirbel'), { sweep: [0.5, 1] }, false);
      put(swell, sec, end - Math.min(8, len), Math.min(8, len), clip(swell, sec, [{ p: 60, s: 0, l: Math.min(8, len) - 0.02, v: 0.85 }], Math.min(8, Math.ceil(len)), false, 'Becken-Sog'));
      if (mode === 'groove') move('rise', end - Math.min(8, len / 2), Math.min(8, len / 2) - 0.02, Math.min(8, len / 2) * 1.6); else move('low', end - 4, 3.98);
      if (E > 0.6 && id !== 'deephouse') move('eighth', end - 1.5, 1.48);
    } else if (next === 'break' || next === 'outro') { put(swell, sec, end - Math.min(4, len), Math.min(4, len), clip(swell, sec, [{ p: 60, s: 0, l: Math.min(4, len) - 0.02, v: 0.6 }], 4, false, 'Becken-Sog')); if (next === 'break') move('echo', end - 1, 0.98); }
    else if (next === 'logo') { put(T.clap, sec, end - 1, 1, clip(T.clap, sec, [{ p: 38, s: 0, l: 0.25, v: 0.6 }, { p: 38, s: 0.25, l: 0.25, v: 0.7 }, { p: 38, s: 0.5, l: 0.25, v: 0.8 }, { p: 39, s: 0.75, l: 0.25, v: 0.95 }], 1, false, 'Fill'), {}, false); if (id !== 'deephouse') move('low', end - 1, 0.98); else move('wash', end - 2, 1.98); }
    else if (next === 'groove' && !short) put(swell, sec, end - 8, 8, clip(swell, sec, [{ p: 60, s: 0, l: 7.98, v: 0.7 }], 8, false, 'Becken-Sog'));
    /* In langen Abschnitten alle 8 Takte ein kleines Ereignis: die Kick setzt kurz aus */
    if (kickOn && bars > 8) for (let b = 32; b < len - 8; b += 32) move(b % 64 ? 'low' : 'echo', start + b - 1, 0.98);
    /* Beckenschlag zum Einsatz */
    if ((mode === 'peak' || (mode === 'groove' && i > 0)) && kickOn) { const k = arr.find((a) => a.track === T.kick.id && a.start === start); if (k && k.len > 8) { const head = structuredClone(k); head.id = uid(); head.len = 8; head.clip.id = uid(); head.clip.of = k.clip.name; head.clip.name = 'Kick, Einsatz'; head.clip.notes!.push({ p: 49, s: 0, l: 1, v: 0.6 }, ...(mode === 'peak' ? [{ p: 60, s: 0, l: 1, v: 0.6 }] : [])); k.start += 8; k.len -= 8; arr.push(head); } }
  });
  /* Töne außerhalb des natürlichen Umfangs eines Instruments wandern eine Oktave hinein, sonst klingen Aufnahmen unecht */
  for (const t of all) { const g = t.kind === 'synth' && !t.preset.startsWith('fx-') ? SOUNDS[t.preset]?.range : undefined; if (g) for (const c of [...t.slots, ...arr.filter((a) => a.track === t.id).map((a) => a.clip)]) for (const n of c?.notes ?? []) { while (n.p > g[1] && n.p - 12 >= g[0]) n.p -= 12; while (n.p < g[0] && n.p + 12 <= g[1]) n.p += 12; } }
  /* Clips derselben Spur dürfen sich nicht überlappen: Der spätere Einsatz (Wirbel, Fill) gewinnt */
  for (const t of all) { const mine = arr.filter((a) => a.track === t.id).sort((a, b) => a.start - b.start); mine.forEach((a, k) => { const n = mine[k + 1]; if (n && a.start + a.len > n.start + 1e-6) a.len = n.start - a.start; }); }
  return { tracks: all.filter((t) => arr.some((a) => a.track === t.id && a.len > 0.05)), arr: arr.filter((a) => a.len > 0.05), moves, swing: R.swing, groove: R.groove };
}
