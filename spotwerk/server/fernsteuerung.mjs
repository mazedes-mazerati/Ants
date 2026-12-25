/**
 * Brücke zwischen der MCP-Steuerung (server/mcp.mjs) und dem geöffneten Spotwerk-Fenster.
 * Das Fenster hält eine Ereignis-Verbindung offen, bekommt darüber Befehle und meldet Ergebnisse zurück.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const EXPORTS = resolve(process.env.SPOTWERK_EXPORTS ?? join(ROOT, 'exports'));
const windows = [], jobs = new Map(), blobs = new Map();
let count = 0;
export const connected = () => windows.length;

/** Fenster meldet sich an. Befehle gehen an das zuletzt geöffnete. */
export function listen(req, res) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  res.write(': verbunden\n\n');
  const beat = setInterval(() => res.write(': da\n\n'), 20000);
  windows.push(res);
  req.on('close', () => {
    clearInterval(beat); windows.splice(windows.indexOf(res), 1);
    for (const [id, j] of jobs) if (j.res === res) { jobs.delete(id); clearTimeout(j.timer); j.no(new Error('Das Spotwerk-Fenster wurde während des Befehls geschlossen.')); }
  });
}
export function call(cmd, args, ms = 300000) {
  const res = windows.at(-1);
  if (!res) return Promise.reject(Object.assign(new Error('Es ist kein Spotwerk-Fenster offen.'), { code: 'KEIN_FENSTER' }));
  const id = String(++count);
  return new Promise((ok, no) => {
    jobs.set(id, { ok, no, res, timer: setTimeout(() => { jobs.delete(id); no(new Error('Spotwerk hat zu lange nicht geantwortet.')); }, ms) });
    res.write(`data: ${JSON.stringify({ id, cmd, args: args ?? {} })}\n\n`);
  });
}
export function answer({ id, ok, result, error }) {
  const j = jobs.get(String(id));
  if (!j) return;
  jobs.delete(String(id)); clearTimeout(j.timer);
  if (ok) j.ok(result); else j.no(new Error(String(error ?? 'Unbekannter Fehler')));
}
/** Datei vom Fenster auf die Festplatte: immer in den Export-Ordner, nie an einen frei gewählten Ort. */
export async function store(name, data) {
  const safe = basename(String(name)).replace(/[^\p{L}\p{N} ._-]+/gu, '_').replace(/^\.+/, '') || 'export.bin', path = join(EXPORTS, safe);
  await mkdir(EXPORTS, { recursive: true }); await writeFile(path, data);
  return path;
}
/** Datei von der Steuerung ins Fenster, einmalig abholbar. */
export function offer(name, type, data) { const id = crypto.randomUUID(); blobs.set(id, { name, type, data }); setTimeout(() => blobs.delete(id), 300000).unref(); return id; }
export function fetchOffer(id) { const b = blobs.get(id); blobs.delete(id); return b; }
