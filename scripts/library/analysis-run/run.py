#!/usr/bin/env python3
"""
Resumable, unattended whole-library analysis (#263), for a throwaway host.

    run.py manifest --index listen-index.db --grids dj-grids.db --out manifest.jsonl
    run.py fetch    --manifest manifest.jsonl --data /data
    run.py grids    --manifest manifest.jsonl --data /data
    run.py export   --data /data --seen exported.txt > batch.jsonl

`manifest` reads copies of the app's databases. `fetch` downloads each track
once; every analysis afterwards reads that copy. `grids` runs the analyser in
dj-analyze-server.py (several of these may run at once). `export` prints the
results not yet handed over, for `djGridImportCli`.

Every step skips what is already on disk, so stopping anything at any time
costs at most the tracks in flight.

fetch needs JELLYFIN_HOST, JELLYFIN_USERNAME and JELLYFIN_PASSWORD.
"""

import argparse
import concurrent.futures
import importlib.util
import json
import os
import re
import shutil
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

# Analysed first: what actually gets beatmatched.
ELECTRONIC = re.compile(
    r"electro|house|techno|trance|drum.?(and|n|&).?bass|jungle|breakbeat|breaks$|big beat|dance(?!.*rock)"
    r"|disco|^garage$|uk garage|2-step|downtempo|trip hop|synth|idm|leftfield|dubstep|gabber|happy hardcore"
    r"|hardstyle|uk hardcore|rave$|acid(?! rock| jazz)|hi.?nrg|eurobeat|chill.?(out|wave)|ebm|ambient"
)
ACCEPTED = tuple(
    f"{tracker}+{key}/1"
    for tracker in ("madmom-dbn-downbeat", "beat-this-dbn")
    for key in ("madmom-cnnkey", "librosa")
)
FETCHERS = 2
# Tries before a track that will not fit on the card is set aside.
OOM_TRIES = 20
# How old the go-ahead from thermal-gate.sh may be.
GATE_FRESH_SEC = 90
OUTAGE_AFTER = 40


def read_manifest(path):
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle]


def write_atomic(path: Path, text: str) -> None:
    part = path.with_name(path.name + ".part")
    part.write_text(text, encoding="utf-8")
    os.replace(part, path)


def manifest(args):
    """Every track, electronic first, then untagged, then the rest."""
    db = sqlite3.connect(f"file:{args.index}?mode=ro", uri=True)
    db.execute("ATTACH ? AS g", (args.grids,))
    genres = {}
    for item, genre in db.execute("SELECT itemId, lower(genre) FROM track_genres"):
        genres.setdefault(item, []).append(genre)
    have = {
        (item, stamp)
        for item, stamp in db.execute(
            f"SELECT itemId, sourceStamp FROM g.grids WHERE analyzerVersion IN ({','.join('?' * len(ACCEPTED))})",
            ACCEPTED,
        )
    }
    rows = []
    for item, name, artist, ticks in db.execute(
        "SELECT itemId, name, artist, runtimeTicks FROM tracks ORDER BY itemId"
    ):
        tags = genres.get(item, [])
        rank = 0 if any(ELECTRONIC.search(t) for t in tags) else 1 if not tags else 2
        ticks = ticks or 0
        rows.append(
            {
                "itemId": item,
                "runtimeTicks": ticks,
                "title": name or "",
                "artist": artist or "",
                "rank": rank,
                "needsGrid": (item, str(ticks)) not in have,
            }
        )
    rows.sort(key=lambda r: r["rank"])
    write_atomic(Path(args.out), "".join(json.dumps(r) + "\n" for r in rows))
    todo = [r for r in rows if r["needsGrid"]]
    print(f"{len(rows)} tracks, {len(todo)} need a grid, by rank {[sum(r['rank'] == n for r in todo) for n in range(3)]}")


def login():
    host = os.environ["JELLYFIN_HOST"].rstrip("/")
    # Its own device id: reusing the server's would sign the server out.
    auth = 'MediaBrowser Client="library-analysis", Device="analysis-vm", DeviceId="library-analysis-263", Version="1"'
    body = json.dumps({"Username": os.environ["JELLYFIN_USERNAME"], "Pw": os.environ["JELLYFIN_PASSWORD"]})
    request = urllib.request.Request(
        f"{host}/Users/AuthenticateByName", body.encode(), {"Content-Type": "application/json", "Authorization": auth}
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        return host, json.load(response)["AccessToken"]


def fetch(args):
    data = Path(args.data)
    audio, errors = data / "audio", data / "fetch-errors"
    audio.mkdir(exist_ok=True)
    errors.mkdir(exist_ok=True)
    host, token = login()
    pending = [
        r for r in read_manifest(args.manifest)
        if (r["needsGrid"] or not args.grids_only)
        and not (audio / r["itemId"]).exists()
        and not (errors / r["itemId"]).exists()
    ]
    print(f"{len(pending)} to fetch", flush=True)
    started, size = time.time(), 0
    # A dead media disk answers 500 to everything, which looks like every file
    # having been deleted. A long unbroken run of them is the server's fault:
    # stop, and forget every mark this run made (a real one costs one request to
    # make again).
    streak, marked, lock, outage = [], [], threading.Lock(), threading.Event()

    def missing(item, code):
        with lock:
            write_atomic(errors / item, f"HTTP {code}")
            streak.append(item)
            marked.append(errors / item)
            if len(streak) >= OUTAGE_AFTER:
                outage.set()

    paced_until = [0.0]

    def wait_for_disk():
        """Block while the media host has not recently said its disk is cool."""
        while args.gate:
            try:
                if time.time() - os.path.getmtime(args.gate) < GATE_FRESH_SEC:
                    return
            except FileNotFoundError:
                pass
            time.sleep(10)

    def pace(bytes_read):
        """Hold the average rate over all fetchers to --max-mbps."""
        if not args.max_mbps:
            return
        with lock:
            paced_until[0] = max(paced_until[0], time.time()) + bytes_read / (args.max_mbps * 1e6)
            until = paced_until[0]
        time.sleep(max(0.0, until - time.time()))

    def one(row):
        item = row["itemId"]
        url = f"{host}/Audio/{item}/stream?" + urllib.parse.urlencode({"api_key": token, "static": "true"})
        for attempt in range(3):
            if outage.is_set():
                return 0
            wait_for_disk()
            try:
                part = audio / f"{item}.part"
                with urllib.request.urlopen(url, timeout=120) as response, open(part, "wb") as handle:
                    shutil.copyfileobj(response, handle, 1 << 20)
                    expected = response.headers.get("Content-Length")
                # A connection cut mid-file ends the read without an error.
                if expected is not None and part.stat().st_size != int(expected):
                    raise OSError(f"got {part.stat().st_size} of {expected} bytes")
                os.replace(part, audio / item)
                with lock:
                    streak.clear()
                got = (audio / item).stat().st_size
                pace(got)
                return got
            except urllib.error.HTTPError as err:
                if err.code in (404, 500):  # listed but no longer on disk
                    missing(item, err.code)
                    return 0
                reason = f"HTTP {err.code}"
            except OSError as err:
                reason = str(err)
            time.sleep(10 * (attempt + 1))
        print(f"gave up on {item}: {reason}", flush=True)  # retried by the next run
        return 0

    with concurrent.futures.ThreadPoolExecutor(args.fetchers) as pool:
        for count, got in enumerate(pool.map(one, pending), 1):
            size += got
            if count % 100 == 0 or count == len(pending):
                elapsed = time.time() - started
                print(f"fetched {count}/{len(pending)} {size / 1e9:.1f} GB {size / 1e6 / elapsed:.0f} MB/s", flush=True)
    if outage.is_set():
        for path in marked:
            path.unlink(missing_ok=True)
        sys.exit(f"stopped: {len(streak)} failures in a row; the media server or its disk is down")


def load_analyser():
    path = Path(__file__).with_name("dj-analyze-server.py")
    if not path.exists():
        path = Path(__file__).parents[2] / "dj-analyze-server.py"
    spec = importlib.util.spec_from_file_location("dj_analyze_server", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def claim(path: Path) -> bool:
    try:
        os.close(os.open(path, os.O_CREAT | os.O_EXCL))
        return True
    except FileExistsError:
        return False


def save_arrays(path, arrays):
    """An .npz that is either whole or absent."""
    import numpy

    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(f"{path.stem}.part.npz")
    numpy.savez_compressed(part, **arrays)
    os.replace(part, path)


def out_of_memory(data, item):
    """Count one more failure to fit, across workers and restarts."""
    tries = data / "oom" / item
    tries.parent.mkdir(exist_ok=True)
    with open(tries, "a") as handle:
        handle.write(".")
    return tries.stat().st_size


def grids(args):
    """Clear `claims/` before starting workers: a killed worker leaves its claim."""
    data = Path(args.data)
    out, claims = data / "grids", data / "claims"
    out.mkdir(exist_ok=True)
    claims.mkdir(exist_ok=True)
    analyser = load_analyser()
    analyser.processors()
    rows = [r for r in read_manifest(args.manifest) if r["needsGrid"]]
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
            if not claim(claims / item):
                continue
            try:
                report = analyser.analyse(data / "audio" / item)
                if analyser.RAW:
                    save_arrays(data / "raw" / "beat-this" / f"{item}.npz", analyser.RAW)
                write_atomic(result, json.dumps({"itemId": item, "runtimeTicks": row["runtimeTicks"], "report": report}))
                print(f"ok {item}", flush=True)
            except Exception as exc:  # one bad file must not end a long run
                write_atomic(error, f"{type(exc).__name__}: {exc}")
                print(f"FAILED {item}: {exc}", flush=True)
                if "CUDA" in str(exc):  # the card, not the file: try again later
                    error.unlink()
                    (claims / item).unlink()
                    if "out of memory" not in str(exc):
                        sys.exit(1)
                    # A crowded card passes; hours of audio may never fit.
                    if out_of_memory(data, item) >= OOM_TRIES:
                        write_atomic(error, f"out of memory {OOM_TRIES} times: needs a card to itself")
                    time.sleep(30)
            if "torch" in sys.modules:  # hand cached GPU memory back to the other jobs
                sys.modules["torch"].cuda.empty_cache()
            worked = True
            # Fetching runs in priority order, so look again from the top.
            if waiting:
                break
        if not waiting and not worked:
            return
        if not worked:
            time.sleep(30)


def pending(args):
    """How many tracks still wait for a beat grid."""
    data = Path(args.data)
    print(sum(
        1 for r in read_manifest(args.manifest)
        if r["needsGrid"] and not (data / "grids" / f"{r['itemId']}.json").exists()
        and not (data / "grids" / f"{r['itemId']}.err").exists()
        and not (data / "fetch-errors" / r["itemId"]).exists()
    ))


def keys(args):
    """CNN keys from extras/, for tracks whose grid can already be in the app."""
    data = Path(args.data)
    seen_path = Path(args.seen)
    seen = set(seen_path.read_text().split()) if seen_path.exists() else set()
    rows = {r["itemId"]: r for r in read_manifest(data / "manifest.jsonl")}
    new = []
    for path in sorted(data.glob("extras/*.json")):
        item = path.stem
        row = rows.get(item)
        if item in seen or not row or (row["needsGrid"] and not (data / "grids" / path.name).exists()):
            continue
        record = json.loads(path.read_text())
        found = record.get("madmomKey")
        if not found:
            continue
        line = {"itemId": item, "runtimeTicks": record["runtimeTicks"], "key": found["key"]}
        sys.stdout.write(json.dumps(line) + "\n")
        new.append(item)
    if new:
        with open(seen_path, "a") as handle:
            handle.write("".join(f"{item}\n" for item in new))


def loudness(args):
    """R128 loudness from extras/, so a set can be planned without reading audio (#305)."""
    seen_path = Path(args.seen)
    seen = set(seen_path.read_text().split()) if seen_path.exists() else set()
    new = []
    for path in sorted(Path(args.data).glob("extras/*.json")):
        if path.stem in seen:
            continue
        record = json.loads(path.read_text())
        found = record.get("loudness") or {}
        if found.get("integratedLufs") is None:
            continue
        line = {
            "itemId": path.stem,
            "runtimeTicks": record["runtimeTicks"],
            "integratedLufs": found["integratedLufs"],
            "truePeakDb": found.get("truePeakDbfs"),
        }
        sys.stdout.write(json.dumps(line) + "\n")
        new.append(path.stem)
    if new:
        with open(seen_path, "a") as handle:
            handle.write("".join(f"{item}\n" for item in new))


def export(args):
    seen_path = Path(args.seen)
    seen = set(seen_path.read_text().split()) if seen_path.exists() else set()
    new = []
    for path in sorted(Path(args.data, "grids").glob("*.json")):
        if path.stem not in seen:
            sys.stdout.write(path.read_text().strip() + "\n")
            new.append(path.stem)
    with open(seen_path, "a", encoding="utf-8") as handle:
        handle.write("".join(f"{item}\n" for item in new))
    print(f"{len(new)} new results", file=sys.stderr)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    p = commands.add_parser("manifest")
    p.add_argument("--index", required=True)
    p.add_argument("--grids", required=True)
    p.add_argument("--out", required=True)
    for name in ("fetch", "grids"):
        p = commands.add_parser(name)
        p.add_argument("--manifest", required=True)
        p.add_argument("--data", required=True)
        if name == "fetch":
            p.add_argument("--grids-only", action="store_true", help="only tracks that lack a grid")
            p.add_argument("--fetchers", type=int, default=FETCHERS)
            p.add_argument("--max-mbps", type=float, default=0, help="average MB/s ceiling; 0 is none")
            p.add_argument("--gate", help="read only while this file is fresh (see thermal-gate.sh)")
    p = commands.add_parser("pending")
    p.add_argument("--manifest", required=True)
    p.add_argument("--data", required=True)
    for name in ("export", "keys", "loudness"):
        p = commands.add_parser(name)
        p.add_argument("--data", required=True)
        p.add_argument("--seen", required=True)
    args = parser.parse_args()
    {"manifest": manifest, "fetch": fetch, "grids": grids, "pending": pending, "export": export, "keys": keys, "loudness": loudness}[args.command](args)


if __name__ == "__main__":
    main()
