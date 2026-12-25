/**
 * Lokaler Dienst: hält die API-Schlüssel, spricht mit ElevenLabs und Artlist und liest den Sample-Ordner.
 * Läuft nur auf deinem Rechner (127.0.0.1). Schlüssel verlassen ihn nur Richtung Anbieter, nie zurück in den Browser.
 */
import { createReadStream } from 'node:fs';
import { chmod, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as remote from './fernsteuerung.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(join(ROOT, '.env')); } catch { /* keine .env vorhanden */ }
const env = process.env, trim = (s) => s?.replace(/\/+$/, '');
const CONFIG = env.SPOTWERK_CONFIG ?? join(ROOT, '.spotwerk', 'config.json');
const LIBRARY = resolve(env.SPOTWERK_LIBRARY ?? join(ROOT, 'library'));
const ELEVEN = trim(env.ELEVENLABS_BASE_URL) ?? 'https://api.elevenlabs.io';
const ARTLIST_API = trim(env.ARTLIST_BASE_URL) ?? 'https://business.artlist.io';
const ARTLIST_TOKEN = env.ARTLIST_TOKEN_URL ?? 'https://artlist-business-api-prod-cognito.artlist.io/oauth2/token';
const ARTLIST_MCP = env.ARTLIST_MCP_URL ?? 'https://mcp.artlist.io/mcp';
const AUDIO = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aif': 'audio/aiff', '.aiff': 'audio/aiff' };

class Fail extends Error { constructor(status, message) { super(message); this.status = status; } }

/* ---------- Konfiguration ---------- */
let config = null;
async function conf() { return (config ??= await readFile(CONFIG, 'utf8').then(JSON.parse).catch(() => ({}))); }
async function saveConf(patch) {
  config = { ...(await conf()), ...patch };
  await mkdir(dirname(CONFIG), { recursive: true });
  await writeFile(CONFIG, JSON.stringify(config, null, 2), { mode: 0o600 });
  await chmod(CONFIG, 0o600).catch(() => {});
}
const elevenKey = async () => env.ELEVENLABS_API_KEY || (await conf()).elevenlabsKey;
const artlistCreds = async () => { const c = await conf(), id = env.ARTLIST_CLIENT_ID || c.artlistId, secret = env.ARTLIST_CLIENT_SECRET || c.artlistSecret; return id && secret ? { id, secret } : null; };

/* ---------- Helfer ---------- */
const json = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
async function body(req, max = 210e6) {
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Fail(413, 'Die Datei ist zu groß (höchstens 200 MB).'); parts.push(c); }
  return Buffer.concat(parts);
}
async function readJson(req) { try { return JSON.parse((await body(req, 1e6)).toString() || '{}'); } catch (e) { throw e instanceof Fail ? e : new Fail(400, 'Ungültige Anfrage.'); } }
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const str = (v, max) => { const s = String(v ?? '').trim(); if (!s) throw new Fail(400, 'Bitte gib eine Beschreibung ein.'); return s.slice(0, max); };
async function net(name, url, init = {}, ms = 300000) {
  try { return await fetch(url, { ...init, signal: AbortSignal.timeout(ms) }); } catch (e) { throw new Fail(502, e?.name === 'TimeoutError' ? `${name} hat zu lange nicht geantwortet.` : `${name} ist nicht erreichbar. Bitte Internetverbindung prüfen.`); }
}

/* ---------- ElevenLabs ---------- */
async function eleven(path, init = {}) {
  const key = await elevenKey();
  if (!key) throw new Fail(401, 'Es ist noch kein ElevenLabs-Schlüssel hinterlegt (Einstellungen).');
  const r = await net('ElevenLabs', ELEVEN + path, { ...init, headers: { 'xi-api-key': key, ...init.headers } });
  if (r.ok) return r;
  const d = (await r.json().catch(() => null))?.detail, msg = typeof d === 'string' ? d : (d?.message ?? '');
  const hint = r.status === 401 ? 'Der ElevenLabs-Schlüssel wird nicht akzeptiert oder hat nicht genug Rechte.' : r.status === 402 || /quota|credit/i.test(msg) ? 'Das ElevenLabs-Guthaben reicht nicht oder der Tarif enthält diese Funktion nicht.' : r.status === 429 ? 'ElevenLabs ist gerade ausgelastet. Bitte kurz warten.' : `ElevenLabs meldet einen Fehler (${r.status}).`;
  throw new Fail(r.status, msg ? `${hint} Details: ${msg}` : hint);
}
const post = (path, data) => eleven(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
async function pipe(res, r) { const b = Buffer.from(await r.arrayBuffer()); res.writeHead(200, { 'content-type': r.headers.get('content-type') ?? 'application/octet-stream', 'content-length': b.length, 'cache-control': 'no-store' }); res.end(b); }

/* ---------- Artlist Enterprise-API (OAuth 2.0 Client Credentials) ---------- */
let token = null;
async function artlist(path) {
  const c = await artlistCreds();
  if (!c) throw new Fail(401, 'Es sind keine Artlist-Enterprise-Zugangsdaten hinterlegt.');
  for (let attempt = 0; ; attempt++) {
    if (!token || token.until < Date.now()) {
      const r = await net('Artlist', ARTLIST_TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString('base64')}` }, body: 'grant_type=client_credentials' }, 30000);
      if (!r.ok) throw new Fail(401, 'Artlist akzeptiert die Zugangsdaten nicht.');
      const t = await r.json();
      token = { value: t.access_token, until: Date.now() + (t.expires_in - 60) * 1000 };
    }
    const r = await net('Artlist', ARTLIST_API + path, { headers: { authorization: `Bearer ${token.value}` } }, 60000);
    if (r.status === 401 && !attempt) { token = null; continue; }
    if (r.status === 429) throw new Fail(429, 'Artlist begrenzt die Zahl der Anfragen. Bitte eine Minute warten.');
    if (!r.ok) throw new Fail(r.status, `Artlist meldet einen Fehler (${r.status}).`);
    return r.json();
  }
}
const httpsUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : undefined);

/* ---------- Artlist MCP (Anmeldung mit dem normalen Artlist-Konto) ---------- */
let mcpClient = null, pendingAuth = null;
function provider(redirect, onUrl) {
  const get = async () => (await conf()).artlistMcp ?? {}, set = async (p) => saveConf({ artlistMcp: { ...(await get()), ...p } });
  return {
    redirectUrl: redirect,
    clientMetadata: { client_name: 'Spotwerk (lokal)', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
    state: () => (pendingAuth.state = crypto.randomUUID()),
    clientInformation: async () => { const m = await get(); return m.redirect === redirect || m.tokens ? m.client : undefined; },
    saveClientInformation: (client) => set({ client, redirect }),
    tokens: async () => (await get()).tokens,
    saveTokens: (tokens) => set({ tokens }),
    redirectToAuthorization: (u) => onUrl(u.toString()),
    saveCodeVerifier: (verifier) => set({ verifier }),
    codeVerifier: async () => (await get()).verifier,
    invalidateCredentials: async (scope) => { const m = await get(); if (scope === 'all' || scope === 'client') delete m.client; if (scope === 'all' || scope === 'tokens') delete m.tokens; await saveConf({ artlistMcp: m }); },
  };
}
async function mcpConnect(origin) {
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([import('@modelcontextprotocol/sdk/client/index.js'), import('@modelcontextprotocol/sdk/client/streamableHttp.js')]);
  let authUrl = null;
  pendingAuth = { state: null, transport: null };
  const transport = new StreamableHTTPClientTransport(new URL(ARTLIST_MCP), { authProvider: provider(`${origin}/api/artlist/mcp/callback`, (u) => { authUrl = u; }) });
  const client = new Client({ name: 'spotwerk', version: '0.1.0' });
  try { await client.connect(transport); mcpClient = client; return { ready: true }; } catch (e) {
    if (authUrl) { pendingAuth.transport = transport; return { ready: false, url: authUrl }; }
    if (/dynamic client registration/i.test(e.message)) throw new Fail(403, 'Artlist lässt fremde Programme hier nicht automatisch zu. Lade die Datei auf artlist.io herunter und ziehe sie in dieses Fenster.');
    throw new Fail(502, 'Der Artlist-MCP-Server ist nicht erreichbar oder lehnt die Verbindung ab.');
  }
}
/** Sucht in einer beliebig aufgebauten MCP-Antwort nach Titeln mit Links. */
export function pickItems(result) {
  const out = [], seen = new Set(), first = (o, re) => { for (const k of Object.keys(o)) if (re.test(k) && (typeof o[k] === 'string' || typeof o[k] === 'number')) return o[k]; };
  const add = (i) => { const k = i.link ?? i.preview ?? i.title; if (!seen.has(k)) { seen.add(k); out.push(i); } };
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 8) return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, depth + 1));
    const title = first(o, /^(name|title|(song|track|sfx|asset)_?(name|title))$/i), urls = Object.entries(o).filter(([, v]) => httpsUrl(v));
    if (title && urls.length) {
      const by = (re) => urls.find(([k, v]) => re.test(k) || re.test(v))?.[1], artist = o.artist ?? o.artistName ?? o.artist_name;
      const preview = by(/preview|audio|play|stream|\.(mp3|wav|aac|m4a)(\?|$)/i), link = urls.map(([, v]) => v).find((v) => /^https:\/\/([\w-]+\.)?artlist\.io\//.test(v) && v !== preview);
      add({ title: String(title), artist: typeof artist === 'object' ? artist?.name : artist, bpm: first(o, /bpm/i), dur: first(o, /duration/i), preview, link });
      return;
    }
    Object.values(o).forEach((x) => walk(x, depth + 1));
  };
  walk(result.structuredContent, 0);
  const text = (result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  if (!out.length) { try { walk(JSON.parse(text), 0); } catch { for (const m of text.matchAll(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g)) add({ title: m[1], ...(/\.(mp3|wav|aac|m4a)(\?|$)/i.test(m[2]) ? { preview: m[2] } : { link: m[2] }) }); } }
  for (const c of result.content ?? []) if (c.type === 'resource_link' && httpsUrl(c.uri)) add({ title: c.title ?? c.name, link: c.uri });
  return { items: out.slice(0, 60), text: out.length ? undefined : text.slice(0, 4000) };
}
async function mcpSearch(query, kind, origin) {
  if (!mcpClient) { if (!(await conf()).artlistMcp?.tokens) throw new Fail(401, 'Bitte verbinde zuerst dein Artlist-Konto.'); const c = await mcpConnect(origin); if (!c.ready) throw new Fail(401, 'Die Artlist-Anmeldung ist abgelaufen. Bitte neu verbinden.'); }
  const { tools } = await mcpClient.listTools(), want = kind === 'sfx' ? /sfx|sound/i : /music|song|track/i;
  const tool = tools.find((t) => /search|find|browse/i.test(t.name) && want.test(t.name)) ?? tools.find((t) => /search|find|browse/i.test(t.name) && want.test(t.description ?? ''));
  if (!tool) throw new Fail(501, `Artlist bietet über MCP gerade keine passende Suche an. Gefunden: ${tools.map((t) => t.name).join(', ') || 'keine Werkzeuge'}`);
  const props = tool.inputSchema?.properties ?? {}, key = Object.keys(props).find((k) => /^(query|q|search|search_?(term|query|text)|prompt|text|description|keywords?)$/i.test(k)) ?? tool.inputSchema?.required?.[0] ?? 'query';
  const r = await mcpClient.callTool({ name: tool.name, arguments: { [key]: props[key]?.type === 'array' ? [query] : query } });
  if (r.isError) throw new Fail(502, `Artlist: ${(r.content ?? []).map((c) => c.text).join(' ').slice(0, 300)}`);
  return pickItems(r);
}

/* ---------- Eigener Sample-Ordner ---------- */
async function scan(dir, out = [], depth = 0) {
  if (depth > 8 || out.length >= 20000) return out;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.') || e.name === '__MACOSX') continue;
    const f = join(dir, e.name);
    if (e.isDirectory()) await scan(f, out, depth + 1); else if (e.isFile() && AUDIO[extname(e.name).toLowerCase()]) out.push(relative(LIBRARY, f).split(sep).join('/'));
  }
  return out;
}

/* ---------- Verteiler ---------- */
const local = (h) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h ?? '');
export async function handleApi(req, res) {
  const url = new URL(req.url, 'http://localhost'), p = url.pathname, q = url.searchParams;
  if (!p.startsWith('/api/')) return false;
  try {
    // Nur Aufrufe von der eigenen Oberfläche: schützt vor DNS-Rebinding und fremden Webseiten
    if (!local(req.headers.host)) throw new Fail(403, 'Nur lokaler Zugriff.');
    const origin = `http://${req.headers.host}`;
    if (req.method !== 'GET' && (req.headers.origin !== origin || req.headers['x-spotwerk'] !== '1')) throw new Fail(403, 'Nur Aufrufe aus Spotwerk erlaubt.');
    if (p.startsWith('/api/remote/') && ((req.headers.origin && req.headers.origin !== origin) || /cross-site|same-site/.test(req.headers['sec-fetch-site'] ?? ''))) throw new Fail(403, 'Nur Aufrufe aus Spotwerk erlaubt.');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
    const route = `${req.method} ${p}`;
    switch (route) {
      case 'GET /api/status': json(res, { elevenlabs: !!(await elevenKey()), artlistApi: !!(await artlistCreds()), artlistMcp: !!(await conf()).artlistMcp?.tokens, libraryPath: LIBRARY, windows: remote.connected(), app: 'spotwerk', pid: process.pid }); break;
      case 'POST /api/settings': {
        const b = await readJson(req), patch = {};
        for (const k of ['elevenlabsKey', 'artlistId', 'artlistSecret']) if (typeof b[k] === 'string') patch[k] = b[k].trim() || undefined;
        if (b.artlistMcp === null) { patch.artlistMcp = undefined; mcpClient = null; }
        token = null; await saveConf(patch); json(res, { ok: true }); break;
      }
      case 'GET /api/eleven/voices': {
        const r = await (await eleven(`/v2/voices?page_size=100${q.get('search') ? `&search=${encodeURIComponent(q.get('search'))}` : ''}`)).json();
        json(res, (r.voices ?? []).map((v) => ({ id: v.voice_id, name: v.name, labels: v.labels ?? {}, preview: httpsUrl(v.preview_url) }))); break;
      }
      case 'POST /api/eleven/music': {
        const b = await readJson(req);
        await pipe(res, await post('/v1/music', { prompt: str(b.prompt, 4000), music_length_ms: Math.round(num(b.seconds, 3, 600, 30) * 1000), model_id: 'music_v2_5', force_instrumental: b.instrumental !== false })); break;
      }
      case 'POST /api/eleven/sfx': {
        const b = await readJson(req);
        await pipe(res, await post('/v1/sound-generation', { text: str(b.prompt, 450), loop: !!b.loop, prompt_influence: num(b.influence, 0, 1, 0.3), ...(b.seconds ? { duration_seconds: num(b.seconds, 0.5, 30, 3) } : {}) })); break;
      }
      case 'POST /api/eleven/voice': {
        const b = await readJson(req);
        if (!/^[\w-]{4,64}$/.test(b.voice ?? '')) throw new Fail(400, 'Bitte wähle eine Stimme.');
        await pipe(res, await post(`/v1/text-to-speech/${b.voice}?output_format=mp3_44100_128`, { text: str(b.prompt, 5000), model_id: b.expressive ? 'eleven_v3' : 'eleven_multilingual_v2', ...(b.speed && !b.expressive ? { voice_settings: { speed: num(b.speed, 0.7, 1.2, 1) } } : {}) })); break;
      }
      case 'POST /api/eleven/video-music': case 'POST /api/eleven/stems': {
        const video = p.endsWith('video-music'), f = new FormData(), type = req.headers['content-type'] ?? 'application/octet-stream', data = await body(req);
        f.append(video ? 'videos' : 'file', new Blob([data], { type }), video ? `spot.${/webm/.test(type) ? 'webm' : 'mp4'}` : 'song.wav');
        if (video) { f.append('model_id', 'music_v2_5'); if (q.get('prompt')) f.append('description', q.get('prompt').slice(0, 4000)); } else f.append('stem_variation_id', 'six_stems_v1');
        await pipe(res, await eleven(video ? '/v1/music/video-to-music' : '/v1/music/stem-separation', { method: 'POST', body: f })); break;
      }
      case 'GET /api/artlist/search': {
        const s = new URLSearchParams({ page: String(num(q.get('page'), 1, 500, 1)) });
        if (q.get('q')) s.set('query', q.get('q').slice(0, 200));
        const r = await artlist(`/search/v1/song?${s}`), list = r.songs ?? r.data?.songs ?? [];
        json(res, { items: list.map((x) => ({ id: String(x.id), title: x.name, artist: x.artist?.name, bpm: x.bpmRate, dur: x.duration, preview: httpsUrl(x.url) })), total: r.total ?? r.data?.total }); break;
      }
      case 'GET /api/artlist/download': {
        const id = q.get('id') ?? '';
        if (!/^[\w-]{1,64}$/.test(id)) throw new Fail(400, 'Ungültige Titelnummer.');
        const r = await artlist(`/download/v1/downloadable/song/${id}/wave`), u = httpsUrl(r.url ?? r.downloadUrl ?? r.data?.url);
        if (!u) throw new Fail(502, 'Artlist hat keinen Download-Link geliefert.');
        const f = await net('Artlist', u);
        if (!f.ok) throw new Fail(502, `Der Artlist-Download ist fehlgeschlagen (${f.status}).`);
        await pipe(res, f); break;
      }
      case 'POST /api/artlist/mcp/connect': json(res, await mcpConnect(origin)); break;
      case 'GET /api/artlist/mcp/callback': {
        const page = (t) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><meta charset="utf-8"><title>Spotwerk</title><body style="font:17px system-ui;margin:15vh auto;max-width:26em;padding:0 1em"><p>${t}</p>`); };
        if (!pendingAuth?.transport || !q.get('code') || q.get('state') !== pendingAuth.state) { page('Die Anmeldung passt zu keiner offenen Anfrage. Bitte starte sie in Spotwerk neu.'); break; }
        try { await pendingAuth.transport.finishAuth(q.get('code')); pendingAuth = null; await mcpConnect(origin); page('Artlist ist verbunden. Du kannst dieses Fenster schließen und in Spotwerk weiterarbeiten.'); } catch { page('Die Anmeldung bei Artlist hat nicht geklappt. Bitte versuche es noch einmal.'); }
        break;
      }
      case 'POST /api/artlist/mcp/search': { const b = await readJson(req); json(res, await mcpSearch(str(b.query, 300), b.kind, origin)); break; }
      case 'GET /api/library': json(res, { path: LIBRARY, files: (await scan(LIBRARY)).sort((a, b) => a.localeCompare(b, 'de')) }); break;
      case 'GET /api/library/file': {
        const f = resolve(LIBRARY, q.get('path') ?? ''), type = AUDIO[extname(f).toLowerCase()];
        if (!f.startsWith(LIBRARY + sep) || !type) throw new Fail(403, 'Nicht erlaubt.');
        const s = await stat(f).catch(() => null);
        if (!s?.isFile()) throw new Fail(404, 'Datei nicht gefunden.');
        res.writeHead(200, { 'content-type': type, 'content-length': s.size }); createReadStream(f).pipe(res); break;
      }
      // Fernsteuerung: Fenster (events, result, file, offer) und MCP-Dienst (call, offer)
      case 'GET /api/remote/events': remote.listen(req, res); break;
      case 'POST /api/remote/result': remote.answer(JSON.parse((await body(req, 20e6)).toString())); json(res, { ok: true }); break;
      case 'POST /api/remote/file': json(res, { path: await remote.store(q.get('name') ?? 'export.bin', await body(req, 2e9)) }); break;
      case 'POST /api/remote/offer': json(res, { ticket: remote.offer(q.get('name') ?? 'datei', req.headers['content-type'] ?? 'application/octet-stream', await body(req, 2e9)) }); break;
      case 'GET /api/remote/offer': { const b = remote.fetchOffer(q.get('ticket') ?? ''); if (!b) throw new Fail(404, 'Die Datei wurde schon abgeholt.'); res.writeHead(200, { 'content-type': b.type, 'content-length': b.data.length, 'cache-control': 'no-store' }); res.end(b.data); break; }
      case 'POST /api/remote/call': {
        const b = await readJson(req);
        try { json(res, { result: await remote.call(String(b.cmd), b.args) }); } catch (e) { throw new Fail(e.code === 'KEIN_FENSTER' ? 409 : 422, e.message); }
        break;
      }
      default: throw new Fail(404, 'Unbekannte Adresse.');
    }
  } catch (e) {
    if (!(e instanceof Fail)) console.error('[spotwerk]', e?.message ?? e);
    if (!res.headersSent) json(res, { error: e instanceof Fail ? e.message : 'Unerwarteter Fehler im lokalen Dienst.' }, e instanceof Fail && e.status >= 400 && e.status < 600 ? e.status : 500); else res.end();
  }
  return true;
}
