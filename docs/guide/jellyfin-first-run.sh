#!/usr/bin/env bash
# Finish a brand-new Jellyfin from the command line. Needs curl and jq.
# Run it beside .env:  JELLYFIN_ADMIN_PASSWORD=... bash jellyfin-first-run.sh
set -euo pipefail
J=${J:-http://localhost:8096}
: "${JELLYFIN_ADMIN_PASSWORD:?set a password for the Jellyfin admin account}"
. ./.env
A='MediaBrowser Client="setup", Device="cli", DeviceId="setup-cli", Version="1"'
json=(-H 'Content-Type: application/json')

until curl -fs "$J/Startup/Configuration" >/dev/null; do sleep 2; done
curl -fsS "${json[@]}" -d '{"UICulture":"en-US","MetadataCountryCode":"US","PreferredMetadataLanguage":"en"}' "$J/Startup/Configuration"
curl -fsS "$J/Startup/User" >/dev/null
curl -fsS "${json[@]}" -d "{\"Name\":\"admin\",\"Password\":\"$JELLYFIN_ADMIN_PASSWORD\"}" "$J/Startup/User"
curl -fsS -X POST "$J/Startup/Complete"

TOKEN=$(curl -fsS "${json[@]}" -H "Authorization: $A" -d "{\"Username\":\"admin\",\"Pw\":\"$JELLYFIN_ADMIN_PASSWORD\"}" "$J/Users/AuthenticateByName" | jq -r .AccessToken)
H="Authorization: $A, Token=\"$TOKEN\""

# Add the libraries you have; delete the lines you do not need.
library() { # name type folder
  mkdir -p "media/$3"
  curl -fsS -X POST -H "$H" "${json[@]}" -d "{\"LibraryOptions\":{\"PathInfos\":[{\"Path\":\"/media/$3\"}]}}" \
    "$J/Library/VirtualFolders?name=$1&collectionType=$2&refreshLibrary=false"
}
library Movies movies movies
library Shows tvshows shows
library Music music music

curl -fsS -H "$H" "${json[@]}" -d "{\"Name\":\"$JELLYFIN_USERNAME\",\"Password\":\"$JELLYFIN_PASSWORD\"}" "$J/Users/New" >/dev/null
curl -fsS -X POST -H "$H" "$J/Library/Refresh"
echo "Jellyfin is ready; it is scanning your libraries."
curl -fsS -H "$H" "$J/Items/Counts"
echo
