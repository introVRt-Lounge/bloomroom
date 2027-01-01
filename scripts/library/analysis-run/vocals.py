#!/usr/bin/env python3
"""
Where the vocals are, for electronic-leaning tracks (#263), so joins can avoid
vocal over vocal. Demucs separates four stems; the level of each is kept.

    vocals.py manifest.jsonl --data /data

One NumPy float16 array per track, rows of (vocals, mix, drums, bass, other)
RMS, 10 per second.
"""

import argparse
import json
import os
import subprocess
import time
from pathlib import Path

import numpy as np

RATE = 44100
CLAIM_SEC = 1800  # a claim this old was left by a worker that died
HOP = RATE // 10


def levels(stereo):
    frames = stereo.shape[1] // HOP
    cut = stereo[:, : frames * HOP].reshape(stereo.shape[0], frames, HOP)
    return cut.pow(2).mean(dim=(0, 2)).sqrt()


def load_model():
    from demucs.pretrained import get_model

    # A share of the card, when another model is using the rest of it.
    share = os.environ.get("VOCALS_GPU_SHARE")
    if share:
        import torch

        torch.cuda.set_per_process_memory_fraction(float(share))
    model = get_model("htdemucs").cuda().eval()
    return model, [model.sources.index(name) for name in ("vocals", "drums", "bass", "other")]


def separate(audio, model, order):
    """The levels array for one audio file."""
    return levels_of(decode(audio), model, order)


def decode(audio):
    """The file as interleaved float32 stereo: CPU work, free to run ahead."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "quiet", "-i", str(audio), "-map", "0:a:0", "-ac", "2", "-ar", str(RATE), "-f", "f32le", "-"],
        capture_output=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def levels_of(samples, model, order):
    import torch
    from demucs.apply import apply_model

    mix = torch.from_numpy(samples).reshape(-1, 2).T
    mean, std = mix.mean(), mix.std() + 1e-8
    with torch.no_grad():
        stems = apply_model(model, ((mix - mean) / std)[None].cuda(), split=True, overlap=0.1)[0]
    vocals, *rest = [levels(stems[i].cpu() * std + mean) for i in order]
    return torch.stack([vocals, levels(mix), *rest], dim=1).numpy().astype(np.float16)


def take(claim):
    """Whether this worker gets the track: several may share one list."""
    try:
        os.close(os.open(claim, os.O_CREAT | os.O_EXCL))
    except FileExistsError:
        if time.time() - claim.stat().st_mtime < CLAIM_SEC:
            return False
        os.utime(claim)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("manifest")
    parser.add_argument("--data", required=True)
    args = parser.parse_args()

    import torch

    from sections import fetching

    torch.set_num_threads(2)  # unbounded, one worker took a dozen cores from the other jobs
    data = Path(args.data)
    out = data / "vocals" / "htdemucs"
    out.mkdir(parents=True, exist_ok=True)
    claims = data / "vocals-claims"
    claims.mkdir(exist_ok=True)
    with open(args.manifest, encoding="utf-8") as handle:
        rows = [row for row in map(json.loads, handle) if row["rank"] == 0]
    model, order = load_model()

    while True:
        waiting, worked = False, False
        for row in rows:
            item = row["itemId"]
            result, error = out / f"{item}.npy", out / f"{item}.err"
            if result.exists() or error.exists() or (data / "fetch-errors" / item).exists():
                continue
            if (data / "grids" / f"{item}.err").exists():
                continue
            if not (data / "audio" / item).exists():
                waiting = True
                continue
            if not take(claims / item) or result.exists():
                continue
            try:
                levelled = separate(data / "audio" / item, model, order)
                part = out / f"{item}.{os.getpid()}.part.npy"
                np.save(part, levelled)
                os.replace(part, result)
            except torch.cuda.OutOfMemoryError:
                torch.cuda.empty_cache()
                time.sleep(30)  # another job's spike: this track comes round again
            except Exception as exc:  # one bad file must not end a long run
                error.write_text(f"{type(exc).__name__}: {exc}")
            worked = True
        if not worked:
            if not waiting or not fetching():
                return
            time.sleep(60)


if __name__ == "__main__":
    main()
