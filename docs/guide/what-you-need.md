# What you need

Bloomroom sits in front of a [Jellyfin](https://jellyfin.org) server you already run (or set up alongside it). It does not hold your media.

## Required

- **Jellyfin** with at least one library, and a user for Bloomroom to sign in as.
- **A host with Docker** and Docker Compose.
- **A public HTTPS address** if people outside your network will open the links, which is the case for most VRChat use.

## Optional

Add these when you want the feature. Nothing else depends on them.

| For | You add | Notes |
| --- | --- | --- |
| Beat matched and continuous mixes | the DJ analyser container | included in the [setup](setup.md) below; runs on CPU; **non-commercial use only** |
| MilkDrop visuals in music links | [LumiBake](https://github.com/heavygee/lumibake) on a machine with an NVIDIA GPU | without it, a music link shows cover art |
| Watch Together | S3 compatible object storage | see [Watch Together](../watch-together.md) |
| Movie and album requests | Radarr, Lidarr | see [Requests](requests.md) |

What is inside each image, with versions, is on [Dependencies](../dependencies.md).
