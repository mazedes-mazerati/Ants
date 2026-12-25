/** Startet Spotwerk als lokale App: `npm start` */
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './api.mjs';

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist'), PORT = Number(process.env.PORT ?? 4400);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.flac': 'audio/flac', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8' };
if (!existsSync(join(DIST, 'index.html'))) { console.error('Bitte zuerst bauen: npm run build'); process.exit(1); }

createServer(async (req, res) => {
  if (await handleApi(req, res)) return;
  const f = resolve(DIST, `.${decodeURIComponent(new URL(req.url, 'http://x').pathname)}`), file = f === DIST ? join(DIST, 'index.html') : f;
  const s = file.startsWith(DIST + sep) ? await stat(file).catch(() => null) : null;
  if (!s?.isFile()) { res.writeHead(404); res.end('Nicht gefunden'); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': s.size }); createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log(`\n  Spotwerk läuft: http://localhost:${PORT}\n`));
