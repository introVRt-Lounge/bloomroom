#!/usr/bin/env python3
"""Invented music and films for the screenshot recording stack.

Usage: music.py <media-dir>

Everything is synthesised, so the pictures and the clip carry no one's work.
The house tracks have a real beat, intro, breakdown and outro: the beat grids
and the "Hear this join" waveforms need something to line up.
"""
import os
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw

SR = 44100
rng = np.random.default_rng(440)

# artist, album, cover colour, [(title, bpm, key root Hz, minor)]
HOUSE = [
    ("Neon Allotment", "Greenhouse Signals", "#14505c", [
        ("Seedling", 122, 130.81, False), ("Trellis", 124, 130.81, False), ("Night Bloom", 125, 110.00, True)]),
    ("Copper Tide", "Harbour Lights", "#1e3a5a", [
        ("Low Water", 124, 87.31, True), ("Beacon", 126, 130.81, False), ("Undertow", 127, 110.00, True)]),
]
OTHER = [
    ("Electronic", "Paper Circuit", "Soft Static", "#2b2d6e"), ("Electronic", "Lumen Yard", "Night Shift", "#5a1e3a"),
    ("Folk", "The Marram Sisters", "Salt Road", "#5c4a1e"), ("Hip hop", "Quiet Arithmetic", "Corner Sums", "#5a1e3a"),
    ("Jazz", "Blue Kettle Trio", "Late Pour", "#1e3a5a"), ("Jazz", "Vera Lindqvist Quartet", "Slow Tram", "#3a1e5a"),
    ("Pop", "Satellite Picnic", "Bright Side Up", "#6e2b2b"), ("Rock", "Rust Orchard", "Low Fences", "#4a2b14"),
]
FILMS = [("The Glass Orchard", 2032, "#4a2a5a"), ("Paper Lantern Harbour", 2031, "#1e4d3a"),
         ("Seven Quiet Comets", 2033, "#1e3a5a")]


def env(n, decay):
    return np.exp(-np.arange(n) / (SR * decay))


def kick():
    n = int(SR * 0.28)
    t = np.arange(n) / SR
    return np.sin(2 * np.pi * (48 * t + 100 * 0.03 * (1 - np.exp(-t / 0.03)))) * env(n, 0.09)


def noise(seconds, decay):
    n = int(SR * seconds)
    return np.diff(rng.standard_normal(n + 1)) * env(n, decay)


def tone(freq, seconds, harmonics=4):
    t = np.arange(int(SR * seconds)) / SR
    wave = sum(np.sin(2 * np.pi * freq * k * t) / k for k in range(1, harmonics + 1))
    ramp = np.minimum(1, np.minimum(t / 0.01, (seconds - t) / 0.03))
    return wave * ramp


def add(out, at, sound, gain):
    i = int(at * SR)
    part = sound[: max(0, len(out) - i)]
    out[i : i + len(part)] += part * gain


def house(bpm, root, minor, seconds=200):
    beat = 60 / bpm
    out = np.zeros(int(SR * seconds))
    chord = [root * 2, root * 2 * 2 ** ((3 if minor else 4) / 12), root * 3]
    beats = int(seconds / beat)
    bar_count = beats // 4
    k = kick()
    for b in range(beats):
        bar, at = b // 4, b * beat
        intro, outro = bar < 16, bar >= bar_count - 16
        breakdown = bar_count // 2 - 4 <= bar < bar_count // 2 + 4
        if not breakdown:
            add(out, at, k, 0.9)
        add(out, at + beat / 2, noise(0.06, 0.015), 0.16)
        if b % 2 and not breakdown:
            add(out, at, noise(0.18, 0.05), 0.22)
        if not intro and not outro:
            step = [1, 1, 1.5, 2 ** (-2 / 12)][(b // 2) % 4]
            add(out, at + beat / 2, tone(root * step / 2, beat * 0.45), 0.28)
        if b % 16 == 0 and not intro:
            swell = 0.14 if breakdown else 0.07
            for f in chord:
                add(out, at, tone(f * (1 if (b // 16) % 2 == 0 else 2 ** (-2 / 12)), beat * 8, 3), swell)
    return np.clip(out * 0.7, -1, 1)


def cover(path, colour, title, size=(600, 600)):
    w, h = size
    im = Image.new("RGB", size, colour)
    g = ImageDraw.Draw(im)
    for i in range(6):
        r = 40 + i * 55
        g.ellipse([w / 2 - r, h / 2 - r, w / 2 + r, h / 2 + r], outline="#e9c46a", width=10)
    g.rectangle([0, h - 90, w, h], fill="#e9c46a")
    g.text((24, h - 55), title, fill=colour, font_size=34)
    im.save(path, quality=92)


def flac(path, samples, **tags):
    meta = [a for k, v in tags.items() for a in ("-metadata", f"{k}={v}")]
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1", "-i", "-",
                    "-ac", "2", *meta, path], input=samples.astype(np.float32).tobytes(), check=True)


def album(root, genre, artist, name, colour, tracks):
    d = f"{root}/music/{artist}/{name}"
    os.makedirs(d, exist_ok=True)
    cover(f"{d}/cover.jpg", colour, name)
    for i, (title, samples) in enumerate(tracks, 1):
        flac(f"{d}/{i:02d} {title}.flac", samples, title=title, artist=artist, album_artist=artist,
             album=name, track=i, genre=genre, date=2031)


def main(root):
    for artist, name, colour, tracks in HOUSE:
        album(root, "House", artist, name, colour, [(t, house(bpm, f, m)) for t, bpm, f, m in tracks])
    quiet = 0.2 * tone(220, 30, 1)
    for genre, artist, name, colour in OTHER:
        album(root, genre, artist, name, colour, [(t, quiet) for t in ("Opening", "Middle Distance", "Homeward")])
    for title, year, colour in FILMS:
        d = f"{root}/movies/{title} ({year})"
        os.makedirs(d, exist_ok=True)
        cover(f"{d}/poster.jpg", colour, title, (600, 900))
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c=0x{colour[1:]}:s=640x360:d=30",
                        "-f", "lavfi", "-i", "sine=f=220:d=30", "-shortest", f"{d}/{title} ({year}).mp4"], check=True)


if __name__ == "__main__":
    main(sys.argv[1])
