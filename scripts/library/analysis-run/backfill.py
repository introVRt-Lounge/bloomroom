#!/usr/bin/env python3
"""
Raw model outputs for tracks analysed before the run kept them (#263), and beat
activations for tracks whose grid came from an earlier run.

    backfill.py sections manifest.jsonl --data /data    # rows for sections.py
    backfill.py beat manifest.jsonl --data /data        # beat-this activations, GPU
    backfill.py cnnkey manifest.jsonl --data /data --shard 0/8   # CPU

Each pass skips what is already there, so it can be stopped and started again.
SongFormer is backfilled by sections.py itself, over the `sections` rows, in a
data directory of its own that shares raw/ and embeddings/ with the run.
"""

import argparse
import json
import sys
import time
from pathlib import Path

RATE = 22050


def has_probabilities(data, item):
    """Whether the grid worker already saved this track's key probabilities."""
    import numpy as np

    path = data / "raw" / "beat-this" / f"{item}.npz"
    if not path.exists():
        return False
    with np.load(path) as kept:
        return "keyProbabilities" in kept.files


def more_audio_coming(data):
    # Imported here: sections.py needs numpy, which `sections` rows are listed without.
    from sections import fetching

    # The first-pass flag means a second fetch is still to be started.
    return (data / "fetch.grids-only").exists() or fetching()


def beat(rows, data):
    import numpy as np
    import torch
    from beat_this.inference import Audio2Frames

    import run

    analyser = run.load_analyser()
    model = Audio2Frames(device="cuda")
    while True:
        waiting, worked = 0, False
        for row in rows:
            item = row["itemId"]
            result = data / "raw" / "beat-this" / f"{item}.npz"
            error = data / "raw" / "beat-this" / f"{item}.err"
            if result.exists() or error.exists() or (data / "fetch-errors" / item).exists():
                continue
            if (data / "grids" / f"{item}.err").exists():
                continue
            # A grid still to be made saves its own.
            if row["needsGrid"] and not (data / "grids" / f"{item}.json").exists():
                continue
            if not (data / "audio" / item).exists():
                waiting += 1
                continue
            try:
                found, down = model(analyser.decode(data / "audio" / item, RATE), RATE)
                run.save_arrays(result, {
                    "beatLogits": found.float().cpu().numpy().astype(np.float16),
                    "downbeatLogits": down.float().cpu().numpy().astype(np.float16),
                })
            except Exception as exc:  # one bad file must not end a long run
                if "out of memory" in str(exc):
                    time.sleep(30)  # another job's spike: this track comes round again
                    continue
                result.parent.mkdir(parents=True, exist_ok=True)
                error.write_text(f"{type(exc).__name__}: {exc}")
                print(f"FAILED {item}: {exc}", flush=True)
            # A long track leaves gigabytes cached that SongFormer needs.
            torch.cuda.empty_cache()
            worked = True
        if not worked:
            if not waiting or not more_audio_coming(data):
                return
            time.sleep(60)


def cnnkey(rows, data):
    import os

    import numpy as np
    from madmom.features.key import CNNKeyRecognitionProcessor

    recognise = CNNKeyRecognitionProcessor()
    out = data / "raw" / "cnnkey"
    out.mkdir(parents=True, exist_ok=True)
    for row in rows:
        item = row["itemId"]
        record = data / "extras" / f"{item}.json"
        result = out / f"{item}.npy"
        if result.exists() or (out / f"{item}.err").exists() or not (data / "audio" / item).exists():
            continue
        # Tracks the key pass has not reached keep theirs as it gets to them.
        if not record.exists() or "madmomKey" not in json.loads(record.read_text()):
            continue
        if has_probabilities(data, item):
            continue
        try:
            np.save(out / f"{item}.part.npy", np.asarray(recognise(str(data / "audio" / item)), dtype=np.float16))
            os.replace(out / f"{item}.part.npy", result)
        except Exception as exc:  # one bad file must not end a long run
            (out / f"{item}.err").write_text(f"{type(exc).__name__}: {exc}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("what", choices=("sections", "beat", "cnnkey"))
    parser.add_argument("manifest")
    parser.add_argument("--data", required=True)
    parser.add_argument("--shard", default="0/1")
    args = parser.parse_args()

    data = Path(args.data)
    mine, of = map(int, args.shard.split("/"))
    with open(args.manifest, encoding="utf-8") as handle:
        lines = handle.readlines()[mine::of]
    rows = [json.loads(line) for line in lines]
    if args.what == "sections":
        for line, row in zip(lines, rows):
            item = row["itemId"]
            if (data / "sections" / "songformer" / f"{item}.jams").exists() and not (
                data / "raw" / "songformer" / f"{item}.npz"
            ).exists():
                sys.stdout.write(line)
    elif args.what == "beat":
        beat(rows, data)
    else:
        cnnkey(rows, data)


if __name__ == "__main__":
    main()
