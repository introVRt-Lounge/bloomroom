#!/usr/bin/env bash
# SCALE, then vocal mapping, on one GPU. A card with room beside SongFormer runs
# SCALE at once, on a capped share; a smaller one waits for SongFormer. Run in the
# background after start-sections.sh. usage: queue.sh <gpu, as nvidia-smi lists it>
set -euo pipefail
cd "$(dirname "$0")"
export CUDA_DEVICE_ORDER=PCI_BUS_ID CUDA_VISIBLE_DEVICES=$1 HF_HOME=/data/hf
scale() { /data/venv-songformer/bin/python scale_run.py manifest.jsonl --data /data >>/data/logs/scale.log 2>&1; }
if [ "$(nvidia-smi -i "$1" --query-gpu=memory.total --format=csv,noheader,nounits)" -gt 24000 ]; then
    SCALE_GPU_SHARE=0.35 scale
fi
# Twice, so that a restart of SongFormer is not mistaken for its end.
while pgrep -f '[s]ections.py' >/dev/null || { sleep 30; pgrep -f '[s]ections.py' >/dev/null; }; do
    sleep 60
done
scale # whatever arrived since, with the card to itself
/data/venv-vocals/bin/python vocals.py manifest.jsonl --data /data >>/data/logs/vocals.log 2>&1
