import { loadAll } from './audio/assets';
import { engine } from './audio/engine';
import { fitZoom } from './actions';
import { busy, openProjectFile, project, replaceProject, toast, ui } from './store';

/** Fertige Stücke liegen neben der Seite: stuecke/index.json plus eine Projektdatei je Stück. Fehlt der Ordner, gibt es einfach keine. */
export interface Piece { id: string; name: string; /** Ein Sample, das nur in diesem Stück steckt: So erkennt man, dass es schon offen ist. */ asset: string }
let list: Promise<Piece[]> | undefined;
export const pieces = (): Promise<Piece[]> => (list ??= fetch('stuecke/index.json').then((r) => (r.ok ? r.json() : [])).catch(() => []));
/** Das Stück aus dem Link, z. B. …#kellerstrom, außer es ist schon offen: Eigene Änderungen daran bleiben dann stehen. */
export async function linkedPiece() { const id = location.hash.slice(1); return id ? (await pieces()).find((x) => x.id === id && !project().assets[x.asset]) : undefined; }

export const openPiece = (x: Piece) => busy(`„${x.name}“ wird geladen …`, async () => {
  const r = await fetch(`stuecke/${x.id}.json`); if (!r.ok) throw new Error(`„${x.name}“ ließ sich nicht laden.`);
  const p = await openProjectFile(await r.blob()), miss = await loadAll(p);
  engine.stop(); engine.live.clear(); replaceProject(p, true); ui({ view: 'arrange' });
  requestAnimationFrame(() => { const l = document.querySelector('.lanes'), h = l?.querySelector('.head'); if (l && h) { fitZoom(l.clientWidth - h.clientWidth); l.scrollLeft = 0; } });
  if (miss.length) toast(`Nicht gefunden: ${miss.join(', ')}`, 'error'); else toast(`„${x.name}“ ist offen. ${matchMedia('(pointer: coarse)').matches ? 'Der Pfeil oben spielt ab, „Rückgängig“' : 'Die Leertaste spielt ab, Strg+Z'} holt dein voriges Projekt zurück.`);
});
