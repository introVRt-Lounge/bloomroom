#!/bin/sh
# Compare (default) or regenerate (--update) the how-to pictures in the same
# container CI uses. Needs Docker; nothing else from the host.
set -eu
cd "$(dirname "$0")/../.."
image="mcr.microsoft.com/playwright:v$(node -p "require('./package-lock.json').packages['node_modules/@playwright/test'].version")-noble"
[ "${1:-}" = "--update" ] && set -- --update-snapshots
# node_modules in a volume, so the host's own install is left alone.
exec docker run --rm --ipc=host -v "$PWD":/w -v /w/node_modules -w /w -e CI=1 -e OWNER="$(id -u):$(id -g)" "$image" sh -c '
  npm ci --no-audit --no-fund && npx tsc && npx vite build -c config/vite.config.mts && npx playwright test -c test/screens/playwright.config.ts "$@"
  status=$?
  chown -R "$OWNER" dist docs/public/screens test-results playwright-report 2>/dev/null
  exit $status' sh "$@"
