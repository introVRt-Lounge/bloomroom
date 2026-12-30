#!/usr/bin/env python3
"""
Offline music-structure analysis for DJ cue points (#256).

Runs SongFormer (https://github.com/ASLP-lab/SongFormer) over a list of tracks
and writes one JAMS file per track (https://jams.readthedocs.io, namespace
`segment_open`), holding every labelled section the model reported. Bakes read
those files and never run the model; see docs/dj-sets.md.

Licence: SongFormer is CC BY 4.0, but it depends on MuQ weights released
CC BY-NC 4.0. Running this, and using its output, is for NON-COMMERCIAL use.

This needs about 15 GB of RAM and roughly a minute of 16 cores per track. Do
not run it on the media server.

    songformer-analyze.py --model-dir ./songformer --out ./dj-sections tracks.json

tracks.json: [{"itemId": "...", "runtimeTicks": 123, "path": "a.flac",
               "title": "...", "artist": "..."}, ...]
`path` is relative to the manifest. Tracks already written by the same model
revision for the same runtime are skipped, so an interrupted run resumes.
"""

import argparse
import json
import os
import sys
import time

MODEL = "songformer"
REPO = "ASLP-lab/SongFormer"
# Pinned, and written into every record so results can be traced to the weights.
REVISION = "a75880ed1b7375ac71860ec6c4fc9c899cf99515"


def is_current(out_path, ticks):
    try:
        with open(out_path, encoding="utf-8") as handle:
            doc = json.load(handle)
        meta = doc["annotations"][0]["annotation_metadata"]
        stored = doc["file_metadata"]["identifiers"]["jellyfin_runtime_ticks"]
        return meta["annotation_tools"] == MODEL and meta["version"] == REVISION and stored == ticks
    except (OSError, ValueError, KeyError, IndexError):
        return False


def to_jams(jams, track, sections):
    ticks = str(track.get("runtimeTicks") or 0)
    duration = int(ticks) / 1e7 or max(row["end"] for row in sections)
    doc = jams.JAMS()
    doc.file_metadata.duration = duration
    doc.file_metadata.title = track.get("title") or ""
    doc.file_metadata.artist = track.get("artist") or ""
    doc.file_metadata.identifiers = jams.Sandbox(
        jellyfin_item_id=track["itemId"], jellyfin_runtime_ticks=ticks
    )
    annotation = jams.Annotation(namespace="segment_open", duration=duration)
    annotation.annotation_metadata = jams.AnnotationMetadata(
        annotation_tools=MODEL,
        version=REVISION,
        data_source="program",
        annotation_rules="Weights depend on MuQ (CC BY-NC 4.0): non-commercial use only.",
    )
    for row in sections:
        annotation.append(
            time=float(row["start"]),
            duration=max(0.0, float(row["end"]) - float(row["start"])),
            value=str(row["label"]),
            confidence=None,
        )
    doc.annotations.append(annotation)
    return doc


def use_fused_attention(torch):
    """
    Let MuQ's rotary attention fit a 16 GB card. transformers builds the whole
    frames-by-frames score matrix (about 20 GB for a 420 s window); PyTorch's
    scaled_dot_product_attention computes the same thing without holding it.
    """
    from transformers.models.wav2vec2_conformer.modeling_wav2vec2_conformer import (
        Wav2Vec2ConformerSelfAttention as Attention,
    )

    original = Attention.forward

    def forward(self, hidden_states, attention_mask=None, relative_position_embeddings=None, output_attentions=False):
        if self.position_embeddings_type != "rotary" or attention_mask is not None or output_attentions:
            return original(self, hidden_states, attention_mask, relative_position_embeddings, output_attentions)
        batch = hidden_states.size(0)
        rotated = self._apply_rotary_embedding(hidden_states, relative_position_embeddings)

        def heads(x):
            return x.view(batch, -1, self.num_heads, self.head_size).transpose(1, 2)

        out = torch.nn.functional.scaled_dot_product_attention(
            heads(self.linear_q(rotated)), heads(self.linear_k(rotated)), heads(self.linear_v(hidden_states))
        )
        out = out.transpose(1, 2).reshape(batch, -1, self.num_heads * self.head_size)
        return self.linear_out(out), None

    Attention.forward = forward


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("manifest")
    parser.add_argument("--model-dir", required=True, help="where the model is, or is downloaded to")
    parser.add_argument("--out", required=True, help="directory of <itemId>.jams files")
    parser.add_argument("--threads", type=int, default=os.cpu_count())
    args = parser.parse_args()

    with open(args.manifest, encoding="utf-8") as handle:
        tracks = json.load(handle)
    base = os.path.dirname(os.path.abspath(args.manifest))
    os.makedirs(args.out, exist_ok=True)

    pending = []
    for track in tracks:
        item = str(track["itemId"])
        if not item.isalnum():
            sys.exit(f"refusing itemId that is not alphanumeric: {item!r}")
        out_path = os.path.join(args.out, f"{item}.jams")
        if not is_current(out_path, str(track.get("runtimeTicks") or 0)):
            pending.append((track, out_path))
    print(f"{len(pending)} to analyse, {len(tracks) - len(pending)} already current", flush=True)
    if not pending:
        return

    model_dir = os.path.abspath(args.model_dir)
    from huggingface_hub import snapshot_download

    snapshot_download(
        REPO,
        revision=REVISION,
        local_dir=model_dir,
        ignore_patterns=["SongFormer.pt", "SongFormer.safetensors"],
    )
    sys.path.append(model_dir)
    os.environ["SONGFORMER_LOCAL_DIR"] = model_dir
    import jams
    import torch
    from transformers import AutoModel

    torch.set_num_threads(args.threads)
    model = AutoModel.from_pretrained(model_dir, trust_remote_code=True, low_cpu_mem_usage=False).eval()
    if torch.cuda.is_available():
        use_fused_attention(torch)
        model = model.to("cuda")

    failed = 0
    for track, out_path in pending:
        started = time.time()
        try:
            with torch.no_grad():
                sections = model(os.path.join(base, track["path"]))
            part = f"{out_path}.part"
            to_jams(jams, track, sections).save(part, fmt="jams")
            os.replace(part, out_path)
        except Exception as error:  # one bad file must not end a long run
            failed += 1
            print(f"FAILED {track['itemId']}: {error}", flush=True)
            continue
        print(
            f"{track['itemId']} {time.time() - started:.0f} s wall, "
            f"{int(track.get('runtimeTicks') or 0) / 1e7:.0f} s audio, {len(sections)} sections",
            flush=True,
        )
    if failed:
        sys.exit(f"{failed} track(s) failed")


if __name__ == "__main__":
    main()
