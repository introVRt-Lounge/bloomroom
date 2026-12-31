#!/usr/bin/env bash
# Run on the hypervisor: take the RTX 5090 away from the analysis run, or give it
# back. Nothing gives it back on its own.
#
#   5090.sh release   stop the run and leave the card free (takes about a minute)
#   5090.sh resume    attach the card again and carry on where it stopped
#   5090.sh status
#
# Safe at any point: results are renamed into place whole, so a stop costs only
# the tracks in flight.
set -euo pipefail
# Settings for your machines: an untracked host.env beside this script (see
# host.env.example), or the file named by ANALYSIS_RUN_ENV.
config=${ANALYSIS_RUN_ENV:-$(dirname "$0")/host.env}
# shellcheck source=/dev/null
[ -f "$config" ] && . "$config"
cd /
VM=${DJ_RUN_VMID:?set it in $config}
CARD=${DJ_RUN_GPU:?set it in $config}
HOLD=/root/dj263.hold

holder() { # running VMs that have the card
    for conf in /etc/pve/qemu-server/*.conf; do
        id=$(basename "$conf" .conf)
        sed '/^\[/q' "$conf" | grep -q "^hostpci.*$CARD" && qm status "$id" | grep -q running && echo "$id"
    done
    true
}
detach() { # every GPU this VM holds: a released run borrows nothing
    for key in $(qm config $VM | awk -F: '/^hostpci/ {print $1}'); do
        qm set $VM --delete "$key"
    done
}

case "${1:-status}" in
release)
    touch $HOLD
    if qm status $VM | grep -q running; then
        qm shutdown $VM --timeout 90 --forceStop 1
    fi
    detach
    echo "RELEASED: the 5090 is free (holder: $(holder | tr '\n' ' ')). Start your VM as usual."
    ;;
resume)
    busy=$(holder | grep -vx $VM || true)
    if [ -n "$busy" ]; then
        echo "NOT RESUMED: VM $busy is running with the 5090. Shut it down first."
        exit 1
    fi
    if qm status $VM | grep -q running && qm config $VM | grep -q "^hostpci.*$CARD"; then
        echo "Already running with the 5090."
        exit
    fi
    if qm status $VM | grep -q running; then
        qm shutdown $VM --timeout 90 --forceStop 1
    fi
    detach
    qm set $VM --hostpci1 $CARD,pcie=1 --memory 49152
    qm start $VM
    rm -f $HOLD
    echo "RESUMED: the analysis VM has the 5090 and restarts its jobs as it boots."
    ;;
status)
    echo "released: $([ -e $HOLD ] && echo yes || echo no)"
    echo "analysis VM: $(qm status $VM | awk '{print $2}')"
    echo "5090 held by running VM: $(holder | tr '\n' ' ')"
    ;;
*)
    echo "usage: $0 release|resume|status" >&2
    exit 2
    ;;
esac
