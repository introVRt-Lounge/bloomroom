# Listen: your mix

## Why this is here

Listen could bake a whole album or a generated radio mix. A hand-picked set — these
twelve tracks, in this order — had no home. **Your mix** is that list: add
tracks from an album or from track search, reorder them, then record them as one tape with a
`/v/:id` capability URL for the VRChat video player.

The cart hands an ordered track list to the bake. DJ joins (crossfade, beat match,
continuous, key shift) are options on that bake: see [dj-sets.md](dj-sets.md). Live
decks are not built.

## The order is the data

A cart bake key carries its track ids:

```
cart1:<trackId>,<trackId>,…           still-art bake
cart1:<trackId>,<trackId>,…:viz2      with MilkDrop visuals (#149)
```

Nothing about a cart lives in server state. Three consequences worth knowing:

- **Reuse is free.** Baking the same order twice hits the existing capability instead
  of re-encoding — `findReusableBake` already matches on the key.
- **A cart is a value, not a session.** It travels in a link (`?cart=id,id,id`) or in a
  POST body, so a cart can be handed to somebody else or built by a script.
- **Reordering makes a different mix.** `cart1:a,b` and `cart1:b,a` are distinct keys,
  because the order is the point.

Ceiling: 100 tracks (`CART_MAX`, matching radio's `MIX_MAX`). Each cart track gets its
own still, the same as radio mixes — a cart usually spans albums.

## UI

| Where | What |
|-------|------|
| Album page | **Add to your mix** per track, **Add album to your mix** for the whole record |
| Listen library page | Track search results with **Add to your mix**, plus **Paste or import a tracklist** (written list or an `.m3u` drop) |
| Summary bar (all Listen pages) | Track count, total runtime, **Review & record**. Holds no rows — editing happens in the editor |
| Build a mix (`/listen/<library>/mix`) | Track search with genre, BPM and key filters, auditions and song versions |
| Tapes (`/listen/<library>/tapes`) | Recent bakes |
| Review & record | Cue sheet, cover contact sheet, reuse banner, reorder, **Record and get link** |

A clashing join is fixed without being asked: `POST /listen/cart/fit` (the plan's
body plus `fixed` ids) answers `{ order, shifts, moves }` from `src/audio/autoFit.ts`.
The screen applies it and shows each change with an undo. Adding a track first asks
`/tracks/:id/file`; only an unreadable file keeps one out. Bridge songs are Mix buddy's.

### Review as proof

Recording is slow and one-way, so the review screen is a proof to check rather than a
warning to dismiss:

- **Cue sheet** — each track with the offset it starts at (`0:00`, `3:42`, `7:42`) and, since
  the player has no seeking, the wall-clock end: *If you start now, it ends at 23:14*. A set
  with any unknown track length says the end time is a guess instead of inventing one.
- **Contact sheet** — the exact stills, in order, as the room will see them.
- **Already recorded** — `GET /listen/cart/reuse` runs before the record button, so an order
  that already exists offers its live link instead of implying a fresh encode.
- **Runtime ceiling** — the review screen refuses sets over `CART_MAX_RUNTIME_MS` (4 hours),
  because ten long tracks outweigh a hundred short ones. The API itself enforces only the
  100-track limit.

Reorder works three ways for three contexts: drag on desktop, tap-to-pick-up then
tap-a-row-to-drop on touch, and move-to-top / move-to-end for long jumps. Every mutation is
undoable once.

### After recording

- The silence skip is stated, not buried: *Recorded without "Interlude" — it was silence.*
- Expiry reads in clock terms: *Anyone with this link can play it until Tuesday 23:40.*
- **Turn off link** revokes early via `POST /streams/:id/revoke`, deleting the capability and
  its file. That route sits outside `/v/*` deliberately — `/v/*` is Cloudflare Access bypass so
  VRChat can fetch it, and a revoke there would be callable by anyone holding the link.

The cart lives above the routes (`client/MixCartContext.tsx`) and is mirrored to
`localStorage`, so building a cart across an album page and a search does not lose it.

## API (people and agents use the same endpoints)

These endpoints sit behind your sign-in on the UI host, like the rest of the mint
surface. Track ids are Jellyfin item ids.

### `POST /listen/cart/resolve`

Written tracklist → ordered track ids. Post either free `text` (one track per line,
`Artist - Title`; set-list numbering and timestamps are stripped) or an explicit
`queries` array. `libraryId` is optional and scopes the search to one music library.

`text` also accepts an exported **M3U / M3U8** playlist — the kind rekordbox, Serato,
foobar2000 and VLC produce. It is detected by its `#EXTM3U` header or `#EXTINF:` lines, and
only the titles are read: a file path describes someone else's disk, so paths and other
directives are ignored. The UI takes one by drop or file pick; both post it here as text.

```bash
curl -X POST https://host/listen/cart/resolve \
  -H 'Content-Type: application/json' \
  -d '{"text":"01. Burial - Archangel\nBoards of Canada - Roygbiv [04:12]"}'
```

```json
{
  "tracks": [{ "itemId": "…", "name": "Archangel", "artist": "Burial", "query": "Burial - Archangel" }],
  "unmatched": ["Boards of Canada - Roygbiv"]
}
```

Lines that do not clear the match floor come back in `unmatched` rather than being
bent onto the nearest track. A long paste is searched a few lines at a time (bounded
pool) so a 100-line list answers well inside Cloudflare's ~100s origin timeout, while
selection stays in written order.

### `GET /listen/cart/tracks?ids=a,b,c`

Ids → ordered track rows. Rehydrates a shared cart link, and lets a caller confirm what
a cart actually contains before baking.

### `POST /listen/cart/from-song`

`{ "itemId": "..." }` plus the review options (`crossfade`, `beatmatch`, `continuous`) →
`{ tracks, totalMs, reachedTarget, verdicts, similarArtistsUsed }`: about half an hour of
tracks that opens on the given song, one version of each song. `totalMs` is playing time
after the planner's trims. It records nothing and changes no cart. The choosing is in
`src/audio/songMix.ts`.

### `GET /listen/cart/reuse?ids=a,b,c`

Has this exact order already been recorded under this render profile? Returns
`{ reused: false }` or `{ reused: true, proxyId, recordedAt, expiresAt }`. Accepts the same
options as the bake (`visualize`, `crossfade`, `beatmatch`, `continuous`, `reorder`,
`keyShift`), since those are part of a bake's identity.

### `POST /streams/:id/revoke`

Kill a capability before its TTL: deletes the proxy record and its baked file, and marks the
ledger entry revoked.

### `GET /listen/ledger/recent?limit=20`

Automatic history, newest first. See the ledger section below.

### `POST /listen/cart/stream`

The posted order → one baked MP4 behind a capability URL.

```bash
curl -X POST https://host/listen/cart/stream \
  -H 'Content-Type: application/json' \
  -d '{"trackIds":["…","…"],"ttlHours":24,"visualize":false}'
```

Responds `202` with an audio job (`statusUrl`, poll `GET /albums/jobs/:jobId`) or `200`
with a reused capability. TTL rules are the shared ones in
[capability-urls.md](capability-urls.md).

A cart takes the same DJ options as any other bake, and each one composes into
the bake key so a different combination is a different capability:

| Field | Key | Effect |
|---|---|---|
| `crossfade` | `:xf6` | Overlap the joins instead of hard cutting |
| `beatmatch` | `:bm1` | Align the grids so the beat holds across a join |
| `continuous` | `:cm2` | Phrase-aligned cue points - a continuous set, not outro into intro |
| `reorder` | `:ro0` | `reorder: false`: keep your order in a continuous mix. By default the analysis arranges it |
| `keyShift` | `:ks1` | Move a track one semitone when that fixes a key clash (with `beatmatch` or `continuous`) |
| `visualize` | `:viz2` | Render MilkDrop visuals instead of cover art |

`beatmatch` and `continuous` need the DJ analyser; `visualize` needs a visual
baker. While visuals render, the recording dialog shows the latest frame
(`GET /albums/jobs/:jobId/preview.jpg`) from a baker that offers one; an older baker shows the
progress bar alone. What happens when either is unavailable is set out in
[dj-sets.md](dj-sets.md) - in short, the bake degrades rather than failing.

### Text tracklist to one VRChat URL

```
POST /listen/cart/resolve   → ordered ids (+ anything the library is missing)
POST /listen/cart/stream    → jobId
GET  /albums/jobs/:jobId    → proxyId → https://host/v/<proxyId>
```

## The bake ledger

Every bake is recorded automatically — album, track, radio, genre, and mix cart alike —
because recording happens in the job lifecycle rather than at each route. Nothing asks the
user to save anything.

**An entry records the manifest, not just the request.** A bake key names the order that was
*asked for*; silent tracks are dropped during the encode, so an entry stores `requested`,
`recorded`, and `skipped` separately. Without that split the history would lie about itself.

**Entries outlive their capability.** When a link expires or is killed, the row stays and
explains itself (`live` / `expired` / `revoked` / `failed`) instead of leaving a bare 404, and
offers to record the same order again. Status is derived at read time from `expiresAt`, so a
stored row never goes stale.

The **Recent tapes** shelf on the Listen library page shows what a tape was, how many
tracks actually made it, when it was recorded, how much life the link has left, and whether it
carried visuals or crossfades, with copy, turn off, and *Edit a copy*. That loads the tape's tracks
in their running order and opens the Mix page, which names the tape being edited and points to the
two next steps: add tracks, then *Review & record*. The original tape and its link are not
changed; finishing records a new tape. If your mix already holds other tracks it asks first whether
to replace them or add after them, and Undo restores what was there.

Reuse and the ledger cannot disagree: liveness comes from the capability record in both cases,
and the ledger only adds what it remembers on top.

| Setting | Default |
|---------|---------|
| `LISTEN_LEDGER_PATH` | `listen-ledger.json` beside `PROXY_STORE_PATH` |
| Retained entries | 200 (`LEDGER_MAX_ENTRIES`) |

### Named sets

A name is what turns a tape into a set you keep — "sleep", "afterparty", "last Friday".
Naming is a label on a ledger entry rather than a separate store, which has one consequence
worth stating plainly: **a named set is never pruned**. History rolls over at
`LEDGER_MAX_ENTRIES` unnamed tapes, and naming one exempts it, because naming is the act of
saying "keep this". Clearing the name lets it age out again.

Recalling a set records the same running order through the ordinary bake path, so it mints the
same kind of capability URL as any other mix — and an unchanged order hits the reuse fast path
instead of re-encoding.

| Endpoint | Purpose |
|----------|---------|
| `POST /listen/ledger/:id/name` | `{ "name": "afterparty" }` to name, `{ "name": "" }` to clear |
| `GET /listen/ledger/recent?named=true` | Named sets only |

### Frames from the render (#342)

While visuals render, the server keeps an evenly spread set of the preview frames (48 to 160,
at least two a track once there are enough) and lists them as `frames` on
`GET /albums/jobs/:jobId`; each is at `/albums/jobs/:jobId/frames/:n.jpg`. The record window
shows them as a strip beside the link. Memory only, for the last four renders: a restart
loses them.

### Seeing a join while you hear it (#331)

`POST /listen/cart/join-picture` takes the same body as `join-preview` and returns both
tracks' waveforms (low, mid, high bands in [audiowaveform's JSON format](https://codeberg.org/chrisn/audiowaveform/src/branch/master/doc/DataFormat.md)),
the level and bass gain at each point, beats, bars and sections, on the audition's clock. The
waveforms are tapped from the ffmpeg run that renders the audio, and the gains come from the
functions the filter graph is built from. The master limiter is not drawn.

### What actually went on tape, and auditioning the joins

Continuous mode reorders, drops and cue-trims, and its overlaps are phrase-aligned rather
than the requested crossfade seconds. Each finished bake therefore stores a `timeline` on
its job and ledger entry: tracks in played order with `startMs`, `cueInMs`, `cueOutMs`
(source time), `tempoRatio`, `gainDb`; one `joins[]` item (`startMs`, `overlapMs`) per
transition on the baked file's clock; and `dropped[]` with a reason each. `recorded` lists
the played order. Rows from before this have no `timeline`.

| Route | Returns |
|---|---|
| `GET /listen/ledger/:id/cue` | CUE sheet. `INDEX 00` to `INDEX 01` is the overlap |
| `GET /listen/ledger/:id/transitions/:n` | Join `n` (1-based) as FLAC, cut from the baked file. `?context=` seconds either side (default 5, max 30) |

Transition audio needs the baked file: it answers `410` once the link has expired or been revoked.

## Where the code is

| Concern | File |
|---------|------|
| Bake key, id/query normalising, tracklist parsing + matching | `src/audio/listenCart.ts` |
| Cue times, runtime totals, runtime cap | `src/audio/listenCue.ts` |
| Bake history | `src/audio/listenLedger.ts`, `client/components/RecentTapesShelf.tsx` |
| Render profile in the bake key (one helper for bake + reuse) | `src/audio/bakeReuse.ts` (`composeBakeKey`) |
| Tracklist → tracks against the library (search injected) | `src/audio/listenCartResolve.ts` |
| Cart key → tracks at bake time | `src/audio/albumStream.ts` (`resolveBakeSource`) |
| Routes | `src/webserver/index.ts` |
| Cart state | `client/MixCartContext.tsx` |
| Dock, paste box | `client/components/MixCartPanel.tsx`, `MixCartPastePanel.tsx` |
| Tests | `test/listenCart.test.js` |

## Tempo, key and the mix buddy

`GET /music/:libraryId/search` also takes `bpm=120-128,160-` (ranges include
their start, exclude their end) and `key=A minor`, which matches that key and
the ones that mix with it on the Camelot wheel. Rows carry `bpm`, `camelot` and
`keyRelation`. Only analysed tracks can match either filter.

`POST /listen/cart/mixbuddy` with `{ trackIds, pinnedIds, seenIds, fix }`
returns how the cart will bake. With `fix: true` it also returns the swapped
running order and why each track was swapped. Favourites count as pinned.

## One song, many versions

A song is a MusicBrainz **Work** by one primary artist, so copies, edits and
remixes group together and a cover by someone else does not. Recording and
release ids come from the files' tags; the work behind each recording is looked
up from MusicBrainz in the background, one request a second, songs that already
look multi-version first. `SONG_WORK_LOOKUP=off` turns the lookup off.

Tracks with no work (untagged, unknown to MusicBrainz, or not looked up yet)
are matched on artist and title with the version label removed.

In Build a mix a song is one row that opens into its versions (Right and Left
arrows, or the "N versions" button). The star picks the favourite, which the
row, radio mixes, pasted tracklists and Mix buddy then use. A set holds one
version of a song. The ⋮ menu corrects a wrong group.

Favourites and corrections are kept in `songs.db` beside the listen index
(`SONG_STORE_PATH`). Back it up: unlike the index, it cannot be rebuilt.

| Request | Does |
| --- | --- |
| `GET /music/song/:itemId` | every version of this track's song |
| `PUT` / `DELETE /music/song/:itemId/favourite` | choose or clear the favourite |
| `POST /music/song/:itemId/split` | this track is not a version of the others |
| `POST /music/song/:itemId/join` `{joinItemId}` | it is the same song as that one |
| `DELETE /music/song/:itemId/correction` | undo either |

## Review and record

`POST /listen/cart/plan` with `{ "trackIds": [], "crossfade": true, "beatmatch": true, "continuous": true, "reorder": true }`
returns the set those options would bake: each track's place and cue points on
the set's clock, its song sections, every join (keys, tempo, overlap, bass
swap, warnings) and what would be left off, with the reason. It runs the bake's
own planner (`src/audio/djArrange.ts`) over stored beat grids, section maps and
loudness, and reads no audio. The review screen records the order it showed, so
it posts that order with `"reorder": false`.

`POST /listen/cart/join-preview` takes the same body plus `"join": 0` and
returns that one handover as a WAV, mixed by the bake's mixer from only the
seconds it needs. `POST /listen/cart/join-vote` with
`{ "fromId", "toId", "vote": 1 | -1 | 0 }` records what you thought of it in
`songs.db`.

**The journey** sits under the timeline: sentences on what tempo, keys and loudness do
(`src/audio/setStory.ts`), a line each for tempo and loudness where they change, and the Camelot
keys in order. A track with no figure is counted as unknown. **Copy liner notes** puts a
timestamped tracklist on the clipboard, and the recording dialog repeats the same sentences.
The video itself already names the next track (lumibake's UP NEXT).

**Playback volume** (#315): one slider and mute, remembered on the device and starting at half,
govern track previews, join auditions and the Mix Buddy beep (`client/playbackVolume.ts`).

## Every picked track is kept (#377)

A cart is hand-built, so a continuous bake of it drops nothing for tempo, grid
or length. Each join takes the first of these that works, and the review screen
names it and says why:

| Technique | When |
| --- | --- |
| Blend, 32 beats | Both grids hold and the tempos lock |
| Short blend, 16 or 8 beats | The beat holds for less than 32 |
| Looped bar | Only one bar holds, so it is repeated |
| Echo out | Beats cannot be matched; the last beat rings, without its bass, while the next track enters |
| Clean cut | Beats cannot be matched and there is no loud beat to echo |

The review screen marks looped bar and echo out joins as not recommended. They
are still allowed.

A track is never beatmatched on a grid that does not hold at the join, or one
the tracker lost for more than a third of the track. Genre and other automatic
mixes still drop unfit tracks (#242).
