# Watch Together

A browser room for one film or episode. The host controls playback; guests open a link and watch, with no Jellyfin account and no sign-in. Web only: for VRChat, mint a stream link instead.

## Requirements

Guests need seekable media, so Watch Together uses [HLS fan-out to object storage](dependencies.md#separate-services-you-run). Without it, creating a room returns 503. (`WATCH_TOGETHER_ALLOW_PROXY=1` falls back to the `/v` stream, which cannot seek; that is for testing.)

## How a room works

```mermaid
sequenceDiagram
    participant H as Host
    participant A as Bloomroom
    participant S as Object storage
    participant G as Guest
    H->>A: POST /api/watch-together
    A-->>H: host link now
    A->>S: encode and upload HLS
    A-->>H: join link once playable
    G->>A: GET /w/ID
    G->>A: WebSocket /ws/watch/ID
    G->>S: fetch playlist and segments
    H->>A: play, pause, seek, resync
    A-->>G: room state
```

## Links and control

| Item | Meaning |
| --- | --- |
| `/w/<sessionId>` | join link: watch, no control |
| `/w/<sessionId>/host?host=<secret>` | host link: control. Treat it like a password |
| expiry | chosen at creation; the room and its media stop answering |
| revoke | `POST /api/watch-together/:id/revoke`, by the host secret or the person who created the room |

The host secret is kept in an HttpOnly cookie and in the tab's session storage.

Guests follow the host: small drift is corrected by changing playback speed (from 1.5 to 3 seconds), larger drift by seeking. **Resync** snaps everyone to the host's position. A room takes 8 connections.

## Putting it behind a sign-in

Leave `/w/*` and `/ws/watch/*` (WebSocket upgrade) open to guests, along with `/v/*`. Creating a room should stay behind your sign-in. `GET /w/:sessionId/session` is the guest's bootstrap; `GET /api/watch-together/:id` returns the same for the signed-in UI.

There is no rate limiting in the app; add it at the proxy if you need it.

## Storage

Rooms are kept in `watch-together.json` beside `proxies.json` (`WATCH_TOGETHER_STORE_PATH`), so they survive a restart.

Capability link design follows the [W3C good practices](https://www.w3.org/TR/capability-urls/); see [Capability URLs](capability-urls.md).
