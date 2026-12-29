#!/usr/bin/env python3
"""
Compare beat-this (GPU) against madmom (CPU) on tracks we already have grids for.

The point is not "which paper claims a higher F1". The point is whether the two
agree on OUR music to within the tolerance that matters for OUR use, which is a
beatmatched transition. A paper benchmark cannot answer that; 47 tracks of the
operator's own dance records can.

Tolerance that matters: the repo rejected an earlier estimator because it read
two tracks 2.1 BPM apart as identical, which puts kicks >200 ms apart by the end
of a transition. So the test is tempo agreement in BPM and phase agreement in ms,
not beat-by-beat F1.

Usage:
  compare-trackers.py <audio-dir> <madmom-grids.json>

<madmom-grids.json> is exported from dj-grids.db: [{itemId, bpm, offsetSec, beats:[...]}]
"""
import json
import sys
import time
from pathlib import Path


def fit_uniform_grid(beats):
    """Least-squares line through beat times - the same fit djAnalyze.ts does.

    madmom reports on a 10 ms grid, so raw intervals alternate around the true
    period and a median cannot separate two close tempos. Both trackers get the
    same treatment so the comparison is like for like.
    """
    n = len(beats)
    if n < 8:
        return None
    mean_i = (n - 1) / 2.0
    mean_t = sum(beats) / n
    cov = sum((i - mean_i) * (b - mean_t) for i, b in enumerate(beats))
    var = sum((i - mean_i) ** 2 for i in range(n))
    if var <= 0:
        return None
    period = cov / var
    if period <= 0:
        return None
    offset = mean_t - period * mean_i
    errs = [abs(b - (offset + period * i)) for i, b in enumerate(beats)]
    return {
        "bpm": 60.0 / period,
        "offsetSec": offset,
        "periodSec": period,
        "residualRmsMs": (sum(e * e for e in errs) / n) ** 0.5 * 1000,
        "residualMaxMs": max(errs) * 1000,
    }


def drift_ms_over(seconds, period_a, period_b):
    """How far apart two grids are by the end of `seconds` of playing."""
    beats = seconds / ((period_a + period_b) / 2)
    return abs(period_a - period_b) * beats * 1000


def main():
    audio_dir, grids_path = Path(sys.argv[1]), Path(sys.argv[2])
    reference = {g["itemId"]: g for g in json.loads(grids_path.read_text())}

    from beat_this.inference import Audio2Beats  # imported late: GPU init is slow
    import torch
    import subprocess, numpy as np

    def decode(path):
        """ffmpeg -> mono float32 at 22050.

        beat_this's own loader tries soundfile then madmom. Ubuntu 22.04 ships
        libsndfile 1.0.x which cannot read MP3, and madmom is deliberately not
        in this image - the whole point is to test without it. ffmpeg is already
        here and reads everything.
        """
        out = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le",
             "-ac", "1", "-ar", "22050", "-"],
            capture_output=True, check=True).stdout
        return np.frombuffer(out, dtype=np.float32), 22050

    dev = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"device: {dev}  torch {torch.__version__}")
    if dev == "cuda":
        print(f"gpu: {torch.cuda.get_device_name(0)}")
    # dbn=True: madmom's DBN over beat_this's logits. The default
    # "minimal" peak-picker has no tempo model and wanders between
    # metrical levels, which is useless for a DJ grid.
    a2b = Audio2Beats(device=dev, dbn=True)

    rows, gpu_total = [], 0.0
    for item_id, ref in reference.items():
        audio = next(audio_dir.glob(f"{item_id}.*"), None)
        if audio is None:
            continue
        t0 = time.time()
        sig, sr = decode(audio)
        beats, downbeats = a2b(sig, sr)
        elapsed = time.time() - t0
        gpu_total += elapsed

        new = fit_uniform_grid(list(beats))
        old = fit_uniform_grid(ref["beats"]) if ref.get("beats") else {
            "bpm": ref["bpm"], "periodSec": 60.0 / ref["bpm"], "offsetSec": ref.get("offsetSec", 0.0),
            "residualRmsMs": float("nan"), "residualMaxMs": float("nan"),
        }
        if not new or not old:
            continue

        # Half/double time is a different reading, not an error - fold it.
        ratio = new["bpm"] / old["bpm"]
        folded = new["bpm"]
        note = ""
        for f, label in ((2.0, "half"), (0.5, "double")):
            if abs(ratio - f) < 0.04:
                folded, note = new["bpm"] / f, label
        rows.append({
            "itemId": item_id,
            "madmomBpm": old["bpm"],
            "beatThisBpm": new["bpm"],
            "foldedBpm": folded,
            "bpmDelta": abs(folded - old["bpm"]),
            "octave": note,
            "driftMs4min": drift_ms_over(240, old["periodSec"], 60.0 / folded),
            "newResidualRmsMs": new["residualRmsMs"],
            "oldResidualRmsMs": old["residualRmsMs"],
            "gpuSeconds": elapsed,
        })

    if not rows:
        print("no overlapping tracks found")
        return 1

    rows.sort(key=lambda r: -r["bpmDelta"])
    agree = [r for r in rows if r["bpmDelta"] < 0.5]
    close = [r for r in rows if r["driftMs4min"] < 200]
    print(f"\ncompared      : {len(rows)} tracks")
    print(f"BPM within 0.5: {len(agree)}/{len(rows)}")
    print(f"drift <200ms over a 4-minute transition: {len(close)}/{len(rows)}")
    print(f"octave folds  : {sum(1 for r in rows if r['octave'])}")
    print(f"gpu time      : {gpu_total:.1f}s total, {gpu_total/len(rows):.2f}s/track")
    print(f"  (madmom on CPU measured at ~100 s/track)")
    print("\nworst 5 disagreements:")
    for r in rows[:5]:
        print(f"  {r['itemId'][:8]} madmom={r['madmomBpm']:.2f} beatThis={r['beatThisBpm']:.2f}"
              f" folded={r['foldedBpm']:.2f} dBPM={r['bpmDelta']:.2f}"
              f" drift4min={r['driftMs4min']:.0f}ms {r['octave']}")
    Path("/tmp/tracker-comparison.json").write_text(json.dumps(rows, indent=2))
    print("\nfull results: /tmp/tracker-comparison.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
