# Releases

Releases tell people in the event channel what changed.

## How one ships

1. Merge `feat:`, `fix:` or `perf:` commits to `master`. These subjects become the release notes, so write them for someone using the app. Other types (`chore`, `ci`, `docs`, `test`, `refactor`) stay out.
2. [release-please](https://github.com/googleapis/release-please) keeps a release PR open with the next version and changelog.
3. **Merging that PR publishes.** `.github/workflows/release.yml` creates the GitHub release, dispatches the Docker build for the tag, and posts to Discord. Merge it only when the announcement is wanted.

For a hand-written note, commit `docs/release-notes/vX.Y.Z.md` before merging the release PR. It replaces the generated text on the release and in Discord. Keep it short, ASCII punctuation, and cover music as well as video.

The release PR is opened with the workflow token, so the Docker checks do not run on it.

## Secret

`DISCORD_RELEASE_WEBHOOK` (repository secret) is the event channel webhook, the same one the app reads as `DISCORD_REQUEST_READY_WEBHOOK_URL`. Webhooks do not expire. If it is regenerated, update both. Unset means the release publishes without a ping.

## If the ping fails

Re-run the failed `announce` job from the Actions page.
