#!/usr/bin/env bash
# The whole match day in a phone browser, against a PRODUCTION BUILD of this
# checkout that talks to the STAGING Supabase project
# (tests/e2e/scenarios/matchday.scenario.ts, docs/06-testing/e2e-guide.md).
#
#   npm run e2e:matchday                          # build, then run
#   E2E_SKIP_BUILD=1 npm run e2e:matchday         # run against the build already in .next
#   npm run e2e:matchday -- -g "offline"          # extra Playwright args pass through
#   E2E_CHROME=/usr/bin/google-chrome npm run e2e:matchday   # your own Chrome
#
# The addresses come from .env.development (staging). A build that names any
# other Supabase project is refused, so an old production build left in .next
# can never be tested by accident.
set -euo pipefail
cd "$(dirname "$0")/.."

STAGING_REF="uncyxrffqrloypgjalzz"
# Variables set in the process win over .env files. Sentry stays empty: nothing is reported.
NEXT_PUBLIC_SUPABASE_URL=$(sed -n 's/^NEXT_PUBLIC_SUPABASE_URL=//p' .env.development | tr -d "\"'\r")
NEXT_PUBLIC_SUPABASE_ANON_KEY=$(sed -n 's/^NEXT_PUBLIC_SUPABASE_ANON_KEY=//p' .env.development | tr -d "\"'\r")
export NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY
export NEXT_PUBLIC_SENTRY_DSN= SENTRY_AUTH_TOKEN=
[ "$NEXT_PUBLIC_SUPABASE_URL" = "https://$STAGING_REF.supabase.co" ] || {
  echo "Refusing: .env.development does not point at staging." >&2; exit 2; }

# The build stamps these two tracked files; put them back afterwards unless they were already edited.
STAMPED=(public/changelog.json public/sw.js)
if git diff --quiet -- "${STAMPED[@]}" 2>/dev/null; then
  trap 'git checkout -q -- "${STAMPED[@]}"' EXIT
fi

if [ -z "${E2E_SKIP_BUILD:-}" ]; then npm run build; fi
[ -f .next/BUILD_ID ] || { echo "No build in .next: run without E2E_SKIP_BUILD." >&2; exit 2; }
projects=$(grep -rhoE '[a-z0-9]{20}\.supabase\.co' .next/static | sort -u || true)
[ "$projects" = "$STAGING_REF.supabase.co" ] || {
  echo "Refusing: the build in .next does not talk to staging only." >&2; exit 2; }

E2E_SERVER=build E2E_WORKERS="${E2E_WORKERS:-2}" E2E_PORT="${E2E_PORT:-3008}" \
  npx playwright test -c playwright.staging.config.ts scenarios/matchday "$@"
