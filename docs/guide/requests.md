# Requests

Requests are off until you configure them. When they are on, the header gains a **Requests** place beside Watch and Listen, where people ask for a movie or album and see what is still wanted.

Set these in `.env`. [Maximal setup](maximal.md#movie-and-album-requests) has the steps and the check.

| Feature | Settings | Details |
| --- | --- | --- |
| Movies | `RADARR_URL`, `RADARR_API_KEY`, `DISCORD_REQUEST_READY_WEBHOOK_URL` | [Movie requests](../movie-requests.md) |
| Albums | `LIDARR_URL`, `LIDARR_API_KEY` | [Album requests](../album-requests.md) |

Requests record who asked, using Discord identity from Cloudflare Access. Without that sign-in in front, asking is refused.

## How long requests are kept

The server deletes a request and its channel messages 30 days after the title arrives, or after 180 days if it never does. A Watch Together record goes 7 days after the session ends.

To delete one member's request and Watch Together records now, run this in the server's container with their Discord user ID:

```sh
node dist/forgetCli.js 123456789012345678
```
