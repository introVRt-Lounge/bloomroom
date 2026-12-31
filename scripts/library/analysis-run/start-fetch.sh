#!/usr/bin/env bash
# (Re)start the audio fetcher in the background: tracks that lack a grid first,
# then the rest, which only the section models and extras need.
set -euo pipefail
cd "$(dirname "$0")"
# A script, not an ssh one-liner: there the pattern also matches the shell running it.
pkill -KILL -f '[r]un.py fetch' || true
sleep 1
rm -f /data/audio/*.part
. ./jellyfin.env
nohup bash -c 'python3 run.py fetch --manifest manifest.jsonl --data /data --grids-only &&
    python3 run.py fetch --manifest manifest.jsonl --data /data' >fetch.log 2>&1 &
