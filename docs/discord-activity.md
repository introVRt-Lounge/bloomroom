# Discord Activity (prototype)

Play one recorded tape together inside Discord: everyone in the Activity hears
the same moment, and anyone can play, pause, seek or jump to a track.

Built on the [Embedded App SDK](https://docs.discord.com/developers/activities/overview),
following Discord's starter sample for sign-in.

## Choosing the tape

In the tape history, name a tape `discord` (or whatever `DISCORD_ACTIVITY_TAPE`
says). The newest live tape with that name is the one on offer. It stays up as
long as its link does; after that, record it again.

## What is reachable

The Activity runs on its own port (`DISCORD_ACTIVITY_PORT`), separate from the
web app. Only that port is meant to be routed publicly, and it has no other
routes.

| Route | Who | What |
| --- | --- | --- |
| `GET /`, `GET /assets/*` | anyone | the Activity page and its licences |
| `GET /api/config` | anyone | the Discord client id |
| `POST /api/session` | anyone, answers members only | sign in with a Discord OAuth code |
| `GET /media/<session>/<tape>` | signed in | the tape |
| `WS /ws/<session>` | signed in | the shared play position |

A session is given only when the user is a member of `DISCORD_GUILD_ID` and
Discord's activity instance API lists them in the instance they named.

## Auth lifecycle

The Discord access token is used once for those checks and is not stored by the
server. The session token is held in memory for six hours. When it lapses, or
the server restarts, the page signs in again by itself. Someone removed from the
server keeps an existing session until it lapses.

## Deploying

The web app's container needs `DISCORD_ACTIVITY_PORT`, `DISCORD_APP_ID`,
`DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID`, and a
route from the Activity hostname to that port. Unsigned sign-ins are counted by
`CF-Connecting-IP`, with an overall cap in case that header is forged.

## Sign-in limits

Turn on **proxy authentication** (Activities > Settings, beta) and set
`DISCORD_PUBLIC_KEY`: requests signed by Discord's proxy are then limited per
user, apart from anyone calling the hostname directly. Without it, a determined
stranger can use up the shared allowance and make members wait.

## Portal setup

1. **Activities > Settings**: enable Activities, and tick web, iOS and Android.
2. **Activities > URL Mappings**: `/` to the public Activity hostname.
3. **OAuth2 > Redirects**: add `https://127.0.0.1` (required, not used).
4. **App Testers** (or the developer team): add each tester.
5. **Installation**: the default "Launch" entry point command is created when
   Activities is enabled.

## Limits

Until Discord verifies the app, the Activity is visible only to the developer
team and invited testers, and only launches in servers with fewer than 25
members, DMs and group DMs
([Discord support](https://support-dev.discord.com/hc/en-us/articles/26576097154199)).
Membership is still checked against `DISCORD_GUILD_ID`, wherever it is launched.
