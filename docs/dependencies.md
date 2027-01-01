# Dependencies

What Bloomroom is built from, how each piece is obtained, and which version. Licences for what the published images carry are in [licenses/THIRD_PARTY_NOTICES.md](../licenses/THIRD_PARTY_NOTICES.md); the exact version of every package in one image is inside it at `/app/THIRD_PARTY_PACKAGES.txt`.

**Nothing is vendored.** This repository holds no copy of third-party source code. `scripts/lumibake-bake-server.py` is Bloomroom's own small baker server, now superseded by the one in LumiBake and still used by a test.

## Inside the app image (`ghcr.io/introvrt-lounge/bloomroom`)

| Component | Version | Pinned how |
| --- | --- | --- |
| Node.js on Alpine | 24 | base image tag `node:24-alpine` |
| FFmpeg used for bakes (`ffmpeg-static`) | FFmpeg 6.0, package 5.2.0 | `package-lock.json` |
| FFprobe (`ffprobe-static`) | FFprobe 4.0.2 on Linux, package 3.1.0 | `package-lock.json` |
| FFmpeg from Alpine, used by yt-dlp | the Alpine release's | not pinned |
| yt-dlp | latest at image build | not pinned |
| npm packages | see `package.json` | `package-lock.json` |

The Discord Activity also carries [Butterchurn](https://github.com/jberg/butterchurn)
(3.0 beta, MIT) and presets converted from
[Cream of the Crop](https://github.com/projectM-visualizer/presets-cream-of-the-crop)
for visuals drawn in the listener's browser.

## Inside the analyser image (`ghcr.io/introvrt-lounge/bloomroom-dj-analyze`)

Separate because madmom and librosa need scipy and numba, which the Alpine app image cannot install without compiling them.

| Component | Version | Pinned how |
| --- | --- | --- |
| Python on Debian | 3.11, bookworm | base image tag |
| madmom code and model files | commit `27f032e8947204902c675e5e341a3faf5dc86dae` | `docker/Dockerfile.dj-analyze` |
| librosa, numpy, soundfile | latest at image build | not pinned |

**The madmom models make DJ analysis non-commercial only.** See [licence limits](dj-sets.md#licence-limits).

## Separate services you run

Bloomroom talks to these over the network and ships none of them.

| Service | Needed for | How Bloomroom finds it |
| --- | --- | --- |
| [Jellyfin](https://jellyfin.org) | everything | `JELLYFIN_HOST` |
| [LumiBake](https://github.com/heavygee/lumibake) on an NVIDIA host | MilkDrop visuals | `LUMIBAKE_BAKE_URLS`, or a local binary in `LUMIBAKE_BIN` |
| DJ analyser (image above) | beat matched and continuous mixes | `DJ_ANALYZE_URLS` |
| Radarr, Lidarr | movie and album requests | `RADARR_URL`, `LIDARR_URL` |
| S3 compatible object storage (OCI) | HLS fan-out, Watch Together | `OCI_*` |
| [dffmpeg](https://github.com/brwyatt/dffmpeg) | spreading fan-out encodes | `DFFMPEG_*` |
| Cloudflare Access | sign-in and Discord identity | in front of the app |

The app also calls public APIs: ListenBrainz and MusicBrainz for radio and versions, the YouTube Data API if you set a key, and Discord webhooks and Widgetbot if you configure them. Fonts load from Google Fonts in the browser.

### What LumiBake brings

[projectM](https://github.com/projectM-visualizer/projectm), the MilkDrop preset pack and NVENC belong to LumiBake, a separate MIT program. Neither is in a Bloomroom image. Its versions are on [LumiBake's dependencies page](https://github.com/heavygee/lumibake/blob/main/docs/dependencies.md).

## Offline analysis, on a host you set up

Optional, never in an image, run by the scripts in `scripts/`.

| Component | Version | Licence limit |
| --- | --- | --- |
| [SongFormer](https://github.com/ASLP-lab/SongFormer) | model revision `a75880ed1b7375ac71860ec6c4fc9c899cf99515` | non-commercial (MuQ weights) |
| [SCALE](https://github.com/Multimodal-Music-Research-Lab/SCALE) | not pinned by the provisioning script | non-commercial (MuQ weights) |
| Demucs, for vocal maps | 4.0.1 | weights are for scientific use only |
| PyTorch | 2.7.1 | |
