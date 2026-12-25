// Rendert jeden Stil im Browser und misst Pegel je Spur. Aufruf: node test/balance.mjs [stil …] [--len=30] [--seed=3] [--wav] [--mix] (--mix lässt die Einzelspuren weg)
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');

const names = process.argv.slice(2).filter((a) => !a.startsWith('--')), L = Number(process.argv.find((a) => a.startsWith('--len='))?.slice(6) ?? 15), seed = Number(process.argv.find((a) => a.startsWith('--seed='))?.slice(7) ?? 3), port = Number(process.env.PORT ?? 4491), save = process.argv.includes('--wav'), quick = process.argv.includes('--mix');
const server = await createServer({ server: { port }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(), out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const run = async (style) => {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('FEHLER', e.message));
  await page.goto(`http://127.0.0.1:${port}/`);
  const res = await page.evaluate(async ({ style, save, quick, L, seed }) => {
    const { generateSpot, applySpot } = await import('/src/generator.ts'), { newProject } = await import('/src/model.ts');
    const { mixdown, wavBlob } = await import('/src/audio/render.ts'), { measure, normalize } = await import('/src/audio/dsp.ts');
    const spot = generateSpot({ style, length: L, seed, energy: 0.65 }), p = applySpot(newProject(), spot), t0 = performance.now(), pk = spot.sections.find((x) => x.sec === 'peak'), A = Math.round((pk.start * 60 / p.bpm) * 48000), B = Math.round(((pk.start + pk.len) * 60 / p.bpm) * 48000);
    const mix = await mixdown(p, L), ms = performance.now() - t0, before = measure(mix, 48000);
    // Bandenergie des Höhepunkts über einfache DFT-Bänder
    const N = 16384, bands = [[20, 60], [60, 120], [120, 250], [250, 500], [500, 1000], [1000, 2000], [2000, 4000], [4000, 8000], [8000, 16000]], e = bands.map(() => 0);
    const { FFT } = (() => { const FFT = (re, im) => { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } } for (let len = 2; len <= n; len <<= 1) { const a = (-2 * Math.PI) / len; for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) { const c = Math.cos(a * k), s = Math.sin(a * k), x = re[i + k + len / 2] * c - im[i + k + len / 2] * s, y = re[i + k + len / 2] * s + im[i + k + len / 2] * c; re[i + k + len / 2] = re[i + k] - x; im[i + k + len / 2] = im[i + k] - y; re[i + k] += x; im[i + k] += y; } } }; return { FFT }; })();
    for (let o = A; o + N < B; o += N) { const re = Float64Array.from({ length: N }, (_, i) => (mix[0][o + i] + mix[1][o + i]) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))), im = new Float64Array(N); FFT(re, im); bands.forEach(([a, b], k) => { for (let i = Math.floor((a * N) / 48000); i < (b * N) / 48000; i++) e[k] += re[i] ** 2 + im[i] ** 2; }); }
    const tot = e.reduce((a, b) => a + b, 0);
    const stems = [];
    if (!quick) for (const t of p.tracks) { const s = await mixdown(p, L, t.id), fx = /^fx-(riser|swell|reverse)/.test(t.preset), m = measure(fx ? s : s.map((c) => c.subarray(A, B)), 48000); stems.push([t.name, +m.integrated.toFixed(1), +m.truePeak.toFixed(1)]); }
    // Knackser: einzelne Sprünge weit über der Umgebung, an denen gar keine Note beginnt
    const dust = p.tracks.some((t) => t.preset === 'fx-vinyl'), dry = dust ? await mixdown({ ...p, tracks: p.tracks.filter((t) => t.preset !== 'fx-vinyl') }, L) : mix; // Plattenknistern soll knistern
    const starts = p.arr.flatMap((a) => (a.clip.notes ?? []).flatMap((q) => { const o = []; for (let s = a.start + q.s; s < a.start + a.len; s += a.clip.len) { for (let i = 1; i < (q.rep ?? 1); i++) o.push(((s + (q.l * i) / q.rep) * 60) / p.bpm); o.push((s * 60) / p.bpm); if (!a.clip.loop) break; } return o; })), W = 480, med = [], top = [];
    for (let o = 0; o + W + 3 < mix[0].length; o += W) { const d = Array.from({ length: W }, (_, i) => { const x = dry[0], k = o + i; return Math.abs(x[k + 3] - 3 * x[k + 2] + 3 * x[k + 1] - x[k]); }).sort((a, b) => a - b); med.push(d[W >> 1]); top.push(d[W - 1]); }
    const clicks = top.map((v, i) => [i / 100, v, v / Math.max(med[i - 1] ?? 0, med[i + 1] ?? 0, 1e-5)]).filter(([t, v, r]) => r > 60 && v > 0.01 && !starts.some((s) => s > t - 0.015 && s < t + 0.03)).map((c) => c[0]);
    let corr = 0, l2 = 0, r2 = 0; for (let i = 0; i < mix[0].length; i++) { corr += mix[0][i] * mix[1][i]; l2 += mix[0][i] ** 2; r2 += mix[1][i] ** 2; }
    const n = normalize(mix, 48000, -14, -1);
    let wav = null; if (save) { const b = new Uint8Array(await wavBlob(mix).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); wav = btoa(s); }
    return { bpm: p.bpm, ms: Math.round(ms), I: before.integrated, tp: before.truePeak, corr: corr / Math.sqrt(l2 * r2), bands: e.map((x) => +(10 * Math.log10(x / tot)).toFixed(1)), stems, clicks, red: n.reduction, out: n.after, wav };
  }, { style, save, quick, L, seed });
  await page.close();
  if (res.wav) writeFileSync(`${out}${style}.wav`, Buffer.from(res.wav, 'base64'));
  return `${style.padEnd(10)} ${res.bpm} BPM  roh ${res.I.toFixed(1)} LUFS / ${res.tp.toFixed(1)} dBTP  Korrelation ${res.corr.toFixed(2)}  Limiter ${res.red.toFixed(1)} dB → ${res.out.integrated.toFixed(1)} LUFS / ${res.out.truePeak.toFixed(1)}  ${res.clicks.length ? `KNACKSER bei ${res.clicks.join(', ')} s` : 'knackfrei'}  (${res.ms} ms)\n   Bänder 20·60·120·250·500·1k·2k·4k·8k: ${res.bands.join(' ')}\n   ${res.stems.map((s) => `${s[0]} ${s[1]}/${s[2]}`).join('  ')}`;
};
const styles = names.length ? names : ['signature', 'keynote', 'couture', 'house', 'deephouse', 'techhouse', 'afrohouse', 'techno', 'energy', 'upbeat', 'cinematic', 'hiphop', 'luxury'];
const queue = [...styles]; await Promise.all([0, 1, 2, 3].map(async () => { for (let s; (s = queue.shift()); ) console.log(await run(s)); }));
await browser.close(); await server.close();
