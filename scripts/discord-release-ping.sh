#!/usr/bin/env bash
# Announce a published release in the Discord event channel.
# Usage: DISCORD_RELEASE_WEBHOOK=<url> discord-release-ping.sh <tag> <release-url> <notes-file>
set -euo pipefail

tag=$1 url=$2 notes=$3

if [ -z "${DISCORD_RELEASE_WEBHOOK:-}" ]; then
    echo "DISCORD_RELEASE_WEBHOOK unset; skipping Discord ping."
    exit 0
fi

# Discord shows no commit hashes or PR links usefully, so strip what
# release-please appends to each line. Long notes are cut with a link.
jq -n --arg tag "$tag" --arg url "$url" --rawfile notes "$notes" '
  ($notes
    | gsub("\r"; "")
    | gsub(" \\(\\[[^\\]]*\\]\\([^)]*\\)\\)"; "")
    | gsub(", closes \\[[^\\]]*\\]\\([^)]*\\)"; "")
    | sub("^\\s*## [^\n]*\n"; "")
    | sub("^\\s+"; "") | sub("\\s+$"; "")) as $body
  | {
      username: "VRChat Jellyfin",
      allowed_mentions: { parse: [] },
      embeds: [{
        title: "VRChat Jellyfin \($tag)",
        url: $url,
        description: (if ($body | length) > 1800
          then "\($body[0:1800])...\n\nFull notes: \($url)"
          else $body end)
      }]
    }' |
    curl --fail --silent --show-error --output /dev/null \
        --header "Content-Type: application/json" --data-binary @- \
        "$DISCORD_RELEASE_WEBHOOK?wait=true"
echo "Discord release ping sent for $tag"
