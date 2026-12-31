#!/usr/bin/env bash
# Start the GPU beat-grid workers. Safe to run again: it replaces them.
# usage: start-grids.sh <workers on GPU 0> [<workers on GPU 1> ...]
set -euo pipefail
cd "$(dirname "$0")"
pkill -KILL -f '[r]un.py grids' || true
sleep 2
rm -rf /data/claims
mkdir -p /data/claims /data/logs
export CUDA_DEVICE_ORDER=PCI_BUS_ID DJ_ANALYZE_TRACKER=beat-this OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 NUMBA_NUM_THREADS=1
gpu=0
for count in "$@"; do
    for n in $(seq 1 "$count"); do
        CUDA_VISIBLE_DEVICES=$gpu nohup /data/venv-beat/bin/python run.py grids \
            --manifest manifest.jsonl --data /data > "/data/logs/grids-$gpu-$n.log" 2>&1 &
    done
    gpu=$((gpu + 1))
done
