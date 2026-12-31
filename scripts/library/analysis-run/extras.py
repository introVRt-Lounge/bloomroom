#!/usr/bin/env python3
"""
Cheap CPU measurements taken while the audio is on local disk (#263), one JSON
file per track. Each comes from the standard tool for it:

  keys         Essentia KeyExtractor, `edma` and `bgate` profiles: second
               opinions on the stored key, for #277
  loudness     EBU R128 integrated, range and true peak (ffmpeg ebur128)
  fingerprint  Chromaprint (fpcalc), as AcoustID uses

  madmomKey    madmom's CNN key recogniser, the key source chosen in #277

    extras.py manifest.jsonl --data /data --shard 0/8 [--keys]

`--keys` adds `madmomKey` to the records the other measurements have made; it
is a pass of its own, so tracks measured before it existed get it too.
"""

import argparse
import json
import multiprocessing
import os
import re
import signal
import subprocess
import time
from pathlib import Path

from sections import fetching


def loudness(path):
    log = subprocess.run(
        ["ffmpeg", "-nostats", "-i", str(path), "-map", "0:a:0", "-af", "ebur128=peak=true", "-f", "null", "-"],
        capture_output=True, text=True, errors="replace",
    ).stderr
    summary = log[log.rindex("Summary:"):]

    def value(label):
        match = re.search(rf"{label}:\s+(-?[\d.]+|-inf)", summary)
        return None if not match or match[1] == "-inf" else float(match[1])

    return {"integratedLufs": value("I"), "rangeLu": value("LRA"), "truePeakDbfs": value("Peak")}


def measure(es, path):
    audio = es.MonoLoader(filename=str(path), sampleRate=44100)()
    keys = {}
    for profile in ("edma", "bgate"):
        key, scale, strength = es.KeyExtractor(profileType=profile)(audio)
        keys[profile] = {"key": f"{key} {scale}", "strength": round(float(strength), 4)}
    fingerprint = subprocess.run(["fpcalc", "-json", str(path)], capture_output=True, text=True)
    # fpcalc exits non-zero on a damaged tail yet still prints what it read.
    if not fingerprint.stdout.strip():
        raise ValueError(f"fpcalc failed: {fingerprint.stderr.strip()[:200]}")
    return {"essentiaKeys": keys, "loudness": loudness(path), "chromaprint": json.loads(fingerprint.stdout)}


FLATS = {"Db": "C#", "Eb": "D#", "Gb": "F#", "Ab": "G#", "Bb": "A#"}


def sharp(label):
    """"Db major" as "C# major", the spelling of the stored keys."""
    tonic, mode = label.split()
    return f"{FLATS.get(tonic, tonic)} {mode}"


def add_keys(rows, data, out, current):
    import madmom
    import numpy
    from madmom.features.key import CNNKeyRecognitionProcessor, key_prediction_to_label

    recognise = CNNKeyRecognitionProcessor()
    analyzer = f"madmom-cnnkey/{madmom.__version__}"
    seen = set()
    while True:
        waiting = 0
        worked = False
        for row in rows:
            item = row["itemId"]
            result, error = out / f"{item}.json", out / f"{item}.keyerr"
            if item in seen or error.exists() or (data / "fetch-errors" / item).exists():
                continue
            # The other pass writes first, so that only one writer has the file.
            if not (data / "audio" / item).exists() or not (result.exists() or (out / f"{item}.err").exists()):
                waiting += 1
                continue
            record = json.loads(result.read_text()) if result.exists() else {
                "itemId": item, "runtimeTicks": row["runtimeTicks"]}
            if "madmomKey" not in record:
                current.value = item.encode()
                try:
                    probabilities = recognise(str(data / "audio" / item))
                    label = key_prediction_to_label(probabilities)
                    raw = data / "raw" / "cnnkey"
                    raw.mkdir(parents=True, exist_ok=True)
                    numpy.save(raw / f"{item}.part.npy", numpy.asarray(probabilities, dtype=numpy.float16))
                    os.replace(raw / f"{item}.part.npy", raw / f"{item}.npy")
                    record["madmomKey"] = {"key": sharp(label), "analyzer": analyzer}
                    part = out / f"{item}.part"
                    part.write_text(json.dumps(record))
                    os.replace(part, result)
                except Exception as exc:  # one bad file must not end a long run
                    error.write_text(f"{type(exc).__name__}: {exc}")
                worked = True
            seen.add(item)
        if not worked and (not waiting or not (fetching() or measuring())):
            return
        if not worked:
            time.sleep(30)


def measuring():
    """Whether the other measurements are still making records."""
    return subprocess.run(["pgrep", "-f", "[e]xtras[.]py manifest.jsonl --data [^ ]+ --shard"], capture_output=True).returncode == 0


def work(rows, data, out, current):
    import essentia
    import essentia.standard as es

    essentia.log.infoActive = essentia.log.warningActive = False
    while True:
        waiting = 0
        worked = False
        for row in rows:
            item = row["itemId"]
            result, error = out / f"{item}.json", out / f"{item}.err"
            if result.exists() or error.exists() or (data / "fetch-errors" / item).exists():
                continue
            if not (data / "audio" / item).exists():
                waiting += 1
                continue
            current.value = item.encode()
            try:
                record = {"itemId": item, "runtimeTicks": row["runtimeTicks"], **measure(es, data / "audio" / item)}
                part = out / f"{item}.part"
                part.write_text(json.dumps(record))
                os.replace(part, result)
            except Exception as exc:  # one bad file must not end a long run
                error.write_text(f"{type(exc).__name__}: {exc}")
            worked = True
            if waiting:
                break
        if not worked and (not waiting or not fetching()):
            return
        if not worked:
            time.sleep(30)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("manifest")
    parser.add_argument("--data", required=True)
    parser.add_argument("--shard", default="0/1", help="this worker / number of workers")
    parser.add_argument("--keys", action="store_true", help="add madmom's CNN key instead")
    args = parser.parse_args()
    mine, of = map(int, args.shard.split("/"))

    data = Path(args.data)
    out = data / "extras"
    out.mkdir(exist_ok=True)
    with open(args.manifest, encoding="utf-8") as handle:
        rows = [json.loads(line) for line in handle][mine::of]

    # Essentia can segfault on a broken file, which no handler catches: measure
    # in a child, and set aside whichever track takes it down.
    current = multiprocessing.Array("c", 64)
    while True:
        child = multiprocessing.Process(target=add_keys if args.keys else work, args=(rows, data, out, current))
        child.start()
        child.join()
        if child.exitcode not in (-signal.SIGSEGV, -signal.SIGABRT, -signal.SIGFPE):
            raise SystemExit(child.exitcode)
        (out / f"{current.value.decode()}.{'keyerr' if args.keys else 'err'}").write_text(f"crashed the measurement: signal {-child.exitcode}")


if __name__ == "__main__":
    main()
