#!/usr/bin/env bash
# Run on the media host while the fetcher is working: allow it to read the media
# disk only while that disk is cool. The fetcher needs a recent /data/fetch.ok, so
# it also stops if this script, the link or the temperature reading fails.
# usage: thermal-gate.sh <user@vm> <ssh key> [media mount point]
set -uo pipefail
vm=$1 key=$2 mount=${3:-/mnt/drives/media_10tb}
PAUSE_ABOVE=${DJ_PAUSE_ABOVE:-58}
RESUME_BELOW=${DJ_RESUME_BELOW:-52}

# The device name changes when a USB disk drops and returns, so look it up each time.
temperature() {
    local part disk
    part=$(findmnt -n -o SOURCE "$mount") && disk=$(lsblk -no pkname "$part") || return 1
    sudo -n smartctl -A -d sat "/dev/$disk" | awk '$1 == 194 {print $10; found = 1} END {exit !found}'
}

cool=no
while true; do
    t=$(temperature) || t=
    was=$cool
    if [ -z "$t" ] || [ "$t" -gt "$PAUSE_ABOVE" ]; then
        cool=no
    elif [ "$t" -lt "$RESUME_BELOW" ]; then
        cool=yes
    fi
    [ "$was" = "$cool" ] || echo "$(date -Is) disk ${t:-unreadable} C: fetch $([ $cool = yes ] && echo allowed || echo paused)"
    if [ $cool = yes ]; then
        cmd='touch /data/fetch.ok'
    else
        cmd='rm -f /data/fetch.ok'
    fi
    ssh -i "$key" -o ConnectTimeout=10 "$vm" "$cmd" || echo "$(date -Is) VM unreachable"
    echo "$(date -Is) ${t:-?} C $cool" >"${DJ_GATE_STATUS:-$HOME/dj263/thermal.status}"
    sleep 30
done
