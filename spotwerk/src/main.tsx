import '@fontsource-variable/archivo/wdth.css';
import './style.css';
import { StrictMode, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { MOVES, type MoveId, newProject } from './model';
import { loadAll } from './audio/assets';
import { engine } from './audio/engine';
import { mixdown } from './audio/render';
import { applySpot, generateSpot } from './generator';
import { buildSpot, dropFiles, duplicate, removeSelection, show, split, togglePlay } from './actions';
import { linkedPiece, openPiece } from './pieces';
import { connectRemote } from './remote';
import { edit, get, project, redo, replaceProject, restore, ui, undo, useStore } from './store';
import { buildThumbs } from './video';
import { Arrange } from './ui/Arrange';
import { Browser } from './ui/Browser';
import { Detail } from './ui/Detail';
import { Groove } from './ui/Groove';
import { Dialogs, applyTheme } from './ui/Dialogs';
import { Session } from './ui/Session';
import { Synth } from './ui/Synth';
import { Top, saveProject } from './ui/Top';
import { allOff, keyNote, keyOff } from './ui/keys';
import { files } from './ui/kit';
import { refreshStatus } from './ui/status';

/** Zifferntasten 1 bis 8 halten die Griffe. */
const gripOf = (code: string) => (/^Digit[1-8]$/.test(code) ? (Object.keys(MOVES)[+code[5] - 1] as MoveId) : null);

function shortcuts(e: KeyboardEvent) {
  const el = e.target as HTMLElement, typing = el.matches?.('input:not([type=range]):not([type=checkbox]), textarea, select');
  if (get().ui.dialog || typing) return;
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), go = (f: () => void) => { e.preventDefault(); f(); };
  if (mod) {
    if (k === 'z') go(e.shiftKey ? redo : undo); else if (k === 'y') go(redo); else if (k === 'd') go(duplicate); else if (k === 'e') go(split); else if (k === 's') go(() => void saveProject());
    return;
  }
  if (e.code === 'Space') { if (el.matches?.('button, [role=button]')) el.blur(); return go(() => { if (!e.repeat) togglePlay(); }); }
  if (e.key === 'Home') return go(() => engine.seek(0));
  if (e.key === 'Tab' && !e.shiftKey && (el === document.body || el.closest?.('.lanes, .grid-wrap, .groove, .pultview'))) return go(() => show(({ arrange: 'session', session: 'groove', groove: 'synth', synth: 'arrange' } as const)[get().ui.view]));
  if (e.key === 'Delete' || e.key === 'Backspace') return go(removeSelection);
  if (k === 'l') return go(() => edit((p) => { p.loop.on = !p.loop.on; }));
  const grip = gripOf(e.code); if (grip) return go(() => { if (!e.repeat) engine.hold(grip); });
  if (!e.altKey && !e.repeat && keyNote(e.code)) e.preventDefault();
}

/** Erklärt unten das Element unter dem Mauszeiger. */
function Hint() {
  const r = useRef<HTMLSpanElement>(null), toast = useStore((s) => s.ui.toast), busy = useStore((s) => s.ui.busy);
  useEffect(() => { const f = (e: Event) => { const t = (e.target as HTMLElement).closest?.('[data-tip]') as HTMLElement | null; if (r.current) r.current.textContent = t?.dataset.tip ?? 'Fahre über ein Element, dann steht hier, was es tut.'; }; addEventListener('pointerover', f); addEventListener('focusin', f); return () => { removeEventListener('pointerover', f); removeEventListener('focusin', f); }; }, []);
  return <><footer className="hint"><span ref={r}>Leertaste spielt ab. Fahre über ein Element, dann steht hier, was es tut.</span></footer>
    <div className="toasts" aria-live="polite" popover="manual" ref={(d) => { if (d && (toast || busy)) { try { d.hidePopover(); } catch { /* war zu */ } d.showPopover(); } else d?.hidePopover?.(); }}>{busy && <div className="toast busy"><i />{busy}</div>}{toast && <div className={`toast ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : undefined}>{toast.text}<button type="button" aria-label="Meldung schließen" onClick={() => ui({ toast: null })}>×</button></div>}</div></>;
}
function Empty() {
  return <div className="start"><h2>Leeres Projekt</h2><p>Lass dir einen kompletten Spot bauen, lade ein Video oder fang mit einer eigenen Spur an.</p><div className="row"><button type="button" className="btn cta big" onClick={() => ui({ dialog: 'wizard' })}>Spot-Assistent</button><button type="button" className="btn big" onClick={async () => { const f = await files('video/*'); if (f.length) void dropFiles(f); }}>Video laden</button></div></div>;
}
function App() {
  const view = useStore((s) => s.ui.view), show = useStore((s) => s.ui.showBrowser), none = useStore((s) => !s.project.tracks.length && !s.project.video);
  return <><Top /><main className={show && view !== 'synth' ? '' : 'nob'}>{show && view !== 'synth' && <Browser />}<div className={`center ${view === 'groove' || view === 'synth' ? 'solo' : ''}`}>{view === 'arrange' ? <Arrange /> : view === 'session' ? <Session /> : view === 'groove' ? <Groove /> : <Synth />}{none && view !== 'synth' && <Empty />}{(view === 'arrange' || view === 'session') && <Detail />}</div></main><Hint /><Dialogs /></>;
}

async function boot() {
  applyTheme();
  if (innerWidth < 900) ui({ showBrowser: false });
  const old = await restore(), p = old ?? applySpot(newProject({ name: 'Demo-Spot' }), generateSpot({ style: 'signature', length: 30, seed: 3, energy: 0.65 }));
  replaceProject(p);
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
  addEventListener('keydown', shortcuts); addEventListener('keyup', (e) => { keyOff(e.code); const g = gripOf(e.code); if (g) engine.release(g); }); addEventListener('blur', () => { allOff(); engine.releaseAll(); });
  addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  addEventListener('drop', (e) => { const f = [...(e.dataTransfer?.files ?? [])]; if (f.length) { e.preventDefault(); void dropFiles(f); } });
  void refreshStatus().then((s) => { if (s) connectRemote(); });
  const linked = async () => { const x = await linkedPiece(); if (x) await openPiece(x); }; addEventListener('hashchange', () => void linked()); await linked();
  await loadAll(p); ui({ loaded: get().ui.loaded + 1 });
  if (project().video) void buildThumbs(project().video!, () => ui({})).catch(() => {});
}
void boot();
if (import.meta.env.DEV || location.hash === '#test') Object.assign(window, { spotwerk: { engine, get, project, edit, ui, dropFiles, mixdown, buildSpot } });
