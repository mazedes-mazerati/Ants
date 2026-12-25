/** Findet Tempi, bei denen Schnitte auf Beats fallen und der Spot auf einem Taktende schließt. */
export interface Fit { bpm: number; hits: number; total: number; bars: number; score: number; even: boolean }
/** Toleranz: unter 45 ms wirkt ein Schnitt „auf dem Beat". */
export const TOLERANCE = 0.045;

export function onBeat(time: number, bpm: number, div = 1) {
  const g = 60 / bpm / div, d = Math.abs(time - Math.round(time / g) * g);
  return d <= TOLERANCE;
}
export function fitTempo(cuts: number[], length: number, lo = 80, hi = 140): Fit[] {
  const c = cuts.filter((t) => t > 0.2 && t < length - 0.05), all: Fit[] = [];
  for (let b = lo * 10; b <= hi * 10; b++) {
    const bpm = b / 10, spb = 60 / bpm;
    let s = 0, hits = 0;
    for (const t of c) {
      const d = Math.abs(t - Math.round(t / spb) * spb), bar = Math.abs(t - Math.round(t / (spb * 4)) * spb * 4);
      if (d <= TOLERANCE) hits++;
      s += Math.exp(-((d / 0.03) ** 2)) + 0.35 * Math.exp(-((bar / 0.03) ** 2));
    }
    const bars = length / spb / 4, half = Math.abs(bars * 2 - Math.round(bars * 2)) / 2, even = half * spb * 4 < 0.03;
    // Taktende am Spotende zählt so viel wie gut ein Schnitt, runde Tempi sind minimal bevorzugt
    s = c.length ? s / c.length : 0;
    s += (even ? 0.55 : 0.55 * Math.exp(-((half / 0.06) ** 2)) * 0.5) + (b % 10 === 0 ? 0.03 : 0);
    // Zufallstreffer: schnellere Raster treffen eher, deshalb leicht dämpfen
    all.push({ bpm, hits, total: c.length, bars: Math.round(bars * 10) / 10, score: s * (1 - (bpm - lo) / (hi - lo) * 0.08), even });
  }
  all.sort((a, b) => b.score - a.score);
  const out: Fit[] = [];
  for (const f of all) if (out.length < 5 && out.every((o) => Math.abs(o.bpm - f.bpm) > 2.5)) out.push(f);
  return out;
}

/** Schnitte aus der Differenz aufeinanderfolgender Bilder: Ausreißer gegenüber der Umgebung. */
export function pickCuts(diff: { t: number; d: number }[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < diff.length; i++) {
    const near = diff.slice(Math.max(0, i - 12), i + 13).filter((_, k, a) => a.length < 3 || a[k] !== diff[i]).map((x) => x.d).sort((a, b) => a - b);
    const med = near[near.length >> 1] ?? 0, p80 = near[Math.floor(near.length * 0.8)] ?? 0, d = diff[i].d;
    if (d < 11 || d < med * 3.2 + 4 || d < p80 * 1.6) continue;
    if (d < (diff[i - 1]?.d ?? 0) || d < (diff[i + 1]?.d ?? 0)) continue;
    if (out.length && diff[i].t - out[out.length - 1] < 0.2) continue;
    out.push(diff[i].t);
  }
  return out;
}
