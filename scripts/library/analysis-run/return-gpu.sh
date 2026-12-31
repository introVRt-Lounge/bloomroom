#!/usr/bin/env bash
# Run on the hypervisor: hand a borrowed GPU back to the VM it came from, keep
# the analysis VM running on what is left, and check the owner sees its card.
# usage: return-gpu.sh <analysis vmid> <hostpci index> <owner vmid>
set -euxo pipefail
run=$1 index=$2 owner=$3
held=/root/dj263.hold
if qm status "$run" | grep -q running; then
    qm shutdown "$run" --timeout 240 --forceStop 1
fi
qm set "$run" --delete "hostpci$index" || true
qm start "$owner"
if [ ! -e "$held" ]; then
    # Leave the host room for the owner: a passthrough VM needs all its memory up front.
    qm set "$run" --memory 49152
    qm start "$run"
fi
for _ in $(seq 1 60); do
    sleep 10
    if qm guest exec "$owner" -- nvidia-smi -L; then
        echo "RETURNED: VM $owner sees its GPU"
        exit
    fi
done
echo "NOT VERIFIED: VM $owner started but its GPU was not confirmed"
exit 1
