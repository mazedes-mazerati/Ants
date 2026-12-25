/** Webserver für die lokale App, benutzt von `npm start` und von der MCP-Steuerung. */
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './api.mjs';

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
export const PORT = Number(process.env.PORT ?? 4400);
export const built = () => existsSync(join(DIST, 'index.html'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8' };

export function serve(port = PORT) {
  const server = createServer(async (req, res) => {
    if (await handleApi(req, res)) return;
    let path = '/';
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { /* unlesbare Adresse */ }
    const f = resolve(DIST, `.${path}`), file = f === DIST ? join(DIST, 'index.html') : f;
    const s = file.startsWith(DIST + sep) ? await stat(file).catch(() => null) : null;
    if (!s?.isFile()) { res.writeHead(404); res.end('Nicht gefunden'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': s.size }); createReadStream(file).pipe(res);
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => ok(server)); });
}
