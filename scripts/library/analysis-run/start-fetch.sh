#!/usr/bin/env bash
# (Re)start the audio fetcher in the background: tracks that lack a grid first,
# then the rest, which only the section models and extras need.
set -euo pipefail
cd "$(dirname "$0")"
# `touch /data/fetch.hold` keeps the fetcher off across restarts.
if [ -e /data/fetch.hold ]; then
    echo "fetch is held"
    exit 0
fi
# A script, not an ssh one-liner: there the pattern also matches the shell running it.
pkill -KILL -f '[r]un.py fetch' || true
sleep 1
rm -f /data/audio/*.part
. ./jellyfin.env
# Gently: an unpaced run cooked a USB media disk until it dropped off the bus.
# thermal-gate.sh must be running on the media host, or nothing is read.
export FETCH="python3 run.py fetch --manifest manifest.jsonl --data /data --max-mbps ${DJ_FETCH_MBPS:-25} --gate /data/fetch.ok"
# `touch /data/fetch.grids-only` stops after the first pass, to hand the media
# disk to another job; remove it and run this again for the rest.
passes='$FETCH --grids-only && $FETCH'
[ ! -e /data/fetch.grids-only ] || passes='$FETCH --grids-only'
nohup bash -c "$passes" >fetch.log 2>&1 &
