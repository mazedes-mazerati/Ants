// Prüft die aufgenommenen Instrumente Ton für Ton: Stimmung, Oktavlage, Pegelsprünge, Einsatzverzögerung, Knackser.
// Aufruf: node test/klang.mjs [preset …]
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const port = Number(process.env.PORT ?? 4495), only = process.argv.slice(2), server = await createServer({ server: { port }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(), first = await browser.newPage();
await first.goto(`http://127.0.0.1:${port}/`);
const ids = await first.evaluate(async () => Object.entries((await import('/src/audio/sampler.ts')).SAMPLED).filter(([, s]) => !s.end).map(([id]) => id));
let bad = 0;
const run = async (page, id) => {
  const r = await page.evaluate(async (id) => {
    const { SAMPLED, playSampled, warmNotes } = await import('/src/audio/sampler.ts'), { measure } = await import('/src/audio/dsp.ts'), s = SAMPLED[id], out = [], slow = s.atk > 0.02, len = slow ? 3 : 1.6, step = 1;
    const notes = []; for (let p = s.range[0]; p <= s.range[1]; p += step) notes.push(p);
    for (const vel of [0.45, 0.9]) {
      await warmNotes(id, notes, vel);
      const ctx = new OfflineAudioContext(2, Math.ceil(notes.length * (len + 0.4) * 48000), 48000);
      notes.forEach((p, i) => playSampled(ctx, ctx.destination, id, {}, p, vel, i * (len + 0.4) + 0.05, len - 0.3, 0));
      const b = await ctx.startRendering(), L = b.getChannelData(0), R = b.getChannelData(1);
      notes.forEach((p, i) => {
        const a = Math.round((i * (len + 0.4)) * 48000), n = Math.round(len * 48000), x = new Float64Array(n); let pk = 0; for (let k = 0; k < n; k++) { x[k] = (L[a + k] + R[a + k]) / 2; pk = Math.max(pk, Math.abs(x[k])); }
        let on = 0; while (on < n && Math.abs(x[on]) < pk * 0.1) on++;
        const f0 = 440 * 2 ** ((p - 69) / 12), from = Math.round((slow ? 1 : 0.12) * 48000), N = Math.min(n - from, slow ? 72000 : 48000);
        const mag = (f) => { let re = 0, im = 0; const w = (2 * Math.PI * f) / 48000, c = Math.cos(w), sn = Math.sin(w); let cr = 1, ci = 0; for (let k = 0; k < N; k++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / N), v = x[from + k] * h; re += v * cr; im += v * ci; const t = cr * c - ci * sn; ci = cr * sn + ci * c; cr = t; } return Math.hypot(re, im); };
        const best = (f) => { let m = 0, e = 0, s = 0; for (let c = -66; c <= 66; c += 6) { const v = mag(f * 2 ** (c / 1200)); m = Math.max(m, v); e += v * v; s += v * v * c; } return [m, Math.round(s / (e || 1))]; }; // Schwerpunkt statt Maximum, sonst täuscht Vibrato
        const h = [1, 2, 3].map((k) => best(f0 * k)), half = Math.max(best(f0 / 2)[0], best(f0 * 1.5)[0]), lead = h[0][0] > Math.max(h[1][0], h[2][0]) * 0.15 ? h[0] : h[1][0] > h[2][0] ? h[1] : h[2];
        const lv = measure([L.subarray(a, a + n), R.subarray(a, a + n)], 48000).momentaryMax;
        out.push({ p, vel, ct: lead[1], tief: 20 * Math.log10(half / Math.max(...h.map((q) => q[0]))), grund: 20 * Math.log10(h[0][0] / Math.max(...h.map((q) => q[0]))), lv, on: on / 48 - 50, still: pk < 1e-4 });
      });
    }
    return out;
  }, id);
  const med = (l) => [...l].sort((a, b) => a - b)[l.length >> 1], lines = [];
  for (const vel of [0.45, 0.9]) {
    const l = r.filter((x) => x.vel === vel), jumps = l.slice(1).map((x, i) => Math.abs(x.lv - l[i].lv)), out = l.filter((x) => Math.abs(x.ct) > 24), oct = l.filter((x) => x.tief > -6), still = l.filter((x) => x.still);
    lines.push(`  v ${vel}: Pegel ${med(l.map((x) => x.lv)).toFixed(1)} LUFS (${Math.min(...l.map((x) => x.lv)).toFixed(0)}…${Math.max(...l.map((x) => x.lv)).toFixed(0)}), größter Sprung ${Math.max(...jumps).toFixed(1)} dB, Einsatz ${med(l.map((x) => x.on)).toFixed(0)} ms (max ${Math.max(...l.map((x) => x.on)).toFixed(0)}), verstimmt ${out.map((x) => `${x.p}:${x.ct}`).join(' ') || '–'}, Unterton ${oct.map((x) => `${x.p}:${x.tief.toFixed(0)}`).join(' ') || '–'}${still.length ? `, STUMM ${still.map((x) => x.p)}` : ''}`);
    if (still.length || Math.max(...jumps) > 7 || out.length > l.length * 0.1) bad++;
  }
  console.log(`${id}\n${lines.join('\n')}`);
};
const queue = ids.filter((x) => !only.length || only.includes(x));
await Promise.all([first, await browser.newPage(), await browser.newPage(), await browser.newPage()].map(async (p) => { if (p !== first) await p.goto(`http://127.0.0.1:${port}/`); for (let id; (id = queue.shift()); ) await run(p, id); }));
await browser.close(); await server.close();
console.log(bad ? `\n${bad} Auffälligkeiten` : '\nAlle Instrumente in Ordnung');
