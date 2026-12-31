# Troubleshooting

Start with the log: `docker compose logs bloomroom`.

| You see | Cause | Do |
| --- | --- | --- |
| `Jellyfin auth failed (attempt n/30)` at start | Jellyfin is still starting, or the address or password is wrong | Two or three attempts are normal. If it keeps going, check `JELLYFIN_HOST`, the user and the password |
| Empty library | Jellyfin has not finished scanning | In Jellyfin, **Dashboard → Scan All Libraries** |
| Another community's name in the header | Bloomroom picks a site profile by hostname, and an unknown hostname gets the maintainers' | Known limitation; links you make are unaffected |
| The video player in VRChat refuses the link | VRChat only plays unlisted domains when untrusted URLs are allowed | In VRChat settings, turn on **Allow Untrusted URLs** |
| A link plays on your network and nowhere else | It was made through a local address | Open Bloomroom through its public address and make the link again |
| Watch Together says it requires fan-out | No object storage is configured | See [Watch Together](../watch-together.md) |
| "DJ analyser is not configured" | `DJ_ANALYZE_URL` is unset or the analyser is down | `docker compose ps dj-analyze`, and check both services share `DJ_ANALYZE_TOKEN` |
| A player switches between **Video** and **Stream** | | Choose **Stream** |
| A group sees the film start at different places | The link was pasted before the bake finished | Wait until the dialog says it is ready |

Still stuck: [open an issue](https://github.com/introVRt-Lounge/bloomroom/issues).
