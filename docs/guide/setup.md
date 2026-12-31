# Set up

From nothing to a first shared link. These steps were run from empty volumes against a fresh Jellyfin.

## 1. Write the compose file

Make a folder with a `compose.yml`:

<<< ./compose.example.yml{yaml}

If you already run Jellyfin, delete the `jellyfin` service and its volume, and set `JELLYFIN_HOST` to its address.

Put your media in `media/` beside the file, or change that mount.

## 2. Write `.env`

```bash
JELLYFIN_USERNAME=bloomroom
JELLYFIN_PASSWORD=choose-a-password
DJ_ANALYZE_TOKEN=any-long-random-string
```

## 3. Start Jellyfin and add your libraries

```bash
docker compose up -d jellyfin
```

Open `http://<your-host>:8096` and finish Jellyfin's setup: create your admin account, then add a **Movies**, **Shows** or **Music** library pointing into `/media`. Wait for the scan to finish.

Then under **Dashboard → Users**, add a user with the name and password from `.env`. It does not need to be an administrator.

## 4. Start Bloomroom

```bash
docker compose up -d
docker compose logs -f bloomroom
```

`Jellyfin authentication ready` means it is connected. Open `http://<your-host>:4000`.

![The Watch page with three films](/screens/watch.png)

## 5. Make your first link

Pick a film, choose **VRChat cinema (paste link)**, and press **Make VRChat link**. Paste the link into a video player. The full walk-through is on [Watch](watch.md).

## 6. Put it on a public address

Bloomroom has **no sign-in of its own**: anyone who can reach port 4000 can browse your library and make links. Before exposing it, put a reverse proxy with HTTPS and a sign-in in front, and leave only these paths open:

| Path | Why |
| --- | --- |
| `/v/*` | video players open stream links without signing in |
| `/w/*`, `/ws/watch/*` | Watch Together guests |
| `/share` | link previews in chat apps |

Open the app through that public address when you make links: the link uses the address in your browser.

## Updating

```bash
docker compose pull && docker compose up -d
```

Back up the `bloomroom-data` volume. It holds your links, favourites and song corrections.
