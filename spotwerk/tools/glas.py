#!/usr/bin/env python3
"""Baut die Glasklänge in public/instruments aus gemeinfreien Aufnahmen (CC0).

Quellen (CC0 1.0):
  https://github.com/freepats/glass   gestimmte Wassergläser, angeschlagen (Roberto, 2019)
  https://github.com/sgossner/VCSL    Weingläser, mit nassem Finger gerieben (Versilian Studios u. a.)
Aufruf: python3 tools/glas.py <VCSL-Ordner> <VSCO-2-CE-Ordner> <freepats-glass-Ordner> [nur dieses Instrument ...]
"""
import functools, glob, json, os, sys
from multiprocessing import Pool
import numpy as np
from instrumente import LEV, OUT, SR, V, db, emit, eq, fade, fit, freeze, kick, kit_one, load, loop, loud, midi_of, nrm, onset, pick, near, resample, tight, verb

G = sys.argv[3]
HIT = pick(glob.glob(f'{G}/samples/*.flac'), 0)
RUB = {}
for f in glob.glob(f'{V}/Idiophones/Friction Idiophones/Wine Glasses/Sustains/*/*.wav'): RUB.setdefault(midi_of(f, 1), []).append(f)
hz = lambda p: 440 * 2 ** ((p - 69) / 12)

def ground(x, f0, a=0.02, n=1.0, w=0.07):
    """Tatsächlicher Grundton in Hz, höchster Punkt im Bereich um f0."""
    s = x[int(a * SR):int((a + n) * SR)].mean(1); N = 1 << 19; F = np.abs(np.fft.rfft(s * np.hanning(len(s)), N)); lo, hi = int(f0 * (1 - w) * N / SR), int(f0 * (1 + w) * N / SR); i = lo + int(np.argmax(F[lo:hi]))
    y0, y1, y2 = np.log(F[i - 1:i + 2] + 1e-12); return (i + 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2)) * SR / N
def bright(x): F = np.abs(np.fft.rfft(x[:9600].mean(1) * np.hanning(9600) + 1e-9)) ** 2; k = int(3000 * 9600 / SR); return F[k:].sum() / F.sum()
def decay(x, f0):
    """Nachhallzeit T60 des Grundtons in Sekunden."""
    m = x.mean(1); N = 1 << 18; H = np.fft.fft(m, N); q = np.fft.fftfreq(N, 1 / SR); H[(q < f0 * 0.96) | (q > f0 * 1.04)] = 0; e = 20 * np.log10(np.abs(np.fft.ifft(2 * H))[:len(m)] + 1e-9); a, b = int(0.08 * SR), min(len(m) - 1, int(0.9 * SR)); return max(0.3, -60 / min(-5, np.polyfit(np.arange(a, b) / SR, e[a:b], 1)[0]))
@functools.lru_cache(maxsize=None)
def takes(p):
    """Alle Anschläge eines Glases, dumpf bis hell, auf den Ton p gestimmt und auf gleiche Lautheit gebracht."""
    out = []
    for f in sorted(HIT[p]): x = load(f); x = x[max(0, onset(x, -30) - 48):]; x = resample(x, hz(p) / ground(x, hz(p))); out.append(x * db(-20 - loud(x, 0, 0.4)))
    return sorted(out, key=bright)
def take(p, layer, r=0):
    """Ein Anschlag beim Ton p. Was die Gläser nicht hergeben, wird in Oktaven umgestimmt: wie ein größeres oder kleineres Glas."""
    q = p
    while q < min(HIT): q += 12
    while q > max(HIT): q -= 12
    k = near(HIT, q); t = takes(k); n = len(t); i = min(n - 1, int((layer + 0.5) / 3 * n) + (0, 1, -1)[r]); return resample(t[max(0, i)], 2 ** ((p - k) / 12)), k
PART = np.array([1, 2.88, 5.55, 8.4, 10.3, 12.7, 15.3, 18])
def spread(x, f0, amt=0.5):
    """Teiltöne abwechselnd nach links und rechts, ohne Phasendrehung und damit monotauglich. Der Grundton bleibt in der Mitte."""
    n = len(x); m = int(2 ** np.ceil(np.log2(n + SR // 4))); f = np.fft.rfftfreq(m, 1 / SR); pos = np.interp(np.log2(np.maximum(f, 5)), np.log2(PART * f0), [0, -0.8, 0.9, -1, 0.8, -0.9, 1, -0.7]) * amt
    X = np.fft.rfft(x.mean(1), m); return np.fft.irfft(X[:, None] * np.stack([1 - pos, 1 + pos], 1), m, axis=0)[:n]
def longer(x, f0, k, most=16):
    """Nachklang um den Faktor k verlängern: gleicht die Dämpfung durch das Wasser im Glas aus."""
    T = decay(x, f0); t = np.arange(len(x)) / SR; return x * db(np.minimum(most, 60 * t * (1 / T - 1 / (T * k))))[:, None]

# ---------- Instrumente ----------
def glas(p, v, r):
    x, k = take(p, v, r); n = min(len(x) / SR, float(np.interp(p, [52, 70, 90, 100], [4.2, 2.6, 1.7, 1.2]))); x = longer(x, hz(p), 1.6)[:int(n * SR)]
    x = eq(spread(x, hz(p)), (20, -50), (hz(p) * 0.55, -14), (hz(p) * 0.9, 0), (4000, (-3, 0, 0)[v]), (9000, (-7, -1.5, 0)[v]), (17000, (-12, -3, -1)[v]))
    return emit('glas', f'{p}-{v}{"abc"[r]}', fade(x, 0.0004, n * 0.55), dict(p=p, v=v, r=r), LEV, (0, 0.6), 144)
def ring(p, v, sec, seed=0, T0=8.5):
    """Leeres Kristallglas: echter Anschlag, dazu die gemessenen Teiltöne des Glases mit langem Ausklang.
    Jede Schwingung gibt es an einem runden Glas doppelt und leicht verstimmt, daher das langsame Schweben."""
    x, k = take(p, v); f0 = hz(p); N = 1 << 18; s = x[:int(0.35 * SR)].mean(1); F = np.abs(np.fft.rfft(s * np.exp(-np.arange(len(s)) / (0.12 * SR)), N)); fr = SR / N; rng = np.random.default_rng(p * 31 + v + seed); n = int(sec * SR); t = np.arange(n) / SR; y = np.zeros((n, 2)); top = F[int(f0 * 0.95 / fr):int(f0 * 1.05 / fr)].max(); peaks = []
    w = int(f0 * 0.12 / fr); i = int(f0 * 0.9 / fr); end = int(min(15000, f0 * 16) / fr)
    while i < end and len(peaks) < 14:
        if F[i] == F[max(0, i - w):i + w + 1].max() and F[i] > top * db(-38): peaks.append((i * fr, F[i] / top))
        i += 1
    for j, (f, a) in enumerate(peaks):
        if j == 0: f, a = f0, 1.0
        T = min(T0 * 1.2, T0 * (520 / f) ** 0.62) * rng.uniform(0.9, 1.1); split = f * rng.uniform(0.0003, 0.0009) if j else min(0.45, f * 0.0004); th = rng.uniform(0.5, 1.05); a = min(a, 0.75) if j else a
        for m, g in ((-0.5, np.cos(th)), (0.5, np.sin(th) * 0.7)):
            ph = rng.uniform(0, 0.6); s = a * g * np.sin(2 * np.pi * (f + split * m) * t + ph) * db(-60 * t / T); side = rng.uniform(-0.6, 0.6) if j else rng.uniform(-0.12, 0.12); y[:, 0] += s * (1 - side); y[:, 1] += s * (1 + side)
    y *= np.minimum(1, t / 0.0012)[:, None] ** 0.7; hit = eq(fit(spread(x, f0), sec), (20, -60), (f0 * 1.6, -18), (f0 * 3, 0), (16000, 0)) * np.exp(-t / 0.05)[:, None]
    y *= db(-20 - loud(y, 0, 0.5)); return y + hit * db((-9, -5, -2)[v])
def kristall(p, v):
    n = float(np.interp(p, [48, 72, 100], [7, 6, 3.2])); x = eq(ring(p, v, n), (20, -50), (hz(p) * 0.55, -14), (hz(p) * 0.9, 0), (5000, (-4, -1, 0)[v]), (12000, (-9, -3, -1)[v]))
    return emit('kristall', f'{p}-{v}', fade(x, 0.0004, n * 0.5), dict(p=p, v=v), LEV, (0, 0.6), 144)

@functools.lru_cache(maxsize=None)
def rubbed(k, which=0):
    """Geriebenes Weinglas: nur der Ton und seine Obertöne, vom Reiben bleibt ein Hauch. Lautstärke beruhigt, das Schweben bleibt."""
    fs = sorted(RUB[k]); x = load(fs[which % len(fs)]); f0 = ground(x, hz(k), 2, 6, 0.09); W = 8192; H = W // 4; w = np.hanning(W)[:, None]; y = np.zeros((len(x) + W, 2)); fq = np.fft.rfftfreq(W, 1 / SR); h = np.maximum(1, np.round(fq / f0)); off = np.abs(fq - h * f0) / np.maximum(14, 0.012 * h * f0); mask = db(-26) + (1 - db(-26)) * np.exp(-np.maximum(0, off - 1) ** 1.2); mask *= np.where(fq < f0 * 0.6, 0.02, 1)
    for i in range(0, len(x) - W, H): y[i:i + W] += np.fft.irfft(np.fft.rfft(x[i:i + W] * w, axis=0) * mask[:, None], axis=0) * w / 1.5
    y = y[:len(x)]; B = 240; c = (y[:len(y) // B * B] ** 2).mean(1).reshape(-1, B).mean(1); c = np.convolve(c, np.hanning(SR // 2 // B) / (SR // 4 // B), 'same'); e = np.sqrt(np.maximum(1e-14, np.interp(np.arange(len(y)), np.arange(len(c)) * B + B / 2, c))); goal = np.percentile(e[SR:-SR], 60); g = np.clip((goal / e) ** 0.8, db(-12), db(16)); y = y * g[:, None]; return y[int(0.8 * SR):-int(0.8 * SR)], f0
def harmonika(p):
    k = min(RUB, key=lambda q: (abs(q - p), q)); y, f0 = rubbed(k, p % 2); x = resample(y, hz(p) / f0); a = min(1.6, len(x) / SR * 0.12); b = min(len(x) / SR - 0.05, a + 9)
    x = x + np.roll(x[:, ::-1], int(0.37 * SR), 0) * 0.35; x = eq(x, (20, -60), (hz(p) * 0.6, -20), (hz(p) * 0.9, 0), (3500, -1), (8000, -5), (16000, -14)); x, s, e = loop(x, a, b, min(1.4, a * 0.9)); return emit('harmonika', f'{p}', fade(x, 0.05), dict(p=p, v=0, a=round(s, 4), b=round(e, 4)), LEV, (s, e), 144)
def schale(p, v):
    x, k = take(p, v * 2); n = float(np.interp(p, [36, 50, 64], [8, 7, 5])); x = x[:int(n * SR)]; n = len(x) / SR; x = eq(spread(x, hz(p), 0.7), (20, -30), (hz(p) * 0.8, 0), (1500, 0), (5000, 1.5), (9000, 0)); return emit('schale', f'{p}-{v}', fade(x, 0.002, n * 0.5), dict(p=p, v=v), LEV, (0, 1.2), 144)
def bass(p, v):
    x, k = take(p, 1 if v else 0); n = 2.6; x = fit(x, n); t = np.arange(len(x)) / SR; f = hz(p); x = nrm(eq(x, (20, -40), (f * 0.7, -6), (f, 0), (900, 0), (3500, -2 if v else -8), (9000, -10))); e = np.exp(-t / (0.75 if v else 0.6)) * np.minimum(1, t / 0.002)
    s = np.sin(2 * np.pi * f * t) + 0.4 * np.sin(4 * np.pi * f * t) * np.exp(-t / 0.5) + 0.2 * np.sin(6 * np.pi * f * t) * np.exp(-t / 0.3); y = np.tanh((0.6 * np.stack([s, s], 1) + 0.9 * x) * (1.5 if v else 1.1)) * e[:, None]
    m = y.mean(1, keepdims=True); y = eq(np.repeat(m, 2, 1), (20, 0), (160, 0), (320, -40)) + eq(spread(y, f, 0.6), (20, -40), (160, -40), (320, 0)); return emit('glasbass', f'{p}-{v}', fade(eq(y, (20, -20), (32, 0)), 0.001, 1.0), dict(p=p, v=v), LEV, (0, 0.6), 144)
def klar(p):
    parts = []
    for q, g in ((p, 0), (p + 12, -9), (p + 19, -16), (p - 12, -13)):
        if q < p and p > 74: continue
        if 40 <= q <= 100: x, k = take(q, 1); x = longer(x[int(0.05 * SR):], hz(q), 6, 40)[:int(1.2 * 2 ** max(0, (72 - q) / 12) * SR)]; parts.append((x, g))
        if 50 <= q <= 98: k = min(RUB, key=lambda z: (abs(z - q), z)); y, f0 = rubbed(k, 0); parts.append((resample(y[:6 * SR], hz(q) / f0), g - 3))
    x = freeze(parts, 9.0, 0.5, p * 5 + 3); x = eq(np.concatenate([x[-SR // 2:], x, x[:SR // 2]]), (20, -50), (90, -8), (180, 0), (1200, 0), (4000, -3), (9000, -7), (16000, -14))[SR // 2:-SR // 2]
    return emit('cloud-klar', f'{p}', np.concatenate([x, x[:SR // 50]]), dict(p=p, v=0, a=0, b=round(len(x) / SR, 4)), LEV, (0, 8), 128)

def shower(n, count, pitches, shape, seed, lo=0.05, hi=0.35, wrap=False, far=True):
    """Viele kleine Glasschläge, verteilt über die Zeit. shape(u): Zeitpunkt 0..1 aus gleichverteiltem u, Lautstärke 0..1."""
    r = np.random.default_rng(seed); N = int(n * SR); y = np.zeros((N, 2)); pal = {}
    for i in range(count):
        q = int(r.choice(pitches)); v = int(r.integers(0, 3)); key = (q, v)
        if key not in pal: x, _ = take(q, v); pal[key] = nrm(x[:int(0.9 * SR)])[:, 0]
        at, g = shape(r.uniform()); x = pal[key]; L = min(len(x), int(r.uniform(lo, hi) * SR)); s = x[:L] * np.exp(-np.arange(L) / (L * 0.3)) * g * db(-r.exponential(7)); s[-240:] *= np.linspace(1, 0, 240); w = r.uniform(-0.9, 0.9); idx = int(at * (N - 1)) + np.arange(L)
        if wrap: idx %= N
        else: s = s[idx < N]; idx = idx[idx < N]
        np.add.at(y, idx, s[:, None] * np.array([np.cos((w + 1) * np.pi / 4), np.sin((w + 1) * np.pi / 4)]))
    return y
def regen(p):
    """Glasregen: ein Glitzern ohne Naht aus Grundton, Quinte und None, passt deshalb zu Dur und Moll."""
    pit = [p + d for d in (0, 7, 12, 14, 19, 24, 26, 31) if p + d <= 104]; y = shower(12, 210, pit, lambda u: (u, 1), p, 0.25, 0.9, True); y = np.concatenate([y[-2 * SR:], y, y[:2 * SR]]); y = verb(y, 0.9, -19, len(y) / SR, p, 7000)[2 * SR:-2 * SR]
    y = eq(np.concatenate([y[-SR // 2:], y, y[:SR // 2]]), (20, -50), (250, -8), (600, 0), (5000, -2), (12000, -6))[SR // 2:-SR // 2]; return emit('glasregen', f'{p}', np.concatenate([y, y[:SR // 50]]), dict(p=p, v=0, a=0, b=round(len(y) / SR, 4)), LEV, (0, 11), 128)
def sog(p):
    x = ring(p, 2, 4.0, 9, 5.5) + 0.35 * ring(p + 12, 2, 4.0, 10, 5) + 0.2 * ring(p + 7, 1, 4.0, 11, 5); x = eq(x[int(0.004 * SR):], (20, -40), (120, -8), (300, 0), (9000, -3))[::-1]; return emit('glassog', f'{p}', fade(x, 2.2, 0.008), dict(p=p, v=0), LEV + 3, (len(x) / SR - 1, len(x) / SR), 144)

# ---------- Schlagzeug, ganz aus Glas ----------
def kit():
    out = []; add = lambda pad, v, r, x: out.append(('glas', pad, v, r, nrm(x), 0)); one = lambda q, v, n: fit(spread(take(q, v)[0], hz(q), 0.7), n); hiss = ((20, -70), (1200, -36), (3000, -8), (5000, 0), (9000, 0), (13000, -5), (18000, -12))
    for r in (0, 1):
        body = eq(fit(take(33 + r, 2)[0], 0.8), (20, -20), (50, 0), (300, -3), (1500, 0), (6000, 2)); add(36, 1, r, fade(kick(150 + r, 46, 0.022, 0.13, 0.05, 0.0, 0.1, 0.8) + tight(nrm(body), 0.11, 0.01, 0.6) * 0.5, 0, 0.35)); add(36, 0, r, fade(kick(120 + r, 46, 0.022, 0.1, 0.04, 0.0, 0.05, 0.8) + tight(nrm(eq(body, (900, 0), (4000, -10))), 0.09, 0.01, 0.3) * 0.4, 0, 0.35))
        tap = lambda s, q: tight(one(q, 2, 0.4), 0.028, 0.003, 0.5)
        clus = sum(tight(one(q, 2, 0.5), 0.06, 0.01, 0.5) * g for q, g in ((67 + r, 0.9), (74, 0.8), (81 + r, 0.7), (90, 0.5), (63, 0.7))); dust = shower(0.5, 90, range(80, 98), lambda u: (0.32 * u ** 2.2, 1 - 0.6 * u), 5 + r, 0.02, 0.07); add(38, 1, r, verb(eq(nrm(clus) + nrm(dust) * 0.7, (20, -50), (200, -8), (400, 1), (3000, 1), (6000, -1), (12000, -6)), 0.2, -22, 0.8)); add(38, 0, r, verb(tight(nrm(clus), 0.035), 0.2, -22, 0.6))
        tick = lambda q, n, d: tight(eq(one(q, 2, n), *hiss), d, 0.002, 0.8); add(42, 1, r, tick(90 + r * 2, 0.12, 0.022) + 0.6 * tick(96 - r, 0.12, 0.014)); add(42, 0, r, tick(93 + r * 2, 0.09, 0.013))
        add(46, 1, r, fade(eq(shower(0.55, 130, range(84, 101), lambda u: (0.5 * u ** 1.7, 1 - 0.75 * u), 20 + r, 0.03, 0.14), *hiss) , 0, 0.15) + nrm(fit(tick(90 + r * 2, 0.12, 0.022), 0.55)) * 0.6)
        for v in (1, 0): add(70, v, r, eq(shower(0.26, 120 if v else 70, range(86, 103), lambda u: (0.5 + 0.42 * np.sign(u - 0.5) * abs(2 * u - 1) ** 1.6 * 0.9, float(np.exp(-((u - 0.5) / 0.28) ** 2))), 40 + r + v * 7, 0.01, 0.035), (20, -70), (1800, -30), (4500, 0), (9000, 0), (14000, -6)))
        add(37, 1, r, tight(eq(one(86 + r * 3, 2, 0.16), (20, -60), (700, -14), (1500, 0), (9000, 2)), 0.014, 0.002, 0.7)); add(56, 1, r, verb(tight(one(79 + r * 5, 1, 0.5), 0.11, 0.01, 0.2), 0.25, -24, 0.8)); add(45, 1, r, verb(fade(tight(eq(one(50 + r * 3, 1, 1.0), (50, -30), (110, 0), (500, 0), (2500, -9), (9000, -18)), 0.2, 0.02, 0.1), 0, 0.5), 0.3, -25, 1.2)); add(45, 0, r, fade(tight(eq(one(50 + r * 3, 0, 0.8), (50, -30), (110, 0), (500, 0), (2500, -12), (9000, -24)), 0.16, 0.02), 0, 0.4))
    for r in (0, 1, 2):  # Clap: mehrere Gläser kurz nacheinander, gleich wieder abgegriffen
        y = np.zeros((int(0.5 * SR), 2))
        for d, q, g in ((0, 76, .7), (.009, 83, .8), (.019 + r * .001, 79, .85), (.03 + r * .0015, 86, 1), (.031, 71 + r, .8)): x = tight(one(q, 2, 0.4), 0.05 if d > .028 else 0.008, 0.002); i = int(d * SR); y[i:i + len(x)] += x[:len(y) - i] * g
        add(39, 1, r, verb(eq(y, (20, -60), (400, -14), (900, 1), (2500, 0), (6000, -3), (12000, -9)), 0.28, -19, 0.9))
    add(51, 1, 0, fade(eq(ring(93, 2, 1.8, 3, 2.5), (20, -50), (900, -10), (2500, 0)), 0, 0.9)); add(49, 1, 0, fade(verb(shower(3.6, 420, range(76, 102), lambda u: (u ** 2.4, (1 - u) ** 1.3 + 0.05), 77, 0.05, 0.5), 1.1, -18, 4.2, 9, 8000), 0, 2))
    low = fit(kick(105, 33, 0.14, 0.8, 0.06, 0, 0.3, 4.2), 4.6) * 0.85 + nrm(fit(spread(take(38, 2)[0], hz(38), 0.8), 4.6)) * 0.6 + shower(4.6, 160, range(84, 106), lambda u: (0.6 * u ** 2, 1 - u), 88, 0.05, 0.5) * 0.35; add(60, 1, 0, fade(verb(low, 1.7, -19, 4.6, 4, 5000), 0, 2.4)); return out

JOBS = {
    'glas': [(glas, (p, v, r)) for p in (52, 55, 58, 61, 64, 67, *range(70, 91, 2), 93, 96) for v in (0, 1, 2) for r in ((0, 1) if 69 < p < 91 else (0,))],
    'kristall': [(kristall, (p, v)) for p in range(50, 100, 3) for v in (0, 1, 2)], 'harmonika': [(harmonika, (p,)) for p in range(51, 95, 3)], 'schale': [(schale, (p, v)) for p in range(36, 65, 3) for v in (0, 1)],
    'glasbass': [(bass, (p, v)) for p in range(28, 53, 3) for v in (0, 1)], 'cloud-klar': [(klar, (p,)) for p in range(44, 93, 4)], 'glasregen': [(regen, (p,)) for p in range(48, 73, 3)], 'glassog': [(sog, (p,)) for p in range(48, 85, 4)],
}
def run(j): f, a = j; return f(*a)
def keep(index, idx): json.dump(index, open(idx, 'w'), separators=(',', ':'), sort_keys=True)
if __name__ == '__main__':
    only = sys.argv[4:]; idx = os.path.join(OUT, 'index.json'); index = json.load(open(idx))
    with Pool(4) as pool:
        for name, jobs in JOBS.items():
            if only and name not in only: continue
            index['inst'][name] = sorted(pool.map(run, jobs, 1), key=lambda z: (z['p'], z['v'], z.get('r', 0))); keep(index, idx); print(name, len(jobs), flush=True)
        if not only or 'kit' in only:
            index['inst'].pop('kit-glas', None)
            for k, z in pool.map(kit_one, kit(), 1): index['inst'].setdefault(k, []).append(z)
            print('kit', flush=True)
    keep(index, idx); print('fertig')
