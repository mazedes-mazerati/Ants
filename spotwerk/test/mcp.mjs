// Praxistest der MCP-Steuerung: ein echter MCP-Client bedient über server/mcp.mjs ein unsichtbares Spotwerk-Fenster.
// Aufruf: npm run build && npm run mcp:test   (braucht ffmpeg und Chrome, sonst SPOTWERK_CHROME setzen)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const out = new URL('./out/mcp/', import.meta.url).pathname, cwd = new URL('..', import.meta.url).pathname, PORT = '4497', t0 = Date.now();
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
let bad = 0;
const ok = (name, cond, info = '') => { if (!cond) bad++; console.log(`${cond ? 'ok  ' : 'FEHL'} ${name}${info !== '' ? `  (${info})` : ''}`); };
const ff = (...a) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a]);
ff('-f', 'lavfi', '-t', '4', '-i', 'testsrc2=s=320x180:r=25', '-f', 'lavfi', '-t', '4', '-i', 'mandelbrot=s=320x180:r=25', '-filter_complex', '[0:v]format=yuv420p,setsar=1[a];[1:v]format=yuv420p,setsar=1[b];[a][b]concat=n=2:v=1[v]', '-map', '[v]', '-c:v', 'libvpx', '-deadline', 'realtime', `${out}clip.webm`);
ff('-f', 'lavfi', '-t', '3', '-i', 'sine=f=440:r=44100', `${out}ton.wav`);
const asked = [], eleven = createServer(async (q, r) => { const c = []; for await (const x of q) c.push(x); asked.push({ url: q.url, key: q.headers['xi-api-key'], body: Buffer.concat(c).toString() }); r.writeHead(200, { 'content-type': 'audio/wav' }); r.end(readFileSync(`${out}ton.wav`)); });
await new Promise((go) => eleven.listen(0, '127.0.0.1', go));

const env = { ...process.env, PORT, SPOTWERK_FENSTER: 'unsichtbar', SPOTWERK_CONFIG: `${out}config.json`, SPOTWERK_EXPORTS: `${out}exports`, ELEVENLABS_API_KEY: 'geheim-123', ELEVENLABS_BASE_URL: `http://127.0.0.1:${eleven.address().port}`, ARTLIST_CLIENT_ID: '' };
if (!env.SPOTWERK_CHROME && existsSync('/opt/pw-browsers/chromium')) env.SPOTWERK_CHROME = '/opt/pw-browsers/chromium';
const client = new Client({ name: 'test', version: '1' }), transport = new StdioClientTransport({ command: process.execPath, args: ['server/mcp.mjs'], cwd, env, stderr: 'inherit' });
await client.connect(transport);
const log = [], use = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 }), text = r.content[0].text; log.push(text); return r.isError ? { fehler: text } : JSON.parse(text); };
let service = 0;
try {
  const { tools } = await client.listTools(); ok('Werkzeuge sind angemeldet', tools.length === 19 && tools.every((t) => t.description && t.inputSchema), tools.length);
  const s = await use('status'); ok('status öffnet Spotwerk und liest das Projekt', s.spuren?.length > 5 && s.elevenlabs === 'bereit', s.fehler ?? `${s.projekt}, ${s.bpm} BPM, ${s.spuren.length} Spuren`);
  const k = await use('klaenge'); ok('klaenge nennt Aufnahmen und Stile', k.instrumente.filter((x) => x.aufnahme).length === 16 && k.stile.some((x) => x.stil === 'couture') && k.ki_bausteine.length === 5);
  const b = await use('spot_bauen', { stil: 'keynote', laenge: 15, seed: 5, energie: 0.7 }), b2 = await use('spot_bauen', { stil: 'keynote', laenge: 15, seed: 5, energie: 0.7 }); ok('spot_bauen, gleicher Seed gleicher Spot', b.stil === 'keynote' && b.laenge_s === 15 && b.bpm === b2.bpm && b.spuren.length === b2.spuren.length, `${b.bpm} BPM`);
  const sp = await use('spur_setzen', { art: 'instrument', klang: 'real-felt', name: 'Klavier neu', pegel: -8, hall: 0.4, effekte: { hoehen: 2 } }); ok('Spur anlegen', sp.klang === 'real-felt' && sp.effekte.high === 2);
  const c = await use('clip_schreiben', { spur: 'Klavier neu', start: 0, laenge: 8, noten: [['C4', 0, 2, 0.6], ['E4', 2, 2, 0.5], [67, 4, 4, 0.7]], name: 'Thema' }), g = await use('clips_lesen', { spur: sp.spur }); ok('Noten schreiben und zurücklesen', c.noten === 3 && JSON.stringify(g.clips[0].noten[2]) === '["G4",4,4,0.7]', JSON.stringify(g.clips[0].noten));
  const c2 = await use('clip_schreiben', { spur: 'Klavier neu', start: 4, laenge: 8, muster: 4, noten: [['C5', 0, 1, 0.6]] }), g2 = await use('clips_lesen', { spur: sp.spur, noten: false }); ok('Neuer Clip verdrängt sauber', g2.clips.length === 2 && g2.clips[0].laenge === 4 && c2.wiederholt_alle === 4);
  const d = await use('spur_setzen', { art: 'drums', klang: 'kit-studio' }), r = await use('clip_schreiben', { spur: d.spur, start: 0, laenge: 16, muster: 4, raster: { Kick: 'X... .... x... ....', Shaker: 'o.x.' } }); ok('Schlagraster', r.noten === 2 + 8, `${r.noten} Schläge`);
  const e1 = await use('clip_schreiben', { spur: 'gibtsnicht', start: 0, laenge: 4, noten: [['C4', 0, 1, 0.5]] }), e2 = await use('spur_setzen', { spur: sp.spur, klang: 'quatsch' }), e3 = await use('clip_schreiben', { spur: sp.spur, start: 0, laenge: 4, noten: [['C4', 9, 1, 0.5]] }); ok('Fehler werden verständlich gemeldet', /gibt es nicht/.test(e1.fehler) && /Möglich/.test(e2.fehler) && /nur 4 Beats/.test(e3.fehler));
  const n0 = (await use('status')).spuren.length; await use('spur_loeschen', { spur: d.spur }); const u = await use('verlauf', { aktion: 'zurueck' }); ok('Rückgängig holt die Spur zurück', u.spuren.length === n0);
  await use('projekt_setzen', { raum: 'weite', ziel: 'tv', master: { klangfarbe: 0.2 } });
  const m = await use('messen', { spuren: true }); ok('messen liefert Lautheit, Bänder, Verlauf und Spuren', m.export?.lufs === -23 && Object.keys(m.baender_db).length === 9 && m.verlauf.length > 1 && m.spuren.length > 5, m.fehler ?? JSON.stringify(m.baender_db));
  const x = await use('exportieren', { art: 'wav', ziel: 'web' }), I = +execFileSync('sh', ['-c', 'ffmpeg -hide_banner -i "$1" -af ebur128 -f null - 2>&1', 'sh', x.datei]).toString().split('Summary:')[1].match(/I:\s+(-?[\d.]+)/)[1]; ok('exportieren schreibt eine WAV in den Export-Ordner', x.datei.startsWith(`${out}exports/`) && statSync(x.datei).size > 4e6 && Math.abs(I + 14) < 0.3, `${I} LUFS`);
  const v = await use('datei_laden', { pfad: `${out}clip.webm` }); ok('Video laden, Schnitt wird gefunden', v.schnitte_s?.length === 1 && Math.abs(v.schnitte_s[0] - 4) < 0.05, JSON.stringify(v));
  const ve = await use('exportieren', { art: 'video' }); ok('Video mit Musik exportieren', ve.datei?.endsWith('.webm') && statSync(ve.datei).size > 1e4, ve.fehler ?? '');
  ok('Fremde Dateiarten werden abgelehnt', /geht nicht/.test((await use('datei_laden', { pfad: `${cwd}package.json` })).fehler));
  const ki = await use('ki_erzeugen', { art: 'baustein', baustein: 'cello', sekunden: 10, start: 8 }), p = JSON.parse(asked[0]?.body ?? '{}'); ok('KI-Baustein bekommt Tonart und Tempo mit und landet auf eigener Spur', ki.name === 'Cello-Solo' && ki.art === 'audio' && /BPM/.test(p.prompt) && /key of/i.test(p.prompt) && p.music_length_ms === 10000, p.prompt?.slice(0, 200));
  const w = await use('wiedergabe', { aktion: 'start', ab: 4 }), w2 = await use('wiedergabe', { aktion: 'stopp' }); ok('Abspielen und stoppen', w.laeuft && w.beat >= 4 && !w2.laeuft, JSON.stringify(w));
  ok('Der API-Schlüssel taucht in keiner Antwort auf', asked[0]?.key === 'geheim-123' && !log.some((l) => l.includes('geheim-123')));
  const H = `http://127.0.0.1:${PORT}`, evil = await fetch(`${H}/api/remote/events`, { headers: { origin: 'https://boese.example' } }), evil2 = await fetch(`${H}/api/remote/call`, { method: 'POST', headers: { origin: 'https://boese.example', 'x-spotwerk': '1' }, body: '{"cmd":"status"}' }); ok('Fremde Webseiten kommen nicht an die Steuerung', evil.status === 403 && evil2.status === 403);
} catch (e) { bad++; console.log('ABBRUCH', e.message); }
service = (await fetch(`http://127.0.0.1:${PORT}/api/status`).then((r) => r.json()).catch(() => ({}))).pid ?? 0;
await client.close(); eleven.closeAllConnections(); eleven.close();
try { process.kill(service); } catch { /* schon weg */ } // der vom Test gestartete Dienst
console.log(bad ? `\n${bad} Prüfungen fehlgeschlagen` : `\nAlles in Ordnung (${Math.round((Date.now() - t0) / 1000)} s)`); process.exit(bad ? 1 : 0);
