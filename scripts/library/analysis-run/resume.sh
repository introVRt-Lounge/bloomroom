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
# Every writer renames a finished file into place, so killing outright is safe,
# and a gentle stop is not: a terminated ffmpeg hands on half a track.
KillSignal=SIGKILL
User=$USER
ExecStart=$PWD/resume.sh

[Install]
WantedBy=multi-user.target
UNIT
    sudo systemctl daemon-reload
    sudo systemctl enable library-analysis.service
    exit
fi
# A power cut can leave empty files, and a kill leaves partial ones: both get redone.
find /data/audio /data/grids /data/extras /data/sections /data/embeddings /data/vocals /data/raw \
    -type f \( -empty -o -name '*.part' -o -name '*.part.npy' -o -name '*.part.npz' \) -delete 2>/dev/null || true
pkill -KILL -f '[q]ueue.sh|[m]admom_run.py|[s]cale_run.py|[v]ocals.py|scale[.](preprocess|infer)' || true
./start-fetch.sh
# The audio server for a borrowed GPU (remote_vocals.py), in a unit of its own:
# stopping this one must not take it down, and it comes back if it dies.
if [ -s /data/remote-vocals.token ] && ! systemctl is-active -q vocals-server; then
    sudo systemd-run --unit=vocals-server --uid="$USER" --collect -p Restart=always -p WorkingDirectory="$PWD" \
        /data/venv-cpu/bin/python remote_vocals.py serve --data /data --manifest manifest.jsonl
fi
gpus=$(nvidia-smi -L 2>/dev/null | grep -c '^GPU' || true)
left=$(python3 run.py pending --manifest manifest.jsonl --data /data)
[ -e /data/fetch.hold ] && left=0 # no new audio: the grid card is free for SongFormer
# Two cards: beat grids on the first while any are left, SongFormer on the other
# (or on both). One: they share it. None (card released): fetch and CPU work only.
case "$gpus" in
0) OMP_NUM_THREADS=1 ./start-sections.sh "" 4; ./start-madmom.sh; exit ;;
1) gpu=0 songformer=0 grids=3 ;;
*) gpu=1 songformer=1 grids=8 ;;
esac
if [ "$left" -gt 0 ]; then
    ./start-grids.sh $grids
elif [ "$gpus" -ge 2 ]; then
    songformer=1,0
fi
# Once no grids are left, the first card goes to the raw outputs still missing
# (backfill.py). SongFormer keeps off it while it has records to redo; the beat
# pass also waits there for audio a later fetch brings.
backfill=
if [ "$left" -eq 0 ] && [ "$gpus" -ge 2 ]; then
    backfill=0
    [ -z "$(python3 backfill.py sections manifest.jsonl --data /data | head -c 1)" ] || songformer=1
fi
# The backfill's beat model fills its card: SongFormer does not share it.
[ -z "$backfill" ] || songformer=1
./start-sections.sh $songformer 6
./start-madmom.sh
[ -z "$backfill" ] || ./start-backfill.sh $backfill
nohup ./queue.sh $gpu >>/data/logs/queue.log 2>&1 &
