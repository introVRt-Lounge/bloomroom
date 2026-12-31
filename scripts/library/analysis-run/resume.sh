#!/usr/bin/env bash
# Pick the run up again after the VM restarts, on however many GPUs it has.
# Install as a boot service with: ./resume.sh --install
set -euo pipefail
cd "$(dirname "$0")"
if [ "${1:-}" = --install ]; then
    sudo tee /etc/systemd/system/library-analysis.service >/dev/null <<UNIT
[Unit]
Description=Resume the library analysis run
After=network-online.target data.mount nvidia-persistenced.service
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
User=$USER
ExecStart=$PWD/resume.sh

[Install]
WantedBy=multi-user.target
UNIT
    sudo systemctl daemon-reload
    sudo systemctl enable library-analysis.service
    exit
fi
./start-fetch.sh
# Two cards: beat grids on the first, SongFormer on the second. One: both share it.
if [ "$(nvidia-smi -L | wc -l)" -ge 2 ]; then
    gpu=1
    ./start-grids.sh 8
else
    gpu=0
    ./start-grids.sh 3
fi
./start-sections.sh $gpu 6
pkill -f '[q]ueue.sh|[s]cale_run.py|[v]ocals.py|[s]cale[.]' || true
nohup ./queue.sh $gpu >>/data/logs/queue.log 2>&1 &
