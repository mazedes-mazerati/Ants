/** Computertastatur und MIDI-Keyboard als Instrument. */
import { PADS, type Track, clamp } from '../model';
import { engine } from '../audio/engine';
import { PATCHES } from '../audio/synth';
import { get, project, toast, trackById } from '../store';

const KEYS = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK'];
const DRUM = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyW', 'KeyE', 'KeyT', 'KeyY'];
let octave = 0;
const down = new Map<string, number>();
const target = (): Track | undefined => { const t = trackById(project(), get().ui.sel.track); return t && t.kind !== 'audio' ? t : project().tracks.find((x) => x.kind === 'synth'); };

/** Liefert true, wenn die Taste als Ton benutzt wurde. */
export function keyNote(code: string): boolean {
  if (down.has(code)) return true;
  if (code === 'KeyZ' || code === 'KeyX') { octave = clamp(octave + (code === 'KeyX' ? 1 : -1), -3, 3); toast(`Oktave ${octave > 0 ? '+' : ''}${octave}`); return true; }
  const t = target(), i = (t?.kind === 'drums' ? DRUM : KEYS).indexOf(code);
  if (!t || i < 0) return false;
  const r = PATCHES[t.preset]?.range, base = r ? Math.ceil((r[0] + (r[1] - r[0]) * 0.25) / 12) * 12 : 60, p = t.kind === 'drums' ? PADS[i].p : clamp(base + octave * 12 + i, 0, 127);
  down.set(code, p); engine.noteOn(t, p);
  return true;
}
export function keyOff(code: string) { const p = down.get(code); if (p !== undefined) { down.delete(code); engine.noteOff(p); } }
export function allOff() { for (const c of [...down.keys()]) keyOff(c); }

let name = '';
export const midiName = () => name;
export async function connectMidi(): Promise<string> {
  if (!navigator.requestMIDIAccess) return (name = 'Dieser Browser unterstützt kein MIDI. Chrome und Edge können es.');
  try {
    const a = await navigator.requestMIDIAccess(), ins = [...a.inputs.values()];
    for (const i of ins) i.onmidimessage = (e) => {
      const [s, p, v] = e.data ?? [], t = target(), pad = t?.kind === 'drums' ? (PADS.find((x) => x.p === p)?.p ?? PADS[p % PADS.length].p) : p;
      if (!t) return;
      if ((s & 0xf0) === 0x90 && v > 0) engine.noteOn(t, pad, v / 127); else if ((s & 0xf0) === 0x80 || (s & 0xf0) === 0x90) engine.noteOff(pad);
    };
    return (name = ins.length ? ins.map((i) => i.name).join(', ') : 'Kein MIDI-Gerät gefunden. Schließ es an und verbinde neu.');
  } catch { return (name = 'Der Zugriff auf MIDI wurde nicht erlaubt.'); }
}
