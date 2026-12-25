import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unzip } from '../src/api';
import { zip } from '../src/audio/dsp';

const servers: Server[] = [], dir = mkdtempSync(join(tmpdir(), 'sw-api-'));
const listen = (h: (q: IncomingMessage, r: ServerResponse, body: Buffer) => unknown) => new Promise<string>((ok) => { const s = createServer(async (q, r) => { const c: Buffer[] = []; for await (const x of q) c.push(x as Buffer); await h(q, r, Buffer.concat(c)); }); servers.push(s); s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)); });
const send = (r: ServerResponse, d: unknown, status = 200) => { r.writeHead(status, { 'content-type': 'application/json' }); r.end(JSON.stringify(d)); };
let base = '', log: { url: string; method: string; headers: IncomingMessage['headers']; body: string }[] = [], mock = '';
const call = (p: string, init: RequestInit = {}) => fetch(base + p, { ...init, headers: { origin: base, 'x-spotwerk': '1', ...init.headers } });
const post = (p: string, d: unknown) => call(p, { method: 'POST', body: JSON.stringify(d) });

beforeAll(async () => {
  let session = false;
  mock = await listen(async (q, r, body) => {
    log.push({ url: q.url!, method: q.method!, headers: q.headers, body: body.toString('latin1') });
    const u = new URL(q.url!, mock);
    if (u.pathname.startsWith('/v1/') || u.pathname.startsWith('/v2/')) {
      if (q.headers['xi-api-key'] !== 'el-key') return send(r, { detail: { message: 'Invalid API key' } }, 401);
      if (u.pathname === '/v2/voices') return send(r, { voices: [{ voice_id: 'v123', name: 'Anna', labels: { language: 'de' }, preview_url: 'https://x/y.mp3' }] });
      r.writeHead(200, { 'content-type': 'audio/mpeg' }); return r.end(Buffer.from('ID3-audio'));
    }
    if (u.pathname === '/token') return q.headers.authorization === `Basic ${Buffer.from('cid:sec').toString('base64')}` ? send(r, { access_token: 'tok', token_type: 'Bearer', expires_in: 3600 }) : send(r, {}, 400);
    if (u.pathname === '/search/v1/song') return q.headers.authorization === 'Bearer tok' ? send(r, { songs: [{ id: 7, name: 'Sun', artist: { id: 1, name: 'Ben' }, url: 'https://cdn/x.mp3', bpmRate: 120, duration: 180 }], total: 1 }) : send(r, {}, 401);
    // --- MCP-Server mit OAuth (Discovery, Registrierung, PKCE)
    if (u.pathname === '/.well-known/oauth-protected-resource/mcp' || u.pathname === '/.well-known/oauth-protected-resource') return send(r, { resource: `${mock}/mcp`, authorization_servers: [mock] });
    if (u.pathname === '/.well-known/oauth-authorization-server') return send(r, { issuer: mock, authorization_endpoint: `${mock}/authorize`, token_endpoint: `${mock}/oauth`, registration_endpoint: `${mock}/register`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
    if (u.pathname === '/register') return send(r, { ...JSON.parse(body.toString()), client_id: 'dyn' }, 201);
    if (u.pathname === '/oauth') { const f = new URLSearchParams(body.toString()); return f.get('code') === 'good' && f.get('code_verifier') ? send(r, { access_token: 'mcp-tok', token_type: 'Bearer', expires_in: 3600, refresh_token: 'rt' }) : send(r, { error: 'invalid_grant' }, 400); }
    if (u.pathname === '/mcp') {
      if (q.headers.authorization !== 'Bearer mcp-tok') { r.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${mock}/.well-known/oauth-protected-resource"` }); return r.end(); }
      if (q.method !== 'POST') { r.writeHead(405); return r.end(); }
      const m = JSON.parse(body.toString()), ok = (result: unknown) => send(r, { jsonrpc: '2.0', id: m.id, result });
      if (m.method === 'initialize') { session = true; return ok({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'artlist', version: '1' } }); }
      if (m.method === 'tools/list') return ok({ tools: [{ name: 'generate_image', inputSchema: { type: 'object' } }, { name: 'search_music', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }] });
      if (m.method === 'tools/call') return ok({ content: [{ type: 'text', text: JSON.stringify({ results: [{ title: `Treffer ${m.params.arguments.query}`, artist: { name: 'Mia' }, bpm: 124, previewUrl: 'https://cdn.artlist.io/p.mp3', url: 'https://artlist.io/song/9/x' }] }) }] });
      r.writeHead(202); return r.end();
    }
    return send(r, { session }, 404);
  });
  mkdirSync(join(dir, 'lib/Pack'), { recursive: true }); writeFileSync(join(dir, 'lib/Pack/Loop_126bpm.wav'), 'RIFF'); writeFileSync(join(dir, 'lib/notiz.txt'), 'x'); writeFileSync(join(dir, 'geheim.wav'), 'nein');
  Object.assign(process.env, { SPOTWERK_CONFIG: join(dir, 'c/config.json'), SPOTWERK_LIBRARY: join(dir, 'lib'), ELEVENLABS_BASE_URL: mock, ARTLIST_BASE_URL: mock, ARTLIST_TOKEN_URL: `${mock}/token`, ARTLIST_MCP_URL: `${mock}/mcp`, ELEVENLABS_API_KEY: '', ARTLIST_CLIENT_ID: '' });
  const { handleApi } = await import('../server/api.mjs' as string);
  await new Promise<void>((ok) => { const s = createServer((q, r) => void handleApi(q, r)); servers.push(s); s.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`; ok(); }); });
});
afterAll(() => servers.forEach((s) => { s.closeAllConnections(); s.close(); }));

describe('Schutz', () => {
  it('blockt fremde Seiten und fremde Hostnamen', async () => {
    expect((await fetch(`${base}/api/settings`, { method: 'POST', body: '{}', headers: { origin: 'https://boese.example', 'x-spotwerk': '1' } })).status).toBe(403);
    expect((await fetch(`${base}/api/settings`, { method: 'POST', body: '{}', headers: { origin: base } })).status).toBe(403);
    const { request } = await import('node:http');
    const status = await new Promise((ok) => request(`${base}/api/status`, { headers: { host: 'boese.example' } }, (r) => ok(r.statusCode)).end());
    expect(status).toBe(403);
  });
  it('liest nur Audiodateien im Sample-Ordner', async () => {
    expect((await (await call('/api/library')).json()).files).toEqual(['Pack/Loop_126bpm.wav']);
    expect((await call('/api/library/file?path=Pack/Loop_126bpm.wav')).status).toBe(200);
    expect((await call(`/api/library/file?path=${encodeURIComponent('../geheim.wav')}`)).status).toBe(403);
    expect((await call('/api/library/file?path=notiz.txt')).status).toBe(403);
  });
});
describe('ElevenLabs', () => {
  it('meldet fehlenden und falschen Schlüssel verständlich', async () => {
    expect((await (await post('/api/eleven/music', { prompt: 'x' })).json()).error).toMatch(/kein ElevenLabs-Schlüssel/);
    await post('/api/settings', { elevenlabsKey: 'falsch' });
    const r = await post('/api/eleven/music', { prompt: 'x' }); expect(r.status).toBe(401); expect((await r.json()).error).toMatch(/nicht akzeptiert.*Invalid API key/);
  });
  it('schickt Anfragen genau nach SDK-Vertrag und gibt den Schlüssel nie zurück', async () => {
    await post('/api/settings', { elevenlabsKey: 'el-key' });
    expect(statSync(join(dir, 'c/config.json')).mode & 0o777).toBe(0o600);
    expect(await (await call('/api/status')).text()).not.toContain('el-key');
    log = []; expect(await (await post('/api/eleven/music', { prompt: 'House', seconds: 30 })).text()).toBe('ID3-audio');
    expect(log[0]).toMatchObject({ url: '/v1/music', method: 'POST' }); expect(JSON.parse(log[0].body)).toEqual({ prompt: 'House', music_length_ms: 30000, model_id: 'music_v2_5', force_instrumental: true });
    log = []; await post('/api/eleven/sfx', { prompt: 'Whoosh', seconds: 99, loop: true }); expect(log[0].url).toBe('/v1/sound-generation'); expect(JSON.parse(log[0].body)).toEqual({ text: 'Whoosh', loop: true, prompt_influence: 0.3, duration_seconds: 30 });
    log = []; await post('/api/eleven/voice', { prompt: 'Hallo', voice: 'v123' }); expect(log[0].url).toBe('/v1/text-to-speech/v123?output_format=mp3_44100_128'); expect(JSON.parse(log[0].body).model_id).toBe('eleven_multilingual_v2');
    expect((await post('/api/eleven/voice', { prompt: 'Hallo', voice: '../x' })).status).toBe(400);
    log = []; await call('/api/eleven/video-music?prompt=ruhig', { method: 'POST', body: 'VIDEO', headers: { 'content-type': 'video/mp4' } }); expect(log[0].url).toBe('/v1/music/video-to-music'); expect(log[0].body).toContain('name="videos"'); expect(log[0].body).toContain('ruhig');
    log = []; await call('/api/eleven/stems', { method: 'POST', body: 'WAV', headers: { 'content-type': 'audio/wav' } }); expect(log[0].url).toBe('/v1/music/stem-separation'); expect(log[0].body).toContain('six_stems_v1');
    expect((await (await call('/api/eleven/voices')).json())[0]).toMatchObject({ id: 'v123', name: 'Anna' });
  });
});
describe('Artlist', () => {
  it('Enterprise-API: Token holen und suchen', async () => {
    await post('/api/settings', { artlistId: 'cid', artlistSecret: 'sec' });
    log = []; const r = await (await call('/api/artlist/search?q=sommer')).json();
    expect(r.items[0]).toEqual({ id: '7', title: 'Sun', artist: 'Ben', bpm: 120, dur: 180, preview: 'https://cdn/x.mp3' });
    expect(log.map((l) => l.url)).toEqual(['/token', '/search/v1/song?page=1&query=sommer']);
  });
  it('MCP: Anmeldung mit PKCE, Werkzeugwahl, Treffer', async () => {
    expect((await post('/api/artlist/mcp/search', { query: 'x' })).status).toBe(401);
    const c = await (await post('/api/artlist/mcp/connect', {})).json(), u = new URL(c.url);
    expect(c.ready).toBe(false); expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(await (await fetch(`${base}/api/artlist/mcp/callback?code=good&state=falsch`)).text()).toMatch(/keiner offenen Anfrage/);
    expect(await (await fetch(`${base}/api/artlist/mcp/callback?code=good&state=${u.searchParams.get('state')}`)).text()).toMatch(/ist verbunden/);
    const s = await (await post('/api/artlist/mcp/search', { query: 'sommer', kind: 'music' })).json();
    expect(s.items[0]).toEqual({ title: 'Treffer sommer', artist: 'Mia', bpm: 124, preview: 'https://cdn.artlist.io/p.mp3', link: 'https://artlist.io/song/9/x' });
    expect((await post('/api/artlist/mcp/search', { query: 'knall', kind: 'sfx' })).status).toBe(501);
    expect(JSON.parse(readFileSync(join(dir, 'c/config.json'), 'utf8')).artlistMcp.tokens.access_token).toBe('mcp-tok');
  });
});
it('entpackt ZIP-Dateien', async () => { const f = await unzip(await zip([{ name: 'a/vocals.wav', data: new Uint8Array([1, 2, 3]) }]).arrayBuffer()); expect(f[0].name).toBe('a/vocals.wav'); expect(new Uint8Array(await f[0].blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3])); });
