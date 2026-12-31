#!/usr/bin/env bash
# madmom beats and activations on spare CPU, behind everything else (#355).
# Fewer workers while SongFormer runs: at 14 it and SCALE measurably slowed,
# niced or not. usage: start-madmom.sh
set -euo pipefail
cd "$(dirname "$0")"

spawn() {
    pkill -KILL -f '[m]admom_run.py' || true
    for i in $(seq 0 $(($1 - 1))); do
        OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 CUDA_VISIBLE_DEVICES= \
            nohup nice -n 19 /data/venv-cpu/bin/python madmom_run.py manifest.jsonl --data /data --shard "$i/$1" \
            </dev/null >>/data/logs/madmom-"$i".log 2>&1 &
    done
}
songformer() { pgrep -f '[s]ections.py' >/dev/null; }

if [ "${1:-}" = after-songformer ]; then
    while songformer; do sleep 60; done
    spawn 10
    exit
fi
pkill -KILL -f '[s]tart-madmom.sh after-songformer' || true
if songformer; then
    spawn 6
    nohup ./start-madmom.sh after-songformer </dev/null >>/data/logs/madmom-0.log 2>&1 &
else
    spawn 10
fi
