#!/usr/bin/env python3
"""
madmom's reading of every fetched track (#355): a second opinion on the beat
grid, taken while the audio is here. CPU only. Nothing reads it yet.

    madmom_run.py manifest.jsonl --data /data --shard 0/14

<data>/raw/madmom/<id>.npz holds `activations` (float16, one row per 10 ms of
beat and downbeat probability), `beats` (seconds) and `positions` (place in the
bar, 1 is the downbeat), from the processors the app's analyser uses.
"""

import argparse
import json
import subprocess
import time
from pathlib import Path

import numpy as np

from run import save_arrays
from sections import fetching

RATE = 44100


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("manifest")
    parser.add_argument("--data", required=True)
    parser.add_argument("--shard", default="0/1")
    args = parser.parse_args()

    from madmom.audio.signal import Signal
    from madmom.features.downbeats import DBNDownBeatTrackingProcessor, RNNDownBeatProcessor

    data = Path(args.data)
    out = data / "raw" / "madmom"
    out.mkdir(parents=True, exist_ok=True)
    index, count = map(int, args.shard.split("/"))
    with open(args.manifest, encoding="utf-8") as handle:
        items = [json.loads(line)["itemId"] for line in handle][index::count]
    network, tracker = RNNDownBeatProcessor(), DBNDownBeatTrackingProcessor(beats_per_bar=[4], fps=100)

    while True:
        waiting, worked = False, False
        for item in items:
            result, error = out / f"{item}.npz", out / f"{item}.err"
            if result.exists() or error.exists() or (data / "fetch-errors" / item).exists():
                continue
            if not (data / "audio" / item).exists():
                waiting = True
                continue
            try:
                raw = subprocess.run(
                    ["ffmpeg", "-v", "quiet", "-i", str(data / "audio" / item), "-map", "0:a:0",
                     "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
                    capture_output=True,
                ).stdout
                samples = np.frombuffer(raw, dtype=np.float32).copy()
                activations = network(Signal(samples, sample_rate=RATE, num_channels=1))
                beats = np.asarray(tracker(activations)).reshape(-1, 2)
                save_arrays(result, {
                    "activations": activations.astype(np.float16),
                    "beats": beats[:, 0].astype(np.float32),
                    "positions": beats[:, 1].astype(np.int8),
                })
            except MemoryError:
                raise
            except Exception as exc:  # one bad file must not end a long run
                error.write_text(f"{type(exc).__name__}: {exc}")
            worked = True
        if not worked:
            if not waiting or not fetching():
                return
            time.sleep(60)


if __name__ == "__main__":
    main()
