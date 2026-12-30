#!/usr/bin/env bash
# (Re)start SongFormer on one GPU and the CPU extras. usage: start-sections.sh <gpu> <extras workers>
# GPUs are numbered as nvidia-smi lists them.
set -euo pipefail
cd "$(dirname "$0")"
pkill -f '[s]ections.py' || true
pkill -f '[e]xtras.py' || true
mkdir -p /data/logs
sleep 2
export CUDA_DEVICE_ORDER=PCI_BUS_ID HF_HOME=/data/hf
CUDA_VISIBLE_DEVICES=$1 nohup /data/venv-songformer/bin/python sections.py manifest.jsonl --data /data >"/data/logs/songformer-$1.log" 2>&1 &
for n in $(seq 0 $(($2 - 1))); do
    OMP_NUM_THREADS=1 nohup nice /data/venv-cpu/bin/python extras.py manifest.jsonl --data /data --shard "$n/$2" >"/data/logs/extras-$n.log" 2>&1 &
done
