# Activity visual presets

Makes `client/activity/presets.jsonl.gz`: every preset of
[Cream of the Crop](https://github.com/projectM-visualizer/presets-cream-of-the-crop)
that [Butterchurn](https://github.com/jberg/butterchurn) can draw well. The
committed file came from pack commit `0180df21f5e0bd39b9060cc5de420ed2f1f9e509`:
9,791 presets, 2,228 kept.

Needs Node 22, cmake, g++, bison, flex and a GPU with a browser (Playwright from
the repository root).

```sh
cd scripts/activity-presets
./build-converter.sh                  # npm install, then compile the native converter
git clone https://github.com/projectM-visualizer/presets-cream-of-the-crop.git /tmp/pack
node convert.js /tmp/pack /tmp/converted
node screen.js /tmp/converted /tmp/screen-0.jsonl 0 3   # also 1 3 and 2 3, side by side; a few hours
node pack.js /tmp/converted /tmp/screen-*.jsonl
```

## Why the native converter

The converter published as JavaScript (`milkdrop-preset-converter`) turns sums
such as `a*b + c` into `&&`, so most shaders do not compile. The C++ one it was
built from is right; it needs three small fixes to build today, applied by
`build-converter.sh`. Its optimiser hangs, so shaders are left unoptimised.

## What is kept

A preset must compile, and then not wash out, stay dark or still, flash more
than about once a second or render slowly, and must show something a few seconds
after a cold start. The thresholds are in `pack.js`. Presets that need image
textures from the pack do not compile here and are left out.

## Licence

The pack's authors, named in each preset's title, mostly stated none; the pack's
`LICENSE.md` treats them as public domain and removes any an author asks it to.
To remove one here, delete its line from the file and set the count in
`client/activity/visual-presets.json`.
