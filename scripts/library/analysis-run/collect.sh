#!/usr/bin/env bash
# Run on the app's host: move finished beat grids from the analysis VM into the
# app's grid store every few minutes, and keep the HAPI session job meter honest.
# usage: collect.sh <user@vm> <ssh key> <hapi session id> <job key> <tracks to do>
set -euo pipefail
vm=$1 key=$2 session=$3 job=$4 total=$5
here=$(cd "$(dirname "$0")" && pwd)
state=${DJ_RUN_STATE:-$HOME/dj263}
mkdir -p "$state/batches"
remote() { ssh -i "$key" -o ConnectTimeout=15 "$vm" "$@"; }

while true; do
    # A batch is only removed once imported, so a failed import is retried.
    batch="$state/batches/$(date +%s).jsonl"
    if remote 'cd run && python3 run.py export --data /data --seen /data/exported.txt' >"$batch.part"; then
        mv "$batch.part" "$batch"
    fi
    for pending in "$state"/batches/*.jsonl; do
        [ -e "$pending" ] || continue
        if [ -s "$pending" ]; then
            docker exec -i vrchat-jellyfin node -e "$(cat "$here/import-grids.js")" <"$pending" | tee -a "$state/import.log" || continue
        fi
        mv "$pending" "$pending.imported"
    done
    read -r ok bad gone running < <(remote 'cd /data; echo "$(ls grids | grep -c "json$") $(ls grids | grep -c "err$") $(ls fetch-errors | wc -l) $(pgrep -fc "[r]un.py (grids|fetch)")"') || {
        sleep 120
        continue
    }
    done_=$((ok + bad + gone))
    hapi job update "$session" "$job" --done "$done_" --total "$total" \
        --detail "BPM/key: $ok done, $bad damaged or unreadable, $gone missing from disk" >/dev/null || true
    echo "$(date -Is) ok=$ok bad=$bad gone=$gone running=$running" >>"$state/collect.log"
    if [ "$running" = 0 ]; then
        [ "$done_" -ge "$total" ]
        exit
    fi
    sleep 300
done
