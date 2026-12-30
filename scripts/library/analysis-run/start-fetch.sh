#!/usr/bin/env bash
# (Re)start the audio fetcher in the background. usage: start-fetch.sh [fetch options]
set -euo pipefail
cd "$(dirname "$0")"
# A script, not an ssh one-liner: there the pattern also matches the shell running it.
pkill -f '[r]un.py fetch' || true
sleep 1
rm -f /data/audio/*.part
. ./jellyfin.env
nohup python3 run.py fetch --manifest manifest.jsonl --data /data "$@" >fetch.log 2>&1 &
