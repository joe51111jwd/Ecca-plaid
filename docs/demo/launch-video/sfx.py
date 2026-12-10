"""Synthesizes the film's sound effects from the cue list render.mjs writes (no samples, nothing downloaded).

Usage: python3 sfx.py cues.json out.wav
"""
import json
import sys
import wave

import numpy as np

SR = 48000
rng = np.random.default_rng(7)


def env(n, attack, decay):
    t = np.arange(n) / SR
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    return a * np.exp(-t / decay)


def lowpass(x, cutoff):
    # one-pole, run twice
    a = np.exp(-2 * np.pi * cutoff / SR)
    for _ in range(2):
        y = np.empty_like(x)
        acc = 0.0
        for i, v in enumerate(x):
            acc = (1 - a) * v + a * acc
            y[i] = acc
        x = y
    return x


def click():
    n = int(0.06 * SR)
    t = np.arange(n) / SR
    body = np.sin(2 * np.pi * 1850 * t) * env(n, 0.0005, 0.008)
    thump = np.sin(2 * np.pi * 180 * t) * env(n, 0.001, 0.02)
    noise = rng.standard_normal(n) * env(n, 0.0002, 0.003)
    return 0.32 * body + 0.4 * thump + 0.12 * noise


def key():
    n = int(0.035 * SR)
    t = np.arange(n) / SR
    f = rng.uniform(2600, 3400)
    return 0.09 * (np.sin(2 * np.pi * f * t) * env(n, 0.0003, 0.004) + 0.5 * rng.standard_normal(n) * env(n, 0.0002, 0.002))


def tick():
    n = int(0.12 * SR)
    t = np.arange(n) / SR
    return 0.16 * np.sin(2 * np.pi * 1320 * t) * env(n, 0.001, 0.03)


def chime(notes=(1046.5, 1568.0), gap=0.07, decay=0.55, amp=0.16):
    n = int((gap * len(notes) + decay * 4) * SR)
    out = np.zeros(n)
    for i, f in enumerate(notes):
        s = int(i * gap * SR)
        m = n - s
        t = np.arange(m) / SR
        tone = np.sin(2 * np.pi * f * t) + 0.25 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-t / 0.15)
        out[s:] += tone * env(m, 0.003, decay)
    return amp * out


def whoosh(length=0.42, amp=0.10, f0=500, f1=2400):
    n = int(length * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    # sweep a band by mixing two low-passed copies
    lo = lowpass(noise, f0)
    hi = lowpass(noise, f1)
    mix = lo + (hi - lo) * (t / length)
    shape = np.sin(np.pi * np.clip(t / length, 0, 1)) ** 2
    return amp * mix * shape * 2.2


def swell():
    n = int(1.4 * SR)
    t = np.arange(n) / SR
    pad = sum(np.sin(2 * np.pi * f * t) for f in (261.6, 329.6, 392.0, 523.3)) / 4
    shape = np.clip(t / 0.25, 0, 1) * np.exp(-np.maximum(t - 0.25, 0) / 0.5)
    return _pad_plus(pad * shape * 0.07)


def _pad_plus(p):
    w = whoosh(0.5, 0.06, 300, 1600)
    p[: len(w)] += w
    return p


def sheet():
    return whoosh(0.35, 0.08, 350, 1400)


def pop():
    # a short, soft blip for each word that lands
    n = int(0.05 * SR)
    t = np.arange(n) / SR
    f = 880 * np.exp(-t / 0.03) + 520
    return 0.07 * np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, 0.0008, 0.012)


def glitch():
    # a crunchy digital burst: square-ish noise in steps, for the pixel and scramble moments
    n = int(0.16 * SR)
    steps = rng.choice([-1.0, 1.0], size=n // 240 + 1)
    x = np.repeat(steps, 240)[:n] * np.repeat(rng.uniform(0.3, 1, size=n // 240 + 1), 240)[:n]
    x = lowpass(x, 5200)
    t = np.arange(n) / SR
    gate = (np.floor(t / 0.02) % 2 == 0) * 0.6 + 0.4
    return 0.07 * x * gate * env(n, 0.002, 0.07)


SOUNDS = {
    'click': click, 'key': key, 'tick': tick, 'chime': chime,
    'chime2': lambda: chime((784.0, 1046.5, 1568.0), 0.08, 0.7, 0.18),
    'whoosh': whoosh, 'swell': swell, 'sheet': sheet, 'pop': pop, 'glitch': glitch,
}


def main():
    spec = json.load(open(sys.argv[1]))
    n = int((spec['dur'] + 1) * SR)
    mix = np.zeros(n)
    cache = {}
    for cue in spec['cues']:
        k = cue['k']
        s = SOUNDS[k]() if k == 'key' else cache.setdefault(k, SOUNDS[k]())
        i = int(cue['t'] * SR)
        if i < 0:  # a negative beat offset can put a cue just before 0:00: keep the part after it
            s, i = s[-i:], 0
        j = min(n, i + len(s))
        if j > i:
            mix[i:j] += s[: j - i]
    # tiny room: two short echoes, then a soft limiter
    for d, g in ((0.031, 0.18), (0.057, 0.10)):
        k = int(d * SR)
        mix[k:] += g * mix[:-k].copy()
    mix = np.tanh(mix * 1.4) / np.tanh(1.4)
    pcm = (np.clip(mix, -1, 1) * 32767 * 0.9).astype(np.int16)
    stereo = np.repeat(pcm[:, None], 2, axis=1)
    with wave.open(sys.argv[2], 'wb') as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(stereo.tobytes())


if __name__ == '__main__':
    main()
