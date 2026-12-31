#!/usr/bin/env python3
"""
SCALE sections for every fetched track (#263), kept beside SongFormer's records
for comparison; bakes do not read them. SCALE's own pipeline runs over batches
of audio. One process; skips what is done.

    scale_run.py manifest.jsonl --data /data [--batch 100] [--limit N]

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

from sections import fetching, load_songformer_script

SCALE = Path("/data/scale")
MUQ = "/data/hf/hub/models--OpenMuQ--MuQ-large-msd-iter/snapshots/0562a57814f6f8bbd9fdea0a25921a2fce1a841a"


def infer(data, items, work):
    """Run the pipeline over these ids; returns {id: predicted rows}."""
    shutil.rmtree(work, ignore_errors=True)
    (work / "wav").mkdir(parents=True)
    for item in items:
        subprocess.run(
            ["ffmpeg", "-v", "quiet", "-i", str(data / "audio" / item), "-map", "0:a:0", str(work / "wav" / f"{item}.wav")]
        )
    env = dict(
        os.environ,
        SCALE_PY="/data/venv-scale/bin/python",
        PATH=f"/usr/local/cuda-12.8/bin:{os.environ['PATH']}",
        MUQ_CHECKPOINT=MUQ,
        PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True",
        TMPDIR=str(work),
    )
    subprocess.run(
        ["bash", "scripts/infer.sh", "--audio-dir", str(work / "wav"), "--checkpoint", "checkpoints/best.ckpt",
         "--output-dir", str(work / "out"), "--use-lyrics", "no"],
        cwd=SCALE, env=env,
    )
    found = {}
    for path in (work / "out" / "predictions").glob("*.json"):
        rows = json.loads(path.read_text())
        if isinstance(rows, dict):
            rows = rows.get("segments") or rows.get("msa") or rows.get("sections")
        if rows:
            found[path.stem] = rows
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("manifest")
    parser.add_argument("--data", required=True)
    parser.add_argument("--batch", type=int, default=100)
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()

    data = Path(args.data)
    out, work = data / "sections" / "scale", data / "scale-work"
    out.mkdir(parents=True, exist_ok=True)
    with open(args.manifest, encoding="utf-8") as handle:
        rows = {row["itemId"]: row for row in map(json.loads, handle)}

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
        print(f"BATCH {len(found)}/{len(batch)} in {time.time() - started:.0f} s", flush=True)
        done += len(batch)
        if args.limit and done >= args.limit:
            return


if __name__ == "__main__":
    main()
