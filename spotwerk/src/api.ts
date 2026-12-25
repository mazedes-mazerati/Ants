/** Verbindung zum lokalen Dienst. Ohne ihn (z. B. in der Online-Vorschau) sind KI und Artlist ausgeblendet. */
export interface Status { elevenlabs: boolean; artlistApi: boolean; artlistMcp: boolean; libraryPath: string; windows: number }
export interface Hit { id?: string; title: string; artist?: string; bpm?: number | string; dur?: number | string; preview?: string; link?: string }
export interface Voice { id: string; name: string; labels: Record<string, string>; preview?: string }

async function call(path: string, init: RequestInit = {}) {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { ...init, headers: { 'x-spotwerk': '1', ...init.headers } }); } catch { throw new Error('Der lokale Dienst antwortet nicht. Läuft Spotwerk noch im Terminal?'); }
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `Fehler ${r.status}`);
  return r;
}
const js = (data: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
export const api = {
  status: async (): Promise<Status | null> => { try { const r = await fetch('/api/status'); return r.ok && r.headers.get('content-type')?.includes('json') ? await r.json() : null; } catch { return null; } },
  settings: (d: Record<string, unknown>) => call('settings', js(d)),
  voices: async (): Promise<Voice[]> => (await call('eleven/voices')).json(),
  generate: async (kind: 'music' | 'sfx' | 'voice', d: Record<string, unknown>) => (await call(`eleven/${kind}`, js(d))).blob(),
  videoMusic: async (video: Blob, prompt: string) => (await call(`eleven/video-music?prompt=${encodeURIComponent(prompt)}`, { method: 'POST', body: video, headers: { 'content-type': video.type || 'video/mp4' } })).blob(),
  stems: async (audio: Blob) => unzip(await (await call('eleven/stems', { method: 'POST', body: audio, headers: { 'content-type': audio.type || 'audio/wav' } })).arrayBuffer()),
  artlistSearch: async (q: string): Promise<{ items: Hit[] }> => (await call(`artlist/search?q=${encodeURIComponent(q)}`)).json(),
  artlistDownload: async (id: string) => (await call(`artlist/download?id=${encodeURIComponent(id)}`)).blob(),
  mcpConnect: async (): Promise<{ ready: boolean; url?: string }> => (await call('artlist/mcp/connect', js({}))).json(),
  mcpSearch: async (query: string, kind: 'music' | 'sfx'): Promise<{ items: Hit[]; text?: string }> => (await call('artlist/mcp/search', js({ query, kind }))).json(),
  library: async (): Promise<{ path: string; files: string[] }> => (await call('library')).json(),
  libraryFile: async (path: string) => (await call(`library/file?path=${encodeURIComponent(path)}`)).blob(),
};

export async function unzip(buf: ArrayBuffer): Promise<{ name: string; blob: Blob }[]> {
  const v = new DataView(buf), out: { name: string; blob: Blob }[] = [];
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Das ZIP-Archiv ist beschädigt.');
  let o = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    const method = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true), nl = v.getUint16(o + 28, true), at = v.getUint32(o + 42, true), name = new TextDecoder().decode(new Uint8Array(buf, o + 46, nl));
    const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = new Blob([new Uint8Array(buf, start, size)]);
    if (!name.endsWith('/')) out.push({ name, blob: method === 8 ? await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : raw });
    o += 46 + nl + v.getUint16(o + 30, true) + v.getUint16(o + 32, true);
  }
  return out;
}
