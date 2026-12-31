#!/usr/bin/env bash
# Run on the app's host: every few minutes, move finished beat grids from the
# analysis VM into the app's grid store, copy the other results to durable
# storage, and keep the HAPI session job meter honest. Exits when the named phase
# is complete.
# usage: collect.sh grids|sections <user@vm> <ssh key> <hapi session id> <job key> <tracks to do>
set -euo pipefail
# Settings for your machines: an untracked host.env beside this script (see
# host.env.example), or the file named by ANALYSIS_RUN_ENV.
config=${ANALYSIS_RUN_ENV:-$(dirname "$0")/host.env}
# shellcheck source=/dev/null
[ -f "$config" ] && . "$config"
phase=$1 vm=$2 key=$3 session=$4 job=$5 total=$6
here=$(cd "$(dirname "$0")" && pwd)
state=${DJ_RUN_STATE:-$HOME/dj263}
keep=${DJ_RUN_RESULTS:?set it in $config}
# A second copy, on another physical disk.
copy=${DJ_RUN_COPY:?set it in $config}
mkdir -p "$state/batches" "$keep" "$copy"
cp "$here/results-README.md" "$keep/README.md"
remote() { ssh -i "$key" -o ConnectTimeout=15 "$vm" "$@"; }

while true; do
    rsync -a --exclude '*.part' --exclude '*.part.npy' --exclude '*.part.npz' --exclude '*.err' -e "ssh -i $key -o ConnectTimeout=15" \
        "$vm:/data/grids" "$vm:/data/sections" "$vm:/data/embeddings" "$vm:/data/extras" "$vm:/data/vocals" "$vm:/data/raw" \
        "$vm:run/manifest.jsonl" "$keep/" 2>>"$state/collect.log" || true
    rsync -a "$keep/" "$copy/" 2>>"$state/collect.log" || true
    # Section maps into the app: SongFormer where bakes read them (#256), SCALE
    # beside it, so an export can take either (DJ_SECTIONS_DIR).
    for model in songformer:dj-sections scale:dj-sections-scale; do
        maps="$keep/sections/${model%:*}" sent="$state/${model%:*}.sent"
        [ -d "$maps" ] || continue
        touch "$sent"
        (cd "$maps" && find . -name '*.jams' -printf '%f\n') | sort >"$sent.now"
        comm -23 "$sent.now" "$sent" >"$sent.new"
        if [ -s "$sent.new" ] &&
            tar -C "$maps" -cf - -T "$sent.new" |
                docker exec -i vrchat-jellyfin sh -c "mkdir -p /data/${model#*:} && tar -xof - -C /data/${model#*:}"; then
            sort -u -o "$sent" "$sent" "$sent.new"
        fi
    done
    # A batch is only removed once imported, so a failed import is retried.
    batch="$state/batches/$(date +%s).jsonl"
    if [ -d "$keep/grids" ]; then
        python3 "$here/run.py" export --data "$keep" --seen "$state/imported.txt" >"$batch.part" && mv "$batch.part" "$batch"
    fi
    for pending in "$state"/batches/*.jsonl; do
        [ -e "$pending" ] || continue
        if [ -s "$pending" ]; then
            docker exec -i vrchat-jellyfin node -e "$(cat "$here/import-grids.js")" <"$pending" | tee -a "$state/import.log" || continue
        fi
        mv "$pending" "$pending.imported"
    done
    # CNN keys, onto grids that are already in (#277). Seen ids are recorded as
    # they are read, so a failed import is retried from the saved batch.
    if [ -d "$keep/extras" ]; then
        python3 "$here/run.py" keys --data "$keep" --seen "$state/keyed.txt" >>"$state/keys.pending" || true
    fi
    if [ -s "$state/keys.pending" ]; then
        docker exec -i vrchat-jellyfin node -e "$(cat "$here/import-keys.js")" <"$state/keys.pending" \
            | tee -a "$state/import.log" && : >"$state/keys.pending" || true
    fi
    # Loudness, so the review screen can plan without reading audio (#305).
    if [ -d "$keep/extras" ]; then
        python3 "$here/run.py" loudness --data "$keep" --seen "$state/levelled.txt" >>"$state/loudness.pending" || true
    fi
    if [ -s "$state/loudness.pending" ]; then
        docker exec -i vrchat-jellyfin node -e "$(cat "$here/import-loudness.js")" <"$state/loudness.pending" \
            | tee -a "$state/import.log" && : >"$state/loudness.pending" || true
    fi

    read -r ok bad gone sections extras < <(remote 'cd /data; echo "$(ls grids | grep -c "json$") $(ls grids | grep -c "err$") $(ls fetch-errors | wc -l) $(ls sections/songformer 2>/dev/null | grep -c "jams$") $(ls extras 2>/dev/null | grep -c "json$")"') || {
        hapi job update "$session" "$job" --detail "analysis VM off: 5090 released, or the host is down" >/dev/null || true
        sleep 120
        continue
    }
    if [ "$phase" = grids ]; then
        done_=$((ok + bad + gone))
        detail="BPM/key: $ok done, $bad damaged or unreadable, $gone missing from disk; sections $sections"
    else
        done_=$sections
        cnn=$(remote 'grep -l madmomKey /data/extras/*.json 2>/dev/null | wc -l') || true
        read -r scale vocals < <(remote 'cd /data; echo "$(ls sections/scale 2>/dev/null | grep -c "jams$") $(ls vocals/htdemucs 2>/dev/null | grep -c "npy$")"') || true
        detail="SongFormer $sections, SCALE ${scale:-0}, vocals ${vocals:-0}, keys/loudness $extras, CNN key ${cnn:-0}, $gone missing from disk"
    fi
    hapi job update "$session" "$job" --done "$done_" --total "$total" --detail "$detail" >/dev/null || true
    echo "$(date -Is) phase=$phase done=$done_ ok=$ok bad=$bad gone=$gone sections=$sections extras=$extras" >>"$state/collect.log"
    if [ "$phase" = grids ]; then
        # Finished when the workers have nothing left and have exited.
        left=$(remote 'pgrep -fc "[r]un.py grids" || true')
        [ "$left" = 0 ] && [ "$done_" -ge $((total * 99 / 100)) ] && exit 0
    elif ! remote 'pgrep -f "[s]ections.py|[e]xtras.py|[q]ueue.sh" >/dev/null'; then
        [ "$done_" -ge $((total * 98 / 100)) ]
        exit
    fi
    sleep 300
done
