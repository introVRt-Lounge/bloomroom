# Minimal setup

Two containers, Jellyfin and Bloomroom, on one x86-64 Linux machine. No GPU, no object storage, no other accounts. If you already run Jellyfin, it is one container.

## What you get, and what you do not

| You get | You do not get (see [Maximal setup](maximal.md)) |
| --- | --- |
| Browse Jellyfin films, shows and music | MilkDrop visuals in music links |
| A stream link for a film or episode, to paste into VRChat, ChilloutVR or Resonite | Beat matched and continuous DJ mixes |
| An album or your own track list recorded into one MP4 link, with cover art, as straight cuts or crossfades, hearing each join first | Watch Together browser rooms |
| Link lifetimes, revoking, and a history of recorded tapes | Movie and album requests, Discord sign-in, Discord Activity |
| | Any sign-in, or access from outside your network |

The web page still offers **Add visualizations**, DJ mix and Watch Together. Without their service they answer with a "not configured" or "requires" message. Choose **Crossfade** or **Straight cuts** when you build a mix.

Links work for players that can reach this machine: on the same network, with VRChat's **Allow Untrusted URLs** on.

## Before you start

- Docker with Docker Compose.
- About 5 GB of disk for the images, plus room for recordings.
- Media files for Jellyfin to read.

## 1. Write two files

Make a folder with a `compose.yml`:

<<< ./compose.example.yml{yaml}

and a `.env` beside it:

```bash
JELLYFIN_USERNAME=bloomroom
JELLYFIN_PASSWORD=choose-a-password
```

**Already run Jellyfin?** Delete the `jellyfin` service and the `jellyfin-config` volume, and add `JELLYFIN_HOST=http://<its-address>:8096` to `.env`. Use an address a container can reach, not `localhost`. Create the `bloomroom` user in your Jellyfin and skip step 2.

## 2. Set up Jellyfin

Put films in `media/movies`, shows in `media/shows` and music in `media/music`, then:

```bash
docker compose up -d jellyfin
```

Open `http://<your-host>:8096`, create your admin account and add a library for each folder you filled. Wait for the scan to finish. Then under **Dashboard → Users**, add a user with the name and password from `.env`. It does not need to be an administrator.

::: details Do this step from the command line instead (for a new Jellyfin only)
Save this as `jellyfin-first-run.sh` beside `.env` and run `JELLYFIN_ADMIN_PASSWORD=choose-another bash jellyfin-first-run.sh`. It needs `curl` and `jq`.

<<< ./jellyfin-first-run.sh{bash}
:::

## 3. Start Bloomroom

```bash
docker compose up -d
docker compose logs -f bloomroom
```

`Jellyfin authentication ready` means it is connected. Open `http://<your-host>:4000`.

![The Watch page with three films](/screens/watch.png)

## 4. Make your first link

Pick a film, choose **VRChat cinema (paste link)**, and press **Make VRChat link**. Paste the link into a video player. The full walk-through is on [Watch](watch.md).

## 5. Check it

Run on the Bloomroom machine:

```bash
curl -s http://localhost:4000/healthz
# {"ok":true,"jellyfinReady":true}
curl -s http://localhost:4000/libraries
# lists your Jellyfin libraries
curl -s -r 0-1000000 -o sample.mp4 -w '%{http_code} %{content_type}\n' '<the link you made>'
# 200 video/mp4
ls -l sample.mp4
# about a megabyte, not zero
```

A `200` with an empty file is not a working link.

## Before you invite anyone outside your network

Bloomroom has **no sign-in of its own**: anyone who can reach port 4000 can browse your library and make links. Do not forward that port to the internet. Put a reverse proxy with HTTPS and a sign-in in front: see [Public address and sign-in](maximal.md#public-address-and-sign-in).

## Updating

```bash
docker compose pull && docker compose up -d
```

Back up the `bloomroom-data` volume. It holds your links, recordings, favourites and song corrections.
