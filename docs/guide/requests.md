# Requests

Requests are off until you configure them. When they are on, the header gains a **Requests** place beside Watch and Listen, where people ask for a movie or album and see what is still wanted.

Set these in `.env`, and add each name to the `environment:` list of the `bloomroom` service:

| Feature | Settings | Details |
| --- | --- | --- |
| Movies | `RADARR_URL`, `RADARR_API_KEY`, `DISCORD_REQUEST_READY_WEBHOOK_URL` | [Movie requests](../movie-requests.md) |
| Albums | `LIDARR_URL`, `LIDARR_API_KEY` | [Album requests](../album-requests.md) |

Requests record who asked, using Discord identity from Cloudflare Access. Without that sign-in in front, asking is refused.
