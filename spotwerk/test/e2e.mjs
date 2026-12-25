// Praxistest im echten Browser gegen `npm start`: Video laden, Schnitte finden, Spot bauen, spielen, bearbeiten, exportieren, nachmessen.
// Aufruf: npm run build && npm run e2e   (braucht ffmpeg und Playwright mit Chromium)
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');

const out = new URL('./out/e2e/', import.meta.url).pathname, PORT = 4493, L = 12;
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
let bad = 0;
const ok = (name, cond, info = '') => { if (!cond) bad++; console.log(`${cond ? 'ok  ' : 'FEHL'} ${name}${info !== '' ? `  (${info})` : ''}`); };
const ff = (...a) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a], { maxBuffer: 1e9 });
const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]).toString());
const pcm = (f) => { const b = ff('-i', f, '-map', '0:a', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); };
const onset = (x, from = 0) => { for (let i = Math.round(from * 48000); i < x.length; i++) if (Math.abs(x[i]) > 0.04) return i / 48000; return -1; };
const loud = (f) => { const t = execFileSync('sh', ['-c', `ffmpeg -hide_banner -i "$1" -af ebur128=peak=true -f null - 2>&1`, 'sh', f]).toString().split('Summary:')[1]; return { I: +t.match(/I:\s+(-?[\d.]+)/)[1], tp: +t.match(/Peak:\s+(-?[\d.]+)/)[1] }; };

// Testclip: 6 Einstellungen, Schnitte passend zu 125 BPM, mit eigenem Ton
const beat = 60 / 125, cuts = [4, 8, 12, 16, 20].map((b) => b * beat), edges = [0, ...cuts, L], src = ['testsrc2', 'smptebars', 'mandelbrot', 'rgbtestsrc', 'testsrc', 'yuvtestsrc'];
ff(...src.flatMap((s, i) => ['-f', 'lavfi', '-t', String(edges[i + 1] - edges[i]), '-i', `${s}=s=640x360:r=25`]), '-f', 'lavfi', '-t', String(L), '-i', 'sine=f=330:r=48000',
  '-filter_complex', `${src.map((_, i) => `[${i}:v]format=yuv420p,setsar=1[v${i}]`).join(';')};${src.map((_, i) => `[v${i}]`).join('')}concat=n=6:v=1[v]`, '-map', '[v]', '-map', '6:a', '-c:v', 'libvpx', '-b:v', '1M', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', `${out}clip.webm`);

// Nachgebaute Dienste: ElevenLabs und Artlist (MCP mit Anmeldung), damit nichts Echtes angesprochen wird
ff('-f', 'lavfi', '-t', '3', '-i', 'sine=f=440:r=44100', '-af', 'volume=8dB', `${out}ton.wav`); for (const n of ['vocals', 'drums', 'bass']) ff('-i', `${out}ton.wav`, '-c:a', 'libmp3lame', `${out}${n}.mp3`);
execFileSync('zip', ['-jq', `${out}stems.zip`, ...['vocals', 'drums', 'bass'].map((n) => `${out}${n}.mp3`)]);
const asked = [], send = (r, d, status = 200, h = {}) => { r.writeHead(status, { 'content-type': 'application/json', ...h }); r.end(JSON.stringify(d)); };
const mock = createServer(async (q, r) => {
  const parts = []; for await (const x of q) parts.push(x);
  const text = Buffer.concat(parts).toString('latin1'), u = new URL(q.url, M); asked.push(`${q.method} ${u.pathname}`);
  if (/^\/v[12]\//.test(u.pathname)) { if (u.pathname === '/v2/voices') return send(r, { voices: [{ voice_id: 'anna1', name: 'Anna', labels: { gender: 'weiblich' } }] }); r.writeHead(200, { 'content-type': 'audio/wav' }); return r.end(readFileSync(out + (/stem/.test(u.pathname) ? 'stems.zip' : 'ton.wav'))); }
  if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return send(r, { resource: `${M}/mcp`, authorization_servers: [M] });
  if (u.pathname.startsWith('/.well-known/oauth-authorization-server')) return send(r, { issuer: M, authorization_endpoint: `${M}/authorize`, token_endpoint: `${M}/oauth`, registration_endpoint: `${M}/register`, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
  if (u.pathname === '/register') return send(r, { ...JSON.parse(text), client_id: 'dyn' }, 201);
  if (u.pathname === '/authorize') { r.writeHead(302, { location: `${u.searchParams.get('redirect_uri')}?code=good&state=${encodeURIComponent(u.searchParams.get('state') ?? '')}` }); return r.end(); }
  if (u.pathname === '/oauth') return send(r, { access_token: 'tok', token_type: 'Bearer', expires_in: 3600 });
  if (u.pathname === '/mcp') {
    if (q.headers.authorization !== 'Bearer tok') { r.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${M}/.well-known/oauth-protected-resource"` }); return r.end(); }
    if (q.method !== 'POST') { r.writeHead(405); return r.end(); }
    const m = JSON.parse(text), res = (result) => send(r, { jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return res({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'artlist', version: '1' } });
    if (m.method === 'tools/list') return res({ tools: [{ name: 'search_music', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }] });
    if (m.method === 'tools/call') return res({ content: [{ type: 'text', text: JSON.stringify({ results: [{ title: 'Night Drive', artist: { name: 'Mia' }, bpm: 124, url: 'https://artlist.io/song/9/x' }] }) }] });
    r.writeHead(202); return r.end();
  }
  send(r, {}, 404);
});
await new Promise((go) => mock.listen(0, '127.0.0.1', go)); const M = `http://127.0.0.1:${mock.address().port}`;

const srv = spawn('node', ['server/index.mjs'], { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore', env: { ...process.env, PORT: String(PORT), SPOTWERK_CONFIG: `${out}config.json`, ELEVENLABS_API_KEY: '', ELEVENLABS_BASE_URL: M, ARTLIST_MCP_URL: `${M}/mcp`, ARTLIST_BASE_URL: M, ARTLIST_CLIENT_ID: '' } });
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
for (let i = 0; i < 40; i++) { try { await fetch(`http://127.0.0.1:${PORT}/`); break; } catch { await new Promise((r) => setTimeout(r, 150)); } }

/** Jeder Ablauf bekommt ein frisches Browserprofil, alle laufen gleichzeitig. */
async function flow(title, run) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, acceptDownloads: true }), page = await ctx.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const P = (f, a) => page.evaluate(f, a), idle = () => page.waitForFunction(() => !window.spotwerk.get().ui.busy, null, { timeout: 60000 });
  const dl = async (name) => { await page.getByRole('button', { name: 'Export', exact: true }).click(); const w = page.waitForEvent('download', { timeout: 60000 }); await page.getByRole('dialog').getByRole('button', { name, exact: true }).click(); const d = await w, f = `${out}${title}_${d.suggestedFilename()}`; await d.saveAs(f); await idle(); await page.keyboard.press('Escape'); return f; };
  try {
    await page.goto(`http://127.0.0.1:${PORT}/#test`); await page.waitForFunction(() => window.spotwerk?.project().arr.length > 5);
    const demo = await P(() => { const p = spotwerk.project(); return { style: p.style, real: p.tracks.filter((t) => /^(real|cloud)-/.test(t.preset)).length }; });
    ok(`${title}: Demo-Spot nutzt echte Instrumente`, demo.style === 'signature' && demo.real >= 5, `${demo.style}, ${demo.real} Aufnahmen`);
    await P((style) => spotwerk.buildSpot({ style, length: 30, seed: 7, energy: 0.65 }, false, false), title === 'Studio' ? 'techno' : 'house'); // die Abläufe unten sind auf diesen Spot zugeschnitten
    await run({ page, P, idle, dl });
    ok(`${title}: keine Fehler in der Browser-Konsole`, !errors.length, errors.slice(0, 3).join(' | '));
  } catch (e) { bad++; console.log(`ABBRUCH ${title}:`, e.message.split('\n').slice(0, 6).join('\n')); await page.screenshot({ path: `${out}abbruch-${title}.png` }).catch(() => {}); }
  await ctx.close();
}

const VIDEO = async ({ page, P, dl }) => {
  // Video
  await page.getByRole('tab', { name: 'Video', exact: true }).click();
  const pick = page.waitForEvent('filechooser'); await page.getByRole('button', { name: /Werbeclip laden/ }).click(); await (await pick).setFiles(`${out}clip.webm`);
  await page.waitForFunction(() => spotwerk.project().video && spotwerk.project().markers.some((m) => m.kind === 'cut') && !spotwerk.get().ui.busy, null, { timeout: 60000 });
  const found = await P(() => spotwerk.project().markers.filter((m) => m.kind === 'cut').map((m) => m.time));
  ok('Alle Schnitte gefunden', found.length === cuts.length && found.every((t, i) => Math.abs(t - cuts[i]) < 0.045), found.map((t) => t.toFixed(2)).join(' ')); // der Clip hat 25 Bilder/s
  ok('Spotlänge folgt dem Video', (await P(() => spotwerk.project().length)) === L, `${await P(() => spotwerk.project().length)} s`);
  ok('Originalton liegt auf eigener Spur', await P(() => spotwerk.project().tracks.some((t) => t.name === 'Originalton' && t.role === 'sfx')));
  await page.screenshot({ path: `${out}video.png` });

  // Musik an Schnitte
  await page.getByRole('button', { name: 'Musik an Schnitte anpassen' }).click(); await page.waitForTimeout(1500);
  const fit = await P(() => ({ bpm: spotwerk.project().bpm, playing: spotwerk.engine.playing, tone: spotwerk.project().arr.some((a) => a.clip.audio) }));
  ok('Tempo trifft die Schnitte', (await page.locator('.mk.cut.hit').count()) === cuts.length, `${fit.bpm} BPM`); ok('Neuer Spot spielt sofort, Originalton bleibt', fit.playing && fit.tone);
  const drift = await P(async () => { const v = document.querySelector('.monitor video'), d = []; for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 60)); d.push(v.currentTime - (spotwerk.engine.songBeat() * 60) / spotwerk.project().bpm); } d.sort((a, b) => a - b); return { med: d[15], max: Math.max(...d.map(Math.abs)) }; });
  ok('Bild läuft synchron zur Musik', Math.abs(drift.med) < 0.06, `Median ${(drift.med * 1000).toFixed(0)} ms, höchstens ${(drift.max * 1000).toFixed(0)} ms`);
  await page.getByRole('button', { name: /Stoppen und zurück/ }).click();

  // Export mit genau einem Schlag bei Beat 8, um Zeitlage und Pegel zu messen
  await P(() => spotwerk.edit((p) => { p.bpm = 120; const d = p.tracks.find((t) => t.kind === 'drums'); p.tracks = [d]; Object.assign(d, { rev: 0, dly: 0, vol: 0, mute: false }); p.arr = [{ id: 'x', track: d.id, start: 8, len: 8, clip: { id: 'c', name: 'Test', color: 0, len: 2, loop: true, notes: [{ p: 36, s: 0, l: 0.25, v: 1 }] } }]; }));
  const wav = await dl('WAV'), w = pcm(wav), ws = probe(wav);
  ok('WAV ist 48 kHz, 24 Bit, stereo', ws.streams[0].codec_name === 'pcm_s24le' && ws.streams[0].sample_rate === '48000' && ws.streams[0].channels === 2); ok('WAV ist exakt so lang wie der Spot', w.length === Math.round((await P(() => spotwerk.project().length)) * 48000), `${w.length} Samples`);
  ok('Schlag sitzt im WAV auf Beat 8 (4,000 s)', Math.abs(onset(w) - 4) < 0.003, `${onset(w).toFixed(4)} s`);
  const vid = await dl('Video'), vs = probe(vid), v = pcm(vid), a0 = vs.streams.find((s) => s.codec_type === 'audio');
  ok('Video hat Bild und Ton', vs.streams.length === 2, `${vs.streams.map((s) => s.codec_name).join(' + ')}, ${(+vs.format.duration).toFixed(2)} s`); ok('Schlag sitzt im Video auf 4,000 s', Math.abs(onset(v) + +a0.start_time - 4) < 0.012, `${(onset(v) + +a0.start_time).toFixed(4)} s`);
  const frames = (f) => ff('-i', f, '-map', '0:v', '-c', 'copy', '-f', 'framemd5', '-').toString().split('\n').filter((l) => l && l[0] !== '#').map((l) => l.split(',').pop().trim());
  const fa = frames(`${out}clip.webm`), fb = frames(vid); ok('Bild wurde unverändert übernommen', fb.length >= fa.length - 1 && fb.every((h, i) => h === fa[i]), `${fb.length} von ${fa.length} Bildern identisch`);

  // Kompletter Spot: Lautheit für Web und TV
  await page.keyboard.press('Control+z'); // zurück zum vollen Spot
  const full = await dl('WAV'), web = loud(full); ok('Web-Export trifft −14 LUFS', Math.abs(web.I + 14) < 0.3 && web.tp <= -0.8, `${web.I} LUFS, ${web.tp} dBTP`);
  await page.getByRole('button', { name: 'Export', exact: true }).click(); await page.getByRole('radio', { name: /TV Europa/ }).click(); await page.keyboard.press('Escape');
  const tvf = await dl('WAV'), tv = loud(tvf); ok('TV-Export trifft −23 LUFS', Math.abs(tv.I + 23) < 0.3 && tv.tp <= -0.8, `${tv.I} LUFS, ${tv.tp} dBTP`);
  const zip = await dl('ZIP'), list = execFileSync('unzip', ['-l', zip]).toString(); ok('Einzelspuren samt Rechtenachweis im ZIP', /Rechtenachweis\.txt/.test(list) && (list.match(/\.wav/g) ?? []).length > 3, `${(list.match(/\.wav/g) ?? []).length} WAVs`);
  execFileSync('unzip', ['-tq', zip]);

  await page.waitForTimeout(900); await page.reload();
  await page.waitForFunction(() => document.querySelector('.monitor video')?.readyState > 0, null, { timeout: 8000 }).then(() => ok('Video ist nach dem Neuladen noch da', true), () => ok('Video ist nach dem Neuladen noch da', false));
};
const STUDIO = async ({ page, P, idle }) => {
  ok('Demo-Spot liegt beim ersten Start bereit', (await page.locator('.clip').count()) > 10, `${await page.locator('.clip').count()} Clips`);

  // Wiedergabe
  await page.keyboard.press('Space'); await page.waitForTimeout(1600);
  const live = await P(() => ({ b: spotwerk.engine.songBeat(), l: spotwerk.engine.momentary() }));
  ok('Leertaste spielt ab', live.b > 1.5 && live.b < 4.5, `Beat ${live.b.toFixed(2)}`); ok('Es kommt Ton heraus', live.l > -40 && live.l < -5, `${live.l.toFixed(1)} LUFS`);
  await page.keyboard.press('Space');

  // Bearbeiten
  const n0 = await P(() => spotwerk.project().arr.length), pair = () => P(() => { const l = spotwerk.project().arr.filter((a) => a.clip.name === 'Drums Intro'); return l.map((a) => a.start).join(', '); }); await page.locator('.clip', { hasText: 'Drums Intro' }).click(); await page.keyboard.press('Control+d'); ok('Clip verdoppeln legt die Kopie direkt dahinter', (await pair()) === '0, 16', `Beats ${await pair()}`);
  await page.keyboard.press('Control+z'); ok('Rückgängig', (await P(() => spotwerk.project().arr.length)) === n0);
  await page.locator('.clip').first().click(); const kicks = () => P(() => { const s = spotwerk.get().ui.sel; return spotwerk.project().arr.find((a) => a.id === s.place).clip.notes.length; }), k0 = await kicks(), g = await page.locator('.grid.drum').boundingBox();
  await page.mouse.click(g.x + 5 * 12.2, g.y + 19 * 7 + 9); const k1 = await kicks(); ok('Schlag per Klick setzen', k1 === k0 + 1, `${k0} → ${k1}`); await page.mouse.click(g.x + 5 * 12.2, g.y + 19 * 7 + 9); ok('Schlag per Klick löschen', (await kicks()) === k0);
  const c = page.locator('.clip', { hasText: 'Riser' }).first(), b = await c.boundingBox(), r0 = await P(() => spotwerk.project().arr.find((a) => a.clip.name === 'Riser').start); await page.mouse.move(b.x + b.width / 2, b.y + 20); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + 60, b.y + 20, { steps: 5 }); await page.mouse.up(); const r1 = await P(() => spotwerk.project().arr.find((a) => a.clip.name === 'Riser').start); ok('Clip mit der Maus verschieben', r1 > r0 && r1 % 1 === 0, `Beat ${r0} → ${r1}`);

  // Sound aus der Bibliothek
  await page.getByRole('tab', { name: 'Sounds' }).click(); await page.getByLabel('Klang suchen').fill('loop'); const t0 = await P(() => spotwerk.project().tracks.length), row = page.locator('.item').first(); await row.hover(); await row.getByRole('button', { name: /einfügen/ }).click(); await idle();
  ok('CC0-Loop einfügen, passt sich dem Tempo an', await P((n) => spotwerk.project().tracks.length === n + 1 && spotwerk.project().arr.at(-1).clip.audio?.mode === 'stretch', t0));

  // Glas: Gruppe finden, vorhören, auf eine Spur legen
  await page.getByLabel('Klang suchen').fill('glas'); const glas = page.locator('.list').getByRole('heading', { name: 'Glas', exact: true }); await glas.waitFor(); const names = await glas.locator('xpath=following-sibling::ul[1]').locator('.item').count(); ok('Suche nach Glas zeigt alle Glasklänge und das Kit', names === 9 && (await page.locator('.item', { hasText: 'Glas Kit' }).count()) === 1, `${names} Klänge`);
  await page.getByRole('button', { name: 'Glasharmonika anhören' }).click(); ok('Glasharmonika lässt sich vorhören', await page.waitForFunction(() => performance.getEntriesByType('resource').some((r) => r.name.includes('/instruments/harmonika/') && r.responseStatus === 200), null, { timeout: 8000 }).then(() => true, () => false));
  for (const [n, id] of [['Kristallglas', 'glas-kristall'], ['Glas Kit', 'kit-glas']]) { const r = page.locator('.item', { hasText: n }).first(); await r.hover(); await r.getByRole('button', { name: /einfügen/ }).click(); await idle(); ok(`${n} liegt auf einer Spur`, await P((q) => spotwerk.project().tracks.some((t) => t.preset === q), id)); }

  // Session: Szene starten, aufnehmen
  await page.getByRole('radio', { name: 'Session' }).click(); await page.getByRole('button', { name: 'Szene Aufbau starten' }).click(); await page.waitForTimeout(700); ok('Szene startet', (await page.locator('.slot.now').count()) >= 2, `${await page.locator('.slot.now').count()} Clips laufen`);
  await page.screenshot({ path: `${out}session.png` });
  await page.getByRole('button', { name: /^Aufnahme/ }).click(); await page.getByRole('button', { name: 'Szene Höhepunkt starten' }).click(); await page.waitForTimeout(3500); const before = await P(() => JSON.stringify(spotwerk.project().arr)); await page.getByRole('button', { name: /^Aufnahme/ }).click(); ok('Aufnahme landet im Arrangement', (await P(() => JSON.stringify(spotwerk.project().arr))) !== before);
  await page.getByRole('button', { name: /Stoppen und zurück/ }).click();

  // Sichern, neu laden, öffnen
  await page.waitForTimeout(900); const name = await P(() => spotwerk.project().name), sig = await P(() => JSON.stringify(spotwerk.project())); await page.reload(); await page.waitForFunction(() => window.spotwerk?.project().arr.length > 0); ok('Projekt ist nach dem Neuladen noch da', (await P(() => JSON.stringify(spotwerk.project()))) === sig, name);
  const sv = page.waitForEvent('download'); await page.locator('body').press('Control+s'); const pf = out + 'projekt.spotwerk'; await (await sv).saveAs(pf); await page.locator('.brand').click(); await page.getByRole('button', { name: 'Neues leeres Projekt' }).click(); ok('Leeres Projekt zeigt Starthilfe', await page.getByRole('heading', { name: 'Leeres Projekt' }).isVisible());
  await page.locator('.brand').click(); const fc = page.waitForEvent('filechooser'); await page.getByRole('button', { name: 'Projekt öffnen' }).click(); await (await fc).setFiles(pf); await page.waitForFunction(() => spotwerk.project().arr.length > 0); ok('Projektdatei lässt sich wieder öffnen', (await P(() => spotwerk.project().name)) === name, `${(readFileSync(pf).length / 1024).toFixed(0)} KB`);
};
const DIENSTE = async ({ page, P, idle }) => {
  // KI: ohne Schlüssel führt der Tab zu den Einstellungen
  await page.getByRole('tab', { name: 'KI', exact: true }).click(); await page.getByRole('button', { name: 'Schlüssel eintragen' }).click();
  await page.getByLabel('ElevenLabs API-Schlüssel').fill('test'); await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).first().click(); await idle(); await page.keyboard.press('Escape');
  const tab = page.getByRole('radio', { name: 'Musik', exact: true }).first(); await tab.waitFor(); ok('Schlüssel eintragen schaltet die KI frei', true);
  await page.getByRole('button', { name: 'Vorschlag passend zum Projekt' }).click(); ok('Prompt-Vorschlag nennt Stil, Tempo und Tonart', /House.*128 BPM.*A Moll/.test(await page.getByLabel('Beschreibung').inputValue())); await page.getByRole('button', { name: 'Erzeugen', exact: true }).click(); await idle();
  ok('KI-Musik liegt auf eigener Spur', await P(() => spotwerk.project().tracks.some((t) => t.name === 'KI-Musik') && Object.values(spotwerk.project().assets).some((a) => a.source === 'elevenlabs' && a.prompt)));
  await page.getByRole('button', { name: 'In Einzelspuren zerlegen (KI)' }).click(); await idle(); ok('Stem-Trennung legt Spuren an und stellt das Original stumm', await P(() => ['Gesang', 'Drums', 'Bass'].every((n) => spotwerk.project().tracks.filter((t) => t.kind === 'audio').some((t) => t.name === n)) && spotwerk.project().tracks.find((t) => t.name === 'KI-Musik').mute));
  await page.getByRole('radio', { name: 'Sprecher' }).click(); await page.getByRole('option', { name: /Anna/ }).waitFor({ state: 'attached' }); await page.locator('textarea').fill('Jetzt neu.'); await P(() => spotwerk.engine.seek(20)); await page.getByRole('button', { name: 'Einsprechen lassen' }).click(); await idle();
  // Absenkung: Musik muss unter der Stimme leiser werden
  const duck = await P(async () => { const { project, edit, mixdown } = spotwerk, bpm = project().bpm, at = (20 * 60) / bpm; edit((p) => { const v = p.tracks.find((t) => t.role === 'voice'), m = p.tracks.find((t) => t.preset === 'real-piano'); p.tracks = [m, v]; m.pump = 0; p.arr = [...p.arr.filter((a) => a.track === v.id), { id: 'f', track: m.id, start: 0, len: 64, clip: { id: 'fc', name: 'F', color: 0, len: 1, loop: true, notes: [60, 64, 67].map((n) => ({ p: n, s: 0, l: 0.9, v: 0.8 })) } }]; }); const p = project(), m = p.tracks[0].id, rms = (c, a, b) => { let s = 0; for (let i = a * 48000 | 0; i < b * 48000; i++) s += c[0][i] ** 2; return 10 * Math.log10(s); }, x = await mixdown(p, at + 5, m); return { start: at, under: rms(x, at + 0.8, at + 2.4) - rms(x, at - 2.4, at - 0.8), role: p.tracks[1].role }; });
  ok('Musik senkt sich unter der Stimme ab', duck.role === 'voice' && duck.under < -6 && duck.under > -14, `${duck.under.toFixed(1)} dB`);
  // Artlist: Anmeldung in neuem Fenster, dann Suche
  await page.getByRole('tab', { name: 'Artlist' }).click(); const pop = page.waitForEvent('popup'); await page.getByRole('button', { name: 'Mit Artlist verbinden' }).click(); await (await pop).waitForLoadState(); await page.getByLabel('Artlist durchsuchen').waitFor({ timeout: 10000 }); ok('Artlist-Anmeldung verbindet', true);
  await page.getByLabel('Artlist durchsuchen').fill('tech house'); await page.getByRole('button', { name: 'Suchen', exact: true }).click(); await page.getByText('Night Drive').waitFor(); ok('Artlist-Suche zeigt Treffer mit Link', (await page.getByRole('link', { name: 'Öffnen' }).getAttribute('href')) === 'https://artlist.io/song/9/x');
  await page.screenshot({ path: `${out}artlist.png` });
  const fc = page.waitForEvent('filechooser'); await page.getByRole('button', { name: /Download hier ablegen/ }).click(); await (await fc).setFiles(`${out}drums.mp3`); await idle(); ok('Artlist-Download wird mit Herkunft vermerkt', await P(() => Object.values(spotwerk.project().assets).some((a) => a.source === 'artlist')));
  await page.getByRole('button', { name: 'Export', exact: true }).click(); await page.getByRole('radio', { name: /TV Europa/ }).click(); ok('Export warnt vor fehlender Artlist-Lizenz', await page.getByText(/Pro-Lizenz \(oder höher\)/).isVisible());
  ok('Es wurde nur der Nachbau angesprochen', asked.some((x) => x.includes('/v1/music')) && asked.some((x) => x.includes('/mcp')), `${asked.length} Anfragen`);
};
const GROOVE = async ({ page, P, idle }) => {
  // House-Track über den Assistenten, wie es ein Nutzer tut
  await page.getByRole('button', { name: 'Spot-Assistent' }).click(); const D = page.getByRole('dialog'); await D.getByRole('radio', { name: /^Tech House/ }).click(); await D.getByRole('radio', { name: '3 min' }).click(); await D.getByRole('button', { name: 'Tech House bauen' }).click();
  await page.waitForFunction(() => spotwerk.engine.playing, null, { timeout: 20000 }); const t = await P(() => { const p = spotwerk.project(); return { style: p.style, len: p.length, moves: p.moves.length, kit: p.tracks[0].preset }; }); ok('Assistent baut einen ganzen Tech-House-Track', t.style === 'techhouse' && t.len === 180 && t.moves > 3 && t.kit === 'kit-tech', JSON.stringify(t));
  // In die Groove-Ansicht, während die Musik läuft
  await page.getByRole('radio', { name: 'Groove', exact: true }).click(); await page.waitForFunction(() => [...spotwerk.engine.live.values()].some((l) => l), null, { timeout: 6000 }); ok('Groove-Ansicht übernimmt die laufende Szene', await P(() => spotwerk.engine.playing && spotwerk.project().scenes[spotwerk.get().ui.scene] === 'Intro'));
  await page.getByRole('button', { name: 'Höhepunkt', exact: true }).click(); await page.waitForFunction(() => [...spotwerk.engine.live.values()].some((l) => l?.scene === spotwerk.get().ui.scene), null, { timeout: 6000 }); ok('Szenenwechsel im Takt', true);
  const spur = (n) => page.locator('.tn', { hasText: n }).first(), st = (i) => page.locator('.st16 button').nth(i), slot = (n) => P((n) => { const s = spotwerk, t = s.project().tracks.find((x) => x.name === n), c = t.slots[s.get().ui.scene]; return { notes: c.notes, len: c.len, arr: s.project().arr.filter((a) => a.track === t.id && a.clip.name === c.name).map((a) => a.clip.notes) }; }, n);
  // Schritte setzen und löschen, das Arrangement zieht mit
  await spur('Percussion').click(); await page.locator('.barsel button').first().click(); await page.locator('.pd button', { hasText: 'Tom' }).click(); await st(6).click(); let c = await slot('Percussion'); const tom = (l) => l.filter((n) => n.p === 45 && Math.abs(n.s - 1.5) < 0.01).length;
  ok('Schritt setzen ändert Szene und Arrangement', tom(c.notes) === 1 && c.arr.length > 0 && c.arr.every((l) => tom(l) === 1), `${c.arr.length} Stellen`);
  await st(6).click(); c = await slot('Percussion'); ok('Noch ein Tipp löscht ihn überall', tom(c.notes) === 0 && c.arr.every((l) => tom(l) === 0));
  await st(6).click(); const b6 = await st(6).boundingBox(); await page.mouse.move(b6.x + 20, b6.y + 40); await page.mouse.down(); await page.mouse.move(b6.x + 21, b6.y + 80, { steps: 5 }); await page.mouse.up(); c = await slot('Percussion'); ok('Senkrecht ziehen ändert die Kraft', c.notes.find((n) => n.p === 45 && n.s === 1.5)?.v < 0.6, String(c.notes.find((n) => n.p === 45 && n.s === 1.5)?.v));
  // Feinschliff: langer Druck öffnet den Schritt, die Regler gehören dann ihm
  await page.mouse.move(b6.x + 20, b6.y + 40); await page.mouse.down(); await page.waitForTimeout(480); await page.mouse.up(); ok('Lang drücken öffnet den Schritt', await page.getByRole('heading', { name: 'Schritt 7' }).isVisible());
  await page.getByRole('slider', { name: 'Wirbel' }).focus(); for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowUp'); await page.getByRole('slider', { name: 'Runde' }).focus(); for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp'); c = await slot('Percussion'); const f = c.notes.find((n) => n.p === 45 && n.s === 1.5); ok('Regler gelten nur für diesen Schritt', f.rep > 1 && f.every?.length === 2 && c.notes.filter((n) => n.p !== 45).every((n) => n.p !== 45 || !n.rep), JSON.stringify(f));
  await page.screenshot({ path: `${out}groove.png` }); await page.keyboard.press('Escape'); ok('Esc beendet den Feinschliff', await page.getByRole('region', { name: 'Groove' }).getByRole('heading', { name: 'Percussion' }).isVisible());
  // Regler, Fader, Klangwechsel, Muster verdoppeln
  await spur('Bass').click(); await page.getByRole('slider', { name: 'Helligkeit' }).focus(); for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowUp'); const rail = await page.locator('.rail').boundingBox(); await page.mouse.move(rail.x + 20, rail.y + rail.height / 2); await page.mouse.down(); await page.mouse.move(rail.x + 20, rail.y + rail.height / 2 + 60, { steps: 4 }); await page.mouse.up();
  const bs = await P(() => { const t = spotwerk.project().tracks.find((x) => x.name === 'Bass'); return [t.macros.cut, t.fx.filter]; }); ok('Regler und Fader formen den Klang', bs[0] > 0.6 && bs[1] < -0.2, bs.map((x) => x?.toFixed(2)).join(' / '));
  const l0 = (await slot('Bass')).len; await page.getByRole('button', { name: '½' }).click(); await page.getByRole('button', { name: '×2' }).click(); ok('Muster halbieren und verdoppeln', (await slot('Bass')).len === l0, `${l0} Beats`);
  // Ton-Pads geben neuen Schritten ihren Ton
  await page.locator('.pd.keys button').nth(2).click(); const free = await P(() => [...document.querySelectorAll('.st16 button')].findIndex((b) => b.getAttribute('aria-pressed') === 'false')); await st(free).click(); ok('Neuer Schritt nimmt den zuletzt gespielten Ton', (await st(free).innerText()).includes((await page.locator('.pd.keys button').nth(2).innerText()).trim()), (await st(free).innerText()).replace(/\s+/g, ' '));
  // Griffe: halten, loslassen, per Taste, einrasten
  const grip = page.locator('[data-grip=low]'), gb = await grip.boundingBox(), low = () => P(() => { const h = spotwerk.engine; return h.pressed.has('low'); }); await page.mouse.move(gb.x + 30, gb.y + 20); await page.mouse.down(); await page.waitForTimeout(120); const held = await low(); await page.mouse.up(); ok('Griff wirkt nur solange er gehalten wird', held && !(await low()));
  await page.keyboard.down('1'); const k1 = await low(); await page.keyboard.up('1'); ok('Zifferntaste hält den Griff', k1 && !(await low())); await page.waitForTimeout(400); await grip.dblclick(); ok('Doppelt tippen rastet ein', await low()); await grip.click(); ok('Noch ein Tipp löst ihn', !(await low()));
  const quiet = await P(async () => { const e = spotwerk.engine, lo = () => { const a = e.ctx.createAnalyser(); return a; }, an = lo(); an.fftSize = 8192; an.smoothingTimeConstant = 0; e.rig.master.connect(an); const lvl = async () => { let m = -200; for (let i = 0; i < 12; i++) { await new Promise((r) => setTimeout(r, 90)); const d = new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(d); m = Math.max(m, ...d.slice(6, 14)); } return m; }; await lvl(); const a = await lvl(); e.hold('low'); await new Promise((r) => setTimeout(r, 250)); const b = await lvl(); e.release('low'); await new Promise((r) => setTimeout(r, 250)); const c = await lvl(); return [a, b, c]; }); ok('„Bass raus“ nimmt die Tiefen weg und gibt sie zurück', quiet[1] < quiet[0] - 10 && Math.abs(quiet[2] - quiet[0]) < 6, quiet.map((x) => x.toFixed(0)).join(' / ') + ' dB');
  // Festhalten: Kopie, Original bleibt
  const before = await P(() => ({ s: spotwerk.get().ui.scene, n: JSON.stringify(spotwerk.project().tracks.map((t) => t.slots[spotwerk.get().ui.scene]?.notes)), arr: JSON.stringify(spotwerk.project().arr) })); await page.getByRole('button', { name: 'Festhalten' }).click(); await spur('Kick').click(); await page.locator('.barsel button').first().click(); await st(2).click();
  const after = await P((s) => ({ now: spotwerk.project().scenes[spotwerk.get().ui.scene], n: JSON.stringify(spotwerk.project().tracks.map((t) => t.slots[s]?.notes)), arr: JSON.stringify(spotwerk.project().arr), run: [...spotwerk.engine.live.values()].some((l) => l?.scene === spotwerk.get().ui.scene) }), before.s); ok('Festhalten: Kopie läuft weiter, Original und Arrangement bleiben', after.now === 'Höhepunkt 2' && after.n === before.n && after.arr === before.arr && after.run, after.now);
  // Tonlage verschieben, dann alles zurück
  await page.getByRole('radio', { name: 'Timing' }).click(); const key = await P(() => [spotwerk.project().root, spotwerk.project().tracks.find((t) => t.name === 'Bass').slots[3].notes[0].p]); await page.getByRole('slider', { name: 'Tonlage' }).focus(); await page.keyboard.press(key[0] > 5 ? 'ArrowDown' : 'ArrowUp'); await page.keyboard.press(key[0] > 5 ? 'ArrowDown' : 'ArrowUp');
  const key2 = await P(() => [spotwerk.project().root, spotwerk.project().tracks.find((t) => t.name === 'Bass').slots[3].notes[0].p]); ok('Tonlage nimmt alle Töne mit', key2[0] !== key[0] && Math.abs(key2[1] - key[1]) === Math.abs(key2[0] - key[0]), `${key} → ${key2}`);
  // Anhängen und zurück ins Arrangement
  const L0 = await P(() => spotwerk.project().length); await page.getByRole('button', { name: 'Anhängen' }).click(); ok('Anhängen verlängert den Track', (await P(() => spotwerk.project().length)) > L0 + 10); await page.getByRole('button', { name: 'Zurück zum Arrangement' }).click(); ok('Zurück im Arrangement läuft es weiter', await P(() => spotwerk.engine.playing && !spotwerk.engine.live.size));
  // Griff aufnehmen und im Arrangement bearbeiten
  await page.getByRole('radio', { name: 'Arrangement', exact: true }).click(); const m0 = await P(() => spotwerk.project().moves.length); await page.getByRole('button', { name: /^Aufnahme/ }).click(); await page.keyboard.down('2'); await page.waitForTimeout(700); await page.keyboard.up('2'); await page.getByRole('button', { name: /^Aufnahme/ }).click(); const rec = await P(() => spotwerk.project().moves.at(-1)); ok('Griff wird aufgenommen', (await P(() => spotwerk.project().moves.length)) === m0 + 1 && rec.kind === 'close' && rec.len > 0.5, JSON.stringify(rec));
  await page.getByRole('button', { name: /Stoppen und zurück/ }).click(); await page.locator('.mv').first().focus(); await page.keyboard.press('Delete'); ok('Griff lässt sich löschen', (await P(() => spotwerk.project().moves.length)) === m0); await page.getByLabel('Griff an der Abspielstelle einfügen').selectOption('echo'); ok('Griff lässt sich einfügen', await P(() => spotwerk.project().moves.at(-1).kind === 'echo')); await idle();
};
const SYNTHS = async ({ page, P, idle }) => {
  const sel = () => P(() => { const s = spotwerk, t = s.project().tracks.find((x) => x.id === s.get().ui.sel.track); return { id: t.id, preset: t.preset, synth: t.synth ?? null }; }), level = () => P(async () => { const e = spotwerk.engine, id = spotwerk.get().ui.sel.track; let m = 0; for (let i = 0; i < 12; i++) { await new Promise((r) => setTimeout(r, 40)); m = Math.max(m, e.level(id)); } return m; });
  const mid = async (l) => { const b = await l.locator('i').first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; }, jack = (k) => page.locator(`[data-jack="${k}"]`), pull = async (a, b) => { const [x, y] = await mid(jack(a)), [u, v] = await mid(jack(b)); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move((x + u) / 2, (y + v) / 2, { steps: 4 }); await page.mouse.move(u, v, { steps: 4 }); await page.mouse.up(); };
  await page.getByRole('radio', { name: 'Synths', exact: true }).click(); const two = page.getByRole('button', { name: 'Auf neuer Spur' }); ok('Synths-Ansicht bietet beide Pulte an', (await two.count()) === 2); await two.first().click(); const s0 = await sel(); ok('Pult 26 liegt auf einer neuen Spur', s0.preset === 'p26-bass' && (await page.getByRole('heading', { name: 'Pult 26' }).isVisible()));
  await page.waitForTimeout(500); await page.keyboard.down('a'); const l1 = await level(); await page.keyboard.up('a'); await page.waitForTimeout(700); const l0 = await level(); ok('Computertastatur spielt es, danach ist Ruhe', l1 > 0.02 && l0 < 0.001, `${l1.toFixed(3)} / ${l0.toFixed(5)}`);
  const key = await page.locator('.wk').nth(4).boundingBox(); await page.mouse.move(key.x + 10, key.y + key.height - 12); await page.mouse.down(); const l2 = await level(); const k2 = await page.locator('.wk').nth(9).boundingBox(); await page.mouse.move(k2.x + 10, k2.y + k2.height - 12, { steps: 8 }); const l3 = await level(); await page.mouse.up(); await page.waitForTimeout(700); ok('Klaviatur spielt und gleitet weiter', l2 > 0.02 && l3 > 0.02 && (await level()) < 0.001, `${l2.toFixed(3)} / ${l3.toFixed(3)}`);
  // Schieber, Kabel ziehen, antippen, abbrechen
  const cut = page.locator('.mod', { hasText: 'VCF' }).getByRole('slider', { name: 'Frequenz' }), cb = await cut.boundingBox(); await page.mouse.move(cb.x + cb.width / 2, cb.y + 40); await page.mouse.down(); await page.mouse.move(cb.x + cb.width / 2, cb.y + 10, { steps: 4 }); await page.mouse.up(); const s1 = await sel(); ok('Schieber ändert nur diesen Regler', Object.keys(s1.synth?.p ?? {}).length === 1 && s1.synth.p.cut !== undefined, JSON.stringify(s1.synth));
  await page.keyboard.press('Control+z'); ok('Strg+Z nimmt den Schieber zurück', !(await sel()).synth?.p?.cut); const n0 = await page.locator('.wires g').count(); await pull('out:sh', 'in:fc3'); const s2 = await sel(); ok('Kabel ziehen steckt es', s2.synth?.c.some((c) => c.join() === 'sh,fc3') && (await page.locator('.wires g').count()) === n0 + 1);
  await page.screenshot({ path: `${out}pult26.png` }); await jack('in:fc3').click(); await page.keyboard.press('Escape'); ok('Antippen zieht das Kabel, Esc legt es weg', !(await sel()).synth.c.some((c) => c[1] === 'fc3') && (await page.locator('.jk.hot').count()) === 0); await jack('out:noise').click(); await jack('in:fc3').click(); ok('Antippen steckt ebenso', (await sel()).synth.c.some((c) => c.join() === 'noise,fc3'));
  await page.getByRole('button', { name: 'Klang zurücksetzen' }).click(); ok('Zurücksetzen stellt den Klang wieder her', !(await sel()).synth); await page.getByRole('button', { name: 'Würfeln' }).click(); const s3 = await sel(); ok('Würfeln ändert viele Regler', Object.keys(s3.synth.p).length > 8, `${Object.keys(s3.synth.p).length}`);
  // Pult 20
  await page.getByLabel('Klang', { exact: true }).selectOption('p20-acid'); const s4 = await sel(); ok('Klangwechsel tauscht das ganze Pult', s4.preset === 'p20-acid' && !s4.synth && (await page.getByRole('heading', { name: 'Pult 20' }).isVisible())); await page.waitForTimeout(300); await page.keyboard.down('a'); const l4 = await level(); ok('Pult 20 klingt', l4 > 0.02, l4.toFixed(3)); await pull('out:sh', 'in:lcf'); await page.keyboard.up('a'); ok('Kabel im Steckfeld', (await sel()).synth?.c.some((c) => c.join() === 'sh,lcf')); await page.screenshot({ path: `${out}pult20.png` });
  // Im Arrangement: hörbar, Export wiederholbar, Kabel verändert auch den Export
  const r = await P(async () => {
    const { project, edit, mixdown, get } = spotwerk, id = get().ui.sel.track, notes = [[33, 0, 0.4], [33, 0.5, 0.4], [45, 1, 0.9], [36, 2, 0.4], [33, 2.5, 1.4]].map(([p, s, l], i) => ({ id: `n${i}`, p, s, l, v: 0.8 })); edit((p) => { p.arr.push({ id: 'pult', track: id, start: 0, len: 8, clip: { id: 'pc', name: 'Pult', color: 0, len: 4, loop: true, notes } }); });
    const solo = structuredClone(project()); solo.tracks = solo.tracks.filter((t) => t.id === id); solo.arr = solo.arr.filter((a) => a.track === id); solo.moves = []; const bare = structuredClone(solo); delete bare.tracks[0].synth; const [a, b, c] = [(await mixdown(solo, 4))[0], (await mixdown(solo, 4))[0], (await mixdown(bare, 4))[0]], d = (x, y) => { let m = 0; for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - y[i])); return m; }; return { pk: d(a, new Float32Array(a.length)), same: d(a, b), cable: d(a, c) };
  }); ok('Export enthält das Pult, jedes Mal gleich', r.pk > 0.05 && r.same < 1e-6 && r.cable > 0.02, JSON.stringify(r));
  await P(() => { const { edit, get, engine } = spotwerk, id = get().ui.sel.track; edit((p) => { p.tracks.find((t) => t.id === id).solo = true; }); engine.seek(0); void engine.play(); }); await page.waitForFunction(() => spotwerk.engine.playing, null, { timeout: 20000 }); const l5 = await level(); await P(() => spotwerk.engine.stop()); await page.waitForTimeout(500); ok('Spielt im Arrangement und stoppt mit', l5 > 0.02 && (await level()) < 0.001, l5.toFixed(3));
  // Wege dorthin: Vorhören in der Bibliothek, Knopf im Gerätefeld
  await page.getByRole('radio', { name: 'Arrangement', exact: true }).click(); ok('Gerätefeld öffnet das Pult', await page.getByRole('button', { name: 'Pult öffnen' }).isVisible()); await page.getByRole('tab', { name: 'Klänge' }).click().catch(() => {}); await page.getByLabel('Klang suchen').fill('MS-20'); ok('Suche nach MS-20 findet die Klänge', await page.getByText('20 Kreischer', { exact: true }).first().isVisible()); await page.getByRole('button', { name: 'Pult öffnen' }).click(); ok('Zurück am Pult', await page.getByRole('heading', { name: 'Pult 20' }).isVisible()); void idle;
};
const jobs = { Synths: SYNTHS, Video: VIDEO, Studio: STUDIO, Dienste: DIENSTE, Groove: GROOVE }, only = process.argv.slice(2);
await Promise.all(Object.entries(jobs).filter(([n]) => !only.length || only.includes(n)).map(([n, f]) => flow(n, f)));
await browser.close(); srv.kill(); mock.closeAllConnections(); mock.close();
console.log(bad ? `\n${bad} Prüfungen fehlgeschlagen` : '\nAlles in Ordnung'); process.exit(bad ? 1 : 0);
