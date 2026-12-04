#!/usr/bin/env bash
# =============================================================================
# Club layer test data on STAGING (club-layer-plan.md, Phase 1: mock data only).
#
# A FICTIONAL club for trying "Seura -> Seuran hallinta":
#   - "Esimerkkiseura FC" (active; Taso club id 990001 = the club-sync MOCK
#     club, so "Hae nyt" fills the fixtures from the mock - migration 075)
#     with 3 teams (Taso team ids 880015 / 880014 / 880017 of the mock):
#       P2015 (P11, in use)  coaches: Aino, Mikko and the club user
#       T2014 (T12, in use)  coach:   Mikko
#       P2017 (P9, not in use) no coaches
#   - club user: the staging account taso-mock@match-ops.com
#   - two fictional coach accounts (sign-up on staging, auto-confirm; nobody
#     signs in as them) with a profile name, so the view shows name + email:
#     Aino Valmentaja <aino.valmentaja@example.com>,
#     Mikko Valmentaja <mikko.valmentaja@example.com>.
#     The club user has no name set, so it shows by email alone.
#   - the `club_layer` account flag for taso-mock@match-ops.com ONLY.
#   - with migration 074: a pending invitation (uusi.valmentaja@example.com to
#     T2014) and Aino's pending request to join T2014.
# Re-runnable: fixed ids, upserts.
#
# Usage (from the repo root):
#   scripts/seed-club-layer-staging.sh            create / refresh the data (club active)
#   scripts/seed-club-layer-staging.sh paused     set the club 'suspended' (paused view)
#   scripts/seed-club-layer-staging.sh active     set it back to 'active'
#   scripts/seed-club-layer-staging.sh remove     delete the club, the two coach accounts
#                                                 and the flag
#
# STAGING ONLY: the target is fixed to the staging project (no override), like
# scripts/supabase-staging-smoke.sh. Needs: curl, jq, ~/.supabase/access-token,
# .env.development. Requires migrations 070 and 072 on staging.
# =============================================================================
set -euo pipefail

STAGING_REF="uncyxrffqrloypgjalzz"
REF="$STAGING_REF"
if [ -n "${SEED_PROJECT_REF:-}" ] && [ "$SEED_PROJECT_REF" != "$STAGING_REF" ]; then
  echo "Refusing: this script only runs against staging ($STAGING_REF)." >&2
  exit 2
fi
URL="https://$REF.supabase.co"
env_value() { grep "^$1=" .env.development | head -1 | cut -d= -f2- | tr -d '\r' | sed -e 's/^["'"'"']//' -e 's/["'"'"']$//'; }
ANON=$(env_value NEXT_PUBLIC_SUPABASE_ANON_KEY)
TOKEN=$(cat ~/.supabase/access-token 2>/dev/null || true)
[ -n "$ANON" ] || { echo ".env.development has no NEXT_PUBLIC_SUPABASE_ANON_KEY" >&2; exit 2; }
[ -n "$TOKEN" ] || { echo "No ~/.supabase/access-token (run: supabase login)" >&2; exit 2; }
[ "$(env_value NEXT_PUBLIC_SUPABASE_URL)" = "$URL" ] || { echo ".env.development does not point at staging ($URL)" >&2; exit 2; }

CLUB_USER_EMAIL="taso-mock@match-ops.com"
COACH_EMAILS=("aino.valmentaja@example.com" "mikko.valmentaja@example.com")
CLUB_ID="e5e00000-0000-4000-8000-000000000001"
T_P2015="e5e00000-0000-4000-8000-000000000011"
T_T2014="e5e00000-0000-4000-8000-000000000012"
T_P2017="e5e00000-0000-4000-8000-000000000013"

sql() {  # prints the JSON result; exits on an API error
  local r
  r=$(curl -s -X POST "https://api.supabase.com/v1/projects/$REF/database/query" \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    --data-binary "$(jq -n --arg s "$1" '{query:$s}')")
  if ! echo "$r" | jq -e 'type == "array"' >/dev/null 2>&1; then
    echo "SQL failed: $r" >&2
    exit 1
  fi
  echo "$r"
}
user_id() { sql "select id from auth.users where lower(email) = lower('$1')" | jq -r '.[0].id // empty'; }

if [ "$(sql "select to_regclass('public.clubs') is not null and to_regprocedure('public.get_club_coaches(uuid)') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "Migrations 070 and 072 must be applied to staging first." >&2
  exit 1
fi
ADMIN=$(user_id "$CLUB_USER_EMAIL")
[ -n "$ADMIN" ] || { echo "No staging account $CLUB_USER_EMAIL" >&2; exit 1; }

case "${1:-seed}" in
  paused|active)
    status=$([ "$1" = "paused" ] && echo suspended || echo active)
    sql "update public.clubs set status = '$status' where id = '$CLUB_ID'" >/dev/null
    echo "Esimerkkiseura FC is now '$status'."
    exit 0
    ;;
  remove)
    # teams.club_team_id is ON DELETE RESTRICT: unlink first (service role).
    sql "update public.teams set club_team_id = null where club_team_id in ('$T_P2015', '$T_T2014', '$T_P2017');
         delete from public.clubs where id = '$CLUB_ID';
         delete from public.account_features where user_id = '$ADMIN' and feature = 'club_layer';
         delete from auth.users where lower(email) in ('${COACH_EMAILS[0]}', '${COACH_EMAILS[1]}');" >/dev/null
    echo "Removed Esimerkkiseura FC, its coach accounts and the club_layer flag."
    exit 0
    ;;
  seed) ;;
  *) echo "Usage: $0 [seed|paused|active|remove]" >&2; exit 2 ;;
esac

# Fictional coach accounts (staging auto-confirms sign-ups). An existing one is reused.
for email in "${COACH_EMAILS[@]}"; do
  if [ -z "$(user_id "$email")" ]; then
    curl -s --http1.1 -X POST "$URL/auth/v1/signup" -H "apikey: $ANON" -H "Content-Type: application/json" \
      -d "{\"email\":\"$email\",\"password\":\"Seed-$(od -An -N12 -tx4 /dev/urandom | tr -d ' \n')!\"}" >/dev/null
  fi
done
AINO=$(user_id "${COACH_EMAILS[0]}")
MIKKO=$(user_id "${COACH_EMAILS[1]}")
[ -n "$AINO" ] && [ -n "$MIKKO" ] || { echo "Could not create the coach accounts (is auto-confirm on for staging?)" >&2; exit 1; }

sql "
update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{\"name\": \"Aino Valmentaja\"}'::jsonb where id = '$AINO';
update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{\"name\": \"Mikko Valmentaja\"}'::jsonb where id = '$MIKKO';
insert into public.clubs (id, name, status, taso_club_id) values ('$CLUB_ID', 'Esimerkkiseura FC', 'active', '990001')
  on conflict (id) do update set name = excluded.name, status = 'active', taso_club_id = excluded.taso_club_id;
insert into public.club_teams (id, club_id, name, category_name, enabled, taso_team_id) values
  ('$T_P2015', '$CLUB_ID', 'P2015', 'P11', true, '880015'),
  ('$T_T2014', '$CLUB_ID', 'T2014', 'T12', true, '880014'),
  ('$T_P2017', '$CLUB_ID', 'P2017', 'P9', false, '880017')
  on conflict (id) do update set name = excluded.name, category_name = excluded.category_name, enabled = excluded.enabled,
    taso_team_id = excluded.taso_team_id;
insert into public.club_members (club_id, user_id, role, verified_note) values
  ('$CLUB_ID', '$ADMIN', 'club_admin', 'staging seed (fictional club)')
  on conflict do nothing;
insert into public.team_access (club_team_id, user_id, source) values
  ('$T_P2015', '$AINO', 'operator'),
  ('$T_P2015', '$MIKKO', 'operator'),
  ('$T_P2015', '$ADMIN', 'operator'),
  ('$T_T2014', '$MIKKO', 'operator')
  on conflict do nothing;
insert into public.account_features (user_id, feature, enabled) values ('$ADMIN', 'club_layer', true)
  on conflict (user_id, feature) do update set enabled = true;
" >/dev/null

# Part 3 (migration 074): one open invitation and one coach's request, so
# "Pending" has both kinds. Fixed ids; re-seeding re-opens them.
if [ "$(sql "select to_regclass('public.club_invitations') is not null as t" | jq -r '.[0].t')" = "true" ]; then
  sql "
insert into public.club_invitations (id, club_id, club_team_id, email, name, created_by) values
  ('e5e00000-0000-4000-8000-000000000021', '$CLUB_ID', '$T_T2014', 'uusi.valmentaja@example.com', 'Uusi Valmentaja', '$ADMIN')
  on conflict (id) do update set status = 'pending', expires_at = now() + interval '14 days', decided_at = null, accepted_by = null;
delete from public.team_access where club_team_id = '$T_T2014' and user_id = '$AINO';
insert into public.team_access_requests (id, club_team_id, user_id) values
  ('e5e00000-0000-4000-8000-000000000031', '$T_T2014', '$AINO')
  on conflict (id) do update set status = 'pending', decided_at = null, decided_by = null;
" >/dev/null
  echo "Pending: an invitation (uusi.valmentaja@example.com -> T2014) and Aino's request to join T2014."
fi

echo "Seeded Esimerkkiseura FC (3 teams, club user $CLUB_USER_EMAIL, coaches ${COACH_EMAILS[*]})."
echo "club_layer flag granted to $CLUB_USER_EMAIL only."
if [ "$(sql "select to_regclass('public.club_taso_keys') is not null as t" | jq -r '.[0].t')" = "true" ]; then
  echo "Taso (075): in Seura -> Seuran hallinta paste any key (staging runs club-sync in mock mode) and press 'Hae nyt'."
fi
