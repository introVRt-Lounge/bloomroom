#!/usr/bin/env python3
"""
LAN analyser for DJ joins. Bind on a host with madmom installed, not the public proxy.

Beats and downbeats come from madmom's DBNDownBeatTrackingProcessor (RNN + DBN),
key from madmom's CNNKeyRecognitionProcessor, per-beat loudness from librosa. The bake needs a beat grid accurate to a
few milliseconds; an in-house autocorrelation search read two tracks 2.1 BPM
apart as identical, which flams the whole transition.

madmom reports beats on a 10 ms grid because its DBN runs at 100 fps, so the raw
intervals alternate around the true period. Callers fit a line to the beat times
to recover it; this service returns the raw grid and leaves that to them.

    pip install --no-build-isolation git+https://github.com/CPJKU/madmom.git
    pip install librosa soundfile

Env:
    DJ_ANALYZE_HOST     bind address            (default 0.0.0.0)
    DJ_ANALYZE_PORT     bind port               (default 8768)
    DJ_ANALYZE_TOKEN    shared bearer token
    DJ_ANALYZE_CACHE    cache directory         (default /tmp/dj-analyze-cache)
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import tempfile
import warnings
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

warnings.filterwarnings("ignore")

import numpy as np
import librosa


def env(name: str, fallback: str = "") -> str:
    return (os.environ.get(name) or fallback).strip()


HOST = env("DJ_ANALYZE_HOST", "0.0.0.0")
# 8766 belongs to the lumibake visual baker; keeping them apart means both can
# run on one host.
PORT = int(env("DJ_ANALYZE_PORT", "8768") or "8768")
TOKEN = env("DJ_ANALYZE_TOKEN")
CACHE = Path(env("DJ_ANALYZE_CACHE", "/tmp/dj-analyze-cache"))
BEATS_PER_BAR = 4

# "madmom" (CPU) or "beat-this" (GPU). Each reports its own name, which is what
# the grid is labelled with (#265).
TRACKER = env("DJ_ANALYZE_TRACKER", "madmom")
ANALYZER = {"madmom": "madmom-dbn-downbeat+madmom-cnnkey", "beat-this": "beat-this-dbn+madmom-cnnkey"}[TRACKER]

# Seconds of a file's audio that may fail to decode before beat times are wrong.
MAX_LOST_SEC = 5

# The key model names flats; stored keys use sharps.
SHARPS = {"Db": "C#", "Eb": "D#", "Gb": "F#", "Ab": "G#", "Bb": "A#"}

_processors = None
_key_processor = None

# What the models said about the last track, before anything was decided from it.
# The library run keeps these, so a later question needs no second pass (#263).
RAW: dict[str, np.ndarray] = {}


def processors():
    global _processors
    if _processors is None:
        if TRACKER == "madmom":
            from madmom.features.downbeats import RNNDownBeatProcessor, DBNDownBeatTrackingProcessor

            _processors = (RNNDownBeatProcessor(), DBNDownBeatTrackingProcessor(beats_per_bar=[BEATS_PER_BAR], fps=100))
        else:
            import torch
            from beat_this.inference import Audio2Beats

            # dbn=True: the default peak picker has no tempo model and drops
            # beats through quiet passages, so no deck could hold its grid.
            _processors = Audio2Beats(device="cuda" if torch.cuda.is_available() else "cpu", dbn=True)
            decide = _processors.frames2beats

            def keep(beat, downbeat):
                RAW["beatLogits"] = beat.float().cpu().numpy().astype(np.float16)
                RAW["downbeatLogits"] = downbeat.float().cpu().numpy().astype(np.float16)
                return decide(beat, downbeat)

            _processors.frames2beats = keep
    return _processors


def track_beats(path: Path, y: np.ndarray, sr: int) -> tuple[np.ndarray, np.ndarray]:
    """Beat times and each beat's position in its bar, 1 being the downbeat."""
    if TRACKER == "madmom":
        rnn, dbn = processors()
        tracked = dbn(rnn(str(path)))
        if tracked.size == 0:
            raise ValueError("no beats found")
        return tracked[:, 0], tracked[:, 1].astype(int)
    beats, downbeats = processors()(y, sr)
    beats = np.asarray(beats, dtype=float)
    if beats.size == 0:
        raise ValueError("no beats found")
    down = set(np.round(np.asarray(downbeats, dtype=float), 4).tolist())
    positions, position = [], 1
    for t in np.round(beats, 4):
        if float(t) in down:
            position = 1
        positions.append(position)
        position = position % BEATS_PER_BAR + 1
    return beats, np.asarray(positions)


def estimate_key(path: Path) -> str:
    """madmom's CNN key classifier (Korzeniowski & Widmer 2018), e.g. "F# minor".

    Right on 68% of GiantSteps Key against 43% for the chroma template it
    replaced (#277).
    """
    global _key_processor
    from madmom.features.key import CNNKeyRecognitionProcessor, key_prediction_to_label

    if _key_processor is None:
        _key_processor = CNNKeyRecognitionProcessor()
    probabilities = _key_processor(str(path))
    RAW["keyProbabilities"] = np.asarray(probabilities, dtype=np.float16)
    tonic, mode = key_prediction_to_label(probabilities).split()
    return f"{SHARPS.get(tonic, tonic)} {mode}"


def decode(path: Path, sr: int) -> np.ndarray:
    """Mono audio through ffmpeg, which reads past damaged frames.

    librosa.load stops at the first MP3 data libmpg123 cannot resync over and
    returns what it had, so a six minute track came back as 20 seconds (#260).
    """
    raw = subprocess.run(
        ["ffmpeg", "-v", "quiet", "-i", str(path), "-map", "0:a:0",
         "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
        capture_output=True,
    ).stdout
    if not raw:
        raise ValueError("audio could not be decoded")
    return np.frombuffer(raw, dtype=np.float32)


class DamagedAudio(ValueError):
    """The file holds audio that cannot be decoded: its fault, not this host's."""


def packet_seconds(path: Path) -> float:
    """Length of the audio packets in the file, whether or not they decode.

    Unlike the duration in the header, which for a VBR MP3 without a Xing frame
    is a guess from the file size that can be several times too long.
    """
    out = subprocess.run(
        ["ffprobe", "-v", "quiet", "-select_streams", "a:0",
         "-show_entries", "packet=duration_time", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True,
    ).stdout
    total = 0.0
    for value in out.split():
        try:
            total += float(value.strip(","))
        except ValueError:  # "N/A"
            pass
    return total


def analyse(path: Path) -> dict:
    RAW.clear()
    sr = 22050
    y = decode(path, sr)
    held = packet_seconds(path)
    if held - len(y) / sr > MAX_LOST_SEC:
        raise DamagedAudio(f"only {len(y) / sr:.0f} s of {held:.0f} s of audio decodes")
    beats, bar_pos = track_beats(path, y, sr)

    rms = librosa.feature.rms(y=y, hop_length=512)[0]
    frames = np.clip(librosa.time_to_frames(beats, sr=sr, hop_length=512), 0, len(rms) - 1)
    per_beat = rms[frames]
    reference = float(np.quantile(per_beat, 0.75)) or 1.0

    return {
        "beats": [round(float(t), 4) for t in beats],
        "barPositions": [int(p) for p in bar_pos],
        "beatsPerBar": BEATS_PER_BAR,
        # Reported for reference only; a 10 ms grid makes the median too coarse
        # to tell two close tempos apart, so callers fit the beat times instead.
        "medianBpm": round(60.0 / float(np.median(np.diff(beats))), 3) if len(beats) > 1 else None,
        "key": estimate_key(path),
        "beatLoudness": [round(float(v / reference), 4) for v in per_beat],
        "durationSec": round(len(y) / sr, 3),
        "analyzer": ANALYZER,
    }


def cached_analyse(data: bytes, suffix: str) -> dict:
    CACHE.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(data).hexdigest()[:32]
    # Named for the analyser, so a result from an older one is not served again.
    cache_file = CACHE / f"{digest}-{ANALYZER}.json"
    if cache_file.exists():
        payload = json.loads(cache_file.read_text())
        payload["cached"] = True
        return payload
    with tempfile.NamedTemporaryFile(suffix=suffix or ".wav", delete=False) as handle:
        handle.write(data)
        temp_path = Path(handle.name)
    try:
        payload = analyse(temp_path)
    finally:
        temp_path.unlink(missing_ok=True)
    cache_file.write_text(json.dumps(payload))
    payload["cached"] = False
    return payload


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        print("%s - %s" % (self.address_string(), fmt % args), flush=True)

    def _unauthorized(self) -> bool:
        if not TOKEN:
            return False
        if self.headers.get("Authorization", "") == f"Bearer {TOKEN}":
            return False
        self.send_response(401)
        self.send_header("Content-Type", "text/plain")
        self.end_headers()
        self.wfile.write(b"unauthorized")
        return True

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        if self.path.rstrip("/") == "/healthz":
            self._json(200, {"ok": True, "analyzer": ANALYZER})
            return
        self.send_response(404)
        self.end_headers()

    def do_POST(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        if self.path.rstrip("/") != "/analyze":
            self.send_response(404)
            self.end_headers()
            return
        if self._unauthorized():
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            self._json(400, {"error": "empty body"})
            return
        raw = self.rfile.read(length)
        content_type = self.headers.get("Content-Type", "")
        audio = raw
        suffix = ".wav"
        if content_type.startswith("multipart/"):
            message = BytesParser(policy=default).parsebytes(
                b"Content-Type: " + content_type.encode() + b"\r\n\r\n" + raw
            )
            audio = b""
            for part in message.iter_parts():
                if part.get_param("name", header="content-disposition") == "audio":
                    audio = part.get_payload(decode=True) or b""
                    filename = part.get_filename() or ""
                    suffix = os.path.splitext(filename)[1] or ".wav"
                    break
            if not audio:
                self._json(400, {"error": "missing audio part"})
                return
        try:
            self._json(200, cached_analyse(audio, suffix))
        except DamagedAudio as exc:
            print(f"damaged audio: {exc}", flush=True)
            self._json(422, {"error": str(exc)})
        except Exception as exc:  # surface the reason; the caller degrades gracefully
            print(f"analyse failed: {exc}", flush=True)
            self._json(500, {"error": str(exc)})


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    processors()  # load the models before accepting traffic
    print(f"dj-analyze listening on {HOST}:{PORT} cache={CACHE}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
