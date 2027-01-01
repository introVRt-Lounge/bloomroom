# How-to pictures

The pictures in `docs/public/screens/` are Playwright snapshots
(`toHaveScreenshot`) of the built app, with the station's answers played back
from `fixtures/`. A UI change that alters one fails the `docs-pictures` check.

| Need | Run (Docker only) |
| --- | --- |
| Compare | `npm run screens` |
| Regenerate after a UI change | `npm run screens:update` |

On failure, CI attaches `screenshot-diff`: expected, actual and diff per picture.

**Determinism:** same container image as CI, clock fixed per picture, UTC and
en-US, reduced motion and no CSS animations, dark scheme, invented media and
people. **Tolerance:** up to 20 pixels per picture beyond pixelmatch's 0.2
colour distance.

## Recording new answers

Needed when a pictured page asks the server something new, or the answer changes
shape. Run a throwaway station, never a real one: the pictures are public.

1. `python3 test/screens/record/music.py <dir>/media` (invented music and films; needs ffmpeg, numpy, Pillow).
2. Start the [setup guide's](../../docs/guide/compose.example.yml) containers on that media, with a Movies and a Music library.
3. With the station on port 14000:

   ```sh
   docker run --rm --network host --ipc=host -v "$PWD":/w -w /w \
     -e RECORD_URL=http://127.0.0.1:14000 mcr.microsoft.com/playwright:v1.66.1-noble \
     npx playwright test -c test/screens/playwright.config.ts
   ```

4. `npm run screens:update`, so the committed pictures are the played-back ones.

The recording run also leaves frames in the container's `/tmp/clip` (mount
`/tmp` to keep them). The guide's clip is those, at four a second:

```sh
ffmpeg -framerate 4 -i /tmp/clip/%03d.png -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" \
  -c:v libx264 -crf 30 -pix_fmt yuv420p -movflags +faststart -an docs/public/clips/recording.mp4
```

It moves, so it is not compared.
