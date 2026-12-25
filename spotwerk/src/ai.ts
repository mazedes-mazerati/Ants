/** Musik, Effekte und Sprecher von ElevenLabs erzeugen und passend ins Projekt legen. */
import { type AssetMeta, NOTES, type Project, SCALES } from './model';
import { type Status, api } from './api';
import { placeAudio } from './actions';
import { addAsset, blobs } from './audio/assets';
import { STYLES } from './generator';
import { project } from './store';

export type AIKind = 'music' | 'sfx' | 'voice' | 'video' | 'layer';
const LIC: Record<AIKind, string> = { music: 'Eleven Music, Tarif deines ElevenLabs-Kontos', video: 'Eleven Music, Tarif deines ElevenLabs-Kontos', layer: 'Eleven Music, Tarif deines ElevenLabs-Kontos', sfx: 'ElevenLabs Sound Effects, Tarif deines Kontos', voice: 'ElevenLabs Sprachausgabe, Tarif deines Kontos' };

/** Einzelne Zutaten, die mit Noten schwer zu bauen sind. Sie laufen als Tonspur neben den eigenen Instrumenten. */
export const LAYERS: { id: string; name: string; prompt: string; vocal?: boolean }[] = [
  { id: 'cello', name: 'Cello-Solo', prompt: 'Solo cello only, intimate and close-miked, expressive legato melody with natural vibrato and long breaths' },
  { id: 'stimme', name: 'Stimme ohne Worte', prompt: 'Wordless ethereal female vocal texture only, breathy, airy, layered, no lyrics', vocal: true },
  { id: 'gitarre', name: 'Gitarren-Schleier', prompt: 'Ambient electric guitar swells only, clean tone, volume pedal, long shimmering reverb' },
  { id: 'streicher', name: 'Streicherbett', prompt: 'Lush cinematic string section only, slow swells, warm, recorded in a large hall' },
  { id: 'textur', name: 'Analoge Textur', prompt: 'Evolving analog synthesizer texture only, warm tape saturation, subtle movement, minimal' },
];
const EN: Record<string, string> = { minor: 'minor', major: 'major', dorian: 'dorian', phrygian: 'phrygian', mixolydian: 'mixolydian' };
const key = (p: Project) => `${NOTES[p.root].replace('♯', ' sharp').replace('♭', ' flat').replace('H', 'B').replace(/^B flat$/, 'B flat')} ${EN[p.scale]}`;
/** Macht aus einer Zutat einen Auftrag, der in Tonart und Tempo zum Projekt passt. */
export const layerPrompt = (text: string, p: Project) => `${text}. In the key of ${key(p)}, exactly ${Math.round(p.bpm * 10) / 10} BPM, 4/4, strict steady tempo, starting on the first beat. No drums, no bass, no other instruments, clean isolated recording for layering in a mix.`;
export function musicIdea(p: Project) {
  const style = STYLES.find((x) => x.id === p.style);
  return `${style?.name ?? 'House'}-Track für einen Werbespot, ${Math.round(p.bpm)} BPM, ${NOTES[p.root].replace('♯', '#')} ${SCALES[p.scale].name}, ${(style?.hint ?? 'warm, tanzbar').toLowerCase()}, klarer Schlussakzent, ohne Gesang`;
}

export interface AIJob { kind: AIKind; text: string; seconds?: number; vocals?: boolean; loop?: boolean; voice?: string; voiceName?: string; lively?: boolean; name?: string; beat?: number }
export const needsKey = (s: Status | null) => !s ? 'Dafür muss Spotwerk mit „npm start“ auf dem Rechner laufen.' : !s.elevenlabs ? 'Es ist noch kein ElevenLabs-Schlüssel hinterlegt (Einstellungen).' : null;
export async function createAI(j: AIJob): Promise<{ asset: AssetMeta; track: string }> {
  const p = project(), text = j.text.trim(), sec = j.seconds || undefined;
  let blob: Blob;
  if (j.kind === 'video') { const v = p.video && blobs.get(p.video.asset); if (!v) throw new Error('Lade zuerst ein Video.'); blob = await api.videoMusic(v, text); }
  else if (j.kind === 'sfx') blob = await api.generate('sfx', { prompt: text, seconds: sec, loop: j.loop });
  else if (j.kind === 'voice') blob = await api.generate('voice', { prompt: text, voice: j.voice, expressive: j.lively });
  else blob = await api.generate('music', { prompt: j.kind === 'layer' ? layerPrompt(text, p) : text, seconds: sec ?? p.length, instrumental: !j.vocals });
  const music = j.kind !== 'sfx' && j.kind !== 'voice', name = j.name ?? (j.kind === 'voice' ? `${j.voiceName ?? 'Sprecher'}: ${text.slice(0, 24)}` : j.kind === 'video' ? 'KI-Musik zum Video' : text.slice(0, 32));
  const asset = await addAsset(blob, { name, source: 'elevenlabs', license: LIC[j.kind], prompt: text || undefined });
  const track = placeAudio(asset, { beat: j.beat ?? (music ? 0 : undefined), role: j.kind === 'voice' ? 'voice' : music ? 'music' : 'sfx', name: j.kind === 'layer' ? name : music ? 'KI-Musik' : j.kind === 'voice' ? 'Sprecher' : 'KI-Effekt', loop: false });
  return { asset, track };
}
