# Album requests

The **Requests** page has an album request box and the list of wanted albums. On a Listen library, after a search finishes, a quiet **Request** control appears under the results. Empty search is the usual path: the library has nothing, so the desk can still queue the album.

## Flow

1. Search the music library first.
2. If the album is missing, keep the query and hit **Request**.
3. Pick the matching album (title / artist / year / cover).
4. Confirm that a **toast on this page** is how you will be notified when the album is ready (no Discord ping for Listen).
5. The server queues the grab and shows a coming-soon row with an ETA.
6. When every track is on disk, the Coming soon row shows **ready** and a HeroUI toast fires if you still have Listen open (or when you return). The client then acks `/api/album-requests/:id/ack-ready` so the row can clear.

The panel only shows once a search query is active and the search is not in flight.

## Longer versions of one track

On **Build a mix**, each track has a **Longer** control. It lists the copies already in the library, then versions at least 30 seconds longer that have been released, and the listener picks one ("original" is ambiguous between remixes).

- Versions and their lengths come from MusicBrainz recording search. The acquisition backend only knows track lengths for albums it already holds.
- DJ-mix releases are left out (they hold blended excerpts), as are Various Artists releases (requesting one would pull that whole catalogue into the acquisition app).
- The backend works per release, so picking a track fetches its release, pinned to an edition that carries that recording. A release whose files are already held is refused, so no existing file is replaced.
- The request joins the same store, poller and ready toast as album requests. The status list reports searching, downloading, nothing available, and whether the arrived copy matches the expected length.

## A song the library does not have

On **Build a mix**, a text search with no filters that matches nothing offers **Go and get**. It lists releases holding the typed song (`GET /api/song-requests?q=`), and picking one goes through the same fetch, status list and ready toast as **Longer**.

- Every typed word must be in the title or the artist. Official releases only; live recordings only when the search says "live".
- DJ-mix and Various Artists releases are left out, as above.

## Public surface

The browser never talks to the acquisition backend or MusicBrainz. Version lookup and fetch go through `/api/track-versions*`. Lookup, queue ETA, ready state, covers, and toast ack go through `/api/album-requests*`. Responses carry album title, artist, year, a same-origin cover path, and a human ETA. They do not carry acquisition hostnames, API keys, indexer names, download-client names, or filesystem paths.

## Env

`LIDARR_URL` and `LIDARR_API_KEY` are required to enable the feature; the rest have defaults. With the bundled compose files, add them under `environment:`; they pass through only the variables listed there.

| Variable | Purpose |
|----------|---------|
| `LIDARR_URL` | Acquisition API base, including any URL base path |
| `LIDARR_API_KEY` | Acquisition API key |
| `LIDARR_QUALITY_PROFILE_ID` | Default `3` (Standard) |
| `LIDARR_METADATA_PROFILE_ID` | Default `1` (Standard) |
| `LIDARR_ROOT_FOLDER` | Default `/data/music` |
| `ALBUM_REQUEST_STORE_PATH` | Pending JSON store (default beside proxies.json) |
| `ALBUM_REQUEST_POLL_MS` | Poll interval (default 60000) |

Movie and TV acquisition announcements still use `DISCORD_REQUEST_READY_WEBHOOK_URL`. Listen album requests do not.

Keep secrets out of git. Do not put the acquisition API on a public hostname for this desk.

## Identity

Requester Discord snowflake comes from the Cloudflare Access JWT claim `custom.id`, the `CF_Authorization` cookie, or `/cdn-cgi/access/get-identity` when Access trims custom JWT claims. Without a snowflake, lookup/request/ack-ready return 401.

## Auth lifecycle

- Access JWT: short-lived; user re-auths via Access login when expired. No app-side refresh.
- Acquisition API key: rotate in the acquisition app; update env and recreate the container.
