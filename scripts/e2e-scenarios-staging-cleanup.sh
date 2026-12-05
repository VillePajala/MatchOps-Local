#!/usr/bin/env bash
# =============================================================================
# Removes the staging scenario suite's throwaway data (club-layer-plan.md
# section 13, automation plan). The suite's global teardown already removes a
# run's accounts and clubs; this script is for a run that was interrupted.
#
#   scripts/e2e-scenarios-staging-cleanup.sh                 every e2e- account / club
#   scripts/e2e-scenarios-staging-cleanup.sh e2e-2026...-x   one run (its prefix)
#
# Only throwaway data: accounts e2e-*@example.com and clubs named e2e-*.
# Accounts first (their rows cascade; club-owned rows are kept by migration
# 077 in club_team_kept_rows, which goes with the club), then the clubs.
#
# STAGING ONLY: the target is fixed to the staging project (no override), like
# scripts/supabase-staging-smoke.sh. Needs: curl, jq, ~/.supabase/access-token.
# =============================================================================
set -euo pipefail

STAGING_REF="uncyxrffqrloypgjalzz"
REF="$STAGING_REF"
if [ -n "${SCENARIO_PROJECT_REF:-}" ] && [ "$SCENARIO_PROJECT_REF" != "$STAGING_REF" ]; then
  echo "Refusing: this script only runs against staging ($STAGING_REF)." >&2
  exit 2
fi
TOKEN=$(cat ~/.supabase/access-token 2>/dev/null || true)
[ -n "$TOKEN" ] || { echo "No ~/.supabase/access-token (run: supabase login)" >&2; exit 2; }

PREFIX="${1:-e2e-}"
if ! [[ "$PREFIX" =~ ^e2e-[0-9a-z-]*$ ]]; then
  echo "Usage: $0 [e2e-<run prefix>]" >&2
  exit 2
fi

sql() {
  local r
  r=$(curl -s -X POST "https://api.supabase.com/v1/projects/$REF/database/query" \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    --data-binary "$(jq -n --arg s "$1" '{query:$s}')")
  echo "$r" | jq -e 'type == "array"' >/dev/null 2>&1 || { echo "SQL failed: $r" >&2; exit 1; }
  echo "$r"
}

users=$(sql "select id from auth.users where email like '${PREFIX}%' and email like '%@example.com'" | jq -r '.[].id')
n=0
for u in $users; do
  [[ "$u" =~ ^[0-9a-f-]{36}$ ]] || continue
  sql "delete from public.sync_tombstones where user_id='$u'; delete from public.rate_limits where key like '%$u'; delete from auth.users where id='$u';" >/dev/null
  n=$((n+1))
done
clubs=$(sql "select id from public.clubs where name like '${PREFIX}%'" | jq -r '.[].id')
c=0
for id in $clubs; do
  [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || continue
  sql "update public.teams set club_team_id = null where club_team_id in (select id from public.club_teams where club_id = '$id');
       delete from public.clubs where id = '$id';" >/dev/null
  c=$((c+1))
done
echo "Removed $n e2e accounts and $c e2e clubs (prefix $PREFIX) from staging."
