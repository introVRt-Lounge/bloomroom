# Library maintenance tools

Tools for getting a music library into a state worth mixing from, and keeping
it there. They live here, in the product, rather than in a host's private
config repo: keeping a library analysed and correctly tagged is a property of
the media station, not of one machine, and anyone running this should be able
to use them.

**Run these from the main checkout.** Worktrees and branches are for
development; anything that touches a live library runs from `master`.

## jellyfin-reread-tags.mjs

Make Jellyfin re-read tags it has already cached.

Jellyfin does **not** pick up tag changes on a library scan. A scan detects new
and moved files, but an item whose `Genres` field is already populated keeps the
value it was first given — verified by watching a track stay stale through three
hours of scanning. Only a per-item refresh with `replaceAllMetadata=true` makes
it re-read the file.

That is safe at track level because the `Audio` type has no external metadata
providers configured, so there is nothing to clobber: the refresh is purely
"read the file again".

```bash
H=http://jellyfin:8096 K=<admin api key> \
  node scripts/library/jellyfin-reread-tags.mjs ids.txt [gap-ms]
```

`ids.txt` is one Jellyfin item id per line. The gap paces requests; the default
is gentle because each refresh re-reads a file, and on a spinning disk that is
real I/O.

Resumable with no bookkeeping: it uses the tag values themselves as the
done-marker, so re-running skips whatever already took.

### When you need this

After any bulk tagging pass — beets, Lidarr, a script — the files are right and
Jellyfin is wrong. Roughly 9,000 tracks in this library had genres written to
disk that Jellyfin could not see.

## compare-beat-trackers.py

Compare two beat trackers on **your own** music rather than on a benchmark.

Written to answer "should we swap madmom for beat_this", and the honest answer
was "they agree; use whichever is faster". Kept because that question recurs
whenever a new tracker is published, and because the method matters more than
the result:

- Compare **tempo agreement and phase drift over a transition**, not beat-level
  F1. A grid that is 2 BPM out puts the kicks 200 ms apart by the end of a
  32-beat transition; that is the tolerance that matters for mixing.
- **Fold half and double time.** Those are interpretations, not errors.
- Give both trackers **the same post-processing**. Comparing one tool's weakest
  setting against another's strongest is not a comparison.

### A warning worth keeping

Do not derive tempo by least-squares fitting the whole track. These trackers
drop beats through breakdowns and quiet passages; every dropped beat shifts the
index-to-time mapping and the fitted tempo comes out **low** — measured at 45
BPM out on 10% of this library. Use the median interval, which the analyser
already reports, or fit a local window and check the residual.

That mistake cost an afternoon and nearly got a perfectly good tracker blamed
for it.

## compare-key-estimators.py

Score the analyser's key model (and Essentia's profiles, if installed) against
annotated audio such as GiantSteps Key. Use it before swapping the key source:
the chroma template this app started with was right 43% of the time (#277).
