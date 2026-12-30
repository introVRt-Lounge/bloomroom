#!/usr/bin/env bash
# Build a throwaway Debian 12 VM into a library-analysis host (#263).
# Needs: a second, empty disk (/dev/sdb) for audio and results; sudo.
# No GPU is needed to run this; the NVIDIA driver is installed ready for one.
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive

if ! mountpoint -q /data; then
    sudo mkfs.ext4 -q -m 0 /dev/sdb
    sudo mkdir -p /data
    echo "$(sudo blkid -o export /dev/sdb | grep '^UUID=') /data ext4 defaults,noatime 0 2" | sudo tee -a /etc/fstab
    sudo mount /data
    sudo chown "$USER" /data
fi

curl_() { curl -fsSL --retry 3 "$@"; }
sudo apt-get update -qq
sudo apt-get install -y -qq curl gpg git build-essential python3-dev python3-venv ffmpeg \
    libchromaprint-tools sqlite3 jq linux-headers-amd64 tmux >/dev/null
curl_ https://developer.download.nvidia.com/compute/cuda/repos/debian12/x86_64/cuda-keyring_1.1-1_all.deb -o /tmp/cuda-keyring.deb
sudo dpkg -i /tmp/cuda-keyring.deb
rm /tmp/cuda-keyring.deb
sudo apt-get update -qq
sudo apt-get install -y -qq nvidia-open cuda-toolkit-12-8 >/dev/null

python3 -m venv /data/boot
/data/boot/bin/pip install -q uv
UV=/data/boot/bin/uv
export UV_CACHE_DIR=/data/uv-cache HF_HOME=/data/hf
CU=(--extra-index-url https://download.pytorch.org/whl/cu128 --index-strategy unsafe-best-match)
TORCH=(torch==2.7.1 torchaudio==2.7.1)
MADMOM="madmom @ git+https://github.com/CPJKU/madmom.git@27f032e8947204902c675e5e341a3faf5dc86dae"

venv() { # name, then packages
    local dir=/data/venv-$1; shift
    $UV venv -q -p /usr/bin/python3.11 "$dir"
    VIRTUAL_ENV=$dir $UV pip install -q "$@"
}
build_deps() {
    local dir=/data/venv-$1; shift
    $UV venv -q -p /usr/bin/python3.11 "$dir"
    VIRTUAL_ENV=$dir $UV pip install -q Cython numpy "setuptools<70" wheel
    VIRTUAL_ENV=$dir $UV pip install -q --no-build-isolation "$MADMOM"
    VIRTUAL_ENV=$dir $UV pip install -q "$@"
}

# CPU: madmom grids, keys (librosa and Essentia), loudness, fingerprints.
build_deps cpu librosa soundfile essentia
# GPU beat grids.
build_deps beat "${TORCH[@]}" beat-this librosa soundfile soxr rotary-embedding-torch "${CU[@]}"
echo PROVISION DONE
