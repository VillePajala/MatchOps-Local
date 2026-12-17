#!/usr/bin/env bash
# Runs the visual regression + layout suite inside the official Playwright
# Docker image - the same image CI uses - so fonts and anti-aliasing match the
# committed reference images. Builds the app first (local mode, no Supabase).
#
#   npm run test:visual            # check against the reference images
#   npm run test:visual:update     # re-render the reference images (review the diff!)
#   npm run test:visual -- -g "match view"   # extra Playwright args pass through
#
# The image tag follows the installed @playwright/test version, so the browser
# build always matches the test runner.
set -euo pipefail
cd "$(dirname "$0")/.."

PW_VERSION=$(node -p "require('@playwright/test/package.json').version")
IMAGE="mcr.microsoft.com/playwright:v${PW_VERSION}-noble"

# node_modules: on a Linux host (CI, WSL) the host's own install is mounted
# as-is (same platform, no reinstall) and the container runs as the host user,
# so files it writes (.next, reports) stay the user's. On macOS/Windows the
# host's native binaries (Next's SWC, sharp) would not run in the Linux
# container: a Docker volume holds a Linux install made inside the container
# (as root; Docker Desktop maps bind-mount ownership back to the user).
if [ "$(uname -s)" = "Linux" ]; then
  RUN_ARGS=(-u "$(id -u):$(id -g)")
  INSTALL='true'
else
  RUN_ARGS=(-v matchops-visual-node-modules:/work/node_modules)
  INSTALL='npm ci --no-audit --no-fund'
fi

# Local mode only, nothing reported anywhere: an .env.local on a dev machine
# must not turn this into a cloud build, a Sentry-reporting build or a source-map
# upload. Variables set (even empty) in the process win over .env files.
docker run --rm --ipc=host \
  -v "$PWD":/work -w /work \
  "${RUN_ARGS[@]}" -e HOME=/tmp \
  -e CI="${CI:-}" \
  -e NEXT_PUBLIC_SUPABASE_URL= -e NEXT_PUBLIC_SUPABASE_ANON_KEY= \
  -e NEXT_PUBLIC_SENTRY_DSN= -e SENTRY_AUTH_TOKEN= \
  -e INSTALL="$INSTALL" \
  "$IMAGE" \
  bash -c 'set -e
    echo "visual: $(node -v) in $(. /etc/os-release && echo "$PRETTY_NAME"), Playwright image '"$PW_VERSION"'"
    $INSTALL
    npm run build
    npx playwright test -c playwright.visual.config.ts "$@"' visual "$@"
