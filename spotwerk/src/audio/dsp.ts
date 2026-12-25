/** Reine Signalverarbeitung ohne Browser-Abhängigkeit: Lautheit, True Peak, Limiter, Time-Stretch, WAV, ZIP. */
export type Channels = Float32Array[];

/* ---------- Lautheit nach ITU-R BS.1770 / EBU R128 ---------- */
export function kWeighting(fs: number) {
  const s1 = () => {
    const f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
    const K = Math.tan((Math.PI * f0) / fs), Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416, a0 = 1 + K / Q + K * K;
    return { b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0], a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  };
  const s2 = () => {
    const f0 = 38.13547087602444, Q = 0.5003270373238773, K = Math.tan((Math.PI * f0) / fs), a0 = 1 + K / Q + K * K;
    return { b: [1, -2, 1], a: [1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  };
  return [s1(), s2()];
}
function iir(x: Float32Array | Float64Array, { b, a }: { b: number[]; a: number[] }) {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
export interface Loudness { integrated: number; shortMax: number; momentaryMax: number; truePeak: number }
export function measure(ch: Channels, fs: number): Loudness {
  const [f1, f2] = kWeighting(fs), hop = Math.round(fs * 0.1), n = ch[0].length, hops = Math.floor(n / hop);
  const e = new Float64Array(Math.max(hops, 1));
  for (const c of ch) { const y = iir(iir(c, f1), f2); for (let h = 0; h < hops; h++) { let s = 0; for (let i = h * hop; i < (h + 1) * hop; i++) s += y[i] * y[i]; e[h] += s / hop; } }
  const L = (p: number) => (p > 0 ? -0.691 + 10 * Math.log10(p) : -Infinity);
  const win = (k: number) => { const o: number[] = []; for (let h = 0; h + k <= hops; h++) { let s = 0; for (let j = 0; j < k; j++) s += e[h + j]; o.push(s / k); } return o; };
  const mom = win(4), short = win(30), mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  const abs = mom.filter((p) => L(p) > -70), rel = L(mean(abs)) - 10, gated = abs.filter((p) => L(p) > rel);
  const max = (a: number[]) => a.reduce((x, y) => Math.max(x, y), 0);
  return { integrated: gated.length ? L(mean(gated)) : -Infinity, momentaryMax: L(max(mom)), shortMax: L(max(short.length ? short : mom)), truePeak: 20 * Math.log10(Math.max(1e-7, max([...ch.map((c) => maxOf(oversampledPeak(c)))]))) };
}
const maxOf = (a: Float32Array) => { let m = 0; for (const x of a) if (x > m) m = x; return m; };

/* 4-fach-Oversampling mit gefenstertem Sinc: Spitze je Sample inkl. Zwischenwerten */
const TAPS = 12;
const PHASES = [0.25, 0.5, 0.75].map((ph) => {
  const h = new Float64Array(TAPS * 2);
  let s = 0;
  for (let i = 0; i < TAPS * 2; i++) { const x = i - TAPS + 1 - ph, w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS + 0.5)); h[i] = (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w; s += h[i]; }
  return h.map((v) => v / s);
});
export function oversampledPeak(x: Float32Array) {
  const o = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    let m = Math.abs(x[i]);
    const loud = m > 0.05 || (i + 1 < x.length && Math.abs(x[i + 1]) > 0.05);
    if (loud) for (const h of PHASES) { let s = 0; for (let k = 0; k < TAPS * 2; k++) { const j = i + k - TAPS + 1; if (j >= 0 && j < x.length) s += x[j] * h[k]; } m = Math.max(m, Math.abs(s)); }
    o[i] = m;
  }
  return o;
}

/** Lookahead-Limiter auf True-Peak-Basis. Arbeitet in-place, ohne Latenz (offline). */
export function limit(ch: Channels, fs: number, ceilingDb: number) {
  const ceil = 10 ** ((ceilingDb - 0.1) / 20), n = ch[0].length, need = new Float32Array(n).fill(1);
  for (const c of ch) { const p = oversampledPeak(c); for (let i = 0; i < n; i++) if (p[i] > ceil) { const g = ceil / p[i]; if (g < need[i]) need[i] = g; if (i + 1 < n && g < need[i + 1]) need[i + 1] = g; } }
  const look = Math.round(fs * 0.004), min = new Float32Array(n), dq = new Int32Array(n + 1);
  // gleitendes Minimum über ±look, danach Mittelung über look: Reduktion ist vor der Spitze vollständig da
  let head = 0, tail = 0;
  for (let i = 0, j = 0; i < n; i++) {
    for (; j < n && j <= i + look; j++) { while (tail > head && need[dq[tail - 1]] >= need[j]) tail--; dq[tail++] = j; }
    while (dq[head] < i - look) head++;
    min[i] = need[dq[head]];
  }
  const relCoef = Math.exp(-1 / (fs * 0.06)), rel = new Float32Array(n);
  let g = 1;
  for (let i = 0; i < n; i++) { g = min[i] < g ? min[i] : min[i] + (g - min[i]) * relCoef; rel[i] = g; }
  let sum = 0, reduction = 0;
  const w = look | 1, half = w >> 1;
  for (let i = -half; i <= half; i++) sum += rel[Math.min(n - 1, Math.max(0, i))];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { out[i] = Math.min(sum / w, 1); sum += rel[Math.min(n - 1, i + half + 1)] - rel[Math.max(0, i - half)]; }
  for (let i = 0; i < n; i++) reduction = Math.min(reduction, 20 * Math.log10(out[i]));
  for (const c of ch) for (let i = 0; i < n; i++) c[i] *= out[i];
  return -reduction;
}

/** Bringt den Mix auf Ziel-Lautheit, ohne den True Peak zu verletzen. */
export function normalize(ch: Channels, fs: number, lufs: number, peak: number) {
  const before = measure(ch, fs);
  if (!Number.isFinite(before.integrated)) return { before, after: before, gain: 0, reduction: 0 };
  let total = 0, reduction = 0, after = before;
  for (let pass = 0; pass < 4; pass++) {
    const d = lufs - after.integrated;
    if (pass && Math.abs(d) < 0.1) break;
    const g = 10 ** (d / 20);
    total += d;
    for (const c of ch) for (let i = 0; i < c.length; i++) c[i] *= g;
    reduction += limit(ch, fs, peak);
    after = measure(ch, fs);
  }
  return { before, after, gain: total, reduction };
}

/* ---------- Time-Stretch (WSOLA): Tempo ändern, Tonhöhe behalten ---------- */
export function stretch(ch: Channels, speed: number, fs: number): Channels {
  const len = ch[0].length, H = Math.round(fs * 0.018), N = H * 2, S = Math.round(fs * 0.01), outLen = Math.max(1, Math.floor(len / speed));
  const mono = new Float32Array(len);
  for (const c of ch) for (let i = 0; i < len; i++) mono[i] += c[i] / ch.length;
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const out = ch.map(() => new Float32Array(outLen + N));
  const at = (i: number) => (i >= 0 && i < len ? mono[i] : 0);
  const score = (a: number, b: number, step: number) => { let xy = 0, yy = 1e-9; for (let i = 0; i < H; i += step) { const y = at(b + i); xy += at(a + i) * y; yy += y * y; } return xy / Math.sqrt(yy); };
  let prev = 0;
  for (let k = 0; k * H < outLen + H; k++) {
    let pos = Math.round(k * H * speed);
    if (k) {
      const natural = prev + H;
      let best = -Infinity, bd = 0;
      for (let d = -S; d <= S; d += 6) { const s = score(natural, pos + d, 6); if (s > best) { best = s; bd = d; } }
      best = -Infinity;
      const c = bd;
      for (let d = c - 5; d <= c + 5; d++) { const s = score(natural, pos + d, 3); if (s > best) { best = s; bd = d; } }
      pos += bd;
    }
    // das erste Fenster beginnt ohne Einblendung, damit der Einsatz hart bleibt
    ch.forEach((c, q) => { const dst = out[q]; for (let i = 0; i < N; i++) { const oi = k * H + i, si = pos + i; if (oi < dst.length && si >= 0 && si < len) dst[oi] += c[si] * (k === 0 && i < H ? 1 : win[i]); } });
    prev = pos;
  }
  return out.map((o) => o.slice(0, outLen));
}

/* ---------- Dateien ---------- */
export function wav(ch: Channels, fs: number, bits: 16 | 24 = 24): Uint8Array<ArrayBuffer> {
  const n = ch[0].length, bps = bits / 8, size = n * ch.length * bps, buf = new ArrayBuffer(44 + size), v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + size, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch.length, true);
  v.setUint32(24, fs, true); v.setUint32(28, fs * ch.length * bps, true); v.setUint16(32, ch.length * bps, true); v.setUint16(34, bits, true); str(36, 'data'); v.setUint32(40, size, true);
  let o = 44, seed = 1;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
  const max = bits === 24 ? 8388607 : 32767;
  for (let i = 0; i < n; i++) for (const c of ch) {
    const d = bits === 16 ? rnd() - rnd() : 0; // Dither nur bei 16 Bit nötig
    const x = Math.max(-max - 1, Math.min(max, Math.round(c[i] * max + d)));
    if (bits === 24) { v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255); } else v.setInt16(o, x, true);
    o += bps;
  }
  return new Uint8Array(buf);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(d: Uint8Array) { let c = 0xffffffff; for (const b of d) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
/** ZIP ohne Kompression, reicht für WAV-Pakete. */
export function zip(files: { name: string; data: Uint8Array }[]): Blob {
  const enc = new TextEncoder(), parts: Uint8Array<ArrayBuffer>[] = [], central: Uint8Array<ArrayBuffer>[] = [];
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data);
    const head = (sig: number, extra: number) => { const b = new Uint8Array(extra + name.length), v = new DataView(b.buffer); v.setUint32(0, sig, true); b.set(name, extra); return { b, v }; };
    const l = head(0x04034b50, 30);
    const common = (v: DataView, o: number) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 8, 0x21, true); v.setUint32(o + 10, crc, true); v.setUint32(o + 14, f.data.length, true); v.setUint32(o + 18, f.data.length, true); v.setUint16(o + 22, name.length, true); };
    common(l.v, 4);
    const c = head(0x02014b50, 46);
    c.v.setUint16(4, 20, true); common(c.v, 6); c.v.setUint32(42, off, true);
    parts.push(l.b, new Uint8Array(f.data)); central.push(c.b); off += l.b.length + f.data.length;
  }
  const cs = central.reduce((a, b) => a + b.length, 0), e = new Uint8Array(22), v = new DataView(e.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, cs, true); v.setUint32(16, off, true);
  return new Blob([...parts, ...central, e], { type: 'application/zip' });
}

/** Abschnitte mit Signal, z. B. gesprochene Sätze. Grundlage fürs automatische Absenken der Musik. */
export function activity(ch: Channels, fs: number): [number, number][] {
  const w = Math.round(fs * 0.02), n = Math.floor(ch[0].length / w), lv = new Float32Array(n);
  let max = 0;
  for (let i = 0; i < n; i++) { let s = 0; for (const c of ch) for (let j = i * w; j < (i + 1) * w; j++) s += c[j] * c[j]; lv[i] = Math.sqrt(s / (w * ch.length)); max = Math.max(max, lv[i]); }
  const thr = Math.max(0.004, max * 0.045), out: [number, number][] = [];
  for (let i = 0; i < n; i++) if (lv[i] > thr) { const t = (i * w) / fs, e = ((i + 1) * w) / fs, last = out[out.length - 1]; if (last && t - last[1] < 0.6) last[1] = e; else out.push([t, e]); }
  return out.filter(([a, b]) => b - a > 0.08);
}

/** Bandenergie in Oktaven, in dB relativ zum Gesamtpegel. Zeigt, ob ein Mix dumpf, dünn oder dröhnend ist. */
export const BANDS: [number, number][] = [[20, 60], [60, 120], [120, 250], [250, 500], [500, 1000], [1000, 2000], [2000, 4000], [4000, 8000], [8000, 16000]];
export function bands(ch: Channels, fs: number): Record<string, number> {
  const N = 16384, n = ch[0].length, sum = BANDS.map(() => 0), hop = Math.max(N / 2, Math.ceil(n / 60)), win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  for (let o = 0; o === 0 || o + N <= n; o += hop) {
    const re = new Float64Array(N), im = new Float64Array(N); // links im Realteil, rechts im Imaginärteil: eine FFT für beide Kanäle
    for (let i = 0; i < N && o + i < n; i++) { re[i] = ch[0][o + i] * win[i]; im[i] = (ch[1] ?? ch[0])[o + i] * win[i]; }
    fft(re, im);
    BANDS.forEach(([a, b], k) => { for (let i = Math.ceil((a * N) / fs); i < (b * N) / fs; i++) sum[k] += re[i] ** 2 + im[i] ** 2 + re[N - i] ** 2 + im[N - i] ** 2; });
  }
  const all = sum.reduce((a, b) => a + b, 0) || 1, name = (x: number) => (x >= 1000 ? `${x / 1000}k` : String(x));
  return Object.fromEntries(BANDS.map(([a, b], k) => [`${name(a)}–${name(b)} Hz`, Math.round(Math.max(-90, 10 * Math.log10(sum[k] / all + 1e-12)) * 10) / 10]));
}
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const w = (-2 * Math.PI) / len, h = len / 2;
    for (let k = 0; k < h; k++) { const c = Math.cos(w * k), s = Math.sin(w * k); for (let i = k; i < n; i += len) { const x = re[i + h] * c - im[i + h] * s, y = re[i + h] * s + im[i + h] * c; re[i + h] = re[i] - x; im[i + h] = im[i] - y; re[i] += x; im[i] += y; } }
  }
}
