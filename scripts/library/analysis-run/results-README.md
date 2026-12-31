# Library analysis results (vrchat-jellyfin #263)

Copied from the throwaway analysis VM while it ran. Every file is keyed by the
**Jellyfin item id**. `manifest.jsonl` maps each id to title, artist and
`runtimeTicks`; a record is current while the track's runtime still matches.
The id changes if a file is moved or renamed.

| Path | Format | Made by |
|---|---|---|
| `grids/<id>.json` | beats, bar positions, key, per-beat loudness, as the app's analyser reports them | `beat-this-dbn+librosa` |
| `sections/songformer/<id>.jams` | JAMS, namespace `segment_open` | SongFormer, pinned revision inside |
| `sections/scale/<id>.jams` | JAMS, namespace `segment_open` | SCALE v1.0.0, audio only |
| `embeddings/muq-large-msd-iter-l10-1s/<id>.npy` | NumPy float16, seconds x 1024: MuQ hidden layer 10, 1 s means | OpenMuQ/MuQ-large-msd-iter |
| `raw/beat-this/<id>.npz` | float16 `beatLogits`, `downbeatLogits` at 50 frames a second, and `keyProbabilities` (24 classes) | beat-this, madmom |
| `raw/cnnkey/<id>.npy` | float16 probabilities over 24 keys, where the key pass ran on its own | madmom |
| `raw/songformer/<id>.npz` | float16 `function_logits` (frames x 128) and `boundary_logits` at 8.333 frames a second | SongFormer |
| `raw/scale/<id>.npz` | float16 `function_logits` and `boundary_logits` | SCALE |
| `embeddings/musicfm-msd-l10-1s/<id>.npy` | NumPy float16, MusicFM hidden layer 10, 1 s means | MusicFM |
| `extras/<id>.json` | `madmomKey` (the key to use, #277), Essentia keys (`edma`, `bgate`), EBU R128 loudness, Chromaprint | madmom, Essentia, ffmpeg, fpcalc |
| `vocals/htdemucs/<id>.npy` | NumPy float16, rows of (vocals, mix, drums, bass, other) RMS, 10 per second; electronic-leaning tracks | Demucs htdemucs |

MuQ weights are CC BY-NC 4.0: sections and embeddings are for **non-commercial
use only**.
