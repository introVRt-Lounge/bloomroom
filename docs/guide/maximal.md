# Maximal setup

Everything Bloomroom can do, one optional service at a time. Start from a working [minimal setup](setup.md). Settings go in the `.env` beside `compose.yml`; apply them with `docker compose up -d`. Commands run on the Bloomroom machine, in that folder.

| Service | Adds | Runs on |
| --- | --- | --- |
| [Public address and sign-in](#public-address-and-sign-in) | links for people outside your network | your reverse proxy |
| [DJ analyser](#dj-analyser) | beat matched and continuous mixes | any x86-64 Linux host, CPU |
| [LumiBake](#lumibake-visuals) | MilkDrop visuals in music links | Windows or Linux with an NVIDIA GPU |
| [Object storage](#object-storage-watch-together) | Watch Together browser rooms | any S3 compatible service |
| [Radarr and Lidarr](#movie-and-album-requests) | movie and album requests | wherever you run them |
| [YouTube](#youtube) | YouTube lookups from Listen | inside Bloomroom |
| [Discord Activity](#discord-activity) | tapes played together inside Discord | inside Bloomroom, on a second port |
| [Deeper analysis](#deeper-analysis) | better cue points, prepared overnight | a GPU or large CPU host |

Several of these report themselves here:

```bash
curl -s http://localhost:4000/config
```

## Public address and sign-in

**Adds:** links that work for anyone you send them to.

**Needs:** a domain, and a reverse proxy with HTTPS and a sign-in. Bloomroom has no sign-in of its own. Leave only these paths open:

| Path | Why |
| --- | --- |
| `/v/*` | video players open stream links without signing in |
| `/w/*`, `/ws/watch/*` (WebSocket) | Watch Together guests |
| `/share`, `/og.png` | link previews in chat apps |

Any proxy works; there is a [Caddy example](https://github.com/introVRt-Lounge/bloomroom#sample-caddy-config). [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) with Discord as the identity provider is the sign-in that also tells Bloomroom who someone is, which [requests](#movie-and-album-requests) require. Add the claims `id`, `name`, `preferred_username` and `picture` to the identity provider's OIDC claims.

Make links while browsing on the public address: a link uses the address in your browser.

**Check:** from outside your network,

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://<your-host>/libraries   # a redirect or 401, never 200
curl -s https://<your-host>/v/nothing                                    # Proxy not found or expired...
```

The second answer comes from Bloomroom, so stream links are getting through.

**Without it:** links work only on your own network.

## DJ analyser

**Adds:** **DJ join** with matched tempo, continuous mixes, and key and tempo labels for analysed tracks.

**Needs:** about 1.2 GB for the image. CPU only: about 90 seconds for a 10 minute track on one core. **Non-commercial use only**, because of the models inside ([licence limits](../dj-sets.md#licence-limits)).

**Set up:** save this as `compose.override.yml` beside `compose.yml` (Compose reads both):

<<< ./compose.analyser.yml{yaml}

Add to `.env`, then `docker compose up -d`:

```bash
DJ_ANALYZE_TOKEN=any-long-random-string
```

**More hosts** share the work. On each extra x86-64 machine:

```bash
docker run -d --restart unless-stopped -p 8768:8768 \
  -e DJ_ANALYZE_TOKEN=the-same-token \
  ghcr.io/introvrt-lounge/bloomroom-dj-analyze:master
```

and in `.env` list every analyser, including the local one:

```bash
DJ_ANALYZE_URLS=http://dj-analyze:8768,http://<other-host>:8768
```

Keep port 8768 on your own network.

**Check:**

```bash
docker compose exec bloomroom wget -qO- http://dj-analyze:8768/healthz
# {"ok": true, "analyzer": "..."}
```

Then record an album with **DJ join**. The check above does not test the token; a recording does.

**Without it:** **DJ mix**, **Matched fades** and the tempo options are greyed out and say why. Straight cuts and crossfades work.

## LumiBake visuals

**Adds:** MilkDrop visuals, a track title overlay and cover art drawn into the MP4.

**Needs:** [LumiBake](https://github.com/heavygee/lumibake) on a machine with an NVIDIA GPU and NVENC. **It does not have to be the Bloomroom machine, or run the same operating system.** Bloomroom can stay on any Linux box with no GPU and send the audio over your network to a Windows PC or a Linux GPU host.

```mermaid
flowchart LR
    app["Bloomroom<br/>any Linux host"] -- "audio, track list, cover art" --> baker["LumiBake baker<br/>Windows or Linux + NVIDIA<br/>port 8766"]
    baker -- "finished MP4" --> app
```

**Set up the baker** on the GPU machine:

- **Windows:** install `lumibake-win.msi` from the [releases](https://github.com/heavygee/lumibake/releases). It runs as a service, opens TCP 8766, updates itself, and writes its token to `%ProgramData%\lumibake-baker\baker.env`.
- **Linux:** build LumiBake, then run `LUMIBAKE_BAKE_TOKEN=<long-random-string> bash scripts/install-linux-baker.sh`.

LumiBake's [baker service page](https://github.com/heavygee/lumibake/blob/main/docs/baker-service.md) has the full steps.

**Point Bloomroom at it** in `.env`:

```bash
LUMIBAKE_BAKE_URLS=http://<gpu-host>:8766
LUMIBAKE_BAKE_TOKEN=<the baker's token>
```

List several bakers with commas; they are tried in order. The connection is plain HTTP, so keep it on your own network.

**Check:**

```bash
docker compose exec bloomroom wget -qO- http://<gpu-host>:8766/healthz
# ok
```

Then record an album with **Add visualizations**, and:

```bash
docker compose logs bloomroom | grep "Visuals skipped"
```

No output means the baker did the work.

**Without it:** with no baker set, **Add visualizations** is greyed out and says why. With a baker set but unreachable, the recording **succeeds with cover art instead**; the recording window and the tape list say so, and recording it again tries the visuals again. Recordings with visuals take about 1.7 GB per hour of disk on the Bloomroom machine; see [bake storage](../deployment.md#bake-storage).

## Object storage (Watch Together)

**Adds:** [Watch Together](../watch-together.md), a browser room where one host controls playback. Guests need no account.

**Needs:** an S3 compatible bucket that guests' browsers can read: public read, and CORS allowing `GET` from your Bloomroom address. Give the bucket a lifecycle rule that expires objects after a day or so. The setting names say `OCI` (Oracle Cloud) for historical reasons; other S3 services work the same way.

```bash
OCI_HLS_PUBLISH=1
OCI_S3_ENDPOINT=https://<s3-endpoint>
OCI_S3_ACCESS_KEY=...
OCI_S3_SECRET_KEY=...
OCI_S3_BUCKET=<bucket>
OCI_S3_NAMESPACE=<your Oracle namespace, or any word elsewhere>
OCI_PUBLIC_BASE=https://<public-address-of-the-bucket>
```

A room plays the whole film. `OCI_HLS_MAX_SECONDS` caps the encoded length for test runs; leave it unset.

Also set `OCI_S3_REGION` if your service needs one. Encoding runs on the Bloomroom machine; [dffmpeg](https://github.com/brwyatt/dffmpeg) (`DFFMPEG_*`) can spread it across others.

**Check:** `/config` shows `"ociHlsFanoutEnabled":true` and `"ociHlsMaxSeconds":0`. Then create a room, open the guest link in a private window and press play.

**Without it:** the Watch Together choice is greyed out and says why.

## Movie and album requests

**Adds:** a **Requests** place where people ask for a movie or album and see what is still wanted.

**Needs:** Radarr for movies, Lidarr for albums, and the [Cloudflare Access Discord sign-in](#public-address-and-sign-in), which records who asked. Movies also need a Discord channel webhook.

```bash
# Movies: all three
RADARR_URL=http://<radarr-host>:7878
RADARR_API_KEY=...
DISCORD_REQUEST_READY_WEBHOOK_URL=https://discord.com/api/webhooks/...
# Albums
LIDARR_URL=http://<lidarr-host>:8686
LIDARR_API_KEY=...
```

Check the quality profile and root folder defaults against your own: [movie requests](../movie-requests.md), [album requests](../album-requests.md).

**Check:** `/config` shows `"movieRequestsEnabled":true` or `"albumRequestsEnabled":true`.

**Without it:** there is no Requests tab.

## YouTube

**Adds:** a YouTube panel in Listen search. Pasting a watch link works as soon as you install. Optionally, fetching the audio into your music library.

```bash
YOUTUBE_PASTE=0                  # hides the panel
YOUTUBE_API_KEY=...              # optional, official search
YOUTUBE_ACQUIRE_DIR=/inbox       # fetching; mount a folder Jellyfin also scans
```

Fetching needs the Discord sign-in, and a volume on the `bloomroom` service such as `./media/music/inbox:/inbox`. Details: [YouTube](../youtube-listen.md).

**Check:** `/config` shows `"youtubeAcquireEnabled":true`.

**Without it:** nothing else changes.

## Discord Activity

**Adds:** recorded tapes played together inside Discord, with visuals drawn on each listener's own device. It needs no LumiBake. Still a prototype.

**Needs:** a Discord application, and a second public HTTPS hostname routed to port 4001.

```bash
DISCORD_ACTIVITY_PORT=4001
DISCORD_APP_ID=...
DISCORD_CLIENT_SECRET=...
DISCORD_BOT_TOKEN=...
DISCORD_GUILD_ID=...
DISCORD_ACTIVITY_HOST_ROLE=Admin
```

Publish the port on the `bloomroom` service (`ports: ["4001:4001"]`), or let your proxy reach it. Follow the [portal steps](../discord-activity.md#portal-setup).

**Check:**

```bash
curl -s http://localhost:4001/api/config
# {"clientId":"..."}
```

**Without it:** tapes are still shared by their links.

## Deeper analysis

All optional, on top of the DJ analyser.

| Adds | How | Details |
| --- | --- | --- |
| Beat grids prepared overnight | `DJ_PREWARM_SCHEDULE=1`; electronic genres unless you set `DJ_PREWARM_GENRES` (empty for all) | [DJ sets](../dj-sets.md) |
| Cue points from song structure | run `scripts/songformer-analyze.py` on a GPU host, or a 16 core host with about 15 GB of free memory | [Cue points from song structure](../dj-sets.md#cue-points-from-song-structure) |

**Check:** a recording's log marks joins placed from song structure `~songformer`.

**Without it:** the analyser picks cue points itself.

## What was tested

The minimal setup, the DJ analyser on the same host, and Watch Together's upload to a local S3 stand-in were run on a throwaway install. LumiBake, Radarr, Lidarr, YouTube fetching, the Discord Activity sign-in and a guest browser against real object storage were not part of that run; their steps come from those services' pages and Bloomroom's code.
