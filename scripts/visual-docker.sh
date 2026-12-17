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

# Local mode only, nothing reported anywhere: an .env.local on a dev machine
# must not turn this into a cloud build, a Sentry-reporting build or a source-map
# upload. Variables set (even empty) in the process win over .env files.
docker run --rm --ipc=host \
  -v "$PWD":/work -w /work \
  -u "$(id -u):$(id -g)" -e HOME=/tmp \
  -e CI="${CI:-}" \
  -e NEXT_PUBLIC_SUPABASE_URL= -e NEXT_PUBLIC_SUPABASE_ANON_KEY= \
  -e NEXT_PUBLIC_SENTRY_DSN= -e SENTRY_AUTH_TOKEN= \
  "$IMAGE" \
  bash -c 'set -e
    npm run build
    npx playwright test -c playwright.visual.config.ts "$@"' visual "$@"
