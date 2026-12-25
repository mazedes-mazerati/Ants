/** Packt dist für eine Online-Vorschau: je Instrument eine Datei statt Hunderter. Aufruf: node tools/vorschau.mjs <Zielordner> (vorher npm run build) */
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
if (!process.argv[2]) { console.error('Bitte einen Zielordner angeben.'); process.exit(1); }
const dist = fileURLToPath(new URL('../dist/', import.meta.url)), out = resolve(process.argv[2]), src = join(dist, 'instruments');
await mkdir(join(out, 'instruments'), { recursive: true });
for (const d of ['assets', 'sounds', 'index.html']) await cp(join(dist, d), join(out, d), { recursive: true });
const index = JSON.parse(await readFile(join(src, 'index.json'), 'utf8')), pack = {};
for (const e of await readdir(src, { withFileTypes: true })) {
  if (!e.isDirectory()) { if (e.name !== 'index.json') await cp(join(src, e.name), join(out, 'instruments', e.name)); continue; }
  const parts = []; let at = 0;
  for (const f of (await readdir(join(src, e.name))).sort()) { const b = await readFile(join(src, e.name, f)); pack[`${e.name}/${f}`] = [at, b.length]; at += b.length; parts.push(b); }
  await writeFile(join(out, 'instruments', `${e.name}.bin`), Buffer.concat(parts));
}
await writeFile(join(out, 'instruments', 'index.json'), JSON.stringify({ ...index, pack }));
