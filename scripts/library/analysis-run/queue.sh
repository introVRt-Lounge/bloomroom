#!/usr/bin/env bash
# What one GPU does after SongFormer: SCALE, then vocal mapping. Run in the
# background after start-sections.sh. usage: queue.sh <gpu, as nvidia-smi lists it>
set -euo pipefail
cd "$(dirname "$0")"
export CUDA_DEVICE_ORDER=PCI_BUS_ID CUDA_VISIBLE_DEVICES=$1 HF_HOME=/data/hf
# Twice, so that a restart of SongFormer is not mistaken for its end.
while pgrep -f '[s]ections.py' >/dev/null || { sleep 30; pgrep -f '[s]ections.py' >/dev/null; }; do
    sleep 60
done
/data/venv-songformer/bin/python scale_run.py manifest.jsonl --data /data >>/data/logs/scale.log 2>&1
/data/venv-vocals/bin/python vocals.py manifest.jsonl --data /data >>/data/logs/vocals.log 2>&1
