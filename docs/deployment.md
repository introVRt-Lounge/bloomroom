# Docker Deployment

This project includes a `docker-compose.yml` file for easy deployment. Variants
live in `docker/`; run them from the repository root so `.env` and relative paths
resolve there:

```bash
docker compose --project-directory . -f docker/docker-compose.prod.yml up -d
```

## Environment Variables

Required:
- `JELLYFIN_HOST`
- `JELLYFIN_USERNAME` 
- `JELLYFIN_PASSWORD`

Optional (see `.env.example` for defaults):
- `AUDIO_BITRATE`, `VIDEO_BITRATE`, `MAX_AUDIO_CHANNELS`, `MAX_HEIGHT`, `MAX_WIDTH`
- `AUDIO_BAKE_HOST_DIR` — host directory for Listen bakes (see below)

## Bake storage

Listen bakes are the only large thing this app writes: roughly 1.7 GB per hour
of visualised mix. Keeping them in the `/data` volume put them on the system
disk, so compose bind-mounts a host directory at `/bakes` and sets
`AUDIO_BAKE_DIR=/bakes`. Override the host side with `AUDIO_BAKE_HOST_DIR`,
and give each stack its own directory — the app treats the bake directory as
its own and deletes anything in it that its proxy store does not know about,
so two stacks sharing one would collect each other's mixes.

## Deployment

1. Set environment variables
2. Deploy with Docker Compose

The bundled compose files pass the app's settings through from your
shell or `.env`; one you have not set stays unset in the container. The visual
baker is reached over the network (`LUMIBAKE_BAKE_URLS`), and the Discord
Activity also needs a route to its port.

`docker-compose.yml` expects an existing external network called `traefik_net`
and carries Traefik labels for the maintainers' hostname; change or remove both.
The README has a minimal compose file without them.

Service runs on port 4000.

## Updates that wait until nobody is using it

The image carries a Watchtower
[pre-update hook](https://watchtower.nickfedor.com/latest/advanced-features/lifecycle-hooks/)
that skips an update while a bake runs, a watch party is connected, or anyone has
used the app in the last 10 minutes. Watchtower ignores it unless hooks are
switched on for the Watchtower container:

```yaml
environment:
  WATCHTOWER_LIFECYCLE_HOOKS: "true"
```

`docker compose up -d` by hand still replaces the container at once.

## Keeping logs across updates

Docker's default log file is deleted with the container. On a systemd host, send
the app's log to the journal instead, and read it with
`journalctl CONTAINER_NAME=bloomroom`:

```yaml
logging:
  driver: journald
```
