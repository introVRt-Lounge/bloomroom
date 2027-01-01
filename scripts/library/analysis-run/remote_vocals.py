#!/usr/bin/env python3
"""
Vocal mapping (#263) lent to another machine's GPU, such as a Windows desktop.

    remote_vocals.py serve --data /data --manifest manifest.jsonl    (on the run's VM)
    remote_vocals.py watch --url http://VM:8263/TOKEN                (on the other machine)

The VM serves audio it already holds, from the END of the list, while its own
vocals.py works from the start; a result on disk is what marks a track done, so
either side can stop at any moment. `watch` runs the work in a child process and
kills it as soon as a VR game appears, then starts again once it has gone.
The token is read from <data>/remote-vocals.token.
"""

import argparse
import io
import json
import os
import queue
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

PORT = 8263
CLAIM_SEC = 900  # a track handed out and not returned is offered again
YIELD_TO = ("vrchat.exe", "vrserver.exe", "vrmonitor.exe")


def serve(args):
    data = Path(args.data)
    out = data / "vocals" / "htdemucs"
    out.mkdir(parents=True, exist_ok=True)
    token = (data / "remote-vocals.token").read_text().strip()
    with open(args.manifest, encoding="utf-8") as handle:
        rows = [row["itemId"] for row in map(json.loads, handle) if row["rank"] == 0]
    known = set(rows)
    skipped = set()  # failed over there: vocals.py here decides what is bad

    claimed = {}
    lock = threading.Lock()

    def pending(item):
        claim = data / "vocals-claims" / item  # a card here has it
        if time.time() - claimed.get(item, 0) < CLAIM_SEC or (claim.exists() and time.time() - claim.stat().st_mtime < CLAIM_SEC):
            return False
        if item in skipped or (out / f"{item}.npy").exists() or (out / f"{item}.err").exists():
            return False
        return (data / "audio" / item).exists() and not (data / "grids" / f"{item}.err").exists()

    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, body=b""):
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def route(self):
            parts = self.path.strip("/").split("/")
            if len(parts) < 2 or parts[0] != token:
                return None, None
            item = parts[2] if len(parts) > 2 else None
            return parts[1], item if item in known else None

        def do_GET(self):
            what, item = self.route()
            if what == "next":
                with lock:
                    found = next((i for i in reversed(rows) if pending(i)), "")
                    if found:
                        claimed[found] = time.time()
                self.reply(200, found.encode())
            elif what == "audio" and item:
                self.reply(200, (data / "audio" / item).read_bytes())
            else:
                self.reply(404)

        def do_PUT(self):
            what, item = self.route()
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            if what not in ("result", "error") or not item:
                return self.reply(404)
            if what == "error":
                skipped.add(item)
                print(f"skipped {item}: {body[:200].decode(errors='replace')}", flush=True)
            else:
                np.load(io.BytesIO(body))  # refuse anything cut short
                part = out / f"{item}.remote.part"
                part.write_bytes(body)
                os.replace(part, out / f"{item}.npy")
            self.reply(204)

        def log_message(self, *ignored):  # request lines carry the token
            pass

    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()


def call(url, body=None):
    request = urllib.request.Request(url, data=body, method="PUT" if body is not None else "GET")
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read()


def prepare(url, ready, decode):
    """Fetch and decode ahead of the card, so it is not left waiting for either."""
    audio = Path(tempfile.gettempdir()) / "remote-vocals.audio"
    try:
        while True:
            item = call(f"{url}/next").decode()
            if not item:
                break
            audio.write_bytes(call(f"{url}/audio/{item}"))
            try:
                ready.put((item, decode(audio), None))
            except Exception as exc:
                ready.put((item, None, exc))
        ready.put(None)
    except BaseException as exc:  # the server is gone: end the run with it
        ready.put(exc)


def work(args):
    import torch

    from vocals import decode, levels_of, load_model

    model, order = load_model()
    ready = queue.Queue(maxsize=2)
    threading.Thread(target=prepare, args=(args.url, ready, decode), daemon=True).start()
    failures = 0
    while True:
        job = ready.get()
        if job is None:
            return
        if isinstance(job, BaseException):
            raise job
        item, samples, error = job
        started = time.time()
        try:
            if error:
                raise error
            buffer = io.BytesIO()
            np.save(buffer, levels_of(samples, model, order))
        except torch.cuda.OutOfMemoryError:
            raise  # this card is busy: the watcher tries again later
        except Exception as exc:
            failures += 1
            if failures == 5:  # five running is this machine, not the files
                raise
            print(f"failed {item}: {type(exc).__name__}: {exc}", flush=True)
            call(f"{args.url}/error/{item}", f"{type(exc).__name__}: {exc}".encode())
            continue
        failures = 0
        call(f"{args.url}/result/{item}", buffer.getvalue())
        print(f"ok {item} {time.time() - started:.1f} s", flush=True)


def game_running():
    listing = subprocess.run(
        ["tasklist", "/fo", "csv", "/nh"], capture_output=True, text=True, errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ).stdout.lower()
    return any(f'"{name}"' in listing for name in YIELD_TO)


def watch(args):
    log = open(Path(__file__).with_name("remote-vocals.log"), "a", buffering=1)
    child, rest_until = None, 0.0
    while True:
        busy = game_running()
        if busy and child:
            child.kill()
            child.wait()
            child = None
            print("yielded to a game", file=log)
        if child and child.poll() is not None:
            # Finished the list, or failed: either way look again later.
            rest_until, child = time.time() + 300, None
        if not busy and not child and time.time() >= rest_until:
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
            child = subprocess.Popen(
                [sys.executable, __file__, "work", "--url", args.url], stdout=log, stderr=log, creationflags=flags
            )
        time.sleep(2)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("mode", choices=("serve", "watch", "work"))
    parser.add_argument("--url")
    parser.add_argument("--data")
    parser.add_argument("--manifest")
    args = parser.parse_args()
    {"serve": serve, "watch": watch, "work": work}[args.mode](args)


if __name__ == "__main__":
    main()
