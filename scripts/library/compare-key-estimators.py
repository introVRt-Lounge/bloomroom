#!/usr/bin/env python3
"""Score key estimators against annotated audio (#277).

Made for GiantSteps Key (https://github.com/GiantSteps/giantsteps-key-dataset,
fetched with its audio_dl.sh): `<name>.mp3` beside `<name>.key` holding a line
such as "F minor". Run where the analyser's dependencies are installed:

    pip install mir_eval            # and, to compare Essentia too: essentia
    compare-key-estimators.py audio/ annotations/key/

Weighting is MIREX's, from mir_eval. "compatible" means the estimate is the true
key, its relative, or a neighbour on the Camelot wheel.
"""

import argparse
import collections
import importlib.util
from pathlib import Path

import mir_eval

PITCH = {"C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "F": 5, "F#": 6, "Gb": 6,
         "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11}


def analyser():
    path = Path(__file__).resolve().parents[1] / "dj-analyze-server.py"
    spec = importlib.util.spec_from_file_location("dj_analyze_server", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def estimators():
    found = {"analyser": analyser().estimate_key}
    try:
        import essentia
        import essentia.standard as es
    except ImportError:
        return found
    essentia.log.infoActive = essentia.log.warningActive = False

    def profile(name):
        def estimate(path):
            audio = es.MonoLoader(filename=str(path), sampleRate=44100)()
            key, scale, _ = es.KeyExtractor(profileType=name)(audio)
            return f"{key} {scale}"

        return estimate

    found.update({f"essentia-{name}": profile(name) for name in ("edma", "bgate")})
    return found


def wheel(key):
    tonic, mode = key.split()
    return (PITCH[tonic] + (3 if mode == "minor" else 0)) * 7 % 12, mode


def compatible(a, b):
    (na, ma), (nb, mb) = wheel(a), wheel(b)
    return na == nb or (ma == mb and (na - nb) % 12 in (1, 11))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("audio", type=Path)
    parser.add_argument("keys", type=Path)
    parser.add_argument("--limit", type=int, help="score only the first N clips")
    args = parser.parse_args()

    found = estimators()
    score, exact, close = collections.Counter(), collections.Counter(), collections.Counter()
    total = 0
    for path in sorted(args.audio.glob("*.mp3"))[: args.limit]:
        label = args.keys / f"{path.stem}.key"
        if not label.exists():
            continue
        truth = " ".join(label.read_text().split()[:2])
        total += 1
        for name, estimate in found.items():
            guess = estimate(path)
            score[name] += mir_eval.key.weighted_score(truth, guess)
            exact[name] += wheel(guess) == wheel(truth)
            close[name] += compatible(truth, guess)
    print(f"{total} clips")
    for name in found:
        print(
            f"{name:18} mirex {100 * score[name] / total:5.1f}  "
            f"exact {100 * exact[name] / total:5.1f}  compatible {100 * close[name] / total:5.1f}"
        )


if __name__ == "__main__":
    main()
