#!/usr/bin/env python3
"""Baut die Instrumente in public/instruments aus gemeinfreien Aufnahmen (CC0).

Quellen (beide CC0 1.0, Aufnahmen: Versilian Studios / Sam Gossner u. a.):
  https://github.com/sgossner/VCSL        https://github.com/sgossner/VSCO-2-CE
Aufruf: python3 tools/instrumente.py <VCSL-Ordner> <VSCO-2-CE-Ordner> [nur dieses Instrument ...]
Braucht numpy und ffmpeg. Das Ergebnis liegt im Repo, für die Nutzung von Spotwerk ist das Skript nicht nötig.
"""
import functools, glob, json, os, re, subprocess, sys
from multiprocessing import Pool
import numpy as np

SR = 48000
V, O = sys.argv[1], sys.argv[2]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'instruments')
PC = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
db = lambda x: 10 ** (x / 20)

# ---------- Grundbausteine ----------
@functools.lru_cache(maxsize=200)
def _load(p):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-i', p, '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    return np.frombuffer(r, np.float32).reshape(-1, 2).astype(np.float64)
def load(p): return _load(p).copy()

def save(path, x, kbit):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    codec = ['-c:a', 'libopus', '-b:a', f'{kbit}k', '-vbr', 'on', '-compression_level', '10', '-frame_duration', '20'] if path.endswith('.ogg') else ['-c:a', 'flac', '-compression_level', '12', '-sample_fmt', 's16', '-dither_method', 'triangular_hp']
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-i', '-', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', *codec, path], input=x.astype(np.float32).tobytes(), check=True)

def midi_of(name, up):
    q = re.search(r'(?<![A-Za-z])([A-G])(#?)(-?\d)(?!\d)', os.path.basename(name))
    return PC[q[1]] + (1 if q[2] else 0) + 12 * (int(q[3]) + 1 + up)

def resample(x, ratio):
    """Tonhöhe um den Faktor ratio ändern (4-fach überabgetastet, dann linear)."""
    if abs(ratio - 1) < 1e-6: return x
    n = len(x); m = int(2 ** np.ceil(np.log2(n + 4096))); up = np.fft.irfft(np.pad(np.fft.rfft(x, m, axis=0), ((0, 2 * m - m // 2), (0, 0))), 4 * m, axis=0) * 4
    t = np.arange(int(n / ratio)) * ratio * 4
    return np.stack([np.interp(t, np.arange(len(up)), up[:, c]) for c in (0, 1)], 1)

def eq(x, *points):
    """Entzerrer über Stützpunkte (Hz, dB), weich verbunden, ohne Phasendrehung."""
    n = len(x); m = int(2 ** np.ceil(np.log2(n + SR // 4)))
    f = np.fft.rfftfreq(m, 1 / SR); lf = np.log2(np.maximum(f, 5))
    g = np.interp(lf, [np.log2(a) for a, _ in points], [b for _, b in points])
    k = np.hanning(9); g = np.convolve(np.pad(g, 4, 'edge'), k / k.sum(), 'valid')
    return np.fft.irfft(np.fft.rfft(x, m, axis=0) * db(g)[:, None], m, axis=0)[:n]

def kweight(x):  # Gehörgewichtung nach BS.1770, im Frequenzbereich angenähert
    f = np.fft.rfftfreq(len(x), 1 / SR); g = 1 / np.sqrt(1 + (38 / np.maximum(f, 1)) ** 4) * db(4 / (1 + (1500 / np.maximum(f, 1)) ** 4))
    return np.fft.irfft(np.fft.rfft(x, axis=0) * g[:, None], len(x), axis=0)
def loud(x, a, b):
    s = kweight(x)[int(a * SR):int(b * SR)]
    return 10 * np.log10((s ** 2).sum(1).mean() + 1e-12)
def onset(x, thr):  # erster Punkt, an dem die Aufnahme thr (dB) unter ihrer Spitze erreicht
    m = np.abs(x).max(1); return int(np.argmax(m > m.max() * db(thr)))
def fade(x, a=0.0, b=0.0):
    x = x.copy()
    if a: n = min(len(x), int(a * SR)); x[:n] *= (0.5 - 0.5 * np.cos(np.pi * np.arange(n) / n))[:, None]
    if b: n = min(len(x), int(b * SR)); x[-n:] *= (0.5 + 0.5 * np.cos(np.pi * np.arange(n) / n))[:, None] ** 1.5
    return x
def pan(x, p):  # Position im Raum, Stereobild bleibt teilweise erhalten
    l, r = x[:, 0], x[:, 1]; a = max(0, p); b = max(0, -p)
    return np.stack([l * (1 - a) + r * b * 0.5, r * (1 - b) + l * a * 0.5], 1)
def width(x, w):
    m = x.mean(1, keepdims=True); return m + (x - m) * w

def tune(x, midi):
    """Abweichung der Aufnahme vom Sollton in Cent (gewichtet über die ersten Teiltöne)."""
    k = onset(x, -3); s = x[k + 2000:k + 2000 + 65536].mean(1)
    if len(s) < 9000: return 0.0
    F = np.abs(np.fft.rfft(s * np.hanning(len(s)), 1 << 18)); fr = SR / (1 << 18); f0 = 440 * 2 ** ((midi - 69) / 12); num = den = 0
    for h in range(1, 5):
        a, b = int(f0 * h * 2 ** (-60 / 1200) / fr), int(f0 * h * 2 ** (60 / 1200) / fr) + 1
        if b >= len(F): break
        i = a + int(np.argmax(F[a:b])); w = F[i] ** 2
        num += w * 1200 * np.log2(i * fr / (f0 * h)); den += w
    return float(num / den) if den else 0.0

def loop(x, a, b, xf):
    """Nahtlose Schleife a..b (s): das Ende wird in den Anfang übergeblendet, an der ähnlichsten Stelle."""
    A, B, X = int(a * SR), min(int(b * SR), len(x) - 1), int(xf * SR)
    ref = x[A - X:A].mean(1); best, at = -2, B
    for d in range(0, int(0.12 * SR), 24):
        s = x[B - d - X:B - d].mean(1); c = np.dot(ref, s) / (np.linalg.norm(ref) * np.linalg.norm(s) + 1e-9)
        if c > best: best, at = c, B - d
    t = np.linspace(0, 1, X)[:, None]; y = x[:at].copy(); c = max(0.0, best)
    ga, gb = np.sin(t * np.pi / 2), np.cos(t * np.pi / 2); norm = np.sqrt(ga ** 2 + gb ** 2 + 2 * c * ga * gb)
    y[at - X:at] = (y[at - X:at] * gb + x[A - X:A] * ga) / norm
    return np.concatenate([y, y[A:A + 960]]), A / SR, at / SR  # 20 ms Nachlauf für die Interpolation

# ---------- Werkbank ----------
def emit(inst, name, x, zone, target, span, kbit=160, ext='ogg'):
    x = x * db(target - loud(x, *span)); pk = np.abs(x).max()
    g = min(1.0, 0.97 / pk)  # nichts übersteuern; der Rest kommt als Gain in den Index
    save(os.path.join(OUT, inst, f'{name}.{ext}'), x * g, kbit)
    return dict(zone, f=f'{name}.{ext}', d=round(len(x) / SR, 3), **({'g': round(-20 * np.log10(g), 2)} if g < 1 else {}))

def pick(files, up):
    d = {}
    for f in files: d.setdefault(midi_of(f, up), []).append(f)
    return d
def near(d, p): return min(d, key=lambda k: (abs(k - p), k))

LEV = -23.0  # Bezugslautheit je Zone; die Spieldynamik macht Spotwerk

def piano(p, layer, vl):
    d = pick(glob.glob(f'{V}/Chordophones/Zithers/Grand Piano, Steinway B/Sus/*vl{vl}*'), 0); x = load(d[p][0]); c = tune(x, p)
    n = float(np.interp(p, [22, 48, 72, 96], [8.5, 8, 6, 3])); x = x[max(0, onset(x, -46) - 96):][:int(n * SR)]
    x = eq(x, (20, -14), (32, -2), (60, 0), (250, -1), (420, -1.5), (900, 0), (3000, 0.5), (9000, 1.5), (16000, 1.5))
    return emit('piano', f'{p}-{layer}', fade(x, 0.001, n * 0.45), dict(p=p, v=layer, t=round(c, 1)), LEV, (0, 1.2))

def felt(p):
    d = pick(glob.glob(f'{V}/Chordophones/Zithers/Upright Piano, Knight/Sustains/*vl1*'), 1); x = load(d[p][0]); c = tune(x, p)
    n = float(np.interp(p, [28, 48, 72, 96], [8, 7.5, 5.5, 3])); x = x[max(0, onset(x, -40) - 200):][:int(n * SR)]
    # Filz zwischen Hammer und Saite: Höhen weg, Körper und Mechanik nach vorn
    x = eq(x, (20, -20), (40, -5), (90, 0), (200, 2.5), (450, 1.5), (900, -1), (1800, -5), (3200, -11), (6000, -18), (12000, -26), (20000, -34))
    return emit('felt', f'{p}', fade(width(x, 1.15), 0.004, n * 0.45), dict(p=p, v=0, t=round(c, 1)), LEV, (0, 1.2), 144)

SECT = {  # Sektion: Ordner, Tonumfang, Position im Raum
    'bass': ('Strings/Solo Contrabass', 28, 52, 0.35), 'cello': ('Strings/Cello Section', 36, 72, 0.28),
    'viola': ('Strings/Viola Section', 48, 84, 0.05), 'violin': ('Strings/Violin Section', 55, 96, -0.3) }
ART = {'long': dict(bass='SusVib/*', cello='susvib/*', viola='susvib/*', violin='susVib/*'), 'spic': dict(bass='Spic/*', cello='spic/*', viola='spic/*', violin='Spic/*'), 'pizz': dict(bass='Pizz/*', cello='pizzT/*', viola='pizz/*', violin='Pizz/*')}
def blend(p):  # welche Sektionen spielen diesen Ton, wie laut (dB)
    if p < 36: return dict(bass=0, cello=-4) if p >= 34 else dict(bass=0)
    if p < 43: return dict(cello=0, bass=-3)
    if p < 50: return dict(cello=0)
    if p < 57: return dict(cello=0, viola=-3)
    if p < 64: return dict(viola=0, cello=-2, violin=-3)
    if p < 72: return dict(violin=0, viola=-1, cello=-6)
    return dict(violin=0, viola=-4) if p < 82 else dict(violin=0)

def ensemble(kind, p, layer, rr=0):
    """Ein Ton der Streichergruppe: mehrere Pulte aus benachbarten Aufnahmen, leicht versetzt und verteilt."""
    r = np.random.default_rng(p * 100 + layer * 10 + rr); L = {'long': 11.0, 'spic': 1.5, 'pizz': 1.7}[kind]; mix = np.zeros((int(L * SR), 2))
    for sec, g in blend(p).items():
        folder, lo, hi, pos = SECT[sec]; fs = glob.glob(f'{O}/{folder}/{ART[kind][sec]}.wav'); vs = sorted({re.search(r'_v(\d)', f)[1] for f in fs})
        want = vs[0] if layer == 0 else vs[-1]; d = pick([f for f in fs if f'_v{want}' in f] or fs, 1)
        near3 = sorted(d, key=lambda k: abs(k - p))[:3 if kind == 'long' else 2]
        for i, k in enumerate(near3):
            if i and abs(k - p) > 5: continue
            f = sorted(d[k]); src = load(f[(rr + i) % len(f)]); c = tune(src, k)
            src = src[max(0, onset(src, -30 if kind == 'long' else -34) - 240):]
            y = resample(src, 2 ** ((p - k - c / 100 + r.uniform(-4, 4) / 100) / 12)); y = y * db(-20 - loud(y, *((0.8, 5) if kind == 'long' else (0, 0.35))))
            at = 0 if i == 0 else int(r.uniform(0.004, 0.03 if kind == 'long' else 0.012) * SR); n = min(len(mix) - at, len(y))
            mix[at:at + n] += pan(y[:n], pos + (i - 0.5) * 0.22 * (1 if pos < 0 else -1)) * db(g - (0, 3, 4)[i])
    air = {'long': ((20, -24), (45, -3), (90, 0), (250, 0.5), (600, 0), (1400, -1), (2600, -3.5), (4500, -3), (8000, -1), (14000, -2)), 'spic': ((20, -24), (50, -2), (100, 0), (1000, 0), (3000, -2), (9000, 0.5)), 'pizz': ((20, -24), (50, -1), (100, 1), (1000, 0), (4000, -1), (9000, 0))}[kind]
    x = eq(mix, *air); z = dict(p=p, v=layer, **({'r': rr} if kind != 'long' else {}))
    if kind == 'long':
        e = np.sqrt(np.convolve((x ** 2).sum(1), np.ones(4800) / 4800, 'same')); ok = np.nonzero(e > np.median(e[SR:5 * SR]) * db(-3.5))[0][-1] / SR  # bis hierhin klingt der Ton voll
        x, a, b = loop(fade(x, 0.02), 2.2, min(ok, 9.5), 1.1); z.update(a=round(a, 4), b=round(b, 4))
        return emit('strings', f'{p}-{layer}', x, z, LEV, (0.8, 5), 144)
    return emit(kind, f'{p}-{layer}{"ab"[rr]}', fade(x, 0.001, 0.5), z, LEV, (0, 0.35), 144)

def horn(p, layer):
    d = pick(glob.glob(f'{O}/Brass/F Horn/sus/*_v{(1, 3)[layer]}_*'), 1); r = np.random.default_rng(p); mix = np.zeros((9 * SR, 2))
    for i, k in enumerate(sorted(d, key=lambda k: abs(k - p))[:3]):  # drei Spieler
        if i and abs(k - p) > 7: continue
        s = load(d[k][0]); c = tune(s, k); s = s[max(0, onset(s, -30) - 240):]; y = resample(s, 2 ** ((p - k - c / 100 + r.uniform(-5, 5) / 100) / 12)); y *= db(-20 - loud(y, 0.6, 4)); at = int(i * 0.013 * SR); n = min(len(mix) - at, len(y)); mix[at:at + n] += pan(y[:n], (0.1, -0.35, 0.45)[i]) * db((0, -2, -3)[i])
    x = eq(mix, (20, -24), (50, -2), (120, 0), (500, 0), (2500, -1), (8000, -1)); e = np.sqrt(np.convolve((x ** 2).sum(1), np.ones(4800) / 4800, 'same')); ok = np.nonzero(e > np.median(e[SR:4 * SR]) * db(-3.5))[0][-1] / SR
    x, a, b = loop(fade(x, 0.01), 1.6, min(ok, 8), 0.8)
    return emit('horns', f'{p}-{layer}', x, dict(p=p, v=layer, a=round(a, 4), b=round(b, 4)), LEV, (0.6, 4), 128)

def mallet(inst, f, up, layer, n, points, span=(0, 0.6)):
    p = midi_of(f, up); x = load(f); c = tune(x, p); x = x[max(0, onset(x, -34) - 72):][:int(n * SR)]
    return emit(inst, f'{p}-{layer}', fade(eq(x, *points), 0.0005, n * 0.4), dict(p=p, v=layer, t=round(c, 1)), LEV, span, 144)

# ---------- Klangwolken: Aufnahmen im Spektrum eingefroren, von Natur aus nahtlos ----------
def freeze(srcs, sec, win, seed):
    """srcs: Liste (Signal, Pegel dB). Überlagert Spektren mit zufälliger Phase im Kreis, daher ohne Naht."""
    r = np.random.default_rng(seed); n = int(sec * SR); W = int(win * SR) // 2 * 2; H = W // 4; n = n // H * H; out = np.zeros((n, 2)); w = np.hanning(W); f = np.fft.rfftfreq(W, 1 / SR); wide = np.clip((f - 120) / 500, 0, 1)
    for x, g in srcs:
        x = x * db(-20 - loud(x, 0, len(x) / SR)); m = max(1, len(x) - W); K = n // H
        for i in range(K):
            pos = int((0.5 - 0.5 * np.cos(2 * np.pi * i / K)) * (m - 1)); S = np.fft.rfft(x[pos:pos + W] * w[:len(x[pos:pos + W]), None], W, axis=0); a = r.uniform(0, 2 * np.pi, len(f)); b = a + r.uniform(-np.pi, np.pi, len(f)) * wide
            y = np.fft.irfft(np.abs(S) * np.stack([np.exp(1j * a), np.exp(1j * b)], 1), W, axis=0) * w[:, None]; idx = (i * H + np.arange(W)) % n; np.add.at(out, idx, y * db(g))
    return out
def cloud(kind, p):
    def sec(folder, art, up, lo, hi, q, a=1.0, b=7.0):
        fs = [f for f in glob.glob(f'{folder}/{art}')]; d = pick(fs, up); k = near(d, q)
        if abs(k - q) > 7 or not lo <= q <= hi: return None
        s = load(sorted(d[k])[-1]); c = tune(s, k); s = s[onset(s, -20):]; return resample(s[int(a * SR):int(b * SR)], 2 ** ((q - k - c / 100) / 12))
    vio = lambda q: sec(f'{O}/Strings/Violin Section', 'susVib/*_v1*.wav', 1, 55, 96, q); cel = lambda q: sec(f'{O}/Strings/Cello Section', 'susvib/*_v1*.wav', 1, 36, 74, q); via = lambda q: sec(f'{O}/Strings/Viola Section', 'susvib/*_v1*.wav', 1, 48, 86, q)
    bow = lambda q: sec(f'{V}/Idiophones/Struck Idiophones/Vibraphone', 'Bowed/*.wav', 1, 50, 95, q, 0.5, 6); chi = lambda q: sec(f'{V}/Idiophones/Struck Idiophones', 'Hand Chimes/*.wav', 1, 55, 100, q, 0.1, 3); gls = lambda q: sec(f'{V}/Idiophones/Friction Idiophones', 'Wine Glasses/Sustains/Slow/*.wav', 1, 66, 96, q, 1, 12)
    pno = lambda q: sec(f'{V}/Chordophones/Zithers/Grand Piano, Steinway B', 'Sus/*vl2*.wav', 0, 24, 100, q, 0.15, 5); hrn = lambda q: sec(f'{O}/Brass/F Horn', 'sus/*_v1*.wav', 1, 34, 78, q)
    parts = {'silk': [(cel(p), 0), (via(p), -1), (vio(p), -2), (vio(p + 12), -10), (hrn(p), -8)], 'glass': [(bow(p), 0), (chi(p), -3), (gls(p + 12 if p < 70 else p), -9), (bow(p + 12), -9), (vio(p + 12), -13)], 'haze': [(pno(p), 0), (pno(p + 12), -8), (cel(p), -7), (chi(p + 12), -14)]}[kind]
    x = freeze([(s, g) for s, g in parts if s is not None], 9.0, {'silk': 0.24, 'glass': 0.4, 'haze': 0.55}[kind], p * 7 + len(kind))
    x = eq(np.concatenate([x[-SR // 2:], x, x[:SR // 2]]), *{'silk': ((20, -30), (60, -4), (120, 0), (400, 0), (1500, -2), (4000, -7), (10000, -12)), 'glass': ((20, -36), (100, -6), (200, 0), (1000, 0), (4000, -2), (9000, -5), (16000, -10)), 'haze': ((20, -30), (60, -4), (120, 0), (500, 0), (1500, -3), (4000, -9), (10000, -18))}[kind])[SR // 2:-SR // 2]
    y = np.concatenate([x, x[:SR // 50]])
    return emit(f'cloud-{kind}', f'{p}', y, dict(p=p, v=0, a=0, b=round(len(x) / SR, 4)), LEV, (0, 8), 128)

# ---------- Percussion ----------
P = f'{V}/Idiophones/Struck Idiophones'; M = f'{V}/Membranophones/Struck Membranophones'; F = f'{V}/Idiophones/Friction Idiophones'
def shot(f, thr=-30, pre=48): x = load(f); return x[max(0, onset(x, thr) - pre):]
def fit(x, n):
    y = np.zeros((int(n * SR), 2)); k = min(len(x), len(y)); y[:k] = x[:k]; return y
def nrm(x, d=0.0): return x / (np.abs(x).max() + 1e-9) * db(d)
def sub(f0, f1, drop, dec, n, hold=0.03):
    t = np.arange(int(n * SR)) / SR; ph = 2 * np.pi * np.cumsum(f1 + (f0 - f1) * np.exp(-t / drop)) / SR; e = np.where(t < hold, 1, np.exp(-(t - hold) / dec)); s = np.tanh(1.5 * np.sin(ph) * e) / np.tanh(1.5); return np.stack([s, s], 1)
def verb(x, dec, wet, n, seed=5, hi=5000):  # kurze Raumfahne direkt am Schlag
    r = np.random.default_rng(seed); t = np.arange(int(dec * 3 * SR)) / SR; h = r.standard_normal((len(t), 2)) * np.exp(-t / dec * 2.3)[:, None] * np.minimum(1, t / 0.006)[:, None]; h = eq(h, (20, -24), (150, -8), (400, 0), (hi, -3), (hi * 2.5, -18)); h /= np.sqrt((h ** 2).sum()); m = int(2 ** np.ceil(np.log2(len(x) + len(h))))
    y = np.fft.irfft(np.fft.rfft(x, m, axis=0) * np.fft.rfft(h, m, axis=0), m, axis=0); z = fit(x, n); k = min(len(z), len(y)); z[:k] += y[:k] * db(wet) * 6; return z
def kits():
    """Liefert (Kit, Pad, Schicht, Variante, Signal, Pegel)."""
    clap = lambda i: nrm(shot(f'{P}/Claps/Clap_rr{i}.wav')); solo = lambda i: nrm(shot(f'{P}/Claps/SoloClap_vl{i}.wav')); hat = lambda a, v, i: shot(f'{P}/Hi-Hat Cymbal/HiHat_{a}{v}_rr{i}_Mid.wav'); shk = lambda a, i: load(f'{P}/Shaker, Small/Mid_{a}_rr{i}.wav')
    bd = lambda a: shot(f'{M}/Bass Drum 2/bassdrum_hit_{a}.wav', -24); fr = lambda s, a, v, i: shot(f'{M}/Frame Drum/HDrum{s}_{a}_v{v}_rr{i}_Sum.wav'); tom = lambda n, L, v, i: shot(f'{M}/Tom {n}/Mallet/Tom{L}_HitM_v{v}_rr{i}_Mid.wav'); cj = lambda h, v, i: nrm(shot(f'{P}/Cajon/Cajon_hit{h}_{v}_rr{i}.wav')); cy = lambda a: shot(f'{P}/Suspended Cymbal 1/susCymb1_hit_{a}.wav', -36)
    wb = lambda a: nrm(shot(f'{P}/Woodblock/wood_click_{a}.wav')); cl = lambda n, v: nrm(shot(f'{P}/Claves/Claves{n}_Hit_v{v}_rr1_Mid.wav')); tri = lambda a: shot(f'{P}/Triangles/Triangle1_{a}_Mid.wav'); sn = lambda a, v, i: nrm(shot(f'{M}/Snare Drum, Modern 1/Snare2_{a}_v{v}_rr{i}_Mid.wav'))
    out = []; add = lambda *a: out.append(a)
    for i in (1, 2):
        # Studio: moderne, tiefe Kick mit echtem Anschlag; Hände, Holz, Shaker
        add('studio', 36, 1, i - 1, nrm(fade(eq(sub(150, 47, 0.021, 0.16, 0.75, 0.05) * 0.95 + eq(fit(cj(1, 'f', i), 0.75), (20, -30), (120, -14), (300, -6), (1200, -5), (4000, -4), (9000, -10)) * 0.5, (20, -8), (35, 0), (60, 1), (250, -2), (400, -3), (1500, 0), (12000, -2)), 0, 0.3)), 0)
        add('studio', 38, 1, i - 1, nrm(verb(eq(fit(sn('HitSN', 7, i), 0.5), (20, -30), (120, -6), (200, 1), (900, -2), (4000, 1), (9000, 2)) * 0.8 + fit(clap(i), 0.5) * 0.45, 0.22, -21, 0.7)), 0)
        add('studio', 38, 0, i - 1, nrm(verb(eq(fit(sn('HitSN', 5, i), 0.45), (20, -30), (120, -6), (4000, 0)), 0.18, -23, 0.6)), 0)
        add('studio', 42, 1, i - 1, nrm(fade(eq(hat('HitC_v', 3, i)[:int(.16 * SR)], (20, -50), (300, -30), (1500, -10), (4000, 0), (9000, 2), (16000, 1)), 0, 0.08)), 0)
        add('studio', 42, 0, i - 1, nrm(fade(eq(hat('HitC_v', 1, i)[:int(.14 * SR)], (20, -50), (300, -30), (1500, -10), (4000, 0), (9000, 2)), 0, 0.08)), 0)
        add('studio', 46, 1, i - 1, nrm(fade(eq(hat('HitO', '', i)[:int(.55 * SR)], (20, -50), (300, -30), (1200, -12), (4000, 0), (10000, 1)), 0, 0.35)), 0)
        add('studio', 45, 1, i - 1, nrm(verb(eq(fit(tom(2, 'L', 3, i) if glob.glob(f'{M}/Tom 2/Mallet/TomL*') else tom(1, 'H', 3, i), 0.9), (20, -20), (60, 0), (110, 2), (400, -4), (2000, -4), (6000, -8)), 0.3, -24, 1.0)), 0)
        add('studio', 70, 1, i - 1, nrm(fade(eq(shk('ShakerHighFaster_Down', i)[:int(.3 * SR)], (20, -50), (500, -20), (3000, 0), (12000, 1)), 0.002, 0.1)), 0)
        add('studio', 70, 0, i - 1, nrm(fade(eq(shk('ShakerHighFaster_Up', i)[:int(.3 * SR)], (20, -50), (500, -20), (3000, 0), (12000, 1)), 0.002, 0.1)), 0)
        # Orchester: große Trommeln, Pauken, Becken
        add('orch', 36, 1, i - 1, nrm(verb(fit(bd('ff' if i == 1 else 'f'), 2.6) + sub(70, 38, 0.05, 0.5, 2.6) * 0.18, 0.9, -23, 3.0, hi=2500)), 0)
        add('orch', 36, 0, i - 1, nrm(verb(fit(bd(f'mp{i}'), 2.2), 0.9, -24, 2.6, hi=1800)), 0)
        add('orch', 38, 1, i - 1, nrm(verb(fit(fr('L', 'Hit', 3, i), 1.6) + 0.5 * fit(tom(1, 'H', 4, i), 1.6), 0.8, -21, 2.0, hi=3500)), 0)
        add('orch', 45, 1, i - 1, nrm(verb(fit(tom(1, 'H', 4, i), 1.4) * 0.7 + fit(fr('L', 'HitMuted', 3, i), 1.4) * 0.6, 0.7, -22, 1.8, hi=3000)), 0)
        add('orch', 45, 0, i - 1, nrm(verb(fit(tom(1, 'H', 2, i), 1.2), 0.7, -23, 1.6, hi=2200)), 0)
        add('orch', 37, 1, i - 1, nrm(verb(fit(sn('stick', 1, i), 0.4), 0.6, -20, 1.2)), 0)
        add('orch', 39, 1, i - 1, nrm(verb(fit(sn('HitSN', 6, i), 0.7), 0.8, -20, 1.6)), 0)
        add('orch', 42, 1, i - 1, nrm(fade(eq(shk('ShakerDouble_Down', i)[:int(.35 * SR)], (20, -50), (400, -16), (3000, 0)), 0.002, 0.12)), 0)
        add('orch', 70, 1, i - 1, nrm(fade(eq(shk('ShakerDouble_Up', i)[:int(.35 * SR)], (20, -50), (400, -16), (3000, 0)), 0.002, 0.12)), 0)
        # Atelier: leise, weich, nah
        add('soft', 36, 1, i - 1, nrm(fade(eq(fit(bd(f'pp{i}'), 1.1), (20, -6), (40, 2), (90, 0), (200, -6), (600, -16), (2000, -26), (8000, -40)) + sub(82, 44, 0.03, 0.2, 1.1) * db(-20 + 6 * 0) * np.abs(bd(f'pp{i}')).max() * 8, 0, 0.5)), 0)
        add('soft', 38, 1, i - 1, nrm(verb(eq(fit(sn('taps', 4, i), 0.4), (20, -40), (150, -4), (1200, 0), (4000, -4), (10000, -10)), 0.4, -20, 0.9, hi=3500)), 0)
        add('soft', 45, 1, i - 1, nrm(verb(fit(fr('S', 'HitMuted', 2, i), 0.8), 0.4, -22, 1.1, hi=2500)), 0)
        add('soft', 42, 1, i - 1, nrm(fade(eq(shk('ShakerLowFaster_Down', i)[:int(.3 * SR)], (20, -50), (400, -16), (2500, 0), (7000, -3), (14000, -10)), 0.003, 0.12)), 0)
        add('soft', 70, 1, i - 1, nrm(fade(eq(shk('ShakerLowFaster_Up', i)[:int(.3 * SR)], (20, -50), (400, -16), (2500, 0), (7000, -3), (14000, -10)), 0.003, 0.12)), 0)
    for i in (1, 2, 3):
        add('studio', 39, 1, i - 1, nrm(verb(eq(fit(clap(i), 0.4) + np.roll(fit(clap(i + 3), 0.4), int((0.009 + i * 0.002) * SR), 0) * 0.7, (20, -50), (250, -20), (700, 0), (1600, 1), (5000, 0), (12000, 0)), 0.28, -20, 0.8)), 0)
    for k, i in enumerate((2, 3)): add('soft', 39, 1, k, nrm(verb(eq(fit(solo(i), 0.4), (20, -50), (300, -16), (900, 0), (4000, -2), (12000, -6)), 0.5, -18, 1.1, hi=4000)), 0)
    for k, a in enumerate(('mp', 'f_rr1')): add('studio', 56, 1, k, nrm(fade(eq(wb(a), (20, -40), (300, -8), (800, 0), (5000, -3)), 0, 0.05)), 0)
    for k, v in enumerate((2, 3)): add('studio', 37, 1, k, nrm(verb(eq(fit(cl(1, v), 0.3), (20, -40), (600, -6), (2500, 0), (9000, -4)), 0.25, -24, 0.6)), 0); add('soft', 37, 1, k, nrm(verb(eq(fit(cl(2, v), 0.3), (20, -40), (600, -4), (2500, -2), (9000, -10)), 0.5, -20, 1.0)), 0)
    for kit in ('studio', 'soft', 'orch'):
        add(kit, 49, 1, 0, nrm(fade(eq(fit(cy('fff1' if kit == 'orch' else 'f1' if kit == 'studio' else 'mp1'), 4.5), (20, -40), (200, -12), (900, -2), (5000, 0), (12000, 1)), 0, 3)), 0); add(kit, 51, 1, 0, nrm(fade(eq(fit(tri('Hit_v1_rr1') if kit != 'orch' else cy('bell_mf1'), 2.5), (20, -40), (500, -10), (3000, 0)), 0, 1.6)), 0)
        big = fit(bd('ff'), 5) * 0.9 + sub(95 if kit != 'soft' else 70, 34, 0.16, 0.9, 5, 0.06) * (0.55 if kit != 'soft' else 0.4) + np.roll(fit(fr('L', 'Hit', 3, 1), 5), 240, 0) * 0.35
        add(kit, 60, 1, 0, nrm(fade(verb(big if kit != 'soft' else eq(big, (20, 0), (150, 0), (800, -10), (4000, -24)), 1.6, -20, 5.0, hi=2600), 0, 2.5)), 0)
    for k, a in enumerate(('p1', 'p2')):
        g = glob.glob(f'{F}/../Struck Idiophones/Hand Chimes/sus_C6*'); add('soft', 56, 1, k, nrm(fade(verb(fit(shot(sorted(g)[0]), 0.9), 0.6, -20, 1.3), 0, 0.8)), 0)
    return out
def kick(f0, f1, drop, dec, hold, click, drive, n, body=None):
    """Kick wie im Drumcomputer: Sinus mit zweistufigem Tonhöhenfall, kurzer Klick, Sättigung. body = echte Trommel darunter."""
    t = np.arange(int(n * SR)) / SR; f = f1 + (f0 - f1) * (0.72 * np.exp(-t / drop) + 0.28 * np.exp(-t / (drop * 3.6))); ph = 2 * np.pi * np.cumsum(f) / SR; e = np.where(t < hold, 1, np.exp(-(t - hold) / dec)); y = np.tanh(np.sin(ph) * e * (1 + drive * 4)) / np.tanh(1 + drive * 4)
    r = np.random.default_rng(4); c = r.standard_normal(len(t)) * np.exp(-t / 0.0028) + 2.2 * np.exp(-t / 0.0006); c = eq(np.stack([c, c], 1), (20, -40), (900, -14), (2600, 0), (6500, 0), (14000, -12)); c /= np.abs(c).max(); x = np.stack([y, y], 1) + c * click
    if body is not None: x = x + nrm(fit(body, n)) * 0.16
    return nrm(fade(np.tanh(x * 1.25) / np.tanh(1.25), 0, n * 0.35))
def crush(x, bits, rate):
    """Grobe Digitalisierung wie in frühen Drumcomputern und Samplern (mit Kompandierung, daher kein Rauschteppich)."""
    x = nrm(x); step = SR / rate; i = (np.floor(np.arange(len(x)) / step) * step).astype(int); y = x[np.minimum(i, len(x) - 1)]; k = 2 ** (bits - 1); c = np.sign(y) * np.log1p(40 * np.abs(y)) / np.log(41); c = np.round(c * k) / k; return np.sign(c) * (np.expm1(np.abs(c) * np.log(41)) / 40)
def tight(x, dec, hold=0.004, snap=0.0):
    t = np.arange(len(x)) / SR; return x * (np.where(t < hold, 1, np.exp(-(t - hold) / dec)) + snap * np.exp(-t / 0.006))[:, None]
def late(x, thr=-14, pre=0.006): return x[max(0, onset(x, thr) - int(pre * SR)):]  # langsam anrollende Geräusche auf den Schlag ziehen
def club_kits(only):
    clap = lambda i: nrm(shot(f'{P}/Claps/Clap_rr{i}.wav')); solo = lambda i: nrm(shot(f'{P}/Claps/SoloClap_vl{i}.wav')); hat = lambda a, i: shot(f'{P}/Hi-Hat Cymbal/HiHat_{a}_rr{i}_Mid.wav'); shk = lambda a, i: late(load(f'{P}/Shaker, Small/Mid_{a}_rr{i}.wav')); big = lambda a, i: late(load(f'{P}/Shaker, Large/LShaker_{a}_rr{i}_Mid.wav'), -9)
    fr = lambda s, a, v, i: nrm(shot(f'{M}/Frame Drum/HDrum{s}_{a}_v{v}_rr{i}_Sum.wav')); cj = lambda h, v, i: nrm(shot(f'{P}/Cajon/Cajon_hit{h}_{v}_rr{i}.wav')); cy = lambda a: shot(f'{P}/Suspended Cymbal 1/susCymb1_hit_{a}.wav', -36); wb = lambda a: nrm(shot(f'{P}/Woodblock/wood_click{a}.wav')); cl = lambda n, v: nrm(shot(f'{P}/Claves/Claves{n}_Hit_v{v}_rr1_Mid.wav')); tom = lambda n, L, v, i: nrm(shot(f'{M}/Tom {n}/Stick/Tom{L}_HitS_v{v}_rr{i}_Mid.wav')); sn = lambda a, v, i: nrm(shot(f'{M}/Snare Drum, Modern 1/Snare2_{a}_v{v}_rr{i}_Mid.wav'))
    out = []; add = lambda *a: out.append((*a, 0)) if a[0] == only else None; up = lambda x, st: resample(x, 2 ** (st / 12))
    H = ((20, -60), (900, -40), (3500, -12), (6500, 0), (11000, 1), (16000, -2)); room = lambda x, wet=-24, n=0.5, dec=0.16: verb(x, dec, wet, n)
    noise = lambda n, seed: np.random.default_rng(seed).standard_normal((int(n * SR), 2))
    def burst(i, n=0.42):  # Clap: Rauschstöße des Drumcomputers unter echten Händen
        t = np.arange(int(n * SR)) / SR; e = sum(np.where(t >= d, np.exp(-(t - d) / 0.005), 0) for d in (0, 0.011, 0.0215)) + 0.8 * np.where(t >= 0.03, np.exp(-(t - 0.03) / 0.07), 0); return nrm(eq(noise(n, 40 + i) * e[:, None], (20, -50), (500, -24), (950, 0), (1700, 1), (4000, -6), (12000, -10)))
    for i in (1, 2):
        k = i - 1
        # Club: das klassische House-Set. Echte Becken, straff und grob digitalisiert
        add('club', 36, 1, k, kick(248 + i, 50.5, 0.0145, 0.078, 0.05, 0.34, 0.3, 0.5))
        add('club', 38, 1, k, nrm(room(tight(eq(fit(sn('HitSN', 6, i), 0.34), (20, -40), (150, -9), (230, -1), (1000, 0), (5000, 4), (12000, 3)), 0.075, 0.012, 0.3) + tight(eq(noise(0.34, 60 + i), (20, -50), (900, -14), (3500, 0), (9000, 0)), 0.075) * 0.3, -25)))
        add('club', 38, 0, k, nrm(tight(eq(fit(sn('HitSN', 3, i), 0.2), (20, -40), (180, -4), (1200, 0), (6000, -2)), 0.035)))
        add('club', 42, 1, k, nrm(tight(eq(crush(fit(hat('HitC_v4', i), 0.16), 7, 32000), *H), 0.027, 0.004, 0.5))); add('club', 42, 0, k, nrm(tight(eq(crush(fit(hat('HitC_v2', i), 0.12), 7, 32000), *H), 0.018, 0.003, 0.3)))
        add('club', 46, 1, k, nrm(fade(tight(eq(crush(fit(hat('HitO', i), 0.5), 7, 32000), *H), 0.16, 0.05, 0.25), 0, 0.12)))
        add('club', 45, 1, k, nrm(room(tight(up(fit(tom(1, 'H', 4, i), 0.6), 2), 0.14, 0.02), -26, 0.7)))
        add('club', 70, 1, k, nrm(fade(eq(shk('ShakerHighFaster_Down', i)[:int(.2 * SR)], (20, -60), (1200, -24), (5000, 0), (12000, 2)), 0.003, 0.07))); add('club', 70, 0, k, nrm(fade(eq(shk('ShakerHighFaster_Up', i)[:int(.18 * SR)], (20, -60), (1200, -24), (5000, 0), (12000, 1)), 0.003, 0.07)))
        # Deep: rund, dunkel, nah, mit Fingern und Holz
        add('deep', 36, 1, k, kick(168 + i, 47.5, 0.02, 0.105, 0.05, 0.1, 0.16, 0.62, eq(cj(1, 'mp', i), (20, -10), (90, 0), (400, -8), (2000, -14), (9000, -30))))
        add('deep', 38, 1, k, nrm(room(eq(fit(sn('stick', 1, i), 0.25), (20, -40), (250, -4), (900, 0), (4000, -5), (12000, -12)), -21, 0.6, 0.22))); add('deep', 38, 0, k, nrm(eq(fit(sn('taps', 4, i), 0.2), (20, -40), (200, -3), (1500, 0), (6000, -8))))
        add('deep', 42, 1, k, nrm(tight(eq(crush(fit(hat('HitC_v2', i), 0.16), 9, 26000), (20, -60), (1200, -24), (4500, -2), (8000, 0), (13000, -8)), 0.032, 0.004, 0.2))); add('deep', 42, 0, k, nrm(tight(eq(fit(hat('HitC_v1', i), 0.12), (20, -60), (1200, -24), (4500, -2), (8000, 0), (13000, -8)), 0.02)))
        add('deep', 46, 1, k, nrm(fade(tight(eq(crush(fit(hat('HitLoose', i), 0.5), 9, 26000), (20, -60), (1200, -26), (4500, -3), (8000, 0), (13000, -7)), 0.13, 0.04), 0, 0.12)))
        add('deep', 45, 1, k, nrm(room(tight(up(fit(fr('S', 'HitMuted', 3, i), 0.5), 5), 0.13, 0.02), -23, 0.7, 0.2))); add('deep', 70, 1, k, nrm(fade(eq(shk('ShakerLowFaster_Down', i)[:int(.22 * SR)], (20, -60), (800, -20), (4000, 0), (12000, -3)), 0.004, 0.09))); add('deep', 70, 0, k, nrm(fade(eq(shk('ShakerLowFaster_Up', i)[:int(.2 * SR)], (20, -60), (800, -20), (4000, 0), (12000, -4)), 0.004, 0.09)))
        # Tech: kurz und hart, damit der Bass Platz hat
        add('tech', 36, 1, k, kick(296 + i, 53, 0.0115, 0.05, 0.04, 0.5, 0.55, 0.34))
        add('tech', 38, 1, k, nrm(room(tight(eq(fit(sn('HitSN', 7, i), 0.26), (20, -46), (180, -14), (320, -4), (1500, 2), (6000, 5)), 0.045, 0.01, 0.4) + tight(eq(noise(0.26, 80 + i), (20, -50), (1200, -10), (4500, 0), (10000, 0)), 0.05) * 0.24, -27))); add('tech', 38, 0, k, nrm(tight(eq(fit(sn('HitSN', 5, i), 0.16), (20, -40), (220, -4), (2000, 0), (7000, 0)), 0.026)))
        add('tech', 42, 1, k, nrm(tight(eq(crush(fit(hat('HitC_v4', i), 0.1), 6, 30000), (20, -60), (1500, -30), (6000, -2), (9000, 1), (15000, 1)), 0.016, 0.003, 0.7))); add('tech', 42, 0, k, nrm(tight(eq(crush(fit(hat('HitC_v3', i), 0.08), 6, 30000), (20, -60), (1500, -30), (6000, -2), (9000, 1), (15000, 0)), 0.011)))
        add('tech', 46, 1, k, nrm(fade(tight(eq(crush(fit(hat('HitO', i), 0.36), 6, 30000), (20, -60), (1500, -30), (5500, -2), (9000, 1), (15000, 1)), 0.105, 0.05, 0.3), 0, 0.1)))
        add('tech', 45, 1, k, nrm(tight(up(np.tanh(fit(tom(2, 'L', 4, i), 0.5) * 2), 4), 0.09, 0.02))); add('tech', 70, 1, k, nrm(fade(eq(big('Shake1D', i + 1)[:int(.16 * SR)], (20, -60), (1500, -24), (6000, 0), (13000, 2)), 0.003, 0.06))); add('tech', 70, 0, k, nrm(fade(eq(shk('ShakerHighFaster_Up', i)[:int(.14 * SR)], (20, -60), (1500, -24), (6000, 0), (13000, 1)), 0.003, 0.06)))
        # Afro: Hände, Fell und Holz über einer warmen Kick
        add('afro', 36, 1, k, kick(196 + i, 48.5, 0.018, 0.092, 0.05, 0.14, 0.24, 0.58, eq(fr('L', 'HitMuted', 3, i), (20, -8), (90, 0), (500, -6), (3000, -12), (9000, -24))))
        add('afro', 38, 1, k, nrm(room(tight(nrm(eq(fit(cj(1, 'fff', i), 0.4), (20, -40), (150, -14), (400, 0), (3000, 3), (9000, 2))) + 0.6 * nrm(fit(up(shot(f'{M}/Frame Drum/HDrumS_Hand_v1_rr1_Sum.wav'), 1 + i), 0.4)), 0.09, 0.012, 0.2), -23, 0.6))); add('afro', 38, 0, k, nrm(tight(eq(fit(cj(1, 'mp', i), 0.3), (20, -40), (180, -10), (500, 0), (4000, 2)), 0.04)))
        add('afro', 42, 1, k, nrm(tight(eq(fit(hat('HitC_v3', i), 0.14), (20, -60), (1500, -24), (5500, -1), (9000, 0), (14000, -4)), 0.026, 0.004, 0.2))); add('afro', 42, 0, k, nrm(tight(eq(fit(hat('HitC_v1', i), 0.12), (20, -60), (1500, -24), (5500, -1), (9000, 0), (14000, -5)), 0.018)))
        add('afro', 46, 1, k, nrm(fade(tight(eq(fit(hat('HitLoose', i), 0.45), (20, -60), (1500, -26), (5500, -2), (9000, 0), (14000, -4)), 0.12, 0.04), 0, 0.12)))
        add('afro', 45, 1, k, nrm(room(tight(up(fit(fr('S', 'Hit', 3, i), 0.7), 3), 0.2, 0.03), -23, 0.9, 0.24))); add('afro', 45, 0, k, nrm(room(tight(up(fit(fr('S', 'HitMuted', 2, i), 0.5), 6), 0.12, 0.02), -24, 0.7, 0.2)))
        add('afro', 56, 1, k, nrm(room(tight(eq(up(fit(fr('S', 'HitMuted', 3, i), 0.4), 9), (20, -40), (160, -6), (350, 0), (2500, 3), (9000, 0)), 0.1, 0.012, 0.3), -24, 0.6))); add('afro', 56, 0, k, nrm(tight(eq(up(fit(fr('S', 'HitMuted', 2, i), 0.3), 12), (20, -40), (200, -6), (450, 0), (3000, 2)), 0.06, 0.01)))
        add('afro', 70, 1, k, nrm(fade(eq(big('Shake1D', i + 1)[:int(.26 * SR)], (20, -60), (900, -18), (4000, 0), (12000, 1)), 0.004, 0.1))); add('afro', 70, 0, k, nrm(fade(eq(big('Shake1U', (1, 4)[k])[:int(.24 * SR)], (20, -60), (900, -18), (4000, 0), (12000, 0)), 0.004, 0.1)))
    for i in (1, 2, 3):
        two = lambda d: fit(clap(i), 0.42) * 0.75 + np.roll(fit(clap(i + 3), 0.42), int((d + i * 0.0015) * SR), 0) * 0.55
        add('club', 39, 1, i - 1, nrm(room(eq(two(0.008), (20, -60), (400, -20), (900, 0), (1800, 1), (6000, 0), (13000, -2)) + burst(i) * 0.6, -20, 0.6, 0.2)))
        add('deep', 39, 1, i - 1, nrm(room(eq(fit(solo(i + 1), 0.42) + 0.5 * two(0.012), (20, -60), (400, -14), (900, 0), (3000, -2), (9000, -8)), -17, 0.8, 0.3)))
        add('tech', 39, 1, i - 1, nrm(room(tight(np.tanh((eq(two(0.006), (20, -60), (500, -20), (1100, 0), (2600, 2), (9000, 0)) + burst(i) * 0.9) * 1.6), 0.09, 0.03), -24, 0.45, 0.12)))
        add('afro', 39, 1, i - 1, nrm(room(eq(two(0.013), (20, -60), (400, -14), (900, 0), (4000, 0), (12000, -4)), -19, 0.7, 0.26)))
    for k, (v, w) in enumerate((('_f_rr1', 2), ('_f_rr2', 3))):
        add('club', 37, 1, k, nrm(room(tight(eq(fit(cl(1, w), 0.2), (20, -40), (500, -8), (1700, 0), (6000, -3)), 0.022, 0.003, 0.4), -26, 0.35))); add('deep', 37, 1, k, nrm(room(eq(fit(cl(2, w), 0.25), (20, -40), (500, -6), (2000, -2), (8000, -10)), -20, 0.6, 0.24))); add('tech', 37, 1, k, nrm(tight(eq(fit(cl(1, w), 0.12), (20, -40), (700, -8), (2200, 0), (8000, 0)), 0.014, 0.002, 0.5))); add('afro', 37, 1, k, nrm(room(fit(cl(2, w), 0.35), -22, 0.6, 0.24)))
        add('club', 56, 1, k, nrm(tight(up(eq(fit(wb(v), 0.2), (20, -40), (300, -6), (900, 0), (5000, -4)), -5), 0.05))); add('deep', 56, 1, k, nrm(room(tight(up(fit(wb(v), 0.25), -8), 0.06), -22, 0.5, 0.2))); add('tech', 56, 1, k, nrm(tight(up(np.tanh(fit(wb(v), 0.15) * 1.8), -3), 0.03)))
    for kit, ride, q in (('club', 'stick_f1', 7), ('deep', 'bell_pp1', 10), ('tech', 'stick_mp1', 6), ('afro', 'bell_mf1', 10)):
        add(kit, 51, 1, 0, nrm(fade(tight(eq(crush(fit(cy(ride), 0.8), q, 32000), (20, -60), (700, -26), (3500, -4), (7000, 0), (14000, -2)), 0.22, 0.02, 0.6), 0, 0.3))); add(kit, 49, 1, 0, nrm(fade(eq(crush(fit(cy('f1' if kit != 'deep' else 'mp1'), 2.8), q + 1, 32000), (20, -60), (400, -20), (2500, -3), (7000, 0), (14000, 0)), 0, 2.2)))
        low = kick(120, 34, 0.12, 0.7, 0.06, 0.1, 0.4, 3.2); add(kit, 60, 1, 0, nrm(fade(verb(low * 0.9 + eq(fit(cy('fff1'), 3.2), (20, -40), (300, -12), (1500, -4), (6000, -8)) * 0.35, 1.2, -20, 3.4, hi=3000), 0, 2)))
    return out
# ---------- Akkord-Stab: ein eingespielter Moll-Akkord auf einer Taste, wie aus dem alten Sampler ----------
def grand(q, vl=3):
    d = pick(glob.glob(f'{V}/Chordophones/Zithers/Grand Piano, Steinway B/Sus/*vl{vl}*'), 0); k = near(d, q); x = load(d[k][0]); c = tune(x, k); x = x[max(0, onset(x, -30) - 48):][:int(3 * SR)]; return nrm(resample(x, 2 ** ((q - k - c / 100) / 12)))
def fmp(p, layer):  # E-Piano: Aufnahmen eines Yamaha TX81Z, dazu ein leiser Chorus für die Breite
    d = pick(glob.glob(f'{V}/Electrophones/TX81Z/FM Piano/*_vl{layer + 1}.wav'), 0); x = load(d[p][0]); n = float(np.interp(p, [28, 60, 84, 100], [6, 5, 3.2, 2])); x = x[max(0, onset(x, -44) - 48):][:int(n * SR)]; t = np.arange(len(x)) / SR; y = np.zeros_like(x)
    for side, ph in ((0, 0), (1, np.pi)):  # zwei gegenläufig schwebende Kopien
        q = np.arange(len(x)) - (0.009 + 0.0011 * np.sin(2 * np.pi * 0.7 * t + ph)) * SR; y[:, side] = np.interp(q, np.arange(len(x)), x[:, side], left=0)
    x = eq(x * 0.8 + y * 0.42, (20, -30), (45, -6), (110, 0), (350, 1), (1200, 0), (3500, -1), (8000, -2), (15000, -8)); return emit('fmp', f'{p}-{layer}', fade(x, 0.0005, n * 0.45), dict(p=p, v=layer), LEV, (0, 0.8), 144)
def reed(p):  # Orgel: echte Pfeifen, 8 und 4 Fuß, mit kurzem hölzernem Anschlag wie bei der alten House-Orgel
    a, b = (pick(glob.glob(f"{V}/Aerophones/Edge-blown Aerophones/Renaissance Organ/{k}'/*.wav"), u) for k, u in (('8', 1), ('4', 2)))
    def pipe(d, q, g): k = near(d, q); x = load(d[k][0]); c = tune(x, k); x = x[onset(x, -12):]; y = resample(x, 2 ** ((q - k - c / 100) / 12)); return fit(y * db(-20 - loud(y, 0.2, 2)), 4.2) * db(g)
    x = pipe(a, p, 0) + pipe(b, p + 12, -6) + pipe(b, p + 19, -13); t = np.arange(len(x)) / SR; f = 440 * 2 ** ((p - 69) / 12)
    tick = nrm(shot(f'{P}/Woodblock/wood_click_mp.wav'))[:int(0.03 * SR)]; x[:len(tick)] += tick * np.linspace(1, 0, len(tick))[:, None] * np.abs(x).max() * 0.35; x += (np.sin(2 * np.pi * f / 2 * t) * np.abs(x).max() * 0.16)[:, None]
    x, s, e = loop(fade(np.tanh(nrm(x) * 1.3), 0.002), 1.0, 4.0, 0.6); x = eq(x, (20, -30), (60, -4), (120, 0), (900, 1), (3000, 0), (8000, -5)); return emit('orgel', f'{p}', x, dict(p=p, v=0, a=round(s, 4), b=round(e, 4)), LEV, (0.1, 2), 144)
def mbira(f):
    p = midi_of(f, 1); x = load(f); c = tune(x, p); x = x[max(0, onset(x, -26) - 48):][:int(1.7 * SR)]; m = x.mean(1, keepdims=True); return emit('kalimba', f'{p}-{re.search("_k([0-9]+)", f)[1]}', fade(eq(m * 0.65 + x * 0.35, (20, -40), (150, -8), (300, 0), (1200, 1), (5000, -2), (12000, -8)), 0.0005, 0.9), dict(p=p, v=0, t=round(c, 1)), LEV, (0, 0.5), 144)
BASS = {  # Wellen (Sägezahn, Rechteck, Rechteck eine Oktave tiefer, Sinus), Filter (Hz, Oktaven, Zeit, Resonanz), Sättigung, Ausklang auf Pegel
    'bass-rund': dict(w=(0.12, 0.3, 0.0, 0.9), cut=(270, 1.5, 0.09, 0.5), key=0.5, drive=1.3, amp=(0.35, 0.62)),
    'bass-fett': dict(w=(0.75, 0.3, 0.45, 0.35), cut=(275, 2.7, 0.08, 1.4), key=0.35, drive=1.9, amp=(0.22, 0.5)),
    'bass-tech': dict(w=(1.0, 0.0, 0.3, 0.5), cut=(250, 3.1, 0.05, 2.1), key=0.3, drive=2.4, amp=(0.12, 0.35)) }
def ladder(kind):
    """Analoger Bass: Schwingkreise durch ein rückgekoppeltes Vierpolfilter mit Röhrensättigung, vierfach überabgetastet gerechnet."""
    c = BASS[kind]; ps = np.array([p for p in range(26, 55, 2) for _ in (0, 1)]); ly = np.array([v for _ in range(26, 55, 2) for v in (0, 1)]); OS = 4; fs = SR * OS; n = int(1.9 * fs); f = 440 * 2 ** ((ps - 69) / 12); r = np.random.default_rng(11); ph = np.zeros(len(ps)); st = np.zeros((4, len(ps))); out = np.zeros((n // OS, len(ps))); acc = np.zeros(len(ps))
    base, octs, dec, k = c['cut']; base = base * (f / 65.4) ** c['key']; octs = octs * (0.62 + 0.38 * ly); w = c['w']; d = c['drive']; th = np.zeros((4, len(ps))); drift = 1 + 0.0004 * np.sin(np.arange(n // 64 + 1)[:, None] * 0.0021 + r.uniform(0, 6, len(ps)))
    for i in range(n):
        if i % 16 == 0: g = 1 - np.exp(-2 * np.pi * np.minimum(base * 2 ** (octs * np.exp(-i / fs / dec)), 14000) / fs)
        ph += f / fs * drift[i >> 6]; q = ph % 1.0; half = (ph * 0.5) % 1.0
        x = w[0] * (1 - 2 * q) + w[1] * np.where(q < 0.46, 0.8, -0.8) + w[2] * np.where(half < 0.5, 0.7, -0.7) + w[3] * np.sin(2 * np.pi * q)
        u = np.tanh(d * 0.7 * x - k * st[3]); st[0] += g * (u - th[0]); th[0] = np.tanh(st[0]); st[1] += g * (th[0] - th[1]); th[1] = np.tanh(st[1]); st[2] += g * (th[1] - th[2]); th[2] = np.tanh(st[2]); st[3] += g * (th[2] - np.tanh(st[3])); acc += st[3]
        if i % OS == OS - 1: out[i // OS] = acc / OS; acc[:] = 0
    t = np.arange(len(out)) / SR; a, sus = c['amp']; e = sus + (1 - sus) * np.exp(-t / a); z = []
    for j, p in enumerate(ps):
        y = out[:, j] * e * np.minimum(1, t / 0.0012); y = np.tanh(y / np.abs(y).max() * 1.3); x = np.stack([y, y], 1); x = eq(x, (18, -30), (28, -6), (40, 0), (200, 0), (1500, 1), (9000, -3)); x, s, b = loop(x, 0.9, 1.75, 0.35); z.append(emit(kind, f'{p}-{ly[j]}', x, dict(p=int(p), v=int(ly[j]), a=round(s, 4), b=round(b, 4)), LEV, (0, 0.4), 144))
    return z
def vinyl(_):  # Plattenknistern: Staub, Kratzer, Laufrauschen
    r = np.random.default_rng(33); n = 12 * SR; x = eq(r.standard_normal((n, 2)), (20, -14), (60, -4), (200, -14), (1000, -16), (4000, -12), (9000, -16), (16000, -26)) * 0.010
    for _ in range(520): i = int(r.uniform(0, n - 400)); L = int(r.uniform(6, 60)); a = 0.02 * r.pareto(2.2) + 0.012; b = r.standard_normal(L) * np.exp(-np.arange(L) / (L / 4)); x[i:i + L] += (b * min(a, 0.35))[:, None] * np.array([r.uniform(0.4, 1), r.uniform(0.4, 1)])
    y = eq(np.concatenate([x, x]), (20, -30), (120, -10), (700, -3), (2500, 0), (7000, -1), (13000, -10))[n // 2:n // 2 + n]; return emit('vinyl', '60', np.concatenate([y, y[:SR // 50]]), dict(p=60, v=0, a=0, b=round(n / SR, 4)), LEV - 6, (0, 11), 112)
def stab(p, v):
    n = int(1.6 * SR); y = np.zeros((n, 2)); t = np.arange(n) / SR; r = np.random.default_rng(p)
    for k, (iv, g) in enumerate(((0, 0.8), (7, 0.7), (10, 0.75), (14, 0.8), (15, 0.7))):
        q = p + iv; f = 440 * 2 ** ((q - 69) / 12); g1 = fit(grand(q, 3 + v), 1.6) * 0.8
        for side, det in ((0, -5), (1, 5)):  # dazu ein schwebender Analog-Ton, der den Körper gibt
            w = f * 2 ** (det / 1200); o = sum(np.sin(2 * np.pi * w * h * t + r.uniform(0, 6)) / h for h in range(1, max(2, int(6000 / w)))); g1[:, side] += o * 0.2
        y += np.roll(g1, int(k * 0.0012 * SR), 0) * g
    y = nrm(y); lo, hi = (1500, 420) if v else (850, 330); out = np.zeros_like(y); w = 1024; win = np.hanning(w)[:, None]; fq = np.fft.rfftfreq(w, 1 / SR)
    for o in range(0, n - w, w // 4):  # Filter schließt sich nach dem Anschlag
        cut = hi + (lo * 2.6 - hi) * np.exp(-(o / SR) / 0.11); H = 1 / np.sqrt(1 + (fq / cut) ** 4); out[o:o + w] += np.fft.irfft(np.fft.rfft(y[o:o + w] * win, axis=0) * H[:, None], w, axis=0) * win / 1.5
    e = np.where(t < 0.16, 1, np.exp(-(t - 0.16) / 0.3)); a = np.minimum(1, t / 0.0015); x = crush(np.tanh(nrm(out) * 1.5) * (e * a)[:, None], 11, 32000)
    return emit('stab', f'{p}-{v}', fade(eq(x, (20, -30), (90, -6), (180, 0), (3000, 0), (9000, -6), (15000, -30)), 0, 0.5), dict(p=p, v=v), LEV, (0, 0.4), 144)

def club_one(k): return [kit_one(a) for a in club_kits(k)]
def kit_one(a):
    kit, pad, v, rr, x, _ = a; e = 10 * np.log10((kweight(x)[:int(0.25 * SR)] ** 2).sum(1).mean() + 1e-12); name = f'{pad}-{v}{"abc"[rr]}'
    save(os.path.join(OUT, f'kit-{kit}', f'{name}.flac'), x * db(-0.5), 0); return f'kit-{kit}', dict(p=pad, v=v, r=rr, f=f'{name}.flac', d=round(len(x) / SR, 3), e=round(e, 1))

def swell(i, f, n):  # Beckenschwellung, endet genau am Höhepunkt
    x = load(f); e = np.sqrt(np.convolve((x ** 2).sum(1), np.ones(2400) / 2400, 'same')); x = x[:int(np.argmax(e)) + int(0.05 * SR)]; x = eq(x[-int(n * SR):], (20, -40), (200, -14), (800, -2), (6000, 0), (14000, 1))
    return emit('swell', f'{i}', fade(x, 0.4, 0.03), dict(p=60, v=0, n=n), LEV + 3, (len(x) / SR - 0.8, len(x) / SR), 144)
def rev(p):  # rückwärts gespielter Flügel: der Sog vor dem Einsatz
    d = pick(glob.glob(f'{V}/Chordophones/Zithers/Grand Piano, Steinway B/Sus/*vl3*'), 0); x = load(d[p][0]); c = tune(x, p); x = x[onset(x, -20) + 300:][:6 * SR]; x = eq(x, (20, -24), (90, -6), (200, 0), (3000, 0), (9000, -3))[::-1]
    return emit('reverse', f'{p}', fade(x, 3.0, 0.012), dict(p=p, v=0, t=round(c, 1)), LEV + 3, (len(x) / SR - 1, len(x) / SR), 144)

def room(name, bands, pre, early, spread, seed):
    """Raumimpuls: Frühreflexionen aus der Raumgeometrie plus dichte Fahne mit eigener Nachhallzeit je Frequenzband."""
    r = np.random.default_rng(seed); n = int((max(t for _, t in bands) * 1.15 + pre) * SR); t = np.arange(n) / SR; f = np.fft.rfftfreq(n, 1 / SR); out = np.zeros((n, 2)); cs = np.array([b for b, _ in bands], float); T = np.array([x for _, x in bands], float); lf = np.log2(np.maximum(f, 10)); lc = np.log2(cs)
    for c in (0, 1):
        N = np.fft.rfft(r.standard_normal(n))
        for i in range(len(cs)):
            lo, hi = (lc[i - 1] if i else -99), (lc[i + 1] if i + 1 < len(cs) else 99); w = np.where(lf <= lc[i], np.clip((lf - lo) / (lc[i] - lo), 0, 1), np.clip((hi - lf) / (hi - lc[i]), 0, 1)); w = np.sin(w * np.pi / 2)
            out[:, c] += np.fft.irfft(N * w, n) * 10 ** (-3 * np.maximum(0, t - pre) / T[i])
    build = np.clip((t - pre) / spread, 0, 1) ** 0.7; out *= build[:, None]
    m = out.mean(1, keepdims=True); low = eq(np.repeat(m, 2, 1), (20, 0), (120, 0), (300, -30)); out = eq(out, (20, -30), (90, -6), (200, 0), (2500, 0), (7000, -3), (15000, -12)) + low * 0.3
    out *= 0.09 / np.sqrt((out[int(pre * SR):int((pre + 0.4) * SR)] ** 2).mean()) * 0.35; L, W, H, sx, sy, sz, lx, ly, lz = early; beta = 0.78; er = np.zeros((n, 2))
    for c, ear in enumerate((-0.35, 0.35)):  # Spiegelquellen bis 3. Ordnung
        d0 = np.sqrt((sx - lx - ear) ** 2 + (sy - ly) ** 2 + (sz - lz) ** 2)
        for a in range(-3, 4):
            for b in range(-3, 4):
                for h in range(-2, 3):
                    k = abs(a) + abs(b) + abs(h)
                    if not 0 < k <= 3: continue
                    X = a * L + (sx if a % 2 == 0 else L - sx); Y = b * W + (sy if b % 2 == 0 else W - sy); Z = h * H + (sz if h % 2 == 0 else H - sz); dist = np.sqrt((X - lx - ear) ** 2 + (Y - ly) ** 2 + (Z - lz) ** 2); i = int((dist - d0) / 343 * SR)
                    if 0 < i < n - 8: er[i:i + 6, c] += beta ** k / dist * d0 * np.hanning(8)[1:7] * r.choice((-1, 1))
    x = out + eq(er, (20, -18), (150, -3), (400, 0), (6000, -4), (14000, -14)) * 0.5; x = fade(x, 0, 0.3); e = np.sqrt((x ** 2).sum(0).mean()); x = x / e; pk = np.abs(x).max(); g = 0.9 / pk
    save(os.path.join(OUT, 'raum', f'{name}.flac'), x * g, 0); return name, dict(f=f'{name}.flac', g=round(-20 * np.log10(g), 2), d=round(n / SR, 2))

# ---------- Auftrag ----------
W2 = lambda a, b: list(range(a, b + 1, 2))
JOBS = {
    'piano': [(piano, (p, i, vl)) for p in [22, 26, 30, 34, 38] + W2(42, 88) + [92, 96] for i, vl in enumerate((2, 3, 4))],
    'felt': [(felt, (p,)) for p in [29, 33, 37] + sorted(12 * o + k for o in range(3, 8) for k in (1, 3, 5, 7, 9, 11) if 12 * o + k <= 95)],
    'strings': [(ensemble, ('long', p, v)) for p in range(28, 95, 3) for v in (0, 1)], 'spic': [(ensemble, ('spic', p, v, r)) for p in range(28, 95, 3) for v in (0, 1) for r in (0, 1)], 'pizz': [(ensemble, ('pizz', p, v, r)) for p in range(28, 95, 3) for v in (0, 1) for r in (0, 1)],
    'horns': [(horn, (p, v)) for p in range(34, 77, 3) for v in (0, 1)],
    'harp': [(mallet, ('harp', f, 0, i, 4.5, ((20, -30), (50, 0), (300, 0), (3000, 1), (9000, 2)))) for i, k in enumerate(('mf', 'f')) for f in glob.glob(f'{V}/Chordophones/Composite Chordophones/Concert Harp/*_{k}[0-9].wav')],
    'vibes': [(mallet, ('vibes', f, 1, i, 5, ((20, -40), (120, -3), (300, 0), (6000, 0), (12000, -4)))) for i in (0, 1) for f in glob.glob(f'{P}/Vibraphone/Soft Mallets/*_v{i + 1}_*')],
    'marimba': [(mallet, ('marimba', f, 1, i, 2.2, ((20, -40), (60, 0), (250, 1), (2000, 0), (9000, 0)), (0, 0.4))) for i, k in enumerate(('soft', 'med', 'loud')) for f in glob.glob(f'{P}/Marimba/*_{k}_*')],
    'chimes': [(mallet, ('chimes', f, 1, 0, 5.5, ((20, -40), (150, -2), (400, 0), (5000, 0), (12000, -6)))) for f in glob.glob(f'{P}/Hand Chimes/*.wav')],
    'glock': [(mallet, ('glock', f, 1, i, 4.5, ((20, -50), (400, -6), (900, 0), (6000, -3), (12000, -6)))) for i, k in enumerate(('soft', 'medium', 'loud')) for f in glob.glob(f'{P}/Glockenspiel/glock_{k}_*')],
    'cloud-silk': [(cloud, ('silk', p)) for p in range(40, 89, 4)], 'cloud-glass': [(cloud, ('glass', p)) for p in range(52, 93, 4)], 'cloud-haze': [(cloud, ('haze', p)) for p in range(36, 89, 4)],
    'fmp': [(fmp, (p, v)) for p in range(28, 97, 4) for v in (0, 1, 2)], 'orgel': [(reed, (p,)) for p in range(40, 89, 3)], 'vinyl': [(vinyl, (0,))],
    'kalimba': [(mbira, (f,)) for f in glob.glob(f'{V}/Idiophones/Plucked Idiophones/Kalimba, Tanzania/*.wav') if midi_of(f, 1) >= 52],
    **{k: [(ladder, (k,))] for k in BASS},
    'stab': [(stab, (p, v)) for p in range(41, 72, 2) for v in (0, 1)],
    'reverse': [(rev, (p,)) for p in W2(48, 84)[::2]],
    'swell': [(swell, (i, f, n)) for i, (f, n) in enumerate([(f'{P}/Suspended Cymbal 1/susCymb1_cresc_{s}s.wav', n) for s, n in (('1.5', 1.4), ('2', 2.2), ('4', 3.8), ('7.5', 7))])],
}
def run(j): f, a = j; return f(*a)
def centre(a):
    """Tonhöhen-Schwerpunkt der fertigen Datei in Cent. Vibrato und mehrere Spieler mitteln sich dabei heraus."""
    inst, z = a; x = load(os.path.join(OUT, inst, z['f'])).mean(1); held = 'b' in z; s = int((1.0 if held else 0.06) * SR); x = x[s:s + int((8 if held else 0.5) * SR)]
    n = 1 << 20; X = np.abs(np.fft.rfft(x * np.hanning(len(x)), n)) ** 2; f0 = 440 * 2 ** ((z['p'] - 69) / 12); num = den = 0
    for k in range(1, 7):
        f = f0 * k
        if f > 9000: break
        i = np.arange(int(f * 2 ** (-65 / 1200) * n / SR), int(f * 2 ** (65 / 1200) * n / SR) + 1); num += (1200 * np.log2(i * SR / n / f) * X[i]).sum(); den += X[i].sum()
    return round(float(num / den), 1)
if __name__ == '__main__':
    only = sys.argv[3:]; idx = os.path.join(OUT, 'index.json'); os.makedirs(OUT, exist_ok=True); index = json.load(open(idx)) if os.path.exists(idx) else dict(inst={}, raum={})
    with Pool(4) as pool:
        for name, jobs in JOBS.items():
            if only and name not in only: continue
            index['inst'][name] = sorted([z for y in pool.map(run, jobs, 1) for z in (y if isinstance(y, list) else [y])], key=lambda z: (z['p'], z['v'], z.get('r', 0), z['f'])); print(name, len(jobs), flush=True)
        if not only or 'kits' in only:
            for k in ('kit-studio', 'kit-soft', 'kit-orch'): index['inst'].pop(k, None)
            for k, z in pool.map(kit_one, kits(), 1): index['inst'].setdefault(k, []).append(z)
            print('kits', flush=True)
        if not only or 'clubkits' in only:
            for k in ('kit-club', 'kit-deep', 'kit-tech', 'kit-afro'): index['inst'].pop(k, None)
            for part in pool.map(club_one, ('club', 'deep', 'tech', 'afro'), 1):
                for k, z in part: index['inst'].setdefault(k, []).append(z)
            print('clubkits', flush=True)
        if not only or 'nachstimmen' in only:  # Gruppenklänge erst am fertigen Ergebnis stimmen
            zs = [(i, z) for i in ('strings', 'horns', 'spic', 'pizz', 'cloud-silk', 'cloud-glass', 'cloud-haze') for z in index['inst'].get(i, [])]
            for (_, z), c in zip(zs, pool.map(centre, zs, 4)):
                z.pop('t', None)
                if abs(c) > 4: z['t'] = c
            print('nachstimmen', len(zs), flush=True)
    if not only or 'raum' in only:
        index['raum'] = dict([room('studio', [(125, 0.7), (500, 0.75), (2000, 0.7), (6000, 0.5), (12000, 0.32)], 0.006, (7.5, 5.4, 3.4, 2.6, 2.1, 1.5, 4.6, 3.4, 1.4), 0.02, 3), room('saal', [(125, 2.7), (500, 2.5), (2000, 2.1), (6000, 1.25), (12000, 0.7)], 0.022, (28, 18, 12, 9, 6, 2, 17, 9.5, 2.4), 0.05, 7), room('weite', [(125, 5.6), (500, 5.8), (2000, 4.6), (6000, 2.4), (12000, 1.1)], 0.045, (46, 30, 22, 14, 9, 3, 30, 16, 3), 0.12, 11)])
    json.dump(index, open(idx, 'w'), separators=(',', ':'), sort_keys=True); print('fertig')
