# Choose your setup

Bloomroom sits in front of a [Jellyfin](https://jellyfin.org) server. It does not hold your media. There are two ways to run it.

| | [Minimal setup](setup.md) | [Maximal setup](maximal.md) |
| --- | --- | --- |
| Machines | one x86-64 Linux host with Docker | the same host, plus whatever you add; an NVIDIA machine for visuals |
| Services | Jellyfin, Bloomroom | any of the optional services, one at a time |
| Links work | on your network | anywhere, behind your own sign-in |
| Music links | cover art, cuts or crossfades | MilkDrop visuals, DJ mixes |

Start minimal. Every service in the maximal setup is optional and is added to a working minimal install.

```mermaid
flowchart LR
    browser["Your browser"] --> app
    player["VRChat player"] --> app
    subgraph core["Minimal: one Linux host, no GPU"]
        app["Bloomroom"] --> jf["Jellyfin"]
    end
    app -.-> dj["DJ analyser<br/>CPU, any Linux host"]
    app -.-> bake["LumiBake<br/>NVIDIA, Windows or Linux"]
    app -.-> s3["S3 object storage<br/>Watch Together"]
    app -.-> arr["Radarr, Lidarr<br/>requests"]
```

## For AI agents

Asking an agent to set this up is expected. Give it [llms-full.txt](https://introvrt-lounge.github.io/bloomroom/llms-full.txt), which is these pages as one text file; [llms.txt](https://introvrt-lounge.github.io/bloomroom/llms.txt) is the index ([llmstxt.org](https://llmstxt.org)). Both are built from the pages you are reading.
