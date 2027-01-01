<picture>
  <source media="(prefers-color-scheme: light)" srcset="client/public/lockup-light.svg">
  <img src="client/public/lockup-dark.svg" alt="Bloomroom" width="360">
</picture>

# Bloomroom

**Bring your Jellyfin. Bring your friends.**

[![Docker](https://github.com/introVRt-Lounge/bloomroom/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/introVRt-Lounge/bloomroom/actions/workflows/docker-publish.yml)

Films, shows and music, enjoyed together: in VRChat or in the browser.

Bloomroom began as a fork of [orcachillin/vrchat-jellyfin](https://github.com/orcachillin/vrchat-jellyfin) and has since grown far beyond it.

## What you can do

The header has three places, **Watch**, **Listen** and **Requests** (a bottom bar on phones). A host profile shows only what it offers.

- **Watch.** Browse Jellyfin films and shows by library, pick subtitles, and use **Make link** to get a stream link (`/v/<id>`) to paste into VRChat, ChilloutVR or Resonite.
- **Watch Together.** A browser room where one host controls playback for everyone. Needs object storage; see [docs/watch-together.md](docs/watch-together.md).
- **Listen.** Record an album, a track, a radio or your own mix into one MP4 with a single link, with optional MilkDrop visuals. Listen has **Albums**, **Mix** (build a mix, genre radio, paste a tracklist) and **Tapes** (what you have recorded). See [docs/listen-mix-cart.md](docs/listen-mix-cart.md).
- **Mix.** Crossfaded, beat matched or continuous DJ sets, with a review screen before anything is recorded. See [docs/dj-sets.md](docs/dj-sets.md).
- **Requests.** Optionally ask for a [movie](docs/movie-requests.md) or [album](docs/album-requests.md) and see what is still wanted. Also [YouTube](docs/youtube-listen.md) lookups from Listen search.

Artwork is proxied through the app (`/img/...`), so browsers never see Jellyfin hostnames or API keys.

Not built: remote control of the in-world player (Cast style), audio track selection, and splash or instruction streams.

## How it fits together

```mermaid
flowchart LR
    you["Your browser"] --> app["Bloomroom"]
    app --> jf["Your Jellyfin"]
    app -.-> extra["Optional services:<br/>DJ analyser, GPU baker,<br/>object storage"]
    app -- "stream link" --> player["VRChat video player"]
```

| Read | For |
| --- | --- |
| [How-to site](https://introvrt-lounge.github.io/bloomroom/) | set up and use, step by step |
| [Architecture](docs/architecture.md) | system, bake, analysis and mix planning diagrams |
| [Dependencies](docs/dependencies.md) | what is inside the images, what you run yourself, and versions |
| [Discord Activity](docs/discord-activity.md) | prototype: play one recorded tape together inside Discord |
| [Capability URLs](docs/capability-urls.md) | how links expire and are revoked |
| [Deployment](docs/deployment.md) | compose, bake storage, updates, logs |

## Discord link preview (Open Graph)

Paste **`https://<your-host>/share`** into Discord rather than `/`. Leave that path open in your reverse proxy so Discordbot gets HTTP 200 HTML with `og:*` tags and `/og.png` (1200×630), while `/` stays behind sign-in.

## Tips
- If the player has a switch between **Video** and **Stream**, use **Stream**
- **Group (3+) links:** wait until the mint UI says the bake is ready before pasting. An early "playable" playlist is live-edge HLS (random start, no scrub, A/V drift). Ready = seekable VOD with `#EXT-X-ENDLIST`.
- The Unity video player has been more reliable than AVPro here, but both should work
- If you change the video encoding settings, 720p (the default) works best for most devices. I wouldn't go above 1080p unless you have a smaller group or high upload bandwidth.

## Supported Platforms

- [x] VRChat
- [x] Chillout VR
- [x] Resonite

*These are just platforms that have been tested, feel free to PR with other platforms if you've tested on them*

## Docker

A docker image is provided for easy deployment:

### Running

Docker Compose (recommended):

```yaml
version: '3'
services:
  bloomroom:
    image: ghcr.io/introvrt-lounge/bloomroom:master
    container_name: bloomroom
    restart: unless-stopped
    ports:
      - 4000:4000
    volumes:
      - vrchat-jellyfin-data:/data
    environment:
      JELLYFIN_HOST: <http[s]://URL>
      JELLYFIN_USERNAME: <USERNAME>
      JELLYFIN_PASSWORD: <PASSWORD>
      PROXY_STORE_PATH: /data/proxies.json
      AUDIO_BITRATE: 128000
      VIDEO_BITRATE: 3000000
      MAX_AUDIO_CHANNELS: 2
      MAX_HEIGHT: 720
      MAX_WIDTH: 1280
volumes:
  vrchat-jellyfin-data:
```

Docker CLI:

```bash
docker run -d \
--name bloomroom \
--restart unless-stopped \
-p 4000:4000 \
-v vrchat-jellyfin-data:/data \
-e JELLYFIN_HOST=<http[s]://URL> \
-e JELLYFIN_USERNAME=<USERNAME> \
-e JELLYFIN_PASSWORD=<PASSWORD> \
-e PROXY_STORE_PATH=/data/proxies.json \
-e AUDIO_BITRATE=128000 \
-e VIDEO_BITRATE=3000000 \
-e MAX_HEIGHT=720 \
-e MAX_WIDTH=1280 \
ghcr.io/introvrt-lounge/bloomroom:master
```

**Upgrading from `vrchat-jellyfin`:** the image is now `ghcr.io/introvrt-lounge/bloomroom`. The old name still receives the same builds. If you also rename the service or container, run `docker compose up -d --remove-orphans` and keep your existing volume name, `vrchat-jellyfin-data`, so your data stays with you.

Capability stream URLs: see [docs/capability-urls.md](docs/capability-urls.md).

### Local Development

For testing local changes, use the provided `docker/docker-compose.local.yml`, from the repository root:

```bash
# Build and run locally
docker compose --project-directory . -f docker/docker-compose.local.yml up --build

# Or to run in background
docker compose --project-directory . -f docker/docker-compose.local.yml up -d --build

# To stop
docker compose --project-directory . -f docker/docker-compose.local.yml down
```

This will build the image locally from your current code instead of pulling from the registry.

Host `node dist/index.js` processes must set `JELLYFIN_DEVICE_ID` to something other than `jellyfin-vrchat`. Jellyfin logs out the previous token when the same user signs in again with that production device id. If a catalog call still gets 401, the server re-authenticates with the stored username and password and retries once.

## Installation (No Docker)

Install Node.js and npm

```bash
npm install
npm run build
```

Rename the `.env.example` file to `.env` and fill in the required fields.  

It's recommended to use a process manager like pm2 to keep it running:

```bash
pm2 start dist/index.js --name vrc-jellyfin
pm2 save
```
Make sure to do `pm2 startup` if you haven't already so it autostarts

## Sample Caddy config

Caddy can be used to allow streaming to the web over HTTPS.

```
media.example.com {
        # VRChat (AVPro) doesn't like tls1.3
        tls {
                # Due to a lack of DHE support, you -must- use an ECDSA cert to support IE 11 on Windows 7
                ciphers TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256 TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256 TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384 TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384 TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256 TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256
        }

        header Strict-Transport-Security "max-age=63072000"
        header X-Content-Type-Options nosniff

        header Content-Security-Policy "
        default-src 'self';
        style-src 'self';
        script-src 'self';
        font-src 'self';
        img-src data: 'self';
        form-action 'self';
        connect-src 'self';
        frame-ancestors 'none';
        "

        # Videos don't require sign-in, just the interface
        @auth {
                not path /v/*
        }

        basicauth @auth {
                vrcuser MY_PASSWORD_HASH # Password can be obtained with `caddy hash-password`
        }

        reverse_proxy 1.2.3.4:4000 {
        }
}
```

## Usage

Open the web UI (port 4000), pick something, and copy the link into the video player.

For albums: **Listen** → music library → latest 20 or search → album → **Make link**. Wait until the sheet shows the URL: the bake has to finish. Unity players need the MP4; they do not play a bare MP3 link.

## Licence

Bloomroom's own source is [MIT](LICENSE). The published images also carry software
under other licences, including the GPL: see
[licenses/THIRD_PARTY_NOTICES.md](licenses/THIRD_PARTY_NOTICES.md).

**DJ analysis is for non-commercial use only**, including the analyser image,
because of the models it uses. See [licence limits](docs/dj-sets.md#licence-limits).
