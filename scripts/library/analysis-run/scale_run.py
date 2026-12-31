#!/usr/bin/env python3
"""
SCALE sections for every fetched track (#263), kept beside SongFormer's records
for comparison; bakes do not read them. SCALE's own pipeline runs over batches
of audio. One process; skips what is done, down to the track's features.

    scale_run.py manifest.jsonl --data /data [--batch 100] [--limit N] [--reverse]

A second card can run --reverse: it works from the end of the manifest, with its
own work directory, and the two meet in the middle.

Non-commercial use only: MuQ's weights are CC BY-NC 4.0.
"""

import argparse
import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import numpy as np

from sections import fetching, load_songformer_script

SCALE = Path("/data/scale")
MUQ = "/data/hf/hub/models--OpenMuQ--MuQ-large-msd-iter/snapshots/0562a57814f6f8bbd9fdea0a25921a2fce1a841a"

CAPPED = (
    "import runpy, sys, torch; torch.cuda.set_per_process_memory_fraction(float(sys.argv[1])); "
    "sys.argv = sys.argv[2:]; runpy.run_module(sys.argv[0], run_name='__main__', alter_sys=True)"
)


def infer(data, items, work):
    """Run SCALE over these ids; returns {id: predicted rows}.

    These are the three steps of `scale.pipeline infer`, run here because it
    keeps its features in a temporary directory. `preprocess` skips features
    that already exist and load, so a killed run resumes at the track it was on.
    """
    shutil.rmtree(work / "wav", ignore_errors=True)
    shutil.rmtree(work / "out", ignore_errors=True)
    (work / "wav").mkdir(parents=True)
    for item in items:
        wav = work / "wav" / f"{item}.wav"
        subprocess.run(["ffmpeg", "-v", "quiet", "-i", str(data / "audio" / item), "-map", "0:a:0", str(wav)])
    (work / "audio.scp").write_text("".join(f"{item} {work / 'wav' / item}.wav\n" for item in items))
    env = dict(os.environ, PATH=f"/usr/local/cuda-12.8/bin:{os.environ['PATH']}",
               PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True")
    python = "/data/venv-scale/bin/python"
    # A share of the card, when another model is using the rest of it.
    share = os.environ.get("SCALE_GPU_SHARE")
    run = ["-c", CAPPED, share] if share else ["-m"]
    manifest, features = str(work / "manifest.jsonl"), work / "features"
    steps = [
        ["scale.manifest", "scp", "--input", str(work / "audio.scp"), "--dataset", "inference", "--output", manifest],
        ["scale.preprocess", "ssl", "--manifest", manifest, "--output-dir", str(features), "--device", "cuda:0",
         "--provider", "muq", "--muq-checkpoint", MUQ],
        ["scale.infer", "--config", "configs/train.yaml", "--checkpoint", "checkpoints/best.ckpt",
         "--manifest", manifest, "--feature-dir", f"muq_local={features / 'muq_local'}",
         "--feature-dir", f"muq_global={features / 'muq_global'}", "--lyrics-dir", str(work / "no-lyrics"),
         "--device", "cuda:0", "--output-dir", str(work / "out" / "predictions"),
         "--txt-output-dir", str(work / "out" / "est_txt"), "--save-logits"],
    ]
    for step in steps:
        if subprocess.run([python, *run, *step], cwd=SCALE, env=env).returncode:
            break
    found = {}
    for path in (work / "out" / "predictions").glob("*.json"):
        rows = json.loads(path.read_text())
        if isinstance(rows, dict):
            rows = rows.get("segments") or rows.get("msa") or rows.get("sections")
        if rows:
            found[path.stem] = rows
    keep = data / "raw" / "scale"
    keep.mkdir(parents=True, exist_ok=True)
    for path in (work / "out" / "predictions").glob("*.logits.npz"):
        with np.load(path) as logits:
            part = keep / f"{path.name.removesuffix('.logits.npz')}.part.npz"
            np.savez_compressed(part, **{name: logits[name].astype(np.float16) for name in logits.files})
        os.replace(part, keep / f"{path.name.removesuffix('.logits.npz')}.npz")
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("manifest")
    parser.add_argument("--data", required=True)
    parser.add_argument("--batch", type=int, default=100)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--reverse", action="store_true")
    args = parser.parse_args()

    data = Path(args.data)
    out, work = data / "sections" / "scale", data / ("scale-work-reverse" if args.reverse else "scale-work")
    out.mkdir(parents=True, exist_ok=True)
    with open(args.manifest, encoding="utf-8") as handle:
        rows = {row["itemId"]: row for row in map(json.loads, handle)}

    if args.reverse:
        rows = dict(reversed(rows.items()))

    import jams

    records = load_songformer_script()
    records.MODEL, records.REVISION = "scale", "v1.0.0-audio-only"

    def save(item, sections):
        part = out / f"{item}.part"
        records.to_jams(jams, rows[item], sections).save(str(part), fmt="jams")
        os.replace(part, out / f"{item}.jams")

    done = 0
    while True:
        batch, waiting = [], False
        for item in rows:
            if (out / f"{item}.jams").exists() or (out / f"{item}.err").exists():
                continue
            if (data / "fetch-errors" / item).exists() or (data / "grids" / f"{item}.err").exists():
                continue
            if not (data / "audio" / item).exists():
                waiting = True
                continue
            batch.append(item)
            if len(batch) == args.batch:
                break
        if not batch:
            if not waiting or not fetching():
                return
            time.sleep(60)
            continue
        started = time.time()
        found = infer(data, batch, work)
        # A batch that loses tracks is retried one at a time, to find the bad file.
        for item in [i for i in batch if i not in found]:
            found.update(infer(data, [item], work))
        if not found:
            raise SystemExit("SCALE produced nothing for a whole batch: the setup, not the files")
        for item in batch:
            if item in found:
                save(item, found[item])
            else:
                (out / f"{item}.err").write_text("no prediction")
        shutil.rmtree(work, ignore_errors=True)  # records are saved: features done with
        print(f"BATCH {len(found)}/{len(batch)} in {time.time() - started:.0f} s", flush=True)
        done += len(batch)
        if args.limit and done >= args.limit:
            return


if __name__ == "__main__":
    main()
