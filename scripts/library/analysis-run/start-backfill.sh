#!/usr/bin/env bash
# (Re)start the raw-output backfill on one GPU with room for it.
# usage: start-backfill.sh <gpu, as nvidia-smi lists it> [key workers, default 8]
# Run after start-sections.sh, which stops every sections.py, this one included.
set -euo pipefail
cd "$(dirname "$0")"
pkill -KILL -f '[b]ackfill.py (beat|cnnkey)|[s]ections.py .*/data/backfill' || true
sleep 1
# SongFormer's records and section maps go to a directory of their own, so the
# published ones stay as they are; its raw outputs land with the run's.
mkdir -p /data/backfill/grids /data/raw /data/embeddings /data/logs
for shared in audio fetch-errors raw embeddings; do
    ln -sfn "/data/$shared" "/data/backfill/$shared"
done
python3 backfill.py sections manifest.jsonl --data /data >/data/backfill/manifest.jsonl
export CUDA_DEVICE_ORDER=PCI_BUS_ID HF_HOME=/data/hf
CUDA_VISIBLE_DEVICES=$1 nohup /data/venv-songformer/bin/python sections.py /data/backfill/manifest.jsonl \
    --data /data/backfill >>/data/logs/backfill-songformer.log 2>&1 &
CUDA_VISIBLE_DEVICES=$1 OMP_NUM_THREADS=2 nohup /data/venv-beat/bin/python backfill.py beat manifest.jsonl \
    --data /data >>/data/logs/backfill-beat.log 2>&1 &
keys=${2:-8}
for n in $(seq 0 $((keys - 1))); do
    OMP_NUM_THREADS=1 nohup nice /data/venv-cpu/bin/python backfill.py cnnkey manifest.jsonl \
        --data /data --shard "$n/$keys" >>/data/logs/backfill-keys.log 2>&1 &
done
