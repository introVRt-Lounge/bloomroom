#!/usr/bin/env bash
# (Re)start SongFormer, the CPU extras and the CNN key pass.
# usage: start-sections.sh <GPUs for SongFormer, e.g. 1 or 0,1> <extras workers> [key workers, default 14]
# GPUs are numbered as nvidia-smi lists them.
set -euo pipefail
cd "$(dirname "$0")"
pkill -KILL -f '[s]ections.py' || true
pkill -KILL -f '[e]xtras.py' || true
mkdir -p /data/logs
sleep 2
export CUDA_DEVICE_ORDER=PCI_BUS_ID HF_HOME=/data/hf
IFS=, read -ra gpus <<<"$1" # empty: no GPU, CPU extras only
for i in "${!gpus[@]}"; do
    CUDA_VISIBLE_DEVICES=${gpus[$i]} nohup /data/venv-songformer/bin/python sections.py manifest.jsonl \
        --data /data --shard "$i/${#gpus[@]}" >>"/data/logs/songformer-${gpus[$i]}.log" 2>&1 &
done
for n in $(seq 0 $(($2 - 1))); do
    OMP_NUM_THREADS=1 nohup nice /data/venv-cpu/bin/python extras.py manifest.jsonl --data /data --shard "$n/$2" >"/data/logs/extras-$n.log" 2>&1 &
done
for n in $(seq 0 $((${3:-14} - 1))); do
    OMP_NUM_THREADS=1 nohup nice /data/venv-cpu/bin/python extras.py manifest.jsonl --data /data --keys --shard "$n/${3:-14}" >"/data/logs/keys-$n.log" 2>&1 &
done
