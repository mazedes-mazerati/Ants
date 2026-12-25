/** Zustand der App: Projekt mit Rückgängig-Verlauf, Oberfläche ohne. */
import { useSyncExternalStore } from 'react';
import { produce } from 'immer';
import { type Clip, type Id, type Placement, type Project, type Track, newProject } from './model';
import { blobs, dbGet, dbPrune, dbPut } from './audio/assets';

export interface Sel { track: Id | null; slot: { track: Id; scene: number } | null; place: Id | null }
export interface UI {
  view: 'arrange' | 'session' | 'groove' | 'synth'; scene: number; link: boolean; browser: 'sounds' | 'ai' | 'artlist' | 'video'; detail: 'clip' | 'device'; sel: Sel;
  dialog: null | 'wizard' | 'export' | 'settings' | 'help'; snap: number; zoom: number; follow: boolean; toast: { text: string; kind: 'info' | 'error' } | null; busy: string | null; showBrowser: boolean;
  /** Zählt hoch, sobald nach dem Start alle Aufnahmen geladen sind. Dann zeichnen die Clips ihre Wellenformen. */ loaded: number;
}
interface State { project: Project; ui: UI; canUndo: boolean; canRedo: boolean }

let state: State = {
  project: newProject(), canUndo: false, canRedo: false,
  ui: { view: 'arrange', scene: 0, link: true, browser: 'sounds', detail: 'clip', sel: { track: null, slot: null, place: null }, dialog: null, snap: 1, zoom: 14, follow: true, toast: null, busy: null, showBrowser: true, loaded: 0 },
};
const listeners = new Set<() => void>();
let past: Project[] = [], future: Project[] = [], mergeKey = '', mergeAt = 0;
function set(next: Partial<State>) { state = { ...state, ...next, canUndo: past.length > 0, canRedo: future.length > 0 }; listeners.forEach((l) => l()); }

export const get = () => state;
export const project = () => state.project;
export const subscribe = (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); };
export function useStore<T>(sel: (s: State) => T): T { return useSyncExternalStore(subscribe, () => sel(state)); }

/** Projekt ändern. Gleiche `merge`-Schlüssel in kurzer Folge (z. B. Regler ziehen) werden ein Undo-Schritt. */
export function edit(fn: (p: Project) => void, merge = '') {
  const next = produce(state.project, (d) => { fn(d as Project); });
  if (next === state.project) return;
  const now = Date.now();
  if (!merge || merge !== mergeKey || now - mergeAt > 900) { past = [...past.slice(-120), state.project]; }
  mergeKey = merge; mergeAt = now; future = [];
  set({ project: next }); autosave();
}
export function undo() { const p = past.pop(); if (p) { future.push(state.project); mergeKey = ''; set({ project: p }); autosave(); } }
export function redo() { const p = future.pop(); if (p) { past.push(state.project); mergeKey = ''; set({ project: p }); autosave(); } }
export function replaceProject(p: Project, keepHistory = false) {
  if (keepHistory) past = [...past.slice(-120), state.project]; else past = [];
  future = []; mergeKey = '';
  set({ project: p, ui: { ...state.ui, detail: 'clip', sel: { track: p.tracks[0]?.id ?? null, slot: null, place: p.arr.filter((a) => a.track === p.tracks[0]?.id).sort((a, b) => b.len - a.len)[0]?.id ?? null } } }); autosave();
}
export function ui(patch: Partial<UI>) { set({ ui: { ...state.ui, ...patch } }); }
export function select(sel: Partial<Sel>, detail?: UI['detail']) { ui({ sel: { ...state.ui.sel, slot: null, place: null, ...sel }, ...(detail ? { detail } : {}) }); }

let toastTimer = 0;
export function toast(text: string, kind: 'info' | 'error' = 'info') {
  ui({ toast: { text, kind } }); clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ui({ toast: null }), kind === 'error' ? 9000 : 4200);
}
export async function busy<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  ui({ busy: label });
  try { return await fn(); } catch (e) { console.error(e); toast(e instanceof Error ? e.message : String(e), 'error'); return undefined; } finally { ui({ busy: null }); }
}

/* Auswahlhilfen */
export const trackById = (p: Project, id: Id | null) => p.tracks.find((t) => t.id === id);
export interface Target { track: Track; clip: Clip; place?: Placement }
export function selected(p: Project, s: Sel): Target | null {
  if (s.place) { const place = p.arr.find((a) => a.id === s.place), track = place && trackById(p, place.track); return place && track ? { track, clip: place.clip, place } : null; }
  if (s.slot) { const track = trackById(p, s.slot.track), clip = track?.slots[s.slot.scene]; return track && clip ? { track, clip } : null; }
  return null;
}
/** Den gerade ausgewählten Clip bearbeiten, egal ob er in der Session oder im Arrangement liegt. */
export function editClip(fn: (c: Clip, p: Project) => void, merge = '') {
  const s = state.ui.sel;
  edit((p) => { const t = selected(p, s); if (t) fn(t.clip, p); }, merge && `${merge}:${s.place ?? ''}${s.slot?.track ?? ''}${s.slot?.scene ?? ''}`);
}

/* Automatisch sichern */
let saveTimer = 0;
function autosave() { clearTimeout(saveTimer); saveTimer = window.setTimeout(() => void dbPut('state', 'current', JSON.stringify(state.project)), 700); }
export async function restore(): Promise<Project | null> {
  try { const s = await dbGet<string>('state', 'current'); if (!s) return null; const p = JSON.parse(s) as Project; if (p.version !== 1) return null; void dbPrune(new Set(Object.keys(p.assets))); return p; } catch { return null; }
}

const b64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(b); });
/** Projektdatei mit eingebetteten Audios. Das Video bleibt außen vor, es wäre meist zu groß. */
export async function projectFile(p: Project): Promise<Blob> {
  const files: Record<string, string> = {};
  for (const a of Object.values(p.assets)) { if (a.builtin || a.source === 'video') continue; const b = blobs.get(a.id) ?? (await dbGet<Blob>('blobs', a.id)); if (b) files[a.id] = await b64(b); }
  return new Blob([JSON.stringify({ format: 'spotwerk', project: p, files })], { type: 'application/json' });
}
export async function openProjectFile(f: Blob): Promise<Project> {
  const d = JSON.parse(await f.text()) as { format?: string; project: Project; files: Record<string, string> };
  if (d.format !== 'spotwerk' || d.project?.version !== 1) throw new Error('Das ist keine Spotwerk-Projektdatei.');
  for (const [id, url] of Object.entries(d.files)) {
    if (!url.startsWith('data:')) continue;
    const [head, body] = url.split(',', 2), bytes = Uint8Array.from(atob(body), (c) => c.charCodeAt(0)), blob = new Blob([bytes], { type: head.slice(5).split(';')[0] });
    blobs.set(id, blob); await dbPut('blobs', id, blob);
  }
  return d.project;
}
