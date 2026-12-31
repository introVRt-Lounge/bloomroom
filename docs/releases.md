# Releases

Releases tell people in the event channel what changed.

## How one ships

1. Merge `feat:`, `fix:` or `perf:` commits to `master`. These subjects become the release notes, so write them for someone using the app. Other types (`chore`, `ci`, `docs`, `test`, `refactor`) stay out.
2. [release-please](https://github.com/googleapis/release-please) keeps a release PR open with the next version and changelog.
3. **Merging that PR publishes.** `.github/workflows/release.yml` creates the GitHub release, dispatches the Docker build for the tag, and, for a major or minor release, posts to Discord. Patch releases (only `fix:` or `perf:` since the last one) publish without a ping. Merge it only when the announcement is wanted.

For a hand-written note, commit `docs/release-notes/vX.Y.Z.md` before merging the release PR. It replaces the generated text on the release and in Discord. Keep it short, ASCII punctuation, and cover music as well as video.

The release PR is opened with the workflow token, so the Docker checks do not run on it.

## Secret

`DISCORD_RELEASE_WEBHOOK` (repository secret) is a webhook on the event channel used only for releases, separate from the one the app posts requests with. Its name in Discord is the posting name. Webhooks do not expire; if it is regenerated, update the secret. Unset means the release publishes without a ping.

## If the ping fails

Re-run the failed `announce` job from the Actions page.
