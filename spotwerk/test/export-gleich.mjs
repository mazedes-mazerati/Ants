/** Prüft, ob derselbe Spot bei jedem Export gleich klingt. Aufruf: node test/export-gleich.mjs [stil …] */
import { createRequire } from 'node:module';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright'), port = +(process.env.PORT ?? 4484), styles = process.argv.slice(2);
const server = await createServer({ server: { port }, logLevel: 'error' }); await server.listen();
const b = await chromium.launch(); let bad = 0;
await Promise.all((styles.length ? styles : ['signature', 'keynote', 'couture', 'house']).map(async (style, i) => {
  if (i % 2) await new Promise((r) => setTimeout(r, 1500)); // nicht alle zugleich laden
  const p = await b.newPage(); await p.goto(`http://127.0.0.1:${port}/`);
  const r = await p.evaluate(async (style) => {
    const { generateSpot, applySpot } = await import('/src/generator.ts'), { newProject } = await import('/src/model.ts'), { mixdown } = await import('/src/audio/render.ts');
    const pr = applySpot(newProject(), generateSpot({ style, length: 6, seed: 3, energy: 0.65 })), runs = []; await mixdown(pr, 1);
    const end = performance.now() + 25000; while (runs.length < 4 || (performance.now() < end && runs.length < 10)) runs.push((await mixdown(pr, 6))[0]);
    let m = 0, d = 0, at = 0; for (const v of runs[0]) m = Math.max(m, Math.abs(v));
    for (const a of runs) for (let i = 0; i < a.length; i++) { const x = Math.abs(a[i] - runs[0][i]); if (x > d) { d = x; at = i; } }
    return { n: runs.length, db: 20 * Math.log10(d / m + 1e-9), at: at / 48000 };
  }, style);
  const ok = r.db < -50; if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FEHLER'} ${style}: ${r.n} Exporte, größte Abweichung ${r.db.toFixed(0)} dB bei ${r.at.toFixed(2)} s`); await p.close();
}));
await b.close(); await server.close(); process.exit(bad ? 1 : 0);
