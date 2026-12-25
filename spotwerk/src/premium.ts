/** Komponist für die drei Premium-Stile. Anders als die Loop-Stile wird hier jeder Abschnitt durchkomponiert:
 *  Stimmführung, Phrasen mit Spannungsbogen, atmende Dynamik und echte Instrumente. */
import { type Clip, type Fx, type Note, type Placement, SCALES, type ScaleId, type Track, clamp, flatFx, newTrack, uid } from './model';

export type Sec = 'intro' | 'groove' | 'build' | 'peak' | 'break' | 'outro' | 'logo';
export interface Job { id: string; secs: { sec: Sec; start: number; len: number }[]; root: number; scale: ScaleId; energy: number; r: () => number }
/** Akkord in Tonleiter-Stufen: Basston und Töne darüber (7 = Oktave, 8 = None …). */
interface Chord { b: number; t: number[] }
const C = (b: number, ...t: number[]): Chord => ({ b, t });

const PROGS: Record<string, Record<'dur' | 'moll', Chord[][]>> = {
  signature: {
    dur: [
      [C(0, 0, 4, 8, 9), C(6, 4, 6, 8, 11), C(5, 5, 7, 9, 11), C(3, 3, 7, 9, 11)], // I · V/VII · vi7 · IVmaj7: absteigender Bass
      [C(3, 3, 5, 7, 9), C(0, 2, 4, 7, 8), C(4, 4, 7, 8, 11), C(5, 5, 7, 9, 11)], // IVmaj7 · I · Vsus · vi7
      [C(5, 5, 7, 9, 11), C(3, 3, 5, 9, 11), C(0, 0, 4, 8, 9), C(4, 4, 6, 8, 10)],
    ],
    moll: [
      [C(0, 0, 4, 8, 9), C(5, 5, 7, 9, 11), C(2, 2, 4, 6, 8), C(6, 4, 6, 8, 10)], // i add9 · VI · III · VII
      [C(5, 5, 7, 9, 11), C(6, 6, 8, 10, 13), C(0, 0, 2, 4, 8), C(0, 0, 4, 6, 9)],
    ],
  },
  keynote: {
    dur: [[C(0, 0, 2, 4, 8), C(4, 4, 7, 8, 11), C(5, 5, 7, 9, 11), C(3, 3, 5, 7, 11)], [C(3, 3, 5, 7, 8), C(5, 5, 7, 9, 11), C(0, 0, 2, 4, 8), C(4, 4, 6, 8, 11)], [C(0, 0, 4, 7, 8), C(3, 3, 5, 7, 8), C(5, 5, 7, 9, 11), C(4, 4, 7, 8, 11)]],
    moll: [[C(0, 0, 2, 4, 8), C(5, 5, 7, 9, 11), C(2, 2, 4, 6, 8), C(6, 6, 8, 10, 11)]],
  },
  couture: {
    dur: [[C(0, 0, 4, 6, 8), C(5, 5, 7, 9, 11)]],
    moll: [
      [C(0, 0, 4, 8, 9), C(0, 0, 4, 6, 9), C(5, 5, 7, 9, 11), C(3, 3, 5, 7, 9)],
      [C(0, 0, 2, 4, 8), C(5, 5, 7, 9, 11), C(3, 3, 5, 7, 11), C(4, 4, 6, 8, 9)],
      [C(0, 0, 4, 6, 9), C(6, 4, 6, 8, 10), C(5, 5, 7, 9, 11), C(5, 5, 7, 8, 11)],
    ],
  },
};
const fx = (o: Partial<Fx>): Fx => ({ ...flatFx(), ...o });

export function compose({ id, secs, root, scale, energy: E, r }: Job): { tracks: Track[]; arr: Placement[] } {
  const steps = SCALES[scale].steps, deg = (d: number, oct = 0) => root + steps[((d % 7) + 7) % 7] + 12 * (Math.floor(d / 7) + oct), pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const prog = pick(PROGS[id][scale === 'major' || scale === 'mixolydian' ? 'dur' : 'moll']), at = (bar: number) => prog[((bar % prog.length) + prog.length) % prog.length];
  const hum = (v: number, x = 0.05) => clamp(v + (r() * 2 - 1) * x, 0.08, 1);

  /* ---------- Harmonie ---------- */
  const bass = (c: Chord, lo = 31) => { let p = deg(c.b); while (p >= lo + 12) p -= 12; while (p < lo) p += 12; return p; };
  /** n Akkordtöne um die Mitte, mit möglichst kleinen Wegen vom vorigen Akkord. */
  const voicer = (n: number, center: number, gap = 2) => {
    let prev: number[] | null = null;
    return (c: Chord) => {
      const pcs = [...new Set(c.t.map((d) => ((deg(d) % 12) + 12) % 12))]; let best: number[] = [], bs = Infinity;
      for (let low = center - 10; low <= center; low++) {
        if (!pcs.includes(((low % 12) + 12) % 12)) continue;
        const v = [low];
        for (let p = low + gap; v.length < n && p < low + 40; p++) if (pcs.includes(((p % 12) + 12) % 12) && p - v[v.length - 1] >= gap) v.push(p);
        const mid = v.reduce((a, b) => a + b, 0) / v.length, all = new Set(v.map((p) => p % 12)).size;
        const s = Math.abs(mid - center) * 0.6 + (pcs.length - all) * 5 + (prev ? v.reduce((a, x, i) => a + Math.abs(x - (prev![i] ?? x)), 0) * 0.8 : 0);
        if (s < bs) { bs = s; best = v; }
      }
      return (prev = best);
    };
  };

  /* ---------- Melodie ---------- */
  const rhythms = id === 'keynote' ? [[0, 0.75, 1.5, 3], [0, 1.5, 2, 2.75], [0.5, 1.25, 2, 3.5]] : id === 'couture' ? [[0, 2.5], [0.5, 1, 3], [0, 1.5, 3]] : [[0, 1.5, 2, 3], [0, 1, 2.5], [0, 0.5, 2, 3.5]];
  const mA = pick(rhythms), mB = pick(rhythms), contour = Array.from({ length: 8 }, () => pick([-2, -1, -1, 1, 1, 2]));
  /** Zweitaktige Frage, zweitaktige Antwort: starke Zeiten auf Akkordtönen, dazwischen Schritte. */
  const melody = (from: number, bars: number, center: number, lift = 0): Note[] => {
    const n: Note[] = [], near = (p: number) => { let s = 0; while (deg(s) < p) s++; return s; }; let s = near(center);
    const lo = near(center - 7), hi = near(center + 10 + lift);
    for (let b = 0; b < bars; b++) {
      const c = at(from + b), tones = new Set(c.t.map((d) => ((d % 7) + 7) % 7)), last = b % 4 === 3, rh = last ? [0, 2] : b % 2 ? mB : mA;
      rh.forEach((x, k) => {
        const dir = contour[(k + (b % 2) * 3) % 8] * (s >= hi ? -1 : s <= lo ? -1 * Math.sign(contour[(k + (b % 2) * 3) % 8]) : 1), strong = x % 1 === 0;
        let q = s + dir;
        if (strong) { let d = 0; while (!tones.has((((q + d) % 7) + 7) % 7)) d = d > 0 ? -d : -d + 1; q += d; }
        q = clamp(q, lo, hi); s = q;
        const next = rh[k + 1] ?? 4, arc = Math.sin((((b % 4) * 4 + x) / 16) * Math.PI) * 0.14;
        n.push({ p: deg(q), s: b * 4 + x, l: (next - x) * (strong ? 1.02 : 0.95), v: hum(0.56 + arc + (strong ? 0.06 : 0) + lift * 0.01, 0.04) });
      });
    }
    return n;
  };

  /* ---------- Spuren ---------- */
  const tracks: Track[] = [], arr: Placement[] = [];
  const track = (name: string, preset: string, vol: number, over: Partial<Track> = {}) => { const t = newTrack(preset.startsWith('kit-') ? 'drums' : 'synth', { name, preset, vol, color: tracks.length % 10, ...over }); tracks.push(t); return t; };
  const order: Sec[] = ['intro', 'build', 'peak', 'break', 'logo'];
  const put = (t: Track, sec: Sec, start: number, len: number, notes: Note[], extra: Partial<Placement> = {}, name = '') => {
    const l = notes.filter((n) => n.s >= 0 && n.s < len - 0.02).map((n) => ({ ...n, s: Math.round(n.s * 1000) / 1000, l: Math.max(0.05, Math.min(n.l, len - n.s)) }));
    if (!l.length || len <= 0.01) return;
    const clip: Clip = { id: uid(), name: name || t.name, color: t.color, len: Math.max(1, Math.ceil(len - 1e-6)), loop: false, notes: l };
    arr.push({ id: uid(), track: t.id, start, len, clip, ...extra });
    const i = order.indexOf(sec);
    if (!t.slots[i]) t.slots[i] = { ...structuredClone(clip), id: uid(), loop: sec !== 'logo' };
  };
  const pattern = (pat: string, bars: number, pad: number, v = 1): Note[] => { const n: Note[] = []; for (let b = 0; b < bars; b++) for (let i = 0; i < 16; i++) { const c = pat[(b * 16 + i) % pat.length]; if (c === '.' || c === undefined) continue; n.push({ p: pad, s: b * 4 + i / 4, l: 0.25, v: hum((c === 'X' ? 0.95 : c === 'x' ? 0.72 : 0.42) * v, 0.06) }); } return n; };
  /** Gehaltene Akkorde, je Takt einer, Dynamik von a nach b. */
  const held = (from: number, bars: number, voice: (c: Chord) => number[], a: number, b: number, gate = 1): Note[] => { const n: Note[] = []; for (let k = 0; k < bars; k++) { const v = a + (b - a) * (bars > 1 ? k / (bars - 1) : 1); voice(at(from + k)).forEach((p) => n.push({ p, s: k * 4, l: 4 * gate, v: hum(v, 0.02) })); } return n; };

  const sig = id === 'signature', key = id === 'keynote', cou = id === 'couture';
  const T = {
    keys: sig ? track('Klavier', 'real-felt', -7, { rev: 0.42 }) : key ? track('Marimba', 'real-marimba', -4.5, { rev: 0.24, dly: 0.12, pan: -0.22 }) : track('Klavier', 'real-felt', -4.5, { rev: 0.5, dly: 0.42, pan: 0.1 }),
    lead: sig ? track('Melodie', 'real-piano', -2, { rev: 0.42, fx: fx({ low: -2, high: 1 }) }) : key ? track('Flügel', 'real-piano', -10, { rev: 0.28, pump: 0.15, fx: fx({ low: -4, high: 2, comp: 0.35 }) }) : track('Hohe Streicher', 'real-strings', -4, { rev: 0.5, fx: fx({ low: -3 }) }),
    str: track(sig ? 'Streicher' : key ? 'Streicher lang' : 'Hörner', cou ? 'real-horns' : 'real-strings', sig ? -5.5 : key ? -8 : -8, { rev: 0.42, ...(key ? { pump: 0.25 } : {}) }),
    pulse: track(sig ? 'Puls' : key ? 'Pizzicato' : 'Tiefe Streicher', key ? 'real-pizz' : 'real-spic', sig ? -8 : key ? -2 : -9.5, { rev: key ? 0.24 : 0.34, pan: key ? 0.24 : cou ? 0 : 0.12, ...(cou ? { fx: fx({ drive: 0.08, comp: 0.3 }) } : {}) }),
    pad: track('Fläche', sig ? 'cloud-silk' : key ? 'cloud-glass' : 'cloud-haze', sig ? -11 : key ? -9 : -11, { rev: 0.35, pump: key ? 0.55 : cou ? 0.25 : 0 }),
    sub: track('Sub', 'bass-sub', sig ? -14 : key ? -10.5 : -9, { pump: key ? 0.6 : cou ? 0.35 : 0 }),
    perc: track('Percussion', sig ? 'kit-soft' : 'kit-studio', sig ? -10.5 : key ? -6 : -5, { rev: sig ? 0.35 : key ? 0.1 : 0.2 }),
    top: track(key ? 'Vibraphon' : 'Klangröhren', key ? 'real-vibes' : 'real-chimes', sig ? -2 : key ? -2 : -4, { rev: 0.5, dly: key ? 0.38 : 0.3, pan: key ? 0.1 : -0.15 }),
    suck: track('Sog', 'fx-reverse', -11, { rev: 0.3 }), cym: track('Becken', 'fx-swell', sig ? -11 : -8, { rev: 0.25 }),
    hit: track('Akzente', sig ? 'kit-soft' : cou ? 'kit-orch' : 'kit-studio', sig ? -10 : key ? -8 : -7, { rev: 0.35 }),
  };
  const harp = sig || cou ? track('Harfe', 'real-harp', sig ? -8 : -4, { rev: 0.45, pan: -0.25 }) : null;

  /* ---------- Figuren ---------- */
  const five = voicer(5, sig ? 62 : 64, 3), wide = voicer(4, 64, 4), stringsV = voicer(3, sig ? 65 : 67, 4), high = voicer(2, 78, 4), padV = voicer(4, key ? 70 : 62, 3), hornV = voicer(3, 56, 4), plucks = voicer(5, 72, 2), low = voicer(4, 60, 3);
  const figA = pick([[0, 2, 3, 4, 2, 3, 1, 2], [0, 1, 3, 2, 4, 2, 3, 1], [0, 2, 1, 3, 2, 4, 3, 2]]), figB = pick([[0, 2, 4, 3, 1, 3, 2, 4], [0, 3, 2, 4, 1, 4, 3, 2]]);
  /** Fließende Klavierfigur mit gehaltenem Pedal. dense = Sechzehntel statt Achtel. */
  const flow = (from: number, bars: number, a: number, b: number, dense: boolean): Note[] => {
    const n: Note[] = [];
    for (let k = 0; k < bars; k++) {
      const v = five(at(from + k)), fig = k % 2 ? figB : figA, lvl = a + (b - a) * (bars > 1 ? k / (bars - 1) : 0.5), N = dense ? 16 : 8;
      for (let i = 0; i < N; i++) { const s = (i * 4) / N, x = fig[i % 8] % v.length; if (!dense && k % 4 === 3 && i === 7) continue; n.push({ p: v[x] + (dense && i >= 8 && x < 2 ? 12 : 0), s: k * 4 + s, l: Math.min(4 - s, dense ? 1.5 : 3), v: hum(lvl * (i === 0 ? 1.12 : i % 4 === 0 ? 1 : i % 2 === 0 ? 0.86 : 0.76), 0.035) }); }
    }
    return n;
  };
  const left = (from: number, bars: number, v: number, oct: boolean): Note[] => { const n: Note[] = []; for (let k = 0; k < bars; k++) { const p = bass(at(from + k), 36); n.push({ p, s: k * 4, l: 4, v: hum(v, 0.03) }); if (oct) n.push({ p: p + 12, s: k * 4 + 2, l: 2, v: hum(v * 0.8, 0.03) }); } return n; };
  const subLine = (from: number, bars: number, v: number, pat?: string): Note[] => { const n: Note[] = []; for (let k = 0; k < bars; k++) { const p = bass(at(from + k), 28); if (!pat) n.push({ p, s: k * 4, l: 3.9, v }); else [...pat].forEach((c, i) => { if (c === '.') return; const nx = [...pat].findIndex((q, j) => j > i && q !== '.'), gap = ((nx < 0 ? 16 : nx) - i) / 4; n.push({ p: p + (c === '^' ? 12 : 0), s: k * 4 + i / 4, l: Math.min(gap * 0.92, 1.4), v: hum(v * (c === 'o' ? 0.75 : 1), 0.03) }); }); } return n; };
  const ostinato = (from: number, bars: number, a: number, b: number, pat: string, seq: number[], v: (c: Chord) => number[], shift = 0): Note[] => {
    const n: Note[] = [];
    for (let k = 0; k < bars; k++) { const c = v(at(from + k)); let j = 0; [...pat].forEach((ch, i) => { if (ch === '.') return; const lvl = (a + ((b - a) * (k * 16 + i)) / (bars * 16)) * (ch === 'X' ? 1.15 : ch === 'x' ? 1 : 0.72); n.push({ p: c[seq[j % seq.length] % c.length] + shift, s: k * 4 + i / 4, l: 0.24, v: hum(lvl, 0.05) }); j++; }); }
    return n;
  };
  const marPat = pick(['X.xx.x.xx.x.xx.x', 'X.x.xx.xX.x.xx.x', 'Xx.x.xx.x.xXx.x.']), marSeq = pick([[0, 2, 1, 3, 2, 4, 1, 3], [0, 3, 1, 4, 2, 3, 1, 2], [2, 0, 3, 1, 4, 2, 3, 0]]), pizPat = pick(['..x..x....x..x..', '...x..x...x..x.o', '..x...x..x..x...']), subPat = pick(['x..x....x.x.....', 'x.....x.x..x....', 'x..x..x...x...^.']);
  const lowPat = pick(['X.x.x.x.X.x.x.x.', 'X..x..x.X..x..x.', 'X.xxX.x.X.xxX.x.']), lowSeq = pick([[0, 0, 1, 0, 2, 0, 1, 0], [0, 1, 0, 2, 0, 1, 0, 0]]);
  const lowV = (c: Chord) => { const p = bass(c, 36), f = deg(c.t[1]); let q = f; while (q > p + 12) q -= 12; while (q <= p) q += 12; return [p, q, p + 12]; };
  const chordStab = (from: number, bars: number, pat: string, v: number, voice: (c: Chord) => number[]): Note[] => { const n: Note[] = []; for (let k = 0; k < bars; k++) { const c = voice(at(from + k)); [...pat].forEach((ch, i) => { if (ch === '.') return; const nx = [...pat].findIndex((q, j) => j > i && q !== '.'), gap = ((nx < 0 ? 16 : nx) - i) / 4; c.forEach((p, j) => n.push({ p, s: k * 4 + i / 4, l: gap * 0.95, v: hum(v * (ch === 'X' ? 1.1 : ch === 'o' ? 0.75 : 1) * (j === c.length - 1 ? 1.06 : 0.92), 0.03) })); }); } return n; };

  /* ---------- Arrangement ---------- */
  let bar = 0;
  secs.forEach(({ sec, start, len }, i) => {
    const next = secs[i + 1]?.sec, bars = Math.max(1, Math.ceil(len / 4 - 1e-6)), from = bar, end = start + len, rise = next === 'peak' || next === 'logo', gap = next === 'peak' && len >= 8 && !sig ? 1 : 0;
    bar += Math.round(len / 4);
    const P = (t: Track, n: Note[], extra: Partial<Placement> = {}, cut = 0) => put(t, sec, start, len - cut, n, extra);

    if (sec === 'logo') {
      const home: Chord = prog.find((c) => c.b === 0) ?? C(0, 0, 4, 8, 9), ring = len, g = len < 3 ? 0.25 : 0.5, v5 = voicer(5, 62, 4)(home), b0 = bass(home, 28);
      P(T.keys, key ? [0, 1, 2, 3].map((k) => ({ p: plucks(home)[k], s: k * 0.25, l: 1, v: 0.6 + k * 0.05 })) : v5.map((p, k) => ({ p, s: k * 0.06, l: ring, v: 0.62 })));
      if (!cou) P(T.lead, [{ p: b0 + 12, s: 0, l: ring, v: 0.72 }, ...wide(home).map((p, k) => ({ p, s: 0.02 * k, l: ring, v: 0.68 }))]); else P(T.lead, high(home).map((p) => ({ p, s: 0, l: ring, v: 0.5 })), { ramp: [0, -9] });
      P(T.str, (cou ? hornV(home) : [b0 + 12, ...stringsV(home)]).map((p) => ({ p, s: 0, l: ring, v: sig ? 0.6 : 0.55 })), { ramp: [0, -9] });
      P(T.pad, padV(home).map((p) => ({ p, s: 0, l: ring, v: 0.7 })), { ramp: [0, -5] });
      P(T.sub, [{ p: b0, s: 0, l: Math.min(ring, 4), v: 0.85 }], { ramp: [0, -8] });
      P(T.hit, [{ p: 60, s: 0, l: 2, v: sig ? 0.7 : 0.9 }, { p: 49, s: 0, l: 2, v: 0.5 }]);
      if (key || cou) P(T.perc, [{ p: 36, s: 0, l: 0.25, v: 0.95 }, ...(key ? [{ p: 39, s: 0, l: 0.25, v: 0.6 }] : [])]);
      // Klang-Logo: drei bis vier Töne, die hängen bleiben
      const seq = pick(scale === 'major' || scale === 'mixolydian' ? [[4, 7, 8, 11], [7, 8, 11], [4, 8, 9, 11]] : [[4, 7, 9], [7, 4, 8, 9], [2, 4, 8]]);
      P(T.top, seq.map((d, k) => { let p = deg(d, 5); while (p > 88) p -= 12; while (p < 67) p += 12; return { p, s: g + k * g, l: k === seq.length - 1 ? ring : g * 2, v: 0.62 + k * 0.07 }; }), {}, 0);
      if (harp && len > 3) P(harp, voicer(5, 60, 3)(home).flatMap((p) => [p]).concat(voicer(4, 76, 3)(home)).sort((a, b) => a - b).map((p, k) => ({ p, s: k * 0.11, l: 2, v: 0.35 + k * 0.03 })));
      return;
    }

    if (sig) {
      const dense = sec === 'peak' && E > 0.45, lvl = { intro: [0.42, 0.52], build: [0.5, 0.66], peak: [0.66, 0.74], break: [0.5, 0.42] }[sec as 'intro' | 'build' | 'peak' | 'break'];
      P(T.keys, [...flow(from, bars, lvl[0], lvl[1], dense), ...(sec === 'intro' ? [] : left(from, bars, lvl[0], sec === 'peak'))]);
      P(T.pad, held(from, bars, padV, sec === 'intro' ? 0.35 : 0.6, sec === 'break' ? 0.5 : 0.75), sec === 'intro' ? { ramp: [-10, 0] } : {});
      if (sec !== 'intro') { P(T.str, sec === 'build' ? Array.from({ length: bars }, (_, k) => ({ p: bass(at(from + k), 40), s: k * 4, l: 4, v: 0.4 + (0.3 * k) / bars })) : [...held(from, bars, stringsV, sec === 'peak' ? 0.66 : 0.4, sec === 'peak' ? 0.82 : 0.3), ...(sec === 'peak' ? [...held(from, bars, high, 0.55, 0.78), ...Array.from({ length: bars }, (_, k) => ({ p: bass(at(from + k), 36), s: k * 4, l: 4, v: 0.7 }))] : [])]); }
      if (sec === 'peak' || (sec === 'intro' && len >= 16) || sec === 'break') P(T.lead, sec === 'peak' ? melody(from, bars, 76, 3).flatMap((n) => [n, ...(n.s % 4 === 0 ? [{ ...n, p: n.p - 12, v: n.v * 0.75 }] : [])]) : melody(from + (sec === 'intro' ? 0 : 0), bars, 74).filter((n) => sec !== 'intro' || n.s >= 8).map((n) => ({ ...n, v: n.v * 0.8 })));
      if (sec === 'peak' || (sec === 'build' && E > 0.4)) P(T.pulse, ostinato(from, bars, sec === 'peak' ? 0.52 : 0.25, sec === 'peak' ? 0.66 : 0.55, E > 0.5 ? 'XoxoxoxoXoxoxoxo' : 'X.x.x.x.X.x.x.x.', [0, 1, 2, 1], low), sec === 'build' ? { ramp: [-8, 0] } : {});
      if (sec !== 'intro' && sec !== 'break') P(T.sub, subLine(from, bars, sec === 'peak' ? 0.8 : 0.6));
      if (E > 0.3 && (sec === 'build' || sec === 'peak')) P(T.perc, sec === 'build' ? pattern('X.......o.......', bars, 36, 0.8) : [...pattern('X.....o.x.......', bars, 36), ...pattern('........x.......', bars, 39, 0.8), ...pattern('..o...x...o...x.', bars, 70, 0.75), ...pattern('o...o...o...o...', bars, 42, 0.75)]);
      if (harp && sec === 'peak') P(harp, Array.from({ length: Math.ceil(bars / 2) }, (_, k) => { const c = [...plucks(at(from + k * 2))]; return c.map((p, j) => ({ p, s: k * 8 + 6.5 + j * 0.25, l: 1.5, v: 0.4 + j * 0.05 })); }).flat());
      if (sec === 'peak' || sec === 'break') P(T.top, Array.from({ length: Math.ceil(bars / 2) }, (_, k) => ({ p: high(at(from + k * 2))[1] ?? 79, s: k * 8, l: 3, v: 0.5 })));
      if (sec === 'peak') P(T.hit, [{ p: 60, s: 0, l: 2, v: 0.75 }, { p: 49, s: 0, l: 2, v: 0.45 }]);
    } else if (key) {
      const on = sec === 'peak', soft = sec === 'break' ? 0.75 : 1;
      P(T.keys, ostinato(from, bars, sec === 'intro' ? 0.42 : 0.58, on ? 0.74 : sec === 'break' ? 0.5 : 0.72, sec === 'intro' || sec === 'break' ? 'X..x..x.x..x..x.' : marPat, marSeq, plucks), sec === 'intro' ? { sweep: [0.6, 0.95] } : {}, gap);
      if (sec !== 'intro' || len > 8) P(T.pulse, ostinato(from, bars, 0.5 * soft, on ? 0.78 : 0.66, on ? pizPat : '..x...x...x...x.', [0, 2, 1, 3], low), {}, gap);
      P(T.pad, held(from, bars, padV, sec === 'intro' ? 0.45 : 0.65, 0.8), sec === 'intro' ? { ramp: [-9, 0] } : {}, gap);
      P(T.top, Array.from({ length: bars }, (_, k) => { const c = high(at(from + k)); return [{ p: c[0], s: k * 4 + 1, l: 1.5, v: hum(0.5) }, ...(k % 2 ? [{ p: c[1] ?? c[0], s: k * 4 + 2.75, l: 1.5, v: hum(0.6) }] : [])]; }).flat(), {}, gap);
      if (sec === 'build' || on) {
        P(T.sub, subLine(from, bars, 0.85, on ? subPat : 'x.......x.......'), on ? {} : { sweep: [0.3, 0.7] }, gap);
        P(T.perc, on ? [...pattern(E > 0.7 ? 'X...X...X...X...' : pick(['X.....x...X.....', 'X..x....X.x.....']), bars, 36), ...pattern('....X.......X...', bars, 39), ...pattern('xoxoXoxoxoxoXoxo', bars, 70, 0.8), ...pattern('..x...x...x...x.', bars, 42, 0.8), ...pattern('...o..o....o..x.', bars, 37, 0.8), ...pattern('......x.......o.', bars, 56, 0.7)]
          : [...pattern('X.......X.......', bars, 36, 0.85), ...pattern('....o.......x...', bars, 39, 0.8), ...pattern('o.o.x.o.o.o.x.o.', bars, 70, 0.75)], sec === 'build' ? { sweep: [0.55, 1] } : {}, gap);
        P(T.lead, chordStab(from, bars, on ? pick(['X..x..x...x.....', 'X.....x..x......']) : 'X...............', on ? 0.72 : 0.6, wide), {}, gap);
      }
      if (on) { P(T.str, [...held(from, bars, stringsV, 0.55, 0.78), ...(E > 0.45 ? melody(from, bars, 79, 2).filter((n) => n.s % 1 === 0).map((n, j, a) => ({ ...n, l: ((a[j + 1]?.s ?? bars * 4) - n.s), v: n.v * 1.05 })) : [])]); P(T.hit, [{ p: 60, s: 0, l: 2, v: 0.7 }, { p: 49, s: 0, l: 2, v: 0.6 }]); }
      else if (sec === 'build') P(T.str, held(from, bars, stringsV, 0.3, 0.7), { ramp: [-10, 0] }, gap);
    } else {
      const on = sec === 'peak';
      P(T.pad, held(from, bars, padV, 0.55, 0.8), sec === 'intro' ? { ramp: [-9, 0] } : {});
      // Klavier: wenige Töne, viel Raum
      P(T.keys, melody(from, bars, 72).filter((n) => sec !== 'build' || n.s % 8 < 5).map((n) => ({ ...n, l: Math.min(3.5, n.l + 1), v: n.v * (on ? 1 : 0.85) })), {}, gap);
      if (sec !== 'intro') {
        P(T.sub, subLine(from, bars, sec === 'break' ? 0.6 : 0.9, on ? 'x.....x...x.....' : undefined), {}, gap);
        if (sec !== 'break') P(T.pulse, ostinato(from, bars, on ? 0.62 : 0.32, on ? 0.76 : 0.68, lowPat, lowSeq, lowV), sec === 'build' ? { sweep: [0.45, 0.95] } : {}, gap);
      }
      P(T.perc, on ? [...pattern('X.........x.....', bars, 36), ...pattern('........X.......', bars, 39), ...pattern('........o.......', bars, 38, 0.9), ...pattern('x.o.x.o.x.o.x.oo', bars, 42, 0.75), ...pattern('o.x.o.x.o.x.o.x.', bars, 37, 0.6), ...(E > 0.5 ? pattern('..o..o.o..o..o.o', bars, 70, 0.7) : [])]
        : sec === 'break' ? pattern('o...o...o...o...', bars, 37, 0.7) : [...pattern('o...o...o...o...', bars, 37, 0.7), ...(sec === 'build' ? [...pattern('X...............', bars, 36, 0.85), ...pattern('..o...o...o...o.', bars, 70, 0.7)] : [])], {}, gap);
      if (on || sec === 'build') P(T.str, held(from, bars, hornV, on ? 0.6 : 0.3, on ? 0.8 : 0.55).filter((n) => on || n.s >= 8), on ? {} : { ramp: [-6, 0] }, gap);
      if (on) { P(T.lead, held(from, bars, high, 0.5, 0.78)); P(T.hit, [{ p: 60, s: 0, l: 2, v: 0.85 }, { p: 49, s: 0, l: 2, v: 0.5 }, ...(bars >= 8 ? [{ p: 36, s: 16, l: 2, v: 0.8 }] : [])]); }
      if (sec === 'break' || sec === 'intro') P(T.top, Array.from({ length: Math.ceil(bars / 2) }, (_, k) => ({ p: high(at(from + k * 2))[1] ?? 79, s: k * 8 + 2, l: 3, v: 0.45 })));
      if (harp && on) P(harp, ostinato(from, bars, 0.35, 0.5, '..x..x..x..x..x.', [0, 2, 4, 3, 1], plucks));
    }
    // Übergänge ziehen genau auf den nächsten Abschnitt
    if (next && len >= 4) { const l = Math.min(4, len), c = prog[bar % prog.length] ?? prog[0], tone = [...wide(next === 'logo' ? prog.find((x) => x.b === 0) ?? prog[0] : c)].filter((p) => p >= 48 && p <= 84).slice(0, 3); put(T.suck, sec, end - l, l, tone.map((p) => ({ p, s: 0, l, v: next === 'peak' ? 0.85 : 0.65 })), {}, 'Sog'); }
    if (rise && len >= 6) { const l = Math.min(len, next === 'peak' ? 8 : 4); put(T.cym, sec, end - l, l, [{ p: 60, s: 0, l, v: next === 'peak' ? 0.85 : 0.65 }], {}, 'Beckenschwellung'); }
  });
  const used = tracks.filter((t) => arr.some((a) => a.track === t.id));
  used.forEach((t, i) => { t.color = i % 10; arr.forEach((a) => { if (a.track === t.id) a.clip.color = t.color; }); t.slots.forEach((c) => { if (c) c.color = t.color; }); });
  return { tracks: used, arr };
}
