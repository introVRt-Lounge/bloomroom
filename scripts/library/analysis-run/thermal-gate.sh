#!/usr/bin/env bash
# Run on the media host while the fetcher is working: allow it to read the media
# disk only while that disk is cool. The fetcher needs a recent /data/fetch.ok, so
# it also stops if this script, the link or the temperature reading fails.
# Should the disk pass the ceiling once reading has been allowed, pausing has not
# been enough: hold the fetcher and exit nonzero, for a person to look.
# usage: thermal-gate.sh <user@vm> <ssh key> [media mount point]
set -uo pipefail
# Settings for your machines: an untracked host.env beside this script (see
# host.env.example), or the file named by ANALYSIS_RUN_ENV.
config=${ANALYSIS_RUN_ENV:-$(dirname "$0")/host.env}
# shellcheck source=/dev/null
[ -f "$config" ] && . "$config"
vm=$1 key=$2 mount=${3:-${DJ_MEDIA_MOUNT:?set it in $config or pass it}}
PAUSE_ABOVE=${DJ_PAUSE_ABOVE:-58}
RESUME_BELOW=${DJ_RESUME_BELOW:-52}
STOP_ABOVE=${DJ_STOP_ABOVE:-62}

# The device name changes when a USB disk drops and returns, so look it up each time.
temperature() {
    local part disk
    part=$(findmnt -n -o SOURCE "$mount") && disk=$(lsblk -no pkname "$part") || return 1
    sudo -n smartctl -A -d sat "/dev/$disk" | awk '$1 == 194 {print $10; found = 1} END {exit !found}'
}

cool=no
allowed_once=no
while true; do
    t=$(temperature) || t=
    if [ $allowed_once = yes ] && [ -n "$t" ] && [ "$t" -gt "$STOP_ABOVE" ]; then
        ssh -i "$key" -o ConnectTimeout=10 "$vm" "rm -f /data/fetch.ok; touch /data/fetch.hold; pkill -KILL -f '[r]un.py fetch'; true" ||
            echo "$(date -Is) VM unreachable: the fetcher stops by itself without a fresh fetch.ok"
        echo "$(date -Is) disk $t C is above $STOP_ABOVE C: fetch held"
        exit 3
    fi
    was=$cool
    if [ -z "$t" ] || [ "$t" -gt "$PAUSE_ABOVE" ]; then
        cool=no
    elif [ "$t" -lt "$RESUME_BELOW" ]; then
        cool=yes
    fi
    [ $cool = no ] || allowed_once=yes
    [ "$was" = "$cool" ] || echo "$(date -Is) disk ${t:-unreadable} C: fetch $([ $cool = yes ] && echo allowed || echo paused)"
    if [ $cool = yes ]; then
        cmd='touch /data/fetch.ok'
    else
        cmd='rm -f /data/fetch.ok'
    fi
    ssh -i "$key" -o ConnectTimeout=10 "$vm" "$cmd" || echo "$(date -Is) VM unreachable"
    echo "$(date -Is) ${t:-?} C $cool" >"${DJ_GATE_STATUS:-$HOME/dj263/thermal.status}"
    sleep ${DJ_GATE_EVERY:-30}
done
