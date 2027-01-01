# Third-party notices

Bloomroom's own source is MIT: see `LICENSE`. That licence covers our code only.
The published images also carry other people's software, under their licences.

Both images hold this file, `LICENSE`, the GPL and LGPL texts in `/app/licenses/`,
and `/app/THIRD_PARTY_PACKAGES.txt`: the exact version of every distribution and
Python package in that build. The `org.opencontainers.image.licenses` label names
the principal licences, not every one.

## Data in the source tree

`src/audio/genreTree.json` is `genres-tree.yaml` from the
[beets](https://github.com/beetbox/beets) `lastgenre` plugin, converted to JSON.
Copyright Adrian Sampson and contributors, MIT licence. It places a file's genre
under a top-level one for Listen browsing.

## App image (`bloomroom`, also published as `vrchat-jellyfin`)

| Component | Licence | Source |
|---|---|---|
| Alpine Linux packages, including FFmpeg and BusyBox | GPL-2.0, GPL-3.0, LGPL and others, per package | [aports](https://gitlab.alpinelinux.org/alpine/aports) (build recipes and patches, branch `<release>-stable`) and [distfiles](https://distfiles.alpinelinux.org/distfiles/) (upstream archives, directory `v<release>`); the release is in `/etc/alpine-release` |
| [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) binary (FFmpeg 6.0, static build by John Van Sickle) | GPL-3.0-or-later | [FFmpeg 6.0](https://ffmpeg.org/releases/ffmpeg-6.0.tar.xz), [builder's site](https://johnvansickle.com/ffmpeg/) |
| [ffprobe-static](https://github.com/joshwnj/ffprobe-static) binaries (the package is MIT; the FFprobe inside, 4.0.2 on Linux, is GPL) | GPL-3.0-or-later | [FFmpeg 4.0.2](https://ffmpeg.org/releases/ffmpeg-4.0.2.tar.xz), [builder's site](https://johnvansickle.com/ffmpeg/) |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Unlicense | PyPI |
| [mutagen](https://github.com/quodlibet/mutagen), installed with yt-dlp | GPL-2.0-or-later | [PyPI source archive](https://pypi.org/project/mutagen/#files) |
| Server npm packages | MIT, Apache-2.0, BSD, ISC, MPL-2.0 and others | Each keeps its licence in `/app/node_modules/<name>/` |
| [Caveat](https://github.com/googlefonts/caveat) font, via `@fontsource/caveat`, served with the web client | OFL-1.1 | `/app/licenses/OFL-1.1-Caveat.txt` |
| npm packages bundled into the web client | As listed with their texts | `/app/dist/client/THIRD_PARTY_LICENSES.txt`, served at `/assets/THIRD_PARTY_LICENSES.txt` |

The two static FFmpeg builds link many libraries, and we have not found the exact
source of each published by their builder. If you need it, open an issue. Their
replacement by the Alpine packages is tracked in
[#384](https://github.com/introVRt-Lounge/bloomroom/issues/384).

### Visual presets in the Discord Activity

`/app/dist/activity/presets/` holds MilkDrop presets from the projectM project's
[Cream of the Crop pack](https://github.com/projectM-visualizer/presets-cream-of-the-crop)
(commit `0180df21f5e0bd39b9060cc5de420ed2f1f9e509`), converted for Butterchurn.
Their many MilkDrop authors, named in each preset's title, released them almost
always without a licence; the pack's
[notice](https://github.com/projectM-visualizer/presets-cream-of-the-crop/blob/master/LICENSE.md)
treats them as public domain and removes any an author asks it to. Authors: open
an issue to have one removed here.

## Analyser image (`bloomroom-dj-analyze`)

**For non-commercial use only**, because of the madmom model files.

| Component | Licence | Source |
|---|---|---|
| [madmom](https://github.com/CPJKU/madmom) code | BSD-2-Clause | [commit 27f032e](https://github.com/CPJKU/madmom/tree/27f032e8947204902c675e5e341a3faf5dc86dae) |
| madmom model files, unmodified. Department of Computational Perception, Johannes Kepler University Linz, and the Austrian Research Institute for Artificial Intelligence (OFAI) | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) | [madmom licence](https://github.com/CPJKU/madmom/blob/27f032e8947204902c675e5e341a3faf5dc86dae/LICENSE), which also says whom to contact about commercial use |
| Debian packages, including FFmpeg | GPL-2.0-or-later, LGPL and others; each in `/usr/share/doc/<package>/copyright` | [sources.debian.org](https://sources.debian.org/) or [snapshot.debian.org](https://snapshot.debian.org/), by the source package and version in the package list |
| Python packages (librosa, numpy, scipy, soxr and others) | ISC, BSD, LGPL-2.1-or-later, MPL-2.0 and others | Source archives on PyPI; each licence is in its `.dist-info` directory |

## Not in any image

Some optional analysis and rendering runs on a host you set up yourself. Its terms
apply there; see [docs/dj-sets.md](https://github.com/introVRt-Lounge/bloomroom/blob/master/docs/dj-sets.md#licence-limits).

Apart from Caveat above, fonts are loaded from Google Fonts by the browser and are not redistributed here.
