# Architecture

Bloomroom is one Node.js app (Express API plus a React web UI) in front of your Jellyfin server. It turns things in the library into URLs a video player can open. Heavier work runs in separate services you add if you want them.

- [The whole system](#the-whole-system)
- [One Listen bake](#one-listen-bake)
- [Analysis and tagging data](#analysis-and-tagging-data)
- [Planning a mix](#planning-a-mix)

What each outside piece is, and which version, is on [Dependencies](dependencies.md).

## The whole system

```mermaid
flowchart LR
    browser["Browser<br/>Bloomroom web UI"]
    player["VRChat or other<br/>video player"]
    guest["Watch Together<br/>guest browser"]
    subgraph station["Your server"]
        app["Bloomroom app"]
        data[("/data<br/>links, grids, indexes")]
        bakes[("/bakes<br/>finished MP4s")]
        jf["Jellyfin"]
    end
    analyser["DJ analyser<br/>optional service"]
    baker["LumiBake GPU baker<br/>optional service"]
    oci["Object storage HLS<br/>optional"]

    browser -- "browse, mint, plan" --> app
    app -- "API key stays here" --> jf
    app --- data
    app --- bakes
    app -- "audio in, beats and keys out" --> analyser
    app -- "audio in, MP4 out" --> baker
    app -- "HLS segments" --> oci
    player -- "/v/ID capability link" --> app
    guest -- "/w/ID join link" --> app
    guest -- "playlist" --> oci
```

Three kinds of address leave the app:

| Address | Who uses it | What protects it |
| --- | --- | --- |
| `/v/<id>` | a video player | the unguessable id and its expiry, see [Capability URLs](capability-urls.md) |
| `/w/<sessionId>` | Watch Together guests | the same, see [Watch Together](watch-together.md) |
| everything else | you and your friends | whatever sign-in you put in front, such as a reverse proxy or Cloudflare Access |

The app has no login of its own. Put one in front of it, and leave `/v/*`, `/w/*` and `/ws/watch/*` open.

## One Listen bake

A video player takes one pasted URL, so an album or mix becomes one file first. The bake window shows these same stages.

```mermaid
flowchart TD
    ask["Bake request<br/>album, track, radio or mix cart"] --> reuse{"Same bake<br/>still live?"}
    reuse -- yes --> url
    reuse -- no --> prep["Fetch and check tracks<br/>from Jellyfin, normalise audio"]
    prep --> join{"DJ join wanted?"}
    join -- yes --> grids["Read beat grids<br/>stored, or ask the analyser"]
    grids --> arrange["Arrange the set and plan joins"]
    arrange --> mix["Mix into one set<br/>ffmpeg"]
    join -- no --> visual
    mix --> visual{"Visualisations?"}
    visual -- yes --> paint["Paint MilkDrop visuals<br/>LumiBake"]
    visual -- no --> still["Build the video<br/>cover art and audio, ffmpeg"]
    paint --> url["/v/ID link"]
    still --> url
```

The code is `src/audio/albumStream.ts`.

## Analysis and tagging data

Beat, downbeat and key analysis is slow, so it happens once per track and is kept.

```mermaid
flowchart TD
    jf["Jellyfin audio file"] --> analyser["DJ analyser<br/>madmom and librosa"]
    analyser --> grids[("dj-grids.db<br/>beats, downbeats, key, energy")]
    prewarm["Scheduled pre-warm, off by default"] --> analyser
    offline["Offline section analysis<br/>songformer-analyze.py"] --> sections[("dj-sections/<br/>one JAMS file per track")]
    grids --> bake["Bake and mix review"]
    sections --> bake
    grids --> export["analysisExportCli.js"]
    sections --> export
    export --> jsonl["JAMS lines<br/>with Serato beatgrid markers"]
    jsonl -.-> tagger["A tag writer of your choice<br/>writes into the music files"]
```

Bloomroom reads your music files and never writes to them. The export is the hand-off to a tool that does; see [Exporting analysis for file tagging](dj-sets.md#exporting-analysis-for-file-tagging).

## Planning a mix

The review screen and the bake call the same planner (`src/audio/djArrange.ts`), so what you see is what gets recorded. Planning reads stored analysis only; it opens no audio.

```mermaid
flowchart TD
    find["Search, Build a mix<br/>or paste a tracklist"] --> cart["Mix cart<br/>your running order"]
    cart --> plan["POST /listen/cart/plan"]
    grids[("Stored grids<br/>and section maps")] --> plan
    plan --> order["Order by tempo, key and energy<br/>unless you keep your order"]
    order --> joins["Pick each join: blend, short blend,<br/>looped bar, echo out or clean cut"]
    joins --> review["Review screen"]
    review -- "listen to a join, move or swap a track,<br/>add a bridge song, ask Mix Buddy" --> cart
    review --> record["POST /listen/cart/stream<br/>make the link"]
```

Every track you put in the cart is kept; [each join says what it had to compromise](listen-mix-cart.md#every-picked-track-is-kept-377). Genre and other automatic mixes leave out tracks that cannot mix. Join styles are in [DJ sets](dj-sets.md).

## Where things are kept

| Item | Where |
| --- | --- |
| Capability links | `proxies.json` (`PROXY_STORE_PATH`) |
| Beat grids, search index, song favourites | `dj-grids.db`, `listen-index.db`, `songs.db`, beside `proxies.json` |
| Finished bakes | `AUDIO_BAKE_DIR` |

`songs.db` holds choices that cannot be rebuilt. Back it up.
