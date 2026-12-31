#!/usr/bin/env bash
# Second half of the VM build (#263): the section models and stem separation.
# Separate so that beat grids can start while these compile. Run provision.sh first.
set -euxo pipefail
export UV_VENV_CLEAR=1
rm -rf /data/scale
curl_() { curl -fsSL --retry 3 "$@"; }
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

# Stem separation, for vocal presence.
venv vocals "${TORCH[@]}" demucs==4.0.1 soundfile "${CU[@]}"
# SongFormer (pins from docs/dj-sets.md).
venv songformer "${TORCH[@]}" torchvision==0.22.1 transformers==4.51.1 librosa==0.11.0 numpy==1.25.0 \
    scipy==1.15.2 einops==0.8.1 ema-pytorch==0.7.7 loguru muq==0.1.0 omegaconf x-transformers==2.4.14 \
    msaf==0.1.80 tqdm safetensors huggingface-hub==0.30.1 nnAudio soxr jams==0.3.5 "setuptools<70" "${CU[@]}"

# SCALE, with its CUDA extensions built for Blackwell (compute_120).
SCALE=/data/scale
git clone -q https://github.com/Multimodal-Music-Research-Lab/SCALE "$SCALE"
mkdir -p "$SCALE/checkpoints"
curl_ https://github.com/Multimodal-Music-Research-Lab/SCALE/releases/download/v1.0.0/best.ckpt -o "$SCALE/checkpoints/best.ckpt"
echo "3786bd611a39c58922c99102e0e4ab658bf5e4eae55c2145a3270e0898808763  $SCALE/checkpoints/best.ckpt" | sha256sum -c
$UV venv -q -p /usr/bin/python3.11 /data/venv-scale
(
    export VIRTUAL_ENV=/data/venv-scale CUDA_HOME=/usr/local/cuda-12.8 TORCH_CUDA_ARCH_LIST=12.0 MAX_JOBS=16 \
        PATH=/usr/local/cuda-12.8/bin:/data/venv-scale/bin:$PATH NVCC_APPEND_FLAGS="-gencode arch=compute_120,code=sm_120"
    $UV pip install -q packaging ninja wheel "setuptools<70" numpy==1.25.0
    grep -vE "^(torch|torchaudio|mamba-ssm|causal-conv1d)==" "$SCALE/requirements/scale.txt" > /data/scale-req.txt
    $UV pip install -q -r /data/scale-req.txt "${TORCH[@]}" "${CU[@]}"
    $UV pip install -q --no-build-isolation --no-deps \
        "causal-conv1d @ git+https://github.com/Dao-AILab/causal-conv1d@v1.5.0.post8" \
        "mamba-ssm @ git+https://github.com/state-spaces/mamba@v2.2.4"
    $UV pip install -q --no-deps -e "$SCALE"
)

/data/venv-songformer/bin/python - <<'EOF'
from huggingface_hub import snapshot_download as get
get("ASLP-lab/SongFormer", revision="a75880ed1b7375ac71860ec6c4fc9c899cf99515",
    local_dir="/data/songformer-model", ignore_patterns=["SongFormer.pt", "SongFormer.safetensors"])
get("OpenMuQ/MuQ-large-msd-iter", revision="0562a57814f6f8bbd9fdea0a25921a2fce1a841a")
get("allenai/longformer-base-4096", local_dir="/data/scale/models/longformer-base-4096")
EOF
/data/venv-scale/bin/python "$HOME/run/patch-scale.py" /data/scale "$HOME/run/songformer-analyze.py"
echo SECTIONS DONE
