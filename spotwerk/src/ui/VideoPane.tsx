import { useEffect, useRef, useState } from 'react';
import { type VideoRef, clamp } from '../model';
import { engine } from '../audio/engine';
import { addMarker, buildSpot, cutHits, cutTimes, findCuts, loadVideo, newSeed, setBpm, tempoIdeas } from '../actions';
import { edit, project, useStore } from '../store';
import { onBeat } from '../tempofit';
import { videoUrl } from '../video';
import { Btn, files, useFrame } from './kit';

/** Bild läuft exakt mit der Musik: kleine Abweichungen über die Abspielgeschwindigkeit, große per Sprung. */
export function Monitor({ v }: { v: VideoRef }) {
  const el = useRef<HTMLVideoElement>(null), [src, setSrc] = useState<string | null | undefined>(undefined);
  useEffect(() => { let on = true; void videoUrl(v).then((u) => on && setSrc(u)); return () => { on = false; }; }, [v]);
  useFrame(() => {
    const x = el.current;
    if (!x || x.readyState < 1) return;
    const t = clamp((engine.songBeat() * 60) / project().bpm + v.offset, 0, v.dur), end = t >= v.dur - 0.04;
    if (engine.playing && !end) {
      if (x.paused) { x.currentTime = t; void x.play().catch(() => {}); }
      const d = t - x.currentTime;
      if (Math.abs(d) > 0.18) { if (!x.seeking) x.currentTime = t + 0.03; } else x.playbackRate = Math.abs(d) < 0.012 ? 1 : clamp(1 + d * 1.5, 0.9, 1.1);
    } else { if (!x.paused) x.pause(); if (!x.seeking && Math.abs(x.currentTime - t) > 0.5 / v.fps) x.currentTime = Math.min(t, v.dur - 0.02); }
  });
  if (src === null) return <button type="button" className="monitor lost" onClick={async () => { const [f] = await files('video/*'); if (f) void loadVideo(f); }}>„{v.name}“ ist nicht mehr gespeichert. Hier klicken und die Datei noch einmal wählen.</button>;
  return <div className="monitor" style={{ aspectRatio: `${v.width}/${v.height}` }}><video ref={el} src={src ?? undefined} muted playsInline preload="auto" aria-label="Videovorschau" /></div>;
}

export function VideoTab() {
  const p = useStore((s) => s.project), v = p.video, pick = async () => { const [f] = await files('video/*'); if (f) void loadVideo(f); };
  if (!v) return <div className="pad"><button type="button" className="drop" onClick={pick}><b>Werbeclip laden</b><span>MP4, MOV oder WebM. Das Video bleibt auf deinem Rechner.</span></button><ol className="steps"><li>Schnitte werden automatisch erkannt.</li><li>Spotwerk schlägt Tempi vor, bei denen sie auf den Beat fallen.</li><li>Der Export legt die Musik unter das Original-Bild.</li></ol></div>;
  const { hits, total } = cutHits(p), ideas = total ? tempoIdeas(p) : [], logo = p.markers.find((m) => m.kind === 'logo');
  return (
    <div className="pad">
      <p className="meta">{v.name}<br />{v.width} × {v.height} · {String(v.fps).replace('.', ',')} Bilder/s · {v.dur.toFixed(2).replace('.', ',')} s</p>
      <div className="row"><Btn onClick={pick}>Ersetzen</Btn><Btn tip="Sucht harte Schnitte noch einmal" onClick={() => void findCuts()}>Schnitte neu suchen</Btn><Btn icon="trash" tip="Video entfernen, die Musik bleibt" onClick={() => edit((d) => { if (d.video) delete d.assets[d.video.asset]; d.video = null; d.markers = d.markers.filter((m) => m.kind !== 'cut'); })} /></div>
      {total > 0 ? <>
        <div className="hits"><b>{hits} von {total}</b> Schnitten liegen bei {String(p.bpm).replace('.', ',')} BPM auf dem Beat.<div className="ticks">{cutTimes(p).map((t, i) => <i key={i} className={onBeat(t, p.bpm) ? 'hit' : ''} />)}</div></div>
        <h3>Passende Tempi</h3>
        <ul className="ideas">{ideas.map((f) => <li key={f.bpm}><button type="button" aria-pressed={Math.abs(f.bpm - p.bpm) < 0.05} onClick={() => edit((d) => setBpm(d, f.bpm))} data-tip={f.even ? 'Der Spot endet dabei genau auf einem Taktende' : 'Übernimmt dieses Tempo'}><b>{f.bpm.toFixed(1).replace('.', ',')}</b> BPM<span>{f.hits}/{f.total} Schnitte{f.even ? ' · Ende passt' : ''}</span></button></li>)}</ul>
        <Btn icon="wand" className="cta wide" tip="Schreibt Aufbau, Höhepunkt und Übergänge neu, damit sie auf die Schnitte fallen. Sprache und Effekte bleiben" onClick={() => buildSpot({ style: p.style || 'house', length: p.length, seed: newSeed(), energy: 0.65 }, true)}>Musik an Schnitte anpassen</Btn>
      </> : <p className="note">Keine Schnitte markiert. Setze sie mit „Schnitt hier“ selbst oder lade ein Video mit harten Schnitten.</p>}
      <h3>Logo</h3>
      <p className="note">{logo ? `Das Logo kommt bei ${logo.time.toFixed(2).replace('.', ',')} s. Dort sitzt der Schlussakzent.` : 'Fahre zur Stelle, an der das Logo erscheint, und setze eine Marke. Der Schlussakzent landet genau dort.'}</p>
      <Btn onClick={() => addMarker('logo')}>{logo ? 'Logo-Marke hierher versetzen' : 'Logo erscheint hier'}</Btn>
    </div>
  );
}
