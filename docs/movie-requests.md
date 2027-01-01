# Movie requests

The **Requests** page has a movie request box and the list of wanted movies. On **Movies** libraries, after a library search finishes, a quiet **Request** control appears at the **bottom of the results** (after Load more) - never under the search box.

## Flow

1. Search the library first.
2. Scroll past results / Load more; if needed, edit the title and hit **Request**.
3. Confirm pick (title / year / poster only) via Radarr lookup.
4. Confirm that a **toast on this page** is how you will be notified when it is ready (Discord still gets queued + ready pings for movies).
5. Server queues Radarr add+search (same quality profile / root folder defaults as Requestrr).
6. Opaque ack in UI; channel webhook posts `@user requested Title - queued…`.
7. Poller watches Radarr `hasFile`; when true, webhook posts `@user - Title is ready…`, and a HeroUI toast fires if you still have the Movies desk open (or when you return). The client then acks `/api/movie-requests/:id/ack-ready`.

The panel only shows once a search query is active and the search is not in flight.

Requestrr stays the Discord slash-command front door. This path talks to **Radarr** directly.

## Env

`RADARR_URL`, `RADARR_API_KEY` and `DISCORD_REQUEST_READY_WEBHOOK_URL` are required to enable the feature; the rest have defaults. The bundled compose files pass these through from your shell or `.env`.

| Variable | Purpose |
|----------|---------|
| `RADARR_URL` | e.g. `http://radarr:7878/radarr` |
| `RADARR_API_KEY` | Radarr API key |
| `RADARR_QUALITY_PROFILE_ID` | Default `4` (match Requestrr) |
| `RADARR_ROOT_FOLDER` | Default `/data/movies` |
| `DISCORD_REQUEST_READY_WEBHOOK_URL` | Channel webhook for queued + ready pings |
| `MOVIE_REQUEST_STORE_PATH` | Pending JSON store (default beside proxies.json) |
| `MOVIE_REQUEST_POLL_MS` | Poll interval (default 60000) |

Keep secrets out of git. The friendplay host profile (`src/webserver/siteProfile.ts`) has requests turned off.

## Identity

Requester Discord snowflake comes from Cloudflare Access JWT claim `custom.id`, the `CF_Authorization` cookie, or `/cdn-cgi/access/get-identity` when Access trims custom JWT claims (Erisa Discord OIDC - add `id` under OIDC Claims on the IdP). Without a snowflake, lookup/request/ack-ready return 401.

To show who recorded each tape, also add `name`, `preferred_username` and `picture` under OIDC Claims. Without a name, tapes are recorded with nobody on them; without a picture, an initial is shown. Email addresses are never used for this.

## Auth lifecycle

- Access JWT: short-lived; user re-auths via Access login when expired. No app-side refresh.
- Webhook URL: long-lived secret; rotate in Discord channel integrations if leaked, then update the environment and recreate the container.
- Radarr API key: rotate in Radarr UI; update env the same way.
