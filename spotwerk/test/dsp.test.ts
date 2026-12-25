import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { activity, crc32, limit, measure, normalize, stretch, wav, zip } from '../src/audio/dsp';
import { rng } from '../src/model';

const FS = 48000;
const sine = (f: number, sec: number, amp: number, fs = FS) => Float32Array.from({ length: sec * fs }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / fs));
/** Testmusik: Kick-artige Impulse, Akkord, Rauschen mit Pausen. */
const music = (sec: number) => {
  const r = rng(4), n = sec * FS, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = i / FS, b = t % 0.5, on = t % 8 < 6.5 ? 1 : 0.02; const k = Math.sin(2 * Math.PI * 55 * b) * Math.exp(-b / 0.1), h = (r() * 2 - 1) * Math.exp(-((t + 0.25) % 0.5) / 0.03) * 0.4, c = Math.sin(2 * Math.PI * 440 * t) * 0.15 + Math.sin(2 * Math.PI * 3300 * t) * 0.05; L[i] = (k * 0.7 + h + c) * on * 0.8; R[i] = (k * 0.7 + h * 0.6 - c) * on * 0.8; }
  return [L, R];
};
const ffmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ebur = (ch: Float32Array[]) => {
  const f = join(mkdtempSync(join(tmpdir(), 'sw-')), 'a.wav');
  writeFileSync(f, wav(ch, FS, 24));
  const o = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "${f}" -af ebur128=peak=true -f null - 2>&1`]).toString().split('Summary:')[1];
  return { I: parseFloat(o.match(/I:\s+(-?[\d.]+) LUFS/)![1]), tp: parseFloat(o.match(/Peak:\s+(-?[\d.]+) dBFS/)![1]) };
};

describe('Lautheit', () => {
  it('Referenzton nach EBU Tech 3341: 1 kHz Stereo bei -23 dBFS ergibt -23 LUFS', () => {
    const s = sine(1000, 20, 10 ** (-23 / 20));
    expect(measure([s, s], FS).integrated).toBeCloseTo(-23, 1);
  });
  it.runIf(ffmpeg)('stimmt mit ffmpeg überein (Musik mit Pausen)', () => {
    const m = music(24), a = measure(m, FS), b = ebur(m);
    expect(Math.abs(a.integrated - b.I)).toBeLessThan(0.15);
    expect(Math.abs(a.truePeak - b.tp)).toBeLessThan(0.3);
  });
  it.runIf(ffmpeg)('normalisiert auf -14 und -23 LUFS, True Peak bleibt unter -1 dBTP', () => {
    for (const t of [-14, -23]) {
      const m = music(20);
      normalize(m, FS, t, -1);
      const b = ebur(m);
      expect(Math.abs(b.I - t)).toBeLessThan(0.3);
      expect(b.tp).toBeLessThanOrEqual(-0.9);
    }
  });
  it('Limiter lässt leise Signale unberührt und hält die Grenze', () => {
    const q = sine(200, 1, 0.3), c = q.slice(); limit([c], FS, -1); expect(c[1234]).toBeCloseTo(q[1234], 6);
    const l = sine(997, 1, 3); limit([l], FS, -1); expect(measure([l], FS).truePeak).toBeLessThan(-0.95);
  });
});

describe('Time-Stretch', () => {
  const zero = (x: Float32Array, a: number, b: number) => { let n = 0; for (let i = a; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) n++; return (n * FS) / (b - a); };
  it.each([0.8, 0.95, 1.1, 1.3])('Faktor %f: Länge ändert sich, Tonhöhe nicht', (k) => {
    const [y] = stretch([sine(440, 4, 0.5)], k, FS);
    expect(y.length / FS).toBeCloseTo(4 / k, 2);
    expect(Math.abs(zero(y, 12000, y.length - 12000) - 440)).toBeLessThan(2);
    let e = 0; for (let i = 12000; i < y.length - 12000; i++) e += y[i] ** 2;
    expect(Math.sqrt(e / (y.length - 24000))).toBeCloseTo(0.5 / Math.SQRT2, 1);
  });
  it('Schläge bleiben im Raster', () => {
    const x = new Float32Array(FS * 4); for (let b = 0; b < 8; b++) for (let i = 0; i < 2400; i++) x[b * 24000 + i] = Math.sin(i * 0.05) * Math.exp(-i / 500);
    const k = 1.08, [y] = stretch([x], k, FS);
    for (let b = 1; b < 7; b++) { const at = (b * 24000) / k; let p = 0, pi = 0; for (let i = Math.round(at - 3000); i < at + 3000; i++) if (Math.abs(y[i]) > p) { p = Math.abs(y[i]); pi = i; } expect(Math.abs(pi - at) / FS).toBeLessThan(0.013); }
  });
});

describe('Dateien', () => {
  it('ZIP ist lesbar', async () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const d = mkdtempSync(join(tmpdir(), 'sw-')), z = zip([{ name: 'Größe.txt', data: new TextEncoder().encode('hallo') }, { name: 'b.bin', data: new Uint8Array(1000).fill(7) }]);
    writeFileSync(join(d, 'a.zip'), new Uint8Array(await z.arrayBuffer()));
    const o = execFileSync('python3', ['-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip(),z.namelist(),z.read(z.namelist()[0]))', join(d, 'a.zip')]).toString();
    expect(o).toContain('None'); expect(o).toContain('Größe.txt'); expect(o).toContain("b'hallo'");
  });
  it('erkennt Sprechpausen', () => {
    const x = new Float32Array(FS * 6); x.set(sine(300, 1, 0.3), FS); x.set(sine(300, 1.5, 0.3), FS * 4);
    const a = activity([x], FS); expect(a).toHaveLength(2); expect(a[0][0]).toBeCloseTo(1, 1); expect(a[1][1]).toBeCloseTo(5.5, 1);
  });
});
