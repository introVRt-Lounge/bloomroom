#!/usr/bin/env python3
"""
SongFormer sections for every fetched track, keeping MuQ embeddings on the way
(#263). One process per GPU, each with its own shard; skips what is done.

    sections.py manifest.jsonl --data /data [--shard 0/2] [--limit N]

Records are the JAMS files bakes read (see songformer-analyze.py). Embeddings
are MuQ hidden layer 10, which the model computes anyway, averaged to one
1024-value vector per second (float16, NumPy .npy), so that similarity search
or a later model does not need the library read again.

Non-commercial use only: MuQ's weights are CC BY-NC 4.0.
"""

import argparse
import importlib.util
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

RATE = 24000
FRAMES_PER_SEC = 25


def load_songformer_script():
    path = Path(__file__).with_name("songformer-analyze.py")
    if not path.exists():
        path = Path(__file__).parents[2] / "songformer-analyze.py"
    spec = importlib.util.spec_from_file_location("songformer_analyze", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fetching() -> bool:
    """Whether audio is still arriving: waiting for it otherwise never ends."""
    return subprocess.run(["pgrep", "-f", "[r]un.py fetch"], capture_output=True).returncode == 0


def decode(path: Path) -> np.ndarray:
    """ffmpeg, not librosa: librosa stops early on damaged MP3s (#260)."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "quiet", "-i", str(path), "-map", "0:a:0", "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
        capture_output=True,
    ).stdout
    if not raw:
        raise ValueError("audio could not be decoded")
    return np.frombuffer(raw, dtype=np.float32).copy()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("manifest")
    parser.add_argument("--data", required=True)
    parser.add_argument("--model-dir", default="/data/songformer-model")
    parser.add_argument("--shard", default="0/1", help="this process / number of processes")
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()

    data = Path(args.data)
    out, embeddings = data / "sections" / "songformer", data / "embeddings" / "muq-large-msd-iter-l10-1s"
    out.mkdir(parents=True, exist_ok=True)
    embeddings.mkdir(parents=True, exist_ok=True)
    with open(args.manifest, encoding="utf-8") as handle:
        mine, of = map(int, args.shard.split("/"))
        rows = [json.loads(line) for line in handle][mine::of]

    script = load_songformer_script()
    model_dir = os.path.abspath(args.model_dir)
    sys.path.append(model_dir)
    os.environ["SONGFORMER_LOCAL_DIR"] = model_dir
    import jams
    import torch
    from transformers import AutoModel

    model = AutoModel.from_pretrained(model_dir, trust_remote_code=True, low_cpu_mem_usage=False).eval()
    script.use_fused_attention(torch)
    model = model.to("cuda")

    # The model runs MuQ over 30 s pieces in order, and over long windows; the
    # pieces alone cover the track once.
    pieces = []

    def keep(_module, inputs, output):
        if inputs[0].shape[-1] <= 30 * RATE:
            pieces.append(output["hidden_states"][10][0].float().cpu())

    model.muq.register_forward_hook(keep)

    done = 0
    while True:
        waiting = 0
        worked = False
        for row in rows:
            item = row["itemId"]
            record, error = out / f"{item}.jams", out / f"{item}.err"
            if record.exists() or error.exists() or (data / "fetch-errors" / item).exists():
                continue
            if (data / "grids" / f"{item}.err").exists():  # damaged: nothing to analyse
                continue
            audio = data / "audio" / item
            if not audio.exists():
                waiting += 1
                continue
            started = time.time()
            pieces.clear()
            try:
                wav = decode(audio)
                # A track up to the 30 s piece length makes the long window a piece too.
                with torch.no_grad():
                    found = model(wav)
                part = f"{record}.part"
                script.to_jams(jams, row, found).save(part, fmt="jams")
                if pieces and len(wav) > 30 * RATE:
                    frames = torch.cat(pieces).numpy()
                    seconds = [frames[i : i + FRAMES_PER_SEC].mean(axis=0) for i in range(0, len(frames), FRAMES_PER_SEC)]
                    np.save(embeddings / f"{item}.npy", np.stack(seconds).astype(np.float16))
                os.replace(part, record)
                print(f"ok {item} {time.time() - started:.1f} s wall, {len(wav) / RATE:.0f} s audio", flush=True)
            except torch.cuda.OutOfMemoryError as exc:
                torch.cuda.empty_cache()
                error.write_text(f"OutOfMemoryError: {exc}")
                print(f"FAILED {item}: out of GPU memory, {len(wav) / RATE:.0f} s audio", flush=True)
            except Exception as exc:  # one bad file must not end a long run
                error.write_text(f"{type(exc).__name__}: {exc}")
                print(f"FAILED {item}: {exc}", flush=True)
            worked = True
            done += 1
            if args.limit and done >= args.limit:
                return
            if waiting:
                break
        if not worked and (not waiting or not fetching()):
            return
        if not worked:
            time.sleep(30)


if __name__ == "__main__":
    main()
