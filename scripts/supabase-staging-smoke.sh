#!/usr/bin/env bash
# =============================================================================
# Supabase STAGING smoke test (review 9.2) - grants, RLS and sync RPCs, run on demand
# =============================================================================
# The SQL (migrations, RPCs, RLS, grants) is otherwise covered only by tests with a
# mocked client. This drives the real staging API with throwaway users:
#   1. the service-only functions (057) exist and anon/authenticated cannot execute them;
#   2. one user cannot read another user's rows (RLS);
#   3. sync_write_check answers apply / stale / deleted (059);
#   4. sync_tombstones is closed to clients;
#   5. account_features (064): readable by its owner only, not writable by clients;
#   6. playbooks (065): nothing visible without a playbook_access grant; with one, the
#      playbook and its concepts; none of the three tables writable by clients;
#   7. game_themes (066): own rows CRUD, set_game_themes replaces a game's selection
#      in order, another user sees and changes nothing;
#   8. clear_all_user_data runs, clears game themes, and keeps the granted features
#      and playbook access;
#   9. playbook codes (067): a valid code grants and consumes a use, a second redeem
#      answers 'already' without consuming one; expired / revoked / used_up / invalid;
#      10 failures an hour -> rate_limited; playbook_codes is closed to clients;
#  10. club layer (070; skipped until 070 is applied): coach A (team 1), coach B
#      (team 2), coach C (both), club user, outsider each read exactly their rows by
#      direct PostgREST query; another club stays invisible; nothing is writable by
#      clients; teams.club_team_id can be set only to an own team and never cleared by
#      a client; a removed coach and a club that left give 0 rows; a suspended club
#      stays readable (read-only) to its club user and coaches, and no team can be
#      linked to it;
#      clear_all_user_data keeps team access. 072: get_club_coaches gives the
#      coaches' emails to the club's club user only (also while suspended).
#  11. training planner (071): drills / training_sessions own rows only, another user
#      reads and changes nothing, anon is refused, sync_write_check covers both tables,
#      clear_all_user_data deletes both; 086: active_time_records own rows only, no FK on
#      session_id, end >= start, sync_write_check + clear_all_user_data cover it; 073: player count min-max and focus tags
#      stored, a reversed count refused; 080: the points heading stored, an unknown one refused;
#      083: the age range and Helpota / Vaikeuta stored, a reversed / too young range and an
#      over-long note refused.
#      088: merge_settings_runs merges practice results per run (added, later end, re-rating,
#      old app without savedAt, malformed skipped, 100 cap), keeps the other settings and does
#      not count as a newer edit; concurrent merges all kept; own row only; anon refused;
#      the trigger keeps the stored runs on another device's plain save (a newer copy still wins).
#      089: own_concepts own rows only (B reads / writes / changes nothing, anon refused), title
#      1-36, format, body object <= 64 KB, source shape; newer edit wins (stale), a delete leaves
#      a deletion record (old edit -> deleted, re-create clears it); clear_all_user_data covers it.
#  12. club invitations, requests, removal (074; skipped until applied): a club user
#      invites by email, the invited account (only) sees and accepts it, a duplicate /
#      invalid / foreign-team invite is refused, cancel; club search + teams in use, one
#      pending request, reject -> 7-day wait, withdraw, approve; remove a coach (0 rows
#      after); neither table writable directly; a paused club refuses every write but
#      keeps the pending list readable.
#  13. club Taso key + sync (075 + the club-sync Edge Function in MOCK mode; skipped
#      until applied): only the club user may store a key; a key of another club and a
#      malformed key are refused; the key is never readable; the sync writes the teams
#      in use only (league + tournament fixtures, roster, obstacles) and adds new Taso
#      teams switched off; a second "Hae nyt" within 10 minutes is refused; a rerun
#      changes nothing; coach A reads its team's fixtures and 0 rows of team 2, the club
#      user both, an outsider none; nothing of the club tables or the service functions
#      is writable / callable by clients; officials are names + roles only; a paused
#      club refuses the sync; removing the key deletes the Vault secret and keeps the
#      data; a removed coach reads 0 fixtures.
#  14. club event log (076; skipped until applied): an invitation, its acceptance, a
#      request and its rejection, the key added / removed (with who did it), a sync run
#      and a coach removal each leave one event, newest first, with names resolved; the
#      log holds no key and no player data; a coach / outsider gets nothing, the table
#      is closed to every client and its writer is not callable; the daily-job path
#      refuses a request without its secret; deleting the club deletes its events.
#  15. link an own team (077; skipped until applied): a coach links an own team to a club
#      team (dry run = summary, nothing written; forward vs history scope); bad matches
#      (player not in the roster, another team's fixture, a Taso player twice, an old game
#      in "from now on") and a paused club are refused; the history move re-owns the team,
#      roster, games + child rows, plan, session and adjustment in one go, links players
#      and games to Taso, keeps the game content; a rerun changes nothing and logs once;
#      new records of the linked team are the team's, a personal team's stay personal; a
#      client cannot set, change or clear the owner; clear_all_user_data keeps team rows;
#      deleting the account keeps them with the team (readable by the club user only);
#      a second coach links into the same club team: Taso or name + number joins an
#      existing player (one club_player_ref), same match stays the coach's own (conflict).
#  16. pre-move snapshot (078; skipped until applied): a real link writes one snapshot of
#      exactly the rows it re-owns (counts = the confirmed summary), a dry run and a rerun
#      write none; no client (coach, club user, outsider, anon) reads or writes it; support
#      restores the move (rows personal again); the 90-day job deletes a back-dated
#      snapshot; deleting the account deletes the coach's snapshots.
# Test users are deleted at the end (Management API, the Supabase CLI's token).
#
# STAGING ONLY: the target is fixed to the staging project (no override). Usage:
#   scripts/supabase-staging-smoke.sh
# Needs: curl, jq, ~/.supabase/access-token (`supabase login`), .env.development.
# =============================================================================
set -uo pipefail

# Allowlist, not a denylist: the script runs SQL (incl. deleting auth users) with a
# Management API token, so it must never target any other project.
STAGING_REF="uncyxrffqrloypgjalzz"
REF="$STAGING_REF"
if [ -n "${SMOKE_PROJECT_REF:-}" ] && [ "$SMOKE_PROJECT_REF" != "$STAGING_REF" ]; then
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

PASS=0; FAIL=0; USERS=()
SMOKE_PB="smoke-pb-$(date +%s)-$(od -An -N2 -tx2 /dev/urandom | tr -d ' ')"
SMOKE_CLUB="smoke-club-$(date +%s)-$(od -An -N2 -tx2 /dev/urandom | tr -d ' ')"
ok()   { PASS=$((PASS+1)); echo "  ok   $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  FAIL $1 (got: $2)"; }
expect() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "$2"; fi; }

sql() {
  curl -s -X POST "https://api.supabase.com/v1/projects/$REF/database/query" \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    --data-binary "$(jq -n --arg s "$1" '{query:$s}')"
}
signup() {  # prints "<jwt> <user id>"
  local email="smoke-$(date +%s)-$(od -An -N4 -tx4 /dev/urandom | tr -d ' ')@example.com"
  local r; r=$(curl -s --http1.1 -X POST "$URL/auth/v1/signup" -H "apikey: $ANON" -H "Content-Type: application/json" \
    -d "{\"email\":\"$email\",\"password\":\"Smoke-$(date +%s)-pw!\"}")
  echo "$(echo "$r" | jq -r .access_token) $(echo "$r" | jq -r .user.id)"
}
BODY_FILE=$(mktemp)
rest() {  # method path jwt [body] -> prints "<http code> <body on one line>"
  local m=$1 p=$2 jwt=$3 body=${4:-}
  local code
  code=$(curl -s --http1.1 -o "$BODY_FILE" -w "%{http_code}" -X "$m" "$URL/rest/v1/$p" \
    -H "apikey: $ANON" -H "Authorization: Bearer $jwt" -H "Content-Type: application/json" \
    ${body:+-d "$body"})
  echo "$code $(tr -d '\n' < "$BODY_FILE")"
}
upsert() {  # path jwt body -> like rest POST, as the app's upsert (INSERT ... ON CONFLICT DO UPDATE)
  local code
  code=$(curl -s --http1.1 -o "$BODY_FILE" -w "%{http_code}" -X POST "$URL/rest/v1/$1" \
    -H "apikey: $ANON" -H "Authorization: Bearer $2" -H "Content-Type: application/json" \
    -H "Prefer: resolution=merge-duplicates,return=minimal" -d "$3")
  echo "$code $(tr -d '\n' < "$BODY_FILE")"
}
check() { rest POST rpc/sync_write_check "$1" "{\"p_table\":\"$2\",\"p_row_id\":\"$3\",\"p_edit_age_ms\":$4}" | cut -d' ' -f2- | jq -r 'if type == "array" then .[0].verdict else .message end'; }

cleanup() {
  local status=$? left
  for u in ${USERS[@]+"${USERS[@]}"}; do
    [[ "$u" =~ ^[0-9a-f-]{36}$ ]] || continue
    sql "delete from public.sync_tombstones where user_id='$u'; delete from public.rate_limits where key like 'club-%:$u'; delete from auth.users where id='$u';" >/dev/null
    left=$(sql "select count(*) as n from auth.users where id='$u'" | jq -r '.[0].n // "?"')
    if [ "$left" != "0" ]; then
      echo "WARNING: test user $u was not removed from staging (left: $left)" >&2
      status=1
    fi
  done
  # Users first: their playbook_access rows go with them (FK cascade); then the playbook.
  sql "delete from public.playbooks where id in ('$SMOKE_PB', '$SMOKE_PB-codes');" >/dev/null
  # Club rows (070) after the users: their teams (which may point at a club team) went
  # with them. The name prefix is unique to this run.
  sql "do \$\$ begin if to_regclass('public.clubs') is not null then delete from public.clubs where name like '$SMOKE_CLUB%'; end if; end \$\$;" >/dev/null
  rm -f "$BODY_FILE"
  exit $status
}
trap cleanup EXIT

echo "Supabase staging smoke ($REF)"
read -r JWT_A UID_A <<<"$(signup)"; [ "$UID_A" != "null" ] && USERS+=("$UID_A")
read -r JWT_B UID_B <<<"$(signup)"; [ "$UID_B" != "null" ] && USERS+=("$UID_B")
[ "$JWT_A" != "null" ] && [ "$JWT_B" != "null" ] || { echo "Sign-up failed (is auto-confirm on for staging?)" >&2; exit 1; }

echo "1. grants"
# Checked in the catalog, not through the API: a 404 from the API also means
# "function not found", which would pass for the wrong reason.
for fn in check_rate_limit upsert_subscription; do
  row=$(sql "select count(*) as n, bool_or(has_function_privilege('anon', p.oid, 'execute')) as anon, bool_or(has_function_privilege('authenticated', p.oid, 'execute')) as auth from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = '$fn'")
  expect "$fn exists" "$(echo "$row" | jq -r '.[0].n > 0')" "true"
  expect "$fn not executable by anon or authenticated" "$(echo "$row" | jq -r '.[0].anon or .[0].auth')" "false"
done

echo "2. RLS"
expect "user A inserts a player" "$(rest POST players "$JWT_A" "{\"id\":\"smoke_p\",\"user_id\":\"$UID_A\",\"name\":\"A\"}" | cut -d' ' -f1)" "201"
expect "user B cannot read A's player" "$(rest GET "players?id=eq.smoke_p&select=id" "$JWT_B" | cut -d' ' -f2-)" "[]"
code=$(rest POST players "$JWT_B" "{\"id\":\"smoke_x\",\"user_id\":\"$UID_A\",\"name\":\"X\"}" | cut -d' ' -f1)
case "$code" in 401|403) ok "user B cannot write a row as A ($code)";; *) bad "user B cannot write a row as A" "$code";; esac

echo "3. sync_write_check"
expect "fresh edit -> apply" "$(check "$JWT_A" players smoke_p 0)" "apply"
expect "1 h old edit -> stale" "$(check "$JWT_A" players smoke_p 3600000)" "stale"
rest DELETE "players?id=eq.smoke_p" "$JWT_A" >/dev/null
expect "old edit to a deleted row -> deleted" "$(check "$JWT_A" players smoke_p 3600000)" "deleted"
expect "unknown table rejected" "$(check "$JWT_A" games x 0)" "Unsupported table"

echo "4. sync_tombstones closed to clients"
body=$(rest GET "sync_tombstones?select=*" "$JWT_A" | cut -d' ' -f2-)
case "$body" in *"permission denied"*) ok "tombstones not readable";; *) bad "tombstones not readable" "$body";; esac

echo "5. account_features"
sql "insert into public.account_features (user_id, feature) values ('$UID_A', 'smoke_flag')" >/dev/null
expect "user A reads its own feature" "$(rest GET "account_features?select=feature,enabled" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '[{"feature":"smoke_flag","enabled":true}]'
expect "user B cannot read A's feature" "$(rest GET "account_features?select=feature" "$JWT_B" | cut -d' ' -f2-)" "[]"
code=$(rest POST account_features "$JWT_B" "{\"user_id\":\"$UID_B\",\"feature\":\"smoke_self\"}" | cut -d' ' -f1)
case "$code" in 401|403) ok "user B cannot grant itself a feature ($code)";; *) bad "user B cannot grant itself a feature" "$code";; esac
rest PATCH "account_features?feature=eq.smoke_flag" "$JWT_A" '{"enabled":false}' >/dev/null
rest DELETE "account_features?feature=eq.smoke_flag" "$JWT_A" >/dev/null
expect "user A cannot change or delete its feature" "$(sql "select count(*) filter (where enabled) as n from public.account_features where user_id='$UID_A'" | jq -r '.[0].n')" "1"

echo "6. playbooks"
sql "insert into public.playbooks (id, name) values ('$SMOKE_PB', 'Smoke'); insert into public.playbook_concepts (playbook_id, id, format, phase, data) values ('$SMOKE_PB', 'c1', '8v8', 'Perusteet', '{\"id\":\"c1\"}');" >/dev/null
expect "user A without access sees no playbook" "$(rest GET "playbooks?id=eq.$SMOKE_PB&select=id" "$JWT_A" | cut -d' ' -f2-)" "[]"
expect "user A without access sees no concepts" "$(rest GET "playbook_concepts?playbook_id=eq.$SMOKE_PB&select=id" "$JWT_A" | cut -d' ' -f2-)" "[]"
sql "insert into public.playbook_access (playbook_id, user_id) values ('$SMOKE_PB', '$UID_A')" >/dev/null
expect "user A with access reads the playbook" "$(rest GET "playbooks?id=eq.$SMOKE_PB&select=id,name" "$JWT_A" | cut -d' ' -f2- | jq -c .)" "[{\"id\":\"$SMOKE_PB\",\"name\":\"Smoke\"}]"
expect "user A with access reads its concepts" "$(rest GET "playbook_concepts?playbook_id=eq.$SMOKE_PB&select=id,data" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '[{"id":"c1","data":{"id":"c1"}}]'
expect "user A reads its own grant" "$(rest GET "playbook_access?select=playbook_id" "$JWT_A" | cut -d' ' -f2- | jq -r 'map(.playbook_id) | index("'"$SMOKE_PB"'") != null')" "true"
expect "user B sees nothing of it" "$(rest GET "playbooks?id=eq.$SMOKE_PB&select=id" "$JWT_B" | cut -d' ' -f2-)$(rest GET "playbook_concepts?playbook_id=eq.$SMOKE_PB&select=id" "$JWT_B" | cut -d' ' -f2-)$(rest GET "playbook_access?playbook_id=eq.$SMOKE_PB&select=user_id" "$JWT_B" | cut -d' ' -f2-)" "[][][]"
code=$(rest POST playbooks "$JWT_A" '{"id":"smoke-pb-x","name":"X"}' | cut -d' ' -f1)
case "$code" in 401|403) ok "user A cannot create a playbook ($code)";; *) bad "user A cannot create a playbook" "$code";; esac
code=$(rest POST playbook_concepts "$JWT_A" "{\"playbook_id\":\"$SMOKE_PB\",\"id\":\"c2\",\"format\":\"8v8\",\"phase\":\"P\",\"data\":{}}" | cut -d' ' -f1)
case "$code" in 401|403) ok "user A cannot add a concept ($code)";; *) bad "user A cannot add a concept" "$code";; esac
code=$(rest POST playbook_access "$JWT_B" "{\"playbook_id\":\"$SMOKE_PB\",\"user_id\":\"$UID_B\"}" | cut -d' ' -f1)
case "$code" in 401|403) ok "user B cannot grant itself access ($code)";; *) bad "user B cannot grant itself access" "$code";; esac
rest PATCH "playbooks?id=eq.$SMOKE_PB" "$JWT_A" '{"name":"Hacked"}' >/dev/null
rest PATCH "playbook_concepts?playbook_id=eq.$SMOKE_PB" "$JWT_A" '{"data":{"x":1}}' >/dev/null
rest DELETE "playbook_concepts?playbook_id=eq.$SMOKE_PB" "$JWT_A" >/dev/null
rest DELETE "playbook_access?playbook_id=eq.$SMOKE_PB" "$JWT_A" >/dev/null
expect "user A cannot change or delete any of it" "$(sql "select (select name from public.playbooks where id='$SMOKE_PB') || '/' || (select count(*) from public.playbook_concepts where playbook_id='$SMOKE_PB' and data = '{\"id\":\"c1\"}') || '/' || (select count(*) from public.playbook_access where playbook_id='$SMOKE_PB') as r" | jq -r '.[0].r')" "Smoke/1/1"

echo "7. game_themes"
themes() { rest GET "game_themes?game_id=eq.$2&select=playbook_id,concept_id,sort&order=sort" "$1" | cut -d' ' -f2- | jq -c 'map("\(.playbook_id)/\(.concept_id)/\(.sort)")'; }
expect "user A inserts its own theme" "$(rest POST game_themes "$JWT_A" "{\"user_id\":\"$UID_A\",\"game_id\":\"smoke_g\",\"playbook_id\":\"pb\",\"concept_id\":\"c1\"}" | cut -d' ' -f1)" "201"
expect "user A reads it" "$(themes "$JWT_A" smoke_g)" '["pb/c1/0"]'
rest PATCH "game_themes?game_id=eq.smoke_g&concept_id=eq.c1" "$JWT_A" '{"sort":3}' >/dev/null
expect "user A updates it" "$(themes "$JWT_A" smoke_g)" '["pb/c1/3"]'
code=$(rest POST rpc/set_game_themes "$JWT_A" '{"p_game_id":"smoke_g","p_themes":[{"playbookId":"pb","conceptId":"c2"},{"playbookId":"pb","conceptId":"c1"},{"playbookId":"pb","conceptId":"c2"}]}' | cut -d' ' -f1)
case "$code" in 2??) ok "set_game_themes succeeds ($code)";; *) bad "set_game_themes succeeds" "$code";; esac
expect "set_game_themes replaces the selection in order (repeat dropped)" "$(themes "$JWT_A" smoke_g)" '["pb/c2/0","pb/c1/1"]'
expect "user B cannot read A's themes" "$(themes "$JWT_B" smoke_g)" "[]"
code=$(rest POST game_themes "$JWT_B" "{\"user_id\":\"$UID_A\",\"game_id\":\"smoke_g\",\"playbook_id\":\"pb\",\"concept_id\":\"cx\"}" | cut -d' ' -f1)
case "$code" in 401|403) ok "user B cannot write a theme as A ($code)";; *) bad "user B cannot write a theme as A" "$code";; esac
rest DELETE "game_themes?game_id=eq.smoke_g" "$JWT_B" >/dev/null
rest POST rpc/set_game_themes "$JWT_B" '{"p_game_id":"smoke_g","p_themes":[]}' >/dev/null
expect "user B cannot delete or replace A's themes" "$(themes "$JWT_A" smoke_g)" '["pb/c2/0","pb/c1/1"]'
code=$(rest POST rpc/set_game_themes "$JWT_A" '{"p_game_id":"smoke_g","p_themes":{"x":1}}' | cut -d' ' -f1)
expect "set_game_themes rejects a non-array" "$code" "400"
expect "anon cannot read game_themes" "$(rest GET "game_themes?select=game_id" "$ANON" | cut -d' ' -f2- | jq -r 'if type == "array" then "rows" else "denied" end')" "denied"
rest DELETE "game_themes?game_id=eq.smoke_g&concept_id=eq.c1" "$JWT_A" >/dev/null
expect "user A deletes one of its themes" "$(themes "$JWT_A" smoke_g)" '["pb/c2/0"]'

echo "8. clear_all_user_data"
rest POST players "$JWT_A" "{\"id\":\"smoke_q\",\"user_id\":\"$UID_A\",\"name\":\"Q\"}" >/dev/null
code=$(rest POST rpc/clear_all_user_data "$JWT_A" '{}' | cut -d' ' -f1)
case "$code" in 2??) ok "clear_all_user_data succeeds ($code)";; *) bad "clear_all_user_data succeeds" "$code";; esac
expect "user A's rows are gone" "$(rest GET "players?select=id" "$JWT_A" | cut -d' ' -f2-)" "[]"
expect "user A's game themes are gone" "$(themes "$JWT_A" smoke_g)" "[]"
expect "granted features survive the clear" "$(rest GET "account_features?select=feature" "$JWT_A" | cut -d' ' -f2- | jq -r 'length')" "1"
expect "playbook access survives the clear" "$(rest GET "playbook_concepts?playbook_id=eq.$SMOKE_PB&select=id" "$JWT_A" | cut -d' ' -f2- | jq -r 'length')" "1"

echo "9. playbook codes"
# Codes are random per run; only their hashes go to the database (as create-code.mjs does).
CPB="$SMOKE_PB-codes"
code_hash() { printf '%s' "$1" | tr -d ' -' | tr '[:lower:]' '[:upper:]' | sha256sum | cut -d' ' -f1; }
rnd() { od -An -N6 -tx1 /dev/urandom | tr -d ' \n' | tr '[:lower:]' '[:upper:]'; }
C_OK="SMOKE-$(rnd)"; C_EXP="SMOKE-$(rnd)"; C_REV="SMOKE-$(rnd)"; C_ONE="SMOKE-$(rnd)"
sql "insert into public.playbooks (id, name) values ('$CPB', 'Smoke codes');
     insert into public.playbook_codes (code_hash, playbook_id, label, expires_at, max_uses, revoked) values
       ('$(code_hash "$C_OK")',  '$CPB', 'smoke ok',      null,                         5,    false),
       ('$(code_hash "$C_EXP")', '$CPB', 'smoke expired', now() - interval '1 minute',  null, false),
       ('$(code_hash "$C_REV")', '$CPB', 'smoke revoked', null,                         null, true),
       ('$(code_hash "$C_ONE")', '$CPB', 'smoke one use', null,                         1,    false);" >/dev/null
redeem() { rest POST rpc/redeem_playbook_code "$1" "{\"p_code\":\"$2\"}" | cut -d' ' -f2- | jq -c '{ok, error, already, playbook_id, playbook_name}'; }
uses() { sql "select uses from public.playbook_codes where code_hash='$(code_hash "$1")'" | jq -r '.[0].uses'; }
lower_nodash=$(printf '%s' "$C_OK" | tr -d '-' | tr '[:upper:]' '[:lower:]')
expect "valid code (lower-case, no dashes) grants the playbook" "$(redeem "$JWT_B" "$lower_nodash")" "{\"ok\":true,\"error\":null,\"already\":null,\"playbook_id\":\"$CPB\",\"playbook_name\":\"Smoke codes\"}"
expect "it consumed one use" "$(uses "$C_OK")" "1"
expect "user B now reads the playbook" "$(rest GET "playbooks?id=eq.$CPB&select=id" "$JWT_B" | cut -d' ' -f2- | jq -r 'length')" "1"
expect "second redeem -> already" "$(redeem "$JWT_B" "$C_OK" | jq -r '"\(.ok)/\(.already)"')" "true/true"
expect "already did not consume a use" "$(uses "$C_OK")" "1"
expect "expired code -> expired" "$(redeem "$JWT_A" "$C_EXP" | jq -r .error)" "expired"
expect "revoked code -> revoked" "$(redeem "$JWT_A" "$C_REV" | jq -r .error)" "revoked"
expect "one-use code: first redeem ok" "$(redeem "$JWT_A" "$C_ONE" | jq -r .ok)" "true"
read -r JWT_C UID_C <<<"$(signup)"; [ "$UID_C" != "null" ] && USERS+=("$UID_C")
expect "one-use code: second user -> used_up" "$(redeem "$JWT_C" "$C_ONE" | jq -r .error)" "used_up"
expect "unknown code -> invalid" "$(redeem "$JWT_A" "NOPE-NOPE-NOPE")" '{"ok":false,"error":"invalid","already":null,"playbook_id":null,"playbook_name":null}'
expect "user A holds only the grant from the one-use code" "$(rest GET "playbook_access?playbook_id=eq.$CPB&select=user_id" "$JWT_A" | cut -d' ' -f2- | jq -r 'length')" "1"
expect "anon cannot redeem" "$(rest POST rpc/redeem_playbook_code "$ANON" '{"p_code":"x"}' | cut -d' ' -f1 | grep -cE '^(401|403|404)$')" "1"
for _ in 1 2 3 4 5 6 7 8 9 10; do redeem "$JWT_C" "WRONG-$(rnd)" >/dev/null; done
expect "after 10 failures in an hour -> rate_limited (user C)" "$(redeem "$JWT_C" "$C_OK" | jq -r .error)" "rate_limited"
expect "the rate limit is per user (user A still fine)" "$(redeem "$JWT_A" "$C_OK" | jq -r .ok)" "true"
body=$(rest GET "playbook_codes?select=*" "$JWT_A" | cut -d' ' -f2-)
case "$body" in *"permission denied"*) ok "playbook_codes not readable by clients";; *) bad "playbook_codes not readable by clients" "$body";; esac
body=$(rest GET "playbook_code_attempts?select=*" "$JWT_C" | cut -d' ' -f2-)
case "$body" in *"permission denied"*) ok "playbook_code_attempts not readable by clients";; *) bad "playbook_code_attempts not readable by clients" "$body";; esac

echo "10. club layer (070)"
if [ "$(sql "select to_regclass('public.clubs') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "  skip migration 070 is not applied to staging"
else
  read -r JWT_CA UID_CA <<<"$(signup)"; [ "$UID_CA" != "null" ] && USERS+=("$UID_CA")   # coach of team 1
  read -r JWT_CB UID_CB <<<"$(signup)"; [ "$UID_CB" != "null" ] && USERS+=("$UID_CB")   # coach of team 2
  read -r JWT_CC UID_CC <<<"$(signup)"; [ "$UID_CC" != "null" ] && USERS+=("$UID_CC")   # coach of both
  read -r JWT_AD UID_AD <<<"$(signup)"; [ "$UID_AD" != "null" ] && USERS+=("$UID_AD")   # club user
  read -r JWT_OU UID_OU <<<"$(signup)"; [ "$UID_OU" != "null" ] && USERS+=("$UID_OU")   # outsider
  # Fixed ids per run so the checks can name them; another club (X) with its own team.
  ids=$(sql "insert into public.clubs (name, status) values ('$SMOKE_CLUB', 'pilot'), ('$SMOKE_CLUB-x', 'active') returning id, name" | jq -r 'sort_by(.name) | map(.id) | join(" ")')
  read -r CLUB CLUBX <<<"$ids"
  ids=$(sql "insert into public.club_teams (club_id, name, enabled) values ('$CLUB', 'T1', true), ('$CLUB', 'T2', true), ('$CLUBX', 'TX', true) returning id, name" | jq -r 'sort_by(.name) | map(.id) | join(" ")')
  read -r T1 T2 TX <<<"$ids"
  sql "insert into public.club_members (club_id, user_id) values ('$CLUB', '$UID_AD');
       insert into public.team_access (club_team_id, user_id, source) values
         ('$T1', '$UID_CA', 'operator'), ('$T2', '$UID_CB', 'operator'),
         ('$T1', '$UID_CC', 'invite'),   ('$T2', '$UID_CC', 'request');" >/dev/null
  ids_of() { rest GET "$1" "$2" | cut -d' ' -f2- | jq -r 'if type == "array" then map(.id // .club_team_id // .user_id) | sort | join(",") else "error" end'; }
  sorted() { printf '%s\n' "$@" | LC_ALL=C sort | paste -sd, -; }

  expect "coach A sees only team 1" "$(ids_of "club_teams?select=id" "$JWT_CA")" "$T1"
  expect "coach A gets 0 rows of team 2 by direct query" "$(rest GET "club_teams?id=eq.$T2&select=id" "$JWT_CA" | cut -d' ' -f2-)" "[]"
  expect "coach B sees only team 2" "$(ids_of "club_teams?select=id" "$JWT_CB")" "$T2"
  expect "coach C sees both teams" "$(ids_of "club_teams?select=id" "$JWT_CC")" "$(sorted "$T1" "$T2")"
  expect "club user sees every team of the club (not club X's)" "$(ids_of "club_teams?select=id" "$JWT_AD")" "$(sorted "$T1" "$T2")"
  expect "coach A reads its club" "$(ids_of "clubs?select=id" "$JWT_CA")" "$CLUB"
  expect "club user reads its club only" "$(ids_of "clubs?select=id" "$JWT_AD")" "$CLUB"
  expect "coach A reads only its own access row" "$(rest GET "team_access?select=club_team_id,user_id" "$JWT_CA" | cut -d' ' -f2- | jq -r 'map("\(.club_team_id)/\(.user_id)") | join(",")')" "$T1/$UID_CA"
  expect "coach C does not see co-coach rows" "$(rest GET "team_access?user_id=neq.$UID_CC&select=user_id" "$JWT_CC" | cut -d' ' -f2-)" "[]"
  expect "club user reads all 4 access rows of the club" "$(rest GET "team_access?select=user_id" "$JWT_AD" | cut -d' ' -f2- | jq -r 'length')" "4"
  expect "coach A cannot read the club users" "$(rest GET "club_members?select=user_id" "$JWT_CA" | cut -d' ' -f2-)" "[]"
  expect "club user reads its club users" "$(rest GET "club_members?select=user_id" "$JWT_AD" | cut -d' ' -f2- | jq -r 'map(.user_id) | join(",")')" "$UID_AD"
  expect "outsider sees nothing" "$(for t in clubs club_teams club_members team_access; do rest GET "$t?select=*" "$JWT_OU" | cut -d' ' -f2-; done | tr -d '\n')" "[][][][]"
  body=$(rest GET "clubs?select=id" "$ANON" | cut -d' ' -f2-)
  case "$body" in *"permission denied"*) ok "anon cannot read clubs";; *) bad "anon cannot read clubs" "$body";; esac

  code=$(rest POST team_access "$JWT_OU" "{\"club_team_id\":\"$T1\",\"user_id\":\"$UID_OU\",\"source\":\"request\"}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "outsider cannot grant itself access ($code)";; *) bad "outsider cannot grant itself access" "$code";; esac
  code=$(rest POST club_members "$JWT_CA" "{\"club_id\":\"$CLUB\",\"user_id\":\"$UID_CA\"}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "coach cannot make itself a club user ($code)";; *) bad "coach cannot make itself a club user" "$code";; esac
  code=$(rest POST clubs "$JWT_AD" '{"name":"Hack"}' | cut -d' ' -f1)
  case "$code" in 401|403) ok "club user cannot create a club ($code)";; *) bad "club user cannot create a club" "$code";; esac
  rest PATCH "club_teams?id=eq.$T1" "$JWT_AD" '{"enabled":false,"name":"Hacked"}' >/dev/null
  rest DELETE "team_access?club_team_id=eq.$T2" "$JWT_AD" >/dev/null
  rest PATCH "clubs?id=eq.$CLUB" "$JWT_AD" '{"status":"active"}' >/dev/null
  expect "club user cannot change or delete anything directly" "$(sql "select (select name || '/' || enabled from public.club_teams where id='$T1') || '/' || (select count(*) from public.team_access where club_team_id='$T2') || '/' || (select status from public.clubs where id='$CLUB') as r" | jq -r '.[0].r')" "T1/true/2/pilot"

  # 072: the coaches' sign-in emails, for the club's club user only.
  HAS_072=$(sql "select to_regprocedure('public.get_club_coaches(uuid)') is not null as t" | jq -r '.[0].t')
  coaches_of() { rest POST rpc/get_club_coaches "$1" "{\"p_club_id\":\"$2\"}" | cut -d' ' -f2-; }
  if [ "$HAS_072" = "true" ]; then
    expect "club user gets its club's 3 coaches (072)" "$(coaches_of "$JWT_AD" "$CLUB" | jq -r 'if type == "array" then map(.user_id) | sort | join(",") else "error" end')" "$(sorted "$UID_CA" "$UID_CB" "$UID_CC")"
    expect "... each with the sign-in email" "$(coaches_of "$JWT_AD" "$CLUB" | jq -r 'map(.email | test("^smoke-[0-9a-f-]+@example\\.com$")) | all')" "true"
    expect "... and no name when the profile has none" "$(coaches_of "$JWT_AD" "$CLUB" | jq -r 'map(has("name") and .name == null) | all')" "true"
    expect "a coach gets no coach emails (072)" "$(coaches_of "$JWT_CA" "$CLUB")" "[]"
    expect "an outsider gets no coach emails (072)" "$(coaches_of "$JWT_OU" "$CLUB")" "[]"
    expect "the club user gets nothing of another club (072)" "$(coaches_of "$JWT_AD" "$CLUBX")" "[]"
    code=$(rest POST rpc/get_club_coaches "$ANON" "{\"p_club_id\":\"$CLUB\"}" | cut -d' ' -f1)
    case "$code" in 401|403|404) ok "anon cannot call get_club_coaches ($code)";; *) bad "anon cannot call get_club_coaches" "$code";; esac
  else
    echo "  skip migration 072 is not applied to staging"
  fi

  expect "personal team without a club link still inserts" "$(rest POST teams "$JWT_CA" "{\"id\":\"smoke_tp\",\"user_id\":\"$UID_CA\",\"name\":\"Own\"}" | cut -d' ' -f1)" "201"
  code=$(rest POST teams "$JWT_CA" "{\"id\":\"smoke_t2\",\"user_id\":\"$UID_CA\",\"name\":\"Not mine\",\"club_team_id\":\"$T2\"}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "coach A cannot link a team to team 2 ($code)";; *) bad "coach A cannot link a team to team 2" "$code";; esac
  expect "coach A links a team to team 1" "$(rest POST teams "$JWT_CA" "{\"id\":\"smoke_t1\",\"user_id\":\"$UID_CA\",\"name\":\"Club T1\",\"club_team_id\":\"$T1\"}" | cut -d' ' -f1)" "201"
  code=$(rest PATCH "teams?id=eq.smoke_t1" "$JWT_CA" '{"club_team_id":null}' | cut -d' ' -f1)
  case "$code" in 401|403) ok "coach A cannot unlink the club team ($code)";; *) bad "coach A cannot unlink the club team" "$code";; esac
  expect "a personal team links once with access" "$(rest PATCH "teams?id=eq.smoke_tp" "$JWT_CA" "{\"club_team_id\":\"$T1\"}" | cut -d' ' -f1)" "204"
  expect "the club links are as set" "$(sql "select string_agg(id || '=' || coalesce(club_team_id::text, '-'), ',' order by id) as r from public.teams where user_id='$UID_CA'" | jq -r '.[0].r')" "smoke_t1=$T1,smoke_tp=$T1"
  expect "a team update that leaves the link alone works" "$(rest PATCH "teams?id=eq.smoke_t1" "$JWT_CA" '{"name":"Renamed"}' | cut -d' ' -f1)" "204"

  code=$(rest POST rpc/clear_all_user_data "$JWT_CC" '{}' | cut -d' ' -f1)
  case "$code" in 2??) ok "clear_all_user_data succeeds for coach C ($code)";; *) bad "clear_all_user_data succeeds for coach C" "$code";; esac
  expect "team access survives the clear" "$(ids_of "club_teams?select=id" "$JWT_CC")" "$(sorted "$T1" "$T2")"

  sql "delete from public.team_access where club_team_id='$T2' and user_id='$UID_CB'" >/dev/null
  expect "a removed coach gets 0 rows" "$(rest GET "club_teams?select=id" "$JWT_CB" | cut -d' ' -f2-)$(rest GET "clubs?select=id" "$JWT_CB" | cut -d' ' -f2-)" "[][]"
  sql "update public.clubs set status='suspended' where id='$CLUB'" >/dev/null
  expect "a suspended club stays readable to its coach" "$(ids_of "club_teams?select=id" "$JWT_CC")/$(rest GET "clubs?select=status" "$JWT_CC" | cut -d' ' -f2- | jq -r 'map(.status) | join(",")')/$(rest GET "team_access?select=user_id" "$JWT_CC" | cut -d' ' -f2- | jq -r 'length')" "$(sorted "$T1" "$T2")/suspended/2"
  expect "coach of a suspended club still cannot read the club users" "$(rest GET "club_members?select=user_id" "$JWT_CC" | cut -d' ' -f2-)" "[]"
  [ "$HAS_072" = "true" ] && expect "club user of a suspended club still gets the coaches (072)" "$(coaches_of "$JWT_AD" "$CLUB" | jq -r 'length')" "2"
  code=$(rest POST teams "$JWT_CC" "{\"id\":\"smoke_tc\",\"user_id\":\"$UID_CC\",\"name\":\"Paused\",\"club_team_id\":\"$T1\"}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "no team can be linked to a suspended club's team ($code)";; *) bad "no team can be linked to a suspended club's team" "$code";; esac
  expect "a personal team still works for the coach of a suspended club" "$(rest POST teams "$JWT_CC" "{\"id\":\"smoke_tcp\",\"user_id\":\"$UID_CC\",\"name\":\"Own\"}" | cut -d' ' -f1)" "201"
  expect "a suspended club stays readable to its club user" "$(rest GET "clubs?select=id,status" "$JWT_AD" | cut -d' ' -f2- | jq -r 'map("\(.id)/\(.status)") | join(",")')" "$CLUB/suspended"
  expect "club user still reads the suspended club's teams, access rows and club users" "$(ids_of "club_teams?select=id" "$JWT_AD")/$(rest GET "team_access?select=user_id" "$JWT_AD" | cut -d' ' -f2- | jq -r 'length')/$(rest GET "club_members?select=user_id" "$JWT_AD" | cut -d' ' -f2- | jq -r 'length')" "$(sorted "$T1" "$T2")/3/1"
  rest PATCH "clubs?id=eq.$CLUB" "$JWT_AD" '{"status":"active"}' >/dev/null
  rest PATCH "club_teams?id=eq.$T1" "$JWT_AD" '{"enabled":false}' >/dev/null
  expect "a suspended club stays read-only for its club user" "$(sql "select (select status from public.clubs where id='$CLUB') || '/' || (select enabled from public.club_teams where id='$T1') as r" | jq -r '.[0].r')" "suspended/true"
  sql "update public.clubs set status='left' where id='$CLUB'" >/dev/null
  expect "a club that left is invisible to its coach and club user" "$(for j in "$JWT_CC" "$JWT_AD"; do for t in clubs club_teams team_access club_members; do rest GET "$t?select=*" "$j" | cut -d' ' -f2-; done; done | tr -d '\n')" "[][][][][][][][]"
fi

echo "11. training planner (071)"
expect "user A inserts its own drill" "$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_d\",\"name\":\"Rondo\",\"category\":\"rondo\"}" | cut -d' ' -f1)" "201"
expect "user A inserts its own session" "$(rest POST training_sessions "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_s\",\"team_id\":\"t1\",\"session_date\":\"2026-12-01\",\"attendance\":[{\"playerId\":\"p1\",\"status\":\"late\"}]}" | cut -d' ' -f1)" "201"
expect "073: drill player count and focus tags are stored" "$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dt\",\"name\":\"Kolmiot\",\"player_count_min\":4,\"player_count_max\":8,\"focus_tags\":[\"passing\",\"Oma\"]}" | cut -d' ' -f1)/$(rest GET "drills?id=eq.smoke_dt&select=player_count_min,player_count_max,focus_tags" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '201/[{"player_count_min":4,"player_count_max":8,"focus_tags":["passing","Oma"]}]'
code=$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dr\",\"name\":\"X\",\"player_count_min\":8,\"player_count_max\":4}" | cut -d' ' -f1)
case "$code" in 400|409|422) ok "073: a reversed player count is refused ($code)";; *) bad "073: a reversed player count is refused" "$code";; esac
expect "080: the drill points heading is stored" "$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dh\",\"name\":\"Kolmiot\",\"points_heading\":\"tactical\"}" | cut -d' ' -f1)/$(rest GET "drills?id=eq.smoke_dh&select=points_heading" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '201/[{"points_heading":"tactical"}]'
code=$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dhx\",\"name\":\"X\",\"points_heading\":\"goals\"}" | cut -d' ' -f1)
case "$code" in 400|409|422) ok "080: an unknown points heading is refused ($code)";; *) bad "080: an unknown points heading is refused" "$code";; esac
expect "081: the finishing and game categories are stored" "$(rest POST drills "$JWT_A" "[{\"user_id\":\"$UID_A\",\"id\":\"smoke_dfin\",\"name\":\"Laukaus\",\"category\":\"finishing\"},{\"user_id\":\"$UID_A\",\"id\":\"smoke_dgame\",\"name\":\"Loppupeli\",\"category\":\"game\"}]" | cut -d' ' -f1)" "201"
code=$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dcx\",\"name\":\"X\",\"category\":\"nonsense\"}" | cut -d' ' -f1)
case "$code" in 400|409|422) ok "081: an unknown category is refused ($code)";; *) bad "081: an unknown category is refused" "$code";; esac
expect "083: the drill age range and Helpota / Vaikeuta are stored" "$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dage\",\"name\":\"Rondo\",\"age_min\":6,\"age_max\":9,\"easier\":\"Isompi ruutu\",\"harder\":\"Kaksi kosketusta\"}" | cut -d' ' -f1)/$(rest GET "drills?id=eq.smoke_dage&select=age_min,age_max,easier,harder" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '201/[{"age_min":6,"age_max":9,"easier":"Isompi ruutu","harder":"Kaksi kosketusta"}]'
code=$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dagx\",\"name\":\"X\",\"age_min\":12,\"age_max\":8}" | cut -d' ' -f1)
case "$code" in 400|409|422) ok "083: a reversed age range is refused ($code)";; *) bad "083: a reversed age range is refused" "$code";; esac
code=$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dagy\",\"name\":\"X\",\"age_min\":2}" | cut -d' ' -f1)
case "$code" in 400|409|422) ok "083: an age under 3 is refused ($code)";; *) bad "083: an age under 3 is refused" "$code";; esac
code=$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dagz\",\"name\":\"X\",\"easier\":\"$(printf 'x%.0s' $(seq 1 1001))\"}" | cut -d' ' -f1)
case "$code" in 400|409|422) ok "083: a Helpota note over 1000 characters is refused ($code)";; *) bad "083: a Helpota note over 1000 characters is refused" "$code";; esac
expect "085: the drill technical and tactical lists are stored" "$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dtt\",\"name\":\"Rondo\",\"technical_points\":[\"Sisäsyrjä\"],\"tactical_points\":[\"Kolmiot\"]}" | cut -d' ' -f1)/$(rest GET "drills?id=eq.smoke_dtt&select=technical_points,tactical_points" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '201/[{"technical_points":["Sisäsyrjä"],"tactical_points":["Kolmiot"]}]'
code=$(rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dttx\",\"name\":\"X\",\"technical_points\":{\"a\":1}}" | cut -d' ' -f1)
case "$code" in 400|409|422) ok "085: a technical list that is not an array is refused ($code)";; *) bad "085: a technical list that is not an array is refused" "$code";; esac
expect "user A reads its session" "$(rest GET "training_sessions?id=eq.smoke_s&select=session_date,status" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '[{"session_date":"2026-12-01","status":"planned"}]'
expect "user B cannot read A's drill or session" "$(rest GET "drills?id=eq.smoke_d&select=id" "$JWT_B" | cut -d' ' -f2-)$(rest GET "training_sessions?id=eq.smoke_s&select=id" "$JWT_B" | cut -d' ' -f2-)" "[][]"
code=$(rest POST drills "$JWT_B" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_dx\",\"name\":\"X\"}" | cut -d' ' -f1)
case "$code" in 401|403) ok "user B cannot write a drill as A ($code)";; *) bad "user B cannot write a drill as A" "$code";; esac
rest PATCH "training_sessions?id=eq.smoke_s" "$JWT_B" '{"theme":"hacked"}' >/dev/null
rest DELETE "drills?id=eq.smoke_d" "$JWT_B" >/dev/null
expect "user B cannot change or delete A's rows" "$(sql "select (select count(*) from public.drills where user_id='$UID_A' and id='smoke_d') || '/' || (select count(*) from public.training_sessions where user_id='$UID_A' and theme is null) as r" | jq -r '.[0].r')" "1/1"
expect "anon cannot read training_sessions" "$(rest GET "training_sessions?select=id" "$ANON" | cut -d' ' -f2- | jq -r 'if type == "array" then "rows" else "denied" end')" "denied"
code=$(rest POST training_sessions "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_bad\",\"team_id\":\"t1\",\"session_date\":\"2026-12-01\",\"status\":\"injured\"}" | cut -d' ' -f1)
expect "an unknown session status is refused" "$code" "400"
expect "sync_write_check: fresh drill edit -> apply" "$(check "$JWT_A" drills smoke_d 0)" "apply"
expect "sync_write_check: 1 h old session edit -> stale" "$(check "$JWT_A" training_sessions smoke_s 3600000)" "stale"
rest DELETE "training_sessions?id=eq.smoke_s" "$JWT_A" >/dev/null
expect "sync_write_check: old edit to a deleted session -> deleted" "$(check "$JWT_A" training_sessions smoke_s 3600000)" "deleted"
rest DELETE "drills?id=eq.smoke_d" "$JWT_A" >/dev/null
rest POST drills "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_d2\",\"name\":\"Keep away\"}" >/dev/null
rest POST training_sessions "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_s2\",\"team_id\":\"t1\",\"session_date\":\"2026-12-02\"}" >/dev/null
code=$(rest POST rpc/clear_all_user_data "$JWT_A" '{}' | cut -d' ' -f1)
expect "clear_all_user_data deletes A's drills and sessions ($code)" "$(sql "select (select count(*) from public.drills where user_id='$UID_A') || '/' || (select count(*) from public.training_sessions where user_id='$UID_A') as r" | jq -r '.[0].r')" "0/0"

echo "11b. active time measurements (086, 087)"
if [ "$(sql "select to_regclass('public.active_time_records') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "  skip migration 086 is not applied to staging"
else
  AT="{\"user_id\":\"$UID_A\",\"id\":\"smoke_at\",\"source\":\"clock\",\"started_at\":\"2026-12-17T16:00:00Z\",\"ended_at\":\"2026-12-17T17:14:00Z\",\"pauses\":[{\"from\":1,\"to\":2}],\"planned_minutes\":75,\"session_id\":\"no_such_session\",\"age_group\":\"U11\"}"
  expect "086: user A inserts a measurement (session_id is not a FK)" "$(rest POST active_time_records "$JWT_A" "$AT" | cut -d' ' -f1)" "201"
  expect "086: user A reads it back" "$(rest GET "active_time_records?id=eq.smoke_at&select=source,planned_minutes,age_group" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '[{"source":"clock","planned_minutes":75,"age_group":"U11"}]'
  code=$(rest POST active_time_records "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_atx\",\"started_at\":\"2026-12-17T17:00:00Z\",\"ended_at\":\"2026-12-17T16:00:00Z\"}" | cut -d' ' -f1)
  case "$code" in 400|409|422) ok "086: an end before the start is refused ($code)";; *) bad "086: an end before the start is refused" "$code";; esac
  code=$(rest POST active_time_records "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_aty\",\"source\":\"gps\",\"started_at\":\"2026-12-17T16:00:00Z\",\"ended_at\":\"2026-12-17T17:00:00Z\"}" | cut -d' ' -f1)
  case "$code" in 400|409|422) ok "086: an unknown source is refused ($code)";; *) bad "086: an unknown source is refused" "$code";; esac
  expect "086: user B cannot read A's measurement" "$(rest GET "active_time_records?id=eq.smoke_at&select=id" "$JWT_B" | cut -d' ' -f2-)" "[]"
  code=$(rest POST active_time_records "$JWT_B" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_atb\",\"started_at\":\"2026-12-17T16:00:00Z\",\"ended_at\":\"2026-12-17T17:00:00Z\"}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "086: user B cannot write a measurement as A ($code)";; *) bad "086: user B cannot write a measurement as A" "$code";; esac
  expect "086: anon cannot read active_time_records" "$(rest GET "active_time_records?select=id" "$ANON" | cut -d' ' -f2- | jq -r 'if type == "array" then "rows" else "denied" end')" "denied"
  expect "086: sync_write_check covers the table (fresh edit -> apply)" "$(check "$JWT_A" active_time_records smoke_at 0)" "apply"
  if [ "$(sql "select count(*) as n from information_schema.columns where table_schema='public' and table_name='active_time_records' and column_name in ('original','measure_edited_at')" | jq -r '.[0].n')" != "2" ]; then
    echo "  skip migration 087 is not applied to staging"
  else
    ORIG='{"startedAt":1797609600000,"endedAt":1797614040000,"pauses":[{"from":1797610170000,"to":1797610420000,"kind":"rastiChange"}]}'
    BASE="\"user_id\":\"$UID_A\",\"id\":\"smoke_at\",\"source\":\"run\",\"started_at\":\"2026-12-17T16:00:00Z\",\"ended_at\":\"2026-12-17T17:14:00Z\""
    code=$(upsert "active_time_records?on_conflict=user_id,id" "$JWT_A" "{$BASE,\"pauses\":[{\"from\":1797610170000,\"to\":1797610260000}],\"original\":$ORIG,\"measure_edited_at\":\"2026-12-17T18:00:00Z\"}" | cut -d' ' -f1)
    case "$code" in 200|201) ok "087: an edit stores the raw measurement ($code)";; *) bad "087: an edit stores the raw measurement" "$code";; esac
    # An app version from before 087 re-saves the record (a detach): its payload has no original key.
    upsert "active_time_records?on_conflict=user_id,id" "$JWT_A" "{$BASE,\"pauses\":[{\"from\":1797610170000,\"to\":1797610260000}],\"session_id\":null}" >/dev/null
    expect "087: an older app's re-save keeps original + measure_edited_at" "$(rest GET "active_time_records?id=eq.smoke_at&select=original->pauses->0->>kind,measure_edited_at,session_id" "$JWT_A" | cut -d' ' -f2- | jq -c '.[0] | [.kind, (.measure_edited_at != null), .session_id]')" '["rastiChange",true,null]'
    upsert "active_time_records?on_conflict=user_id,id" "$JWT_A" "{$BASE,\"pauses\":$(echo "$ORIG" | jq -c .pauses),\"original\":null,\"measure_edited_at\":null}" >/dev/null
    expect "087: Palauta alkuperäinen (original null) clears it" "$(rest GET "active_time_records?id=eq.smoke_at&select=original,measure_edited_at" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '[{"original":null,"measure_edited_at":null}]'
    code=$(upsert "active_time_records?on_conflict=user_id,id" "$JWT_A" "{$BASE,\"original\":[1,2]}" | cut -d' ' -f1)
    case "$code" in 400|409|422) ok "087: a non-object original is refused ($code)";; *) bad "087: a non-object original is refused" "$code";; esac
  fi
  code=$(rest POST rpc/clear_all_user_data "$JWT_A" '{}' | cut -d' ' -f1)
  expect "086: clear_all_user_data deletes A's measurements ($code)" "$(sql "select count(*) as n from public.active_time_records where user_id='$UID_A'" | jq -r '.[0].n')" "0"
fi

echo "11c. practice results merge (088)"
if [ "$(sql "select to_regprocedure('public.merge_settings_runs(jsonb)') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "  skip migration 088 is not applied to staging"
else
  merge() { rest POST rpc/merge_settings_runs "$1" "{\"p_runs\":$2}" | cut -d' ' -f2-; }
  mstatus() { merge "$@" | jq -r 'if type == "array" then .[0].status else (.message // tostring) end'; }
  arun() { sql "select training_settings->'runs'->'$2' as r from public.user_settings where user_id='$1'" | jq -c '.[0].r'; }
  T=1797609600000
  # A's row: other settings + one run; its last edit an hour ago (as if made by another device then).
  upsert "user_settings?on_conflict=user_id" "$JWT_A" "{\"user_id\":\"$UID_A\",\"language\":\"en\",\"training_settings\":{\"attendanceEnabled\":true,\"runs\":{\"s1\":{\"startedAt\":$T,\"endedAt\":$((T+1000)),\"done\":[0]}}}}" >/dev/null
  sql "update public.user_settings set edited_at = now() - interval '1 hour', updated_at = now() - interval '1 hour' where user_id='$UID_A'" >/dev/null
  EDITED=$(sql "select edited_at::text as e from public.user_settings where user_id='$UID_A'" | jq -r '.[0].e')
  expect "088: a run the row lacks is added" "$(mstatus "$JWT_A" "{\"s2\":{\"startedAt\":$T,\"endedAt\":$((T+5000)),\"done\":[0,1],\"rating\":\"ok\",\"savedAt\":$((T+6000)),\"junk\":1}}")" "merged"
  expect "088: both runs kept, the other settings untouched, unknown fields dropped" \
    "$(sql "select training_settings->'runs' ? 's1' and training_settings->'runs' ? 's2' and (training_settings->>'attendanceEnabled')::boolean and language = 'en' and not (training_settings->'runs'->'s2' ? 'junk') as r from public.user_settings where user_id='$UID_A'" | jq -r '.[0].r')" "true"
  expect "088: not a newer edit (edited_at +1 us), updated_at moves" \
    "$(sql "select (edited_at - '$EDITED'::timestamptz) = interval '1 microsecond' and updated_at > now() - interval '1 minute' as r from public.user_settings where user_id='$UID_A'" | jq -r '.[0].r')" "true"
  expect "088: an offline edit made 30 min ago still applies after the merge" "$(check "$JWT_A" user_settings app 1800000)" "apply"
  expect "088: the same run again -> unchanged" "$(mstatus "$JWT_A" "{\"s1\":{\"startedAt\":$T,\"endedAt\":$((T+1000)),\"done\":[0]}}")" "unchanged"
  expect "088: a re-rating (later savedAt) wins" "$(mstatus "$JWT_A" "{\"s2\":{\"startedAt\":$T,\"endedAt\":$((T+5000)),\"done\":[0,1],\"rating\":\"good\",\"savedAt\":$((T+9000))}}")/$(arun "$UID_A" s2 | jq -r .rating)" "merged/good"
  expect "088: an older save of the same run loses" "$(mstatus "$JWT_A" "{\"s2\":{\"startedAt\":$T,\"endedAt\":$((T+5000)),\"done\":[0],\"rating\":\"rough\",\"savedAt\":$((T+7000))}}")/$(arun "$UID_A" s2 | jq -r .rating)" "unchanged/good"
  expect "088: a later end wins" "$(mstatus "$JWT_A" "{\"s1\":{\"startedAt\":$T,\"endedAt\":$((T+2000)),\"done\":[0,1]}}")/$(arun "$UID_A" s1 | jq -r .endedAt)" "merged/$((T+2000))"
  # An old app strips savedAt: its rating still beats an unrated copy; an unrated one does not replace a rating.
  expect "088: old app (no savedAt): a rating beats none" "$(mstatus "$JWT_A" "{\"s1\":{\"startedAt\":$T,\"endedAt\":$((T+2000)),\"done\":[0,1],\"rating\":\"ok\"}}")/$(arun "$UID_A" s1 | jq -r .rating)" "merged/ok"
  expect "088: old app (no savedAt): unrated does not replace a rating" "$(mstatus "$JWT_A" "{\"s2\":{\"startedAt\":$T,\"endedAt\":$((T+5000)),\"done\":[]}}")" "unchanged"
  expect "088: old app (no savedAt) vs a saved rated copy: kept" "$(mstatus "$JWT_A" "{\"s2\":{\"startedAt\":$T,\"endedAt\":$((T+5000)),\"done\":[],\"rating\":\"rough\"}}")/$(arun "$UID_A" s2 | jq -r .rating)" "unchanged/good"
  expect "088: a malformed run is skipped" "$(mstatus "$JWT_A" "{\"bad\":{\"startedAt\":\"x\",\"endedAt\":$T},\"bad2\":{\"startedAt\":$((T+5)),\"endedAt\":$T},\"bad3\":[1],\"bad4\":{\"done\":[1]},\"bad5\":{\"startedAt\":$T}}")" "unchanged"
  code=$(rest POST rpc/merge_settings_runs "$JWT_A" '{"p_runs":[1,2]}' | cut -d' ' -f1)
  expect "088: runs that are not an object are refused" "$code" "400"
  # Two devices merging at the same moment: every run survives (the row lock serialises them).
  pids=()
  for i in 1 2 3 4 5 6; do
    curl -s --http1.1 -o /dev/null -X POST "$URL/rest/v1/rpc/merge_settings_runs" -H "apikey: $ANON" -H "Authorization: Bearer $JWT_A" \
      -H "Content-Type: application/json" -d "{\"p_runs\":{\"c$i\":{\"startedAt\":$((T+i*100000)),\"endedAt\":$((T+i*100000+500)),\"done\":[0]}}}" &
    pids+=($!)
  done
  wait "${pids[@]}"
  expect "088: six concurrent merges all kept" "$(sql "select (select count(*) from jsonb_object_keys(training_settings->'runs')) as n from public.user_settings where user_id='$UID_A'" | jq -r '.[0].n')" "8"
  # The RUNS_MAX cap: the newest 100 kept.
  MANY=$(jq -cn --argjson t "$T" '[range(0;101)] | map({key: "m\(.)", value: {startedAt: ($t + 10000000 + . * 1000), endedAt: ($t + 10000000 + . * 1000 + 10), done: []}}) | from_entries')
  mstatus "$JWT_A" "$MANY" >/dev/null
  expect "088: at most 100 runs, the oldest dropped" "$(sql "select (select count(*) from jsonb_object_keys(training_settings->'runs')) || '/' || (training_settings->'runs' ? 's1') || '/' || (training_settings->'runs' ? 'm100') as r from public.user_settings where user_id='$UID_A'" | jq -r '.[0].r')" "100/false/true"
  # The trigger (user_settings_keep_runs): another device's plain whole-row save keeps the stored runs.
  RUNS_BEFORE=$(sql "select (select count(*) from jsonb_object_keys(training_settings->'runs')) as n from public.user_settings where user_id='$UID_A'" | jq -r '.[0].n')
  EDIT_BEFORE=$(sql "select edited_at::text as e from public.user_settings where user_id='$UID_A'" | jq -r '.[0].e')
  upsert "user_settings?on_conflict=user_id" "$JWT_A" "{\"user_id\":\"$UID_A\",\"language\":\"de\",\"training_settings\":{\"attendanceEnabled\":false,\"runs\":{\"z1\":{\"startedAt\":$T,\"endedAt\":$((T+1)),\"done\":[]}}}}" >/dev/null
  expect "088 trigger: a plain save after a merge keeps the stored runs; its other settings apply" \
    "$(sql "select (select count(*) from jsonb_object_keys(training_settings->'runs')) || '/' || (training_settings->'runs' ? 'm100') || '/' || language || '/' || (training_settings->>'attendanceEnabled') as r from public.user_settings where user_id='$UID_A'" | jq -r '.[0].r')" \
    "$RUNS_BEFORE/true/de/false"
  expect "088 trigger: a plain save is still a normal edit (edited_at stamped now)" \
    "$(sql "select edited_at > '$EDIT_BEFORE'::timestamptz + interval '1 second' as r from public.user_settings where user_id='$UID_A'" | jq -r '.[0].r')" "true"
  upsert "user_settings?on_conflict=user_id" "$JWT_A" "{\"user_id\":\"$UID_A\",\"training_settings\":{\"runs\":{\"m100\":{\"startedAt\":$((T+10000000+100000)),\"endedAt\":$((T+10000000+100010)),\"done\":[0],\"rating\":\"good\"}}}}" >/dev/null
  expect "088 trigger: a plain save's newer copy (a rating) still replaces the stored one" "$(arun "$UID_A" m100 | jq -r .rating)" "good"
  upsert "user_settings?on_conflict=user_id" "$JWT_A" "{\"user_id\":\"$UID_A\",\"training_settings\":{\"runs\":{\"m100\":{\"startedAt\":$((T+10000000+100000)),\"endedAt\":$((T+10000000+100010)),\"done\":[]}}}}" >/dev/null
  expect "088 trigger: a plain save's older copy (unrated) does not replace a rating" "$(arun "$UID_A" m100 | jq -r .rating)" "good"
  upsert "user_settings?on_conflict=user_id" "$JWT_A" "{\"user_id\":\"$UID_A\",\"training_settings\":null}" >/dev/null
  expect "088 trigger: a save with training_settings null keeps the runs" "$(sql "select (select count(*) from jsonb_object_keys(training_settings->'runs')) as n from public.user_settings where user_id='$UID_A'" | jq -r '.[0].n')" "$RUNS_BEFORE"
  expect "088 trigger: its function is not callable by clients" "$(sql "select has_function_privilege('anon','public.user_settings_keep_runs()','execute') or has_function_privilege('authenticated','public.user_settings_keep_runs()','execute') or has_function_privilege('anon','public.merge_training_runs(jsonb,jsonb)','execute') as x" | jq -r '.[0].x')" "false"
  # Another user: no row of its own -> no_row; A's row never changes.
  BEFORE=$(sql "select md5(training_settings::text) as h from public.user_settings where user_id='$UID_A'" | jq -r '.[0].h')
  expect "088: a user without a settings row gets no_row" "$(mstatus "$JWT_B" "{\"x1\":{\"startedAt\":$T,\"endedAt\":$((T+1)),\"done\":[]}}")" "no_row"
  upsert "user_settings?on_conflict=user_id" "$JWT_B" "{\"user_id\":\"$UID_B\",\"language\":\"fi\"}" >/dev/null
  expect "088: user B merges into its own row only" "$(mstatus "$JWT_B" "{\"x1\":{\"startedAt\":$T,\"endedAt\":$((T+1)),\"done\":[]}}")/$(sql "select md5(training_settings::text) = '$BEFORE' as r from public.user_settings where user_id='$UID_A'" | jq -r '.[0].r')" "merged/true"
  code=$(rest POST rpc/merge_settings_runs "$ANON" '{"p_runs":{}}' | cut -d' ' -f1)
  case "$code" in 401|403|404) ok "088: anon cannot call merge_settings_runs ($code)";; *) bad "088: anon cannot call merge_settings_runs" "$code";; esac
  expect "088: executable by authenticated only" "$(sql "select has_function_privilege('anon','public.merge_settings_runs(jsonb)','execute') || '/' || has_function_privilege('authenticated','public.merge_settings_runs(jsonb)','execute') as r" | jq -r '.[0].r')" "false/true"
fi

echo "11d. Pelikirja own concepts (089)"
if [ "$(sql "select to_regclass('public.own_concepts') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "  skip migration 089 is not applied to staging"
else
  OC_BODY='{"players":[{"id":"a","side":"us","start":[34,60]}],"steps":[{"title":"Alku","text":"Teksti"}],"question":"Mitä?"}'
  OC="{\"user_id\":\"$UID_A\",\"id\":\"smoke_oc\",\"title\":\"Oma kulma\",\"format\":\"8v8\",\"phase\":\"Erikoistilanteet\",\"body\":$OC_BODY,\"source\":\"copy:matchops-8v8/corner\"}"
  expect "089: user A inserts an own concept" "$(rest POST own_concepts "$JWT_A" "$OC" | cut -d' ' -f1)" "201"
  expect "089: user A reads it back" "$(rest GET "own_concepts?id=eq.smoke_oc&select=title,format,sport,source,step:body->steps->0->>title" "$JWT_A" | cut -d' ' -f2- | jq -c .)" '[{"title":"Oma kulma","format":"8v8","sport":null,"source":"copy:matchops-8v8/corner","step":"Alku"}]'
  code=$(rest POST own_concepts "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_ocf\",\"title\":\"Futsal\",\"format\":\"5v5\",\"sport\":\"futsal\",\"phase\":\"Perusteet\",\"body\":$OC_BODY}" | cut -d' ' -f1)
  expect "089: a futsal concept made from scratch (no source) is stored" "$code" "201"
  code=$(rest POST own_concepts "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_oc1\",\"title\":\"$(printf 'x%.0s' $(seq 37))\",\"format\":\"8v8\",\"phase\":\"P\",\"body\":$OC_BODY}" | cut -d' ' -f1)
  case "$code" in 400|409|422) ok "089: a 37-character title is refused ($code)";; *) bad "089: a 37-character title is refused" "$code";; esac
  code=$(rest POST own_concepts "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_oc2\",\"title\":\"X\",\"format\":\"7v7\",\"phase\":\"P\",\"body\":$OC_BODY}" | cut -d' ' -f1)
  case "$code" in 400|409|422) ok "089: an unknown format is refused ($code)";; *) bad "089: an unknown format is refused" "$code";; esac
  code=$(rest POST own_concepts "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_oc3\",\"title\":\"X\",\"format\":\"8v8\",\"phase\":\"P\",\"body\":[1]}" | cut -d' ' -f1)
  case "$code" in 400|409|422) ok "089: a body that is not an object is refused ($code)";; *) bad "089: a body that is not an object is refused" "$code";; esac
  code=$(rest POST own_concepts "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_oc4\",\"title\":\"X\",\"format\":\"8v8\",\"phase\":\"P\",\"body\":{\"q\":\"$(head -c 200000 /dev/urandom | base64 -w0 | head -c 90000)\"}}" | cut -d' ' -f1)
  case "$code" in 400|409|422) ok "089: a body over 64 KB is refused ($code)";; *) bad "089: a body over 64 KB is refused" "$code";; esac
  code=$(rest POST own_concepts "$JWT_A" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_oc5\",\"title\":\"X\",\"format\":\"8v8\",\"phase\":\"P\",\"body\":$OC_BODY,\"source\":\"club:x\"}" | cut -d' ' -f1)
  case "$code" in 400|409|422) ok "089: a malformed source is refused ($code)";; *) bad "089: a malformed source is refused" "$code";; esac
  expect "089: user B cannot read A's concept" "$(rest GET "own_concepts?id=eq.smoke_oc&select=id" "$JWT_B" | cut -d' ' -f2-)" "[]"
  code=$(rest POST own_concepts "$JWT_B" "{\"user_id\":\"$UID_A\",\"id\":\"smoke_ocb\",\"title\":\"X\",\"format\":\"8v8\",\"phase\":\"P\",\"body\":$OC_BODY}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "089: user B cannot write a concept as A ($code)";; *) bad "089: user B cannot write a concept as A" "$code";; esac
  rest PATCH "own_concepts?id=eq.smoke_oc" "$JWT_B" '{"title":"hacked"}' >/dev/null
  rest DELETE "own_concepts?id=eq.smoke_ocf" "$JWT_B" >/dev/null
  expect "089: user B cannot change or delete A's concepts" "$(sql "select count(*) as n from public.own_concepts where user_id='$UID_A' and title in ('Oma kulma','Futsal')" | jq -r '.[0].n')" "2"
  expect "089: anon cannot read own_concepts" "$(rest GET "own_concepts?select=id" "$ANON" | cut -d' ' -f2- | jq -r 'if type == "array" then "rows" else "denied" end')" "denied"
  expect "089: an insert stamps edited_at (059 trigger)" "$(sql "select edited_at is not null as t from public.own_concepts where user_id='$UID_A' and id='smoke_oc'" | jq -r '.[0].t')" "true"
  expect "089: sync_write_check: fresh edit -> apply" "$(check "$JWT_A" own_concepts smoke_oc 0)" "apply"
  expect "089: sync_write_check: 1 h old edit -> stale (the newer edit wins)" "$(check "$JWT_A" own_concepts smoke_oc 3600000)" "stale"
  rest DELETE "own_concepts?id=eq.smoke_oc" "$JWT_A" >/dev/null
  expect "089: a delete leaves a deletion record" "$(sql "select count(*) as n from public.sync_tombstones where user_id='$UID_A' and table_name='own_concepts' and row_id='smoke_oc'" | jq -r '.[0].n')" "1"
  expect "089: sync_write_check: old edit to a deleted concept -> deleted (stays deleted)" "$(check "$JWT_A" own_concepts smoke_oc 3600000)" "deleted"
  expect "089: sync_write_check: an edit newer than the deletion -> apply" "$(check "$JWT_A" own_concepts smoke_oc 0)" "apply"
  rest POST own_concepts "$JWT_A" "$OC" >/dev/null
  expect "089: re-creating the concept clears its deletion record" "$(sql "select count(*) as n from public.sync_tombstones where user_id='$UID_A' and table_name='own_concepts' and row_id='smoke_oc'" | jq -r '.[0].n')" "0"
  code=$(rest POST rpc/clear_all_user_data "$JWT_A" '{}' | cut -d' ' -f1)
  expect "089: clear_all_user_data deletes A's own concepts ($code)" "$(sql "select count(*) as n from public.own_concepts where user_id='$UID_A'" | jq -r '.[0].n')" "0"
fi

echo "12. club invitations, requests, removal (074)"
if [ "$(sql "select to_regclass('public.club_invitations') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "  skip migration 074 is not applied to staging"
else
  read -r JWT_IA UID_IA <<<"$(signup)"; [ "$UID_IA" != "null" ] && USERS+=("$UID_IA")   # club user
  read -r JWT_IK UID_IK <<<"$(signup)"; [ "$UID_IK" != "null" ] && USERS+=("$UID_IK")   # invited coach
  read -r JWT_IR UID_IR <<<"$(signup)"; [ "$UID_IR" != "null" ] && USERS+=("$UID_IR")   # requesting coach
  email_of() { sql "select email from auth.users where id='$1'" | jq -r '.[0].email'; }
  MAIL_K=$(email_of "$UID_IK"); MAIL_R=$(email_of "$UID_IR")
  ids=$(sql "insert into public.clubs (name, status) values ('$SMOKE_CLUB-inv', 'active'), ('$SMOKE_CLUB-inv-other', 'active') returning id, name" | jq -r 'sort_by(.name) | map(.id) | join(" ")')
  read -r IC ICX <<<"$ids"
  ids=$(sql "insert into public.club_teams (club_id, name, enabled) values ('$IC', 'IA', true), ('$IC', 'IB', false), ('$ICX', 'IX', true) returning id, name" | jq -r 'sort_by(.name) | map(.id) | join(" ")')
  read -r IA IB IX <<<"$ids"
  sql "insert into public.club_members (club_id, user_id) values ('$IC', '$UID_IA');" >/dev/null
  rpc() { rest POST "rpc/$1" "$2" "$3" | cut -d' ' -f2-; }
  answer() { rpc "$@" | jq -r 'if .ok == true then "ok" elif .error then .error else (.message // tostring) end'; }
  invite() { answer club_invite_coach "$1" "{\"p_club_team_id\":\"$2\",\"p_email\":\"$3\",\"p_name\":\"${4:-}\"}"; }

  expect "club user invites a coach by email (any case)" "$(invite "$JWT_IA" "$IA" "$(echo "$MAIL_K" | tr a-z A-Z)" "Kalle Kutsuttu")" "ok"
  expect "a second open invitation to the same email is refused" "$(invite "$JWT_IA" "$IA" "$MAIL_K")" "already_invited"
  expect "an invalid email is refused" "$(invite "$JWT_IA" "$IA" "not-an-email")" "invalid_email"
  expect "an outsider cannot invite" "$(invite "$JWT_B" "$IA" "x@example.com")" "not_found"
  expect "the club user cannot invite to another club's team" "$(invite "$JWT_IA" "$IX" "x@example.com")" "not_found"
  code=$(rest POST club_invitations "$JWT_IA" "{\"club_id\":\"$IC\",\"club_team_id\":\"$IA\",\"email\":\"y@example.com\"}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "club_invitations not writable directly ($code)";; *) bad "club_invitations not writable directly" "$code";; esac
  expect "club user reads its club's invitation rows" "$(rest GET "club_invitations?select=email" "$JWT_IA" | cut -d' ' -f2- | jq -r 'map(.email) | join(",")')" "$MAIL_K"
  expect "the invited coach cannot read the invitation table" "$(rest GET "club_invitations?select=id" "$JWT_IK" | cut -d' ' -f2-)" "[]"
  expect "club user's pending list has the invitation with its name" "$(rpc get_club_pending "$JWT_IA" "{\"p_club_id\":\"$IC\"}" | jq -r 'map("\(.kind)/\(.email)/\(.name)") | join(",")')" "invitation/$MAIL_K/Kalle Kutsuttu"
  expect "a coach gets no pending list" "$(rpc get_club_pending "$JWT_IK" "{\"p_club_id\":\"$IC\"}")" "[]"
  INV=$(rpc get_my_club_invitations "$JWT_IK" '{}' | jq -r '.[0].id // empty')
  expect "the invited coach sees the invitation with club and team names" "$(rpc get_my_club_invitations "$JWT_IK" '{}' | jq -r 'map("\(.club_name)/\(.team_name)") | join(",")')" "$SMOKE_CLUB-inv/IA"
  expect "someone else sees no invitation" "$(rpc get_my_club_invitations "$JWT_IR" '{}')" "[]"
  expect "someone else cannot accept it" "$(answer respond_club_invitation "$JWT_IR" "{\"p_invitation_id\":\"$INV\",\"p_accept\":true}")" "not_found"
  expect "the invited coach accepts" "$(answer respond_club_invitation "$JWT_IK" "{\"p_invitation_id\":\"$INV\",\"p_accept\":true}")" "ok"
  expect "... and now reads the team" "$(rest GET "club_teams?select=name" "$JWT_IK" | cut -d' ' -f2- | jq -r 'map(.name) | join(",")')" "IA"
  expect "... with an access row from the invitation" "$(rest GET "team_access?select=source" "$JWT_IK" | cut -d' ' -f2- | jq -r 'map(.source) | join(",")')" "invite"
  expect "an accepted invitation cannot be used again" "$(answer respond_club_invitation "$JWT_IK" "{\"p_invitation_id\":\"$INV\",\"p_accept\":true}")" "not_valid"
  expect "inviting an existing coach is refused" "$(invite "$JWT_IA" "$IA" "$MAIL_K")" "already_coach"
  expect "the coach is listed by the invitation name (no profile name)" "$(rpc get_club_coaches "$JWT_IA" "{\"p_club_id\":\"$IC\"}" | jq -r 'map(.name) | join(",")')" "Kalle Kutsuttu"

  invite "$JWT_IA" "$IA" "cancel-me@example.com" >/dev/null
  CANCEL=$(rpc get_club_pending "$JWT_IA" "{\"p_club_id\":\"$IC\"}" | jq -r 'map(select(.email == "cancel-me@example.com")) | .[0].id // empty')
  expect "a coach cannot cancel an invitation" "$(answer club_cancel_invitation "$JWT_IK" "{\"p_invitation_id\":\"$CANCEL\"}")" "not_found"
  expect "the club user cancels an invitation" "$(answer club_cancel_invitation "$JWT_IA" "{\"p_invitation_id\":\"$CANCEL\"}")" "ok"
  expect "... once" "$(answer club_cancel_invitation "$JWT_IA" "{\"p_invitation_id\":\"$CANCEL\"}")" "not_pending"
  expect "a cancelled invitation leaves the pending list" "$(rpc get_club_pending "$JWT_IA" "{\"p_club_id\":\"$IC\"}")" "[]"

  expect "club search finds the club by part of its name" "$(rpc search_join_clubs "$JWT_IR" "{\"p_query\":\"$SMOKE_CLUB-inv\"}" | jq -r 'map(.name) | sort | join(",")')" "$SMOKE_CLUB-inv,$SMOKE_CLUB-inv-other"
  expect "club search needs 3 characters" "$(rpc search_join_clubs "$JWT_IR" '{"p_query":"sm"}')" "[]"
  expect "a club's teams in use only, names only" "$(rpc get_join_club_teams "$JWT_IR" "{\"p_club_id\":\"$IC\"}" | jq -c 'map({name, has_access, request_pending})')" '[{"name":"IA","has_access":false,"request_pending":false}]'
  req() { answer request_team_access "$1" "{\"p_club_team_id\":\"$2\"}"; }
  expect "a team not in use cannot be asked for" "$(req "$JWT_IR" "$IB")" "not_found"
  expect "a coach asks for access" "$(req "$JWT_IR" "$IA")" "ok"
  expect "... once" "$(req "$JWT_IR" "$IA")" "already_requested"
  expect "a coach already in the team cannot ask" "$(req "$JWT_IK" "$IA")" "already_coach"
  expect "the coach sees its own pending request" "$(rpc get_my_team_access_requests "$JWT_IR" '{}' | jq -r 'map(.team_name) | join(",")')" "IA"
  code=$(rest POST team_access_requests "$JWT_IR" "{\"club_team_id\":\"$IA\",\"user_id\":\"$UID_IR\"}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "team_access_requests not writable directly ($code)";; *) bad "team_access_requests not writable directly" "$code";; esac
  REQ=$(rpc get_club_pending "$JWT_IA" "{\"p_club_id\":\"$IC\"}" | jq -r 'map(select(.kind == "request")) | .[0].id // empty')
  expect "the club user sees the request with the coach's email" "$(rpc get_club_pending "$JWT_IA" "{\"p_club_id\":\"$IC\"}" | jq -r 'map("\(.kind)/\(.email)") | join(",")')" "request/$MAIL_R"
  expect "a coach cannot decide a request" "$(answer club_decide_request "$JWT_IK" "{\"p_request_id\":\"$REQ\",\"p_approve\":true}")" "not_found"
  expect "the club user rejects the request" "$(answer club_decide_request "$JWT_IA" "{\"p_request_id\":\"$REQ\",\"p_approve\":false}")" "ok"
  expect "a rejected coach cannot ask again within 7 days" "$(req "$JWT_IR" "$IA")" "too_soon"
  sql "update public.team_access_requests set decided_at = now() - interval '8 days' where id='$REQ'" >/dev/null
  expect "... but can after 7 days" "$(req "$JWT_IR" "$IA")" "ok"
  W=$(rpc get_my_team_access_requests "$JWT_IR" '{}' | jq -r '.[0].id // empty')
  expect "the coach withdraws its request" "$(answer withdraw_team_access_request "$JWT_IR" "{\"p_request_id\":\"$W\"}")" "ok"
  req "$JWT_IR" "$IA" >/dev/null
  REQ=$(rpc get_club_pending "$JWT_IA" "{\"p_club_id\":\"$IC\"}" | jq -r 'map(select(.kind == "request")) | .[0].id // empty')
  expect "the club user approves the request" "$(answer club_decide_request "$JWT_IA" "{\"p_request_id\":\"$REQ\",\"p_approve\":true}")" "ok"
  expect "... and the coach reads the team" "$(rest GET "team_access?select=source" "$JWT_IR" | cut -d' ' -f2- | jq -r 'map(.source) | join(",")')" "request"

  rm_coach() { answer club_remove_coach "$1" "{\"p_club_team_id\":\"$2\",\"p_user_id\":\"$3\"}"; }
  expect "a coach cannot remove a co-coach" "$(rm_coach "$JWT_IK" "$IA" "$UID_IR")" "not_found"
  expect "the club user removes a coach" "$(rm_coach "$JWT_IA" "$IA" "$UID_IR")" "ok"
  expect "a removed coach reads 0 rows of the club" "$(rest GET "club_teams?select=id" "$JWT_IR" | cut -d' ' -f2-)$(rest GET "clubs?select=id" "$JWT_IR" | cut -d' ' -f2-)" "[][]"
  expect "removing again answers not_found" "$(rm_coach "$JWT_IA" "$IA" "$UID_IR")" "not_found"

  invite "$JWT_IA" "$IA" "$MAIL_R" >/dev/null
  PINV=$(rpc get_my_club_invitations "$JWT_IR" '{}' | jq -r '.[0].id // empty')
  sql "update public.clubs set status='suspended' where id='$IC'" >/dev/null
  expect "paused club: no new invitations" "$(invite "$JWT_IA" "$IA" "p@example.com")" "paused"
  expect "paused club: invitations are not offered" "$(rpc get_my_club_invitations "$JWT_IR" '{}')" "[]"
  expect "paused club: an invitation cannot be accepted" "$(answer respond_club_invitation "$JWT_IR" "{\"p_invitation_id\":\"$PINV\",\"p_accept\":true}")" "paused"
  expect "paused club: no requests" "$(req "$JWT_IR" "$IA")" "not_found"
  expect "paused club: no removals" "$(rm_coach "$JWT_IA" "$IA" "$UID_IK")" "paused"
  expect "paused club: the pending list stays readable" "$(rpc get_club_pending "$JWT_IA" "{\"p_club_id\":\"$IC\"}" | jq -r 'length')" "1"
  code=$(rest POST rpc/club_invite_coach "$ANON" "{\"p_club_team_id\":\"$IA\",\"p_email\":\"a@example.com\"}" | cut -d' ' -f1)
  case "$code" in 401|403|404) ok "anon cannot call club_invite_coach ($code)";; *) bad "anon cannot call club_invite_coach" "$code";; esac
fi

echo "13. club Taso key + sync (075, club-sync in mock mode)"
if [ "$(sql "select to_regclass('public.club_fixtures') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "  skip migration 075 is not applied to staging"
else
  read -r JWT_SA UID_SA <<<"$(signup)"; [ "$UID_SA" != "null" ] && USERS+=("$UID_SA")   # club user
  read -r JWT_S1 UID_S1 <<<"$(signup)"; [ "$UID_S1" != "null" ] && USERS+=("$UID_S1")   # coach of team 1 (flag)
  read -r JWT_S2 UID_S2 <<<"$(signup)"; [ "$UID_S2" != "null" ] && USERS+=("$UID_S2")   # coach of team 2 (no flag)
  TCID="77$(od -An -N4 -tu4 /dev/urandom | tr -d ' ' | cut -c1-8)"   # this run's fictional Taso club id
  SC=$(sql "insert into public.clubs (name, status, taso_club_id) values ('$SMOKE_CLUB-sync', 'active', '$TCID') returning id" | jq -r '.[0].id')
  ids=$(sql "insert into public.club_teams (club_id, name, taso_team_id, enabled) values ('$SC', 'S1', '880015', true), ('$SC', 'S2', '880014', true), ('$SC', 'S3', '880017', false) returning id, name" | jq -r 'sort_by(.name) | map(.id) | join(" ")')
  read -r S1 S2 S3 <<<"$ids"
  sql "insert into public.club_members (club_id, user_id) values ('$SC', '$UID_SA');
       insert into public.team_access (club_team_id, user_id, source) values ('$S1', '$UID_S1', 'operator'), ('$S2', '$UID_S2', 'operator');
       insert into public.account_features (user_id, feature, enabled) values ('$UID_SA', 'club_layer', true), ('$UID_S1', 'club_layer', true), ('$UID_B', 'club_layer', true);" >/dev/null
  fn() {  # jwt body -> "<http code> <body>"
    local code
    code=$(curl -s --http1.1 -o "$BODY_FILE" -w "%{http_code}" -X POST "$URL/functions/v1/club-sync" \
      -H "apikey: $ANON" -H "Authorization: Bearer $1" -H "Content-Type: application/json" -d "$2")
    echo "$code $(tr -d '\n' < "$BODY_FILE")"
  }
  fa() { fn "$@" | cut -d' ' -f2- | jq -r 'if .ok == true then "ok" elif .error then .error else tostring end'; }
  status_of() { rest POST rpc/get_club_taso_status "$1" "{\"p_club_id\":\"$SC\"}" | cut -d' ' -f2-; }

  expect "status before a key: not connected" "$(status_of "$JWT_SA" | jq -r '"\(.role)/\(.connected)/\(.linked)"')" "admin/false/true"
  expect "an outsider gets no status" "$(status_of "$JWT_B")" "null"
  expect "an outsider (flag on) cannot store a key" "$(fa "$JWT_B" "{\"action\":\"set_key\",\"club_id\":\"$SC\",\"key\":\"mock:$TCID\"}")" "not_found"
  expect "a coach cannot store a key" "$(fa "$JWT_S1" "{\"action\":\"set_key\",\"club_id\":\"$SC\",\"key\":\"mock:$TCID\"}")" "not_found"
  expect "no club_layer flag -> 403" "$(fn "$JWT_S2" "{\"action\":\"sync\",\"club_id\":\"$SC\"}" | cut -d' ' -f1)" "403"
  expect "no JWT -> 401" "$(fn "$ANON" "{\"action\":\"sync\",\"club_id\":\"$SC\"}" | cut -d' ' -f1)" "401"
  expect "sync without a key -> not_configured" "$(fa "$JWT_SA" "{\"action\":\"sync\",\"club_id\":\"$SC\"}")" "not_configured"
  expect "a key with spaces is refused" "$(fa "$JWT_SA" "{\"action\":\"set_key\",\"club_id\":\"$SC\",\"key\":\"not a key\"}")" "invalid_key"
  expect "another club's key is refused (getClub club_id differs)" "$(fa "$JWT_SA" "{\"action\":\"set_key\",\"club_id\":\"$SC\",\"key\":\"mock:1\"}")" "wrong_club"
  expect "nothing stored after the refusals" "$(sql "select count(*) as n from public.club_taso_keys where club_id='$SC'" | jq -r '.[0].n')" "0"
  r=$(fn "$JWT_SA" "{\"action\":\"set_key\",\"club_id\":\"$SC\",\"key\":\"mock:$TCID\"}" | cut -d' ' -f2-)
  expect "the club user stores the club's key (mock mode)" "$(echo "$r" | jq -r '"\(.ok)/\(.mock)"')" "true/true"
  case "$r" in *"mock:$TCID"*) bad "the answer never carries the key" "$r";; *) ok "the answer never carries the key";; esac
  expect "the key is in Vault, referenced by id" "$(sql "select count(*) as n from vault.secrets where name = 'club_taso_key_$SC'" | jq -r '.[0].n')" "1"
  body=$(rest GET "club_taso_keys?select=*" "$JWT_SA" | cut -d' ' -f2-)
  case "$body" in *"permission denied"*) ok "club_taso_keys is closed to the club user";; *) bad "club_taso_keys is closed to the club user" "$body";; esac
  for f in club_taso_get_key club_taso_set_key club_sync_apply_team club_sync_begin club_sync_upsert_teams; do
    row=$(sql "select bool_or(has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as x from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = '$f'")
    expect "$f is service-role only" "$(echo "$row" | jq -r '.[0].x')" "false"
  done
  expect "status: connected, set by the club user (email)" "$(status_of "$JWT_SA" | jq -r '"\(.connected)/\(.state)/\(.set_by | test("@"))"')" "true/ok/true"
  expect "a coach sees the state only" "$(status_of "$JWT_S1" | jq -c '{role, connected, state, set_by}')" '{"role":"coach","connected":true,"state":"ok","set_by":null}'

  r=$(fn "$JWT_SA" "{\"action\":\"sync\",\"club_id\":\"$SC\"}" | cut -d' ' -f2-)
  expect "Hae nyt: the sync runs on the 2 teams in use" "$(echo "$r" | jq -r '"\(.ok)/\(.outcome)/\(.teams)/\(.mock)/\(.fixtures_changed > 10)/\(.players_changed > 10)"')" "true/ok/2/true/true/true"
  expect "a second Hae nyt within 10 minutes is refused" "$(fa "$JWT_SA" "{\"action\":\"sync\",\"club_id\":\"$SC\"}")" "too_soon"
  expect "the team not in use got nothing" "$(sql "select count(*) as n from public.club_fixtures where club_team_id='$S3'" | jq -r '.[0].n')" "0"
  expect "new Taso teams arrive switched off (T2016)" "$(sql "select string_agg(name || '/' || enabled, ',' order by name) as r from public.club_teams where club_id='$SC' and id not in ('$S1','$S2','$S3')" | jq -r '.[0].r')" "T2016/false"
  expect "team 1 has its 3 tournament games and its league games" "$(sql "select count(*) filter (where competition_type='tournament') || '/' || (count(*) filter (where competition_type='league') > 5) as r from public.club_fixtures where club_team_id='$S1'" | jq -r '.[0].r')" "3/true"
  expect "the roster holds name + shirt number only" "$(sql "select string_agg(column_name, ',' order by ordinal_position) as c from information_schema.columns where table_schema='public' and table_name='club_team_players'" | jq -r '.[0].c')" "club_team_id,taso_player_id,first_name,last_name,shirt_number,content_hash,updated_at,removed_at"
  expect "removed Taso players and noise are not stored" "$(sql "select count(*) as n from public.club_team_players p join public.club_teams t on t.id = p.club_team_id where t.club_id='$SC' and (p.first_name in ('Poistettu', 'Vieras') or p.last_name like 'Toimihenkil%')" | jq -r '.[0].n')" "0"
  expect "the team's obstacle dates are stored" "$(sql "select count(*) as n from public.club_team_obstacles where club_team_id='$S1'" | jq -r '.[0].n')" "1"
  expect "sync status shows the run" "$(status_of "$JWT_SA" | jq -r '"\(.last_run.outcome)/\(.last_run.mock)/\(.fixtures > 10)"')" "ok/true/true"

  n1=$(rest GET "club_fixtures?select=taso_match_id&club_team_id=eq.$S1" "$JWT_S1" | cut -d' ' -f2- | jq -r 'length')
  [ "$n1" -gt 5 ] 2>/dev/null && ok "coach A reads its team's fixtures ($n1)" || bad "coach A reads its team's fixtures" "$n1"
  expect "coach A gets 0 rows of team 2 by direct query" "$(rest GET "club_fixtures?select=taso_match_id&club_team_id=eq.$S2" "$JWT_S1" | cut -d' ' -f2-)$(rest GET "club_team_players?select=taso_player_id&club_team_id=eq.$S2" "$JWT_S1" | cut -d' ' -f2-)" "[][]"
  expect "the club user reads both teams' fixtures" "$(rest GET "club_fixtures?select=club_team_id" "$JWT_SA" | cut -d' ' -f2- | jq -r 'map(.club_team_id) | unique | length')" "2"
  expect "an outsider reads no fixtures, players, obstacles or runs" "$(for t in club_fixtures club_team_players club_team_obstacles club_sync_runs; do rest GET "$t?select=*" "$JWT_B" | cut -d' ' -f2-; done | tr -d '\n')" "[][][][]"
  expect "anon reads no fixtures" "$(rest GET "club_fixtures?select=taso_match_id" "$ANON" | cut -d' ' -f2- | jq -r 'if type == "array" then "rows" else "denied" end')" "denied"
  code=$(rest POST club_fixtures "$JWT_SA" "{\"club_team_id\":\"$S1\",\"taso_match_id\":\"1\",\"date\":\"2026-01-01\",\"status\":\"fixture\",\"is_home\":true,\"opponent_name\":\"X\",\"content_hash\":\"x\"}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "club_fixtures not writable by clients ($code)";; *) bad "club_fixtures not writable by clients" "$code";; esac
  rest DELETE "club_fixtures?club_team_id=eq.$S1" "$JWT_SA" >/dev/null
  expect "... nor deletable" "$(sql "select count(*) > 5 as x from public.club_fixtures where club_team_id='$S1'" | jq -r '.[0].x')" "true"

  sql "update public.club_sync_runs set started_at = started_at - interval '11 minutes' where club_id='$SC'" >/dev/null
  expect "a rerun with unchanged data changes nothing" "$(fn "$JWT_SA" "{\"action\":\"sync\",\"club_id\":\"$SC\"}" | cut -d' ' -f2- | jq -r '"\(.outcome)/\(.fixtures_changed)/\(.players_changed)"')" "ok/0/0"

  r=$(fn "$JWT_SA" "{\"action\":\"officials\",\"club_team_id\":\"$S1\"}" | cut -d' ' -f2-)
  expect "officials: names and roles only" "$(echo "$r" | jq -r '"\(.ok)/\(.officials | length > 0)/\(.officials | map(keys) | flatten | unique | join(","))"')" "true/true/name,role"
  case "$r" in *"@"*|*"+358"*) bad "officials carry no contact details" "$r";; *) ok "officials carry no contact details";; esac
  expect "a coach cannot ask for the officials" "$(fa "$JWT_S1" "{\"action\":\"officials\",\"club_team_id\":\"$S1\"}")" "not_found"

  sql "update public.clubs set status='suspended' where id='$SC'" >/dev/null
  expect "a paused club refuses the sync" "$(fa "$JWT_SA" "{\"action\":\"sync\",\"club_id\":\"$SC\"}")" "paused"
  expect "... and a paused club's fixtures stay readable to its coach" "$(rest GET "club_fixtures?select=taso_match_id&club_team_id=eq.$S1" "$JWT_S1" | cut -d' ' -f2- | jq -r 'length > 5')" "true"
  sql "update public.clubs set status='active' where id='$SC'" >/dev/null

  expect "the club user removes the key" "$(fa "$JWT_SA" "{\"action\":\"remove_key\",\"club_id\":\"$SC\"}")" "ok"
  expect "... the Vault secret goes with it, the data stays" "$(sql "select (select count(*) from vault.secrets where name = 'club_taso_key_$SC') || '/' || (select count(*) > 5 from public.club_fixtures where club_team_id='$S1') as r" | jq -r '.[0].r')" "0/true"
  expect "status: not connected again" "$(status_of "$JWT_SA" | jq -r '.connected')" "false"
  sql "delete from public.team_access where club_team_id='$S1' and user_id='$UID_S1'" >/dev/null
  expect "a removed coach reads 0 fixtures" "$(rest GET "club_fixtures?select=taso_match_id" "$JWT_S1" | cut -d' ' -f2-)" "[]"
fi

echo "14. club event log (076)"
if [ "$(sql "select to_regclass('public.club_events') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "  skip migration 076 is not applied to staging"
else
  read -r JWT_EA UID_EA <<<"$(signup)"; [ "$UID_EA" != "null" ] && USERS+=("$UID_EA")   # club user
  read -r JWT_EK UID_EK <<<"$(signup)"; [ "$UID_EK" != "null" ] && USERS+=("$UID_EK")   # invited coach
  read -r JWT_ER UID_ER <<<"$(signup)"; [ "$UID_ER" != "null" ] && USERS+=("$UID_ER")   # requesting coach
  MAIL_EK=$(sql "select email from auth.users where id='$UID_EK'" | jq -r '.[0].email')
  ETC="76$(od -An -N4 -tu4 /dev/urandom | tr -d ' ' | cut -c1-8)"
  EC=$(sql "insert into public.clubs (name, status, taso_club_id) values ('$SMOKE_CLUB-events', 'active', '$ETC') returning id" | jq -r '.[0].id')
  ET=$(sql "insert into public.club_teams (club_id, name, taso_team_id, enabled) values ('$EC', 'E1', '880015', true) returning id" | jq -r '.[0].id')
  sql "insert into public.club_members (club_id, user_id) values ('$EC', '$UID_EA');
       insert into public.account_features (user_id, feature, enabled) values ('$UID_EA', 'club_layer', true);" >/dev/null
  erpc() { rest POST "rpc/$1" "$2" "$3" | cut -d' ' -f2-; }
  eans() { erpc "$@" | jq -r 'if .ok == true then "ok" elif .error then .error else (.message // tostring) end'; }
  efn() {
    curl -s --http1.1 -X POST "$URL/functions/v1/club-sync" -H "apikey: $ANON" -H "Authorization: Bearer $1" \
      -H "Content-Type: application/json" ${3:+-H "X-Club-Sync-Cron: $3"} -d "$2" -o "$BODY_FILE" -w "%{http_code}"
  }
  events() { erpc get_club_events "$1" "{\"p_club_id\":\"$EC\"}"; }

  expect "a new club has no events" "$(events "$JWT_EA")" "[]"
  eans club_invite_coach "$JWT_EA" "{\"p_club_team_id\":\"$ET\",\"p_email\":\"$MAIL_EK\",\"p_name\":\"Eero\"}" >/dev/null
  INV=$(erpc get_my_club_invitations "$JWT_EK" '{}' | jq -r '.[0].id // empty')
  expect "the coach accepts the invitation" "$(eans respond_club_invitation "$JWT_EK" "{\"p_invitation_id\":\"$INV\",\"p_accept\":true}")" "ok"
  eans request_team_access "$JWT_ER" "{\"p_club_team_id\":\"$ET\"}" >/dev/null
  REQ=$(sql "select id from public.team_access_requests where user_id='$UID_ER' and club_team_id='$ET'" | jq -r '.[0].id')
  expect "the club user rejects the request" "$(eans club_decide_request "$JWT_EA" "{\"p_request_id\":\"$REQ\",\"p_approve\":false}")" "ok"
  expect "the club user stores the key" "$(efn "$JWT_EA" "{\"action\":\"set_key\",\"club_id\":\"$EC\",\"key\":\"mock:$ETC\"}")" "200"
  expect "a sync runs" "$(efn "$JWT_EA" "{\"action\":\"sync\",\"club_id\":\"$EC\"}")" "200"
  expect "the key is removed" "$(efn "$JWT_EA" "{\"action\":\"remove_key\",\"club_id\":\"$EC\"}")" "200"
  expect "the coach is removed" "$(eans club_remove_coach "$JWT_EA" "{\"p_club_team_id\":\"$ET\",\"p_user_id\":\"$UID_EK\"}")" "ok"

  log=$(events "$JWT_EA")
  expect "every step left one event, newest first" "$(echo "$log" | jq -r 'map(.kind) | join(",")')" \
    "coach_removed,key_removed,sync_run,key_added,request_rejected,request_made,invitation_accepted,coach_invited"
  expect "names are resolved now (the team carries its Taso name after the sync)" "$(echo "$log" | jq -r 'map(select(.kind=="coach_invited"))[0] | "\(.team_name)/\(.target_name | test("@"))/\(.actor_name | test("@"))"')" "P2015/true/true"
  expect "the key removal records who did it" "$(echo "$log" | jq -r 'map(select(.kind=="key_removed"))[0] | "\(.by_operator)/\(.actor_name | test("@"))"')" "false/true"
  expect "the sync run holds counts and codes only" "$(echo "$log" | jq -r 'map(select(.kind=="sync_run"))[0].detail | keys | join(",")')" "error_kind,fixtures_changed,mock,outcome,players_changed,teams,trigger"
  case "$log" in *"mock:$ETC"*|*first_name*|*shirt*) bad "the log holds no key and no player data" "$log";; *) ok "the log holds no key and no player data";; esac
  expect "a coach gets no events" "$(events "$JWT_ER")" "null"
  expect "an outsider gets no events" "$(events "$JWT_B")" "null"
  body=$(rest GET "club_events?select=*" "$JWT_EA" | cut -d' ' -f2-)
  case "$body" in *"permission denied"*) ok "club_events is closed to the club user";; *) bad "club_events is closed to the club user" "$body";; esac
  code=$(rest POST rpc/club_event_log "$JWT_EA" "{\"p_club_id\":\"$EC\",\"p_kind\":\"key_added\"}" | cut -d' ' -f1)
  case "$code" in 401|403|404) ok "clients cannot call the writer ($code)";; *) bad "clients cannot call the writer" "$code";; esac
  for f in club_events_cleanup club_sync_scheduled_clubs; do
    row=$(sql "select bool_or(has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as x from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = '$f'")
    expect "$f is service-role only" "$(echo "$row" | jq -r '.[0].x')" "false"
  done
  expect "the daily-job path refuses a wrong secret" "$(efn "$ANON" '{"action":"scheduled"}' "wrong-secret")" "401"
  sql "delete from public.clubs where id='$EC'" >/dev/null
  expect "deleting the club deletes its events" "$(sql "select count(*) as n from public.club_events where club_id='$EC'" | jq -r '.[0].n')" "0"
fi

echo "15. link an own team to a club team (077)"
if [ "$(sql "select to_regprocedure('public.club_link_own_team(text,uuid,text,jsonb,jsonb,boolean)') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "  skip migration 077 is not applied to staging"
else
  read -r JWT_LA UID_LA <<<"$(signup)"; [ "$UID_LA" != "null" ] && USERS+=("$UID_LA")   # club user
  read -r JWT_LK UID_LK <<<"$(signup)"; [ "$UID_LK" != "null" ] && USERS+=("$UID_LK")   # coach linking its own team
  LC=$(sql "insert into public.clubs (name, status) values ('$SMOKE_CLUB-link', 'active') returning id" | jq -r '.[0].id')
  ids=$(sql "insert into public.club_teams (club_id, name, enabled) values ('$LC', 'L1', true), ('$LC', 'L2', true) returning id, name" | jq -r 'sort_by(.name) | map(.id) | join(" ")')
  read -r L1 L2 <<<"$ids"
  SOON=$(date -d "+10 days" +%F)
  sql "insert into public.club_members (club_id, user_id) values ('$LC', '$UID_LA');
       insert into public.team_access (club_team_id, user_id, source) values ('$L1', '$UID_LK', 'operator');
       insert into public.club_team_players (club_team_id, taso_player_id, first_name, last_name, shirt_number, content_hash)
         values ('$L1', 'tp1', 'Aada', 'Aalto', '7', 'h'), ('$L1', 'tp2', 'Bea', 'Berg', '9', 'h'), ('$L2', 'tp9', 'Ville', 'Muu', '1', 'h');
       insert into public.club_fixtures (club_team_id, taso_match_id, date, status, is_home, opponent_name, content_hash)
         values ('$L1', 'm_past', '2026-10-01', 'played', true, 'FC Kontu', 'h'), ('$L1', 'm_soon', '$SOON', 'fixture', false, 'HJK', 'h'),
                ('$L2', 'm_other', '2026-10-01', 'played', true, 'FC Kontu', 'h');" >/dev/null
  lk() { rest POST "$1" "$JWT_LK" "$2" | cut -d' ' -f1; }
  lk teams "{\"id\":\"own\",\"user_id\":\"$UID_LK\",\"name\":\"Oma P11\"}" >/dev/null
  lk teams "{\"id\":\"own2\",\"user_id\":\"$UID_LK\",\"name\":\"Toinen\"}" >/dev/null
  lk players "[{\"id\":\"pa\",\"user_id\":\"$UID_LK\",\"name\":\"Aada Aalto\"},{\"id\":\"pb\",\"user_id\":\"$UID_LK\",\"name\":\"Bea Berg\"},{\"id\":\"pc\",\"user_id\":\"$UID_LK\",\"name\":\"Cecilia\"}]" >/dev/null
  lk team_players "[{\"id\":\"own_pa\",\"team_id\":\"own\",\"player_id\":\"pa\",\"user_id\":\"$UID_LK\",\"name\":\"Aada Aalto\"},{\"id\":\"own_pb\",\"team_id\":\"own\",\"player_id\":\"pb\",\"user_id\":\"$UID_LK\",\"name\":\"Bea Berg\"},{\"id\":\"own_pc\",\"team_id\":\"own\",\"player_id\":\"pc\",\"user_id\":\"$UID_LK\",\"name\":\"Cecilia\"}]" >/dev/null
  lk games "[{\"id\":\"g_old\",\"user_id\":\"$UID_LK\",\"team_id\":\"own\",\"team_name\":\"Oma P11\",\"opponent_name\":\"FC Kontu\",\"game_date\":\"2026-10-01\",\"home_score\":3,\"away_score\":1,\"game_notes\":\"Hyvä peli\"},{\"id\":\"g_new\",\"user_id\":\"$UID_LK\",\"team_id\":\"own\",\"team_name\":\"Oma P11\",\"opponent_name\":\"HJK\",\"game_date\":\"$SOON\",\"home_score\":0,\"away_score\":0,\"game_notes\":\"\"},{\"id\":\"g_x\",\"user_id\":\"$UID_LK\",\"team_id\":\"own2\",\"team_name\":\"Toinen\",\"opponent_name\":\"X\",\"game_date\":\"2026-10-01\",\"home_score\":0,\"away_score\":0,\"game_notes\":\"\"}]" >/dev/null
  lk game_events "{\"id\":\"e1\",\"game_id\":\"g_old\",\"user_id\":\"$UID_LK\",\"event_type\":\"goal\",\"time_seconds\":60,\"order_index\":0}" >/dev/null
  lk playtime_plans "{\"id\":\"plan1\",\"user_id\":\"$UID_LK\",\"data\":{\"teamId\":\"own\",\"dayReport\":\"Turnaus meni hyvin\"}}" >/dev/null
  lk training_sessions "{\"user_id\":\"$UID_LK\",\"id\":\"s_old\",\"team_id\":\"own\",\"session_date\":\"2026-10-02\"}" >/dev/null
  lk player_adjustments "{\"id\":\"adj1\",\"user_id\":\"$UID_LK\",\"player_id\":\"pa\",\"team_id\":\"own\"}" >/dev/null
  expect "the coach's own data is in place" "$(sql "select (select count(*) from public.games where user_id='$UID_LK') || '/' || (select count(*) from public.team_players where user_id='$UID_LK') as r" | jq -r '.[0].r')" "3/3"

  link() {  # jwt team club_team mode player_links game_links dry -> full answer
    rest POST rpc/club_link_own_team "$1" "{\"p_team_id\":\"$2\",\"p_club_team_id\":\"$3\",\"p_mode\":\"$4\",\"p_player_links\":$5,\"p_game_links\":$6,\"p_dry_run\":$7}" | cut -d' ' -f2-
  }
  lerr() { link "$@" | jq -r 'if .ok == true then "ok" elif .error then .error else (.message // tostring) end'; }
  PL='[{"player_id":"pa","taso_player_id":"tp1"},{"player_id":"pb","taso_player_id":"tp2"}]'
  GL='[{"game_id":"g_old","taso_match_id":"m_past"},{"game_id":"g_new","taso_match_id":"m_soon"}]'
  owned() { sql "select (select count(*) from public.$1 where user_id='$UID_LK' and club_team_id='$L1') as n" | jq -r '.[0].n'; }

  expect "an outsider cannot link to the club team" "$(lerr "$JWT_B" own "$L1" history '[]' '[]' true)" "not_found"
  expect "the club user (not a coach of the team) cannot either" "$(lerr "$JWT_LA" own "$L1" history '[]' '[]' true)" "not_found"
  expect "a team that is not the caller's -> not_found" "$(lerr "$JWT_LK" nope "$L1" history '[]' '[]' true)" "not_found"
  expect "an unknown mode is refused" "$(lerr "$JWT_LK" own "$L1" everything '[]' '[]' true)" "invalid"
  r=$(link "$JWT_LK" own "$L1" history "$PL" "$GL" true)
  expect "dry run (history): the summary counts" "$(echo "$r" | jq -r '"\(.ok)/\(.dry_run)/\(.players)/\(.games)/\(.plans)/\(.sessions)/\(.adjustments)/\(.reports)/\(.player_links)/\(.fixture_links)"')" "true/true/3/2/1/1/1/2/2/2"
  expect "dry run (forward): only the upcoming game, no plans or adjustments" "$(link "$JWT_LK" own "$L1" forward '[]' '[{"game_id":"g_new","taso_match_id":"m_soon"}]' true | jq -r '"\(.games)/\(.plans)/\(.sessions)/\(.adjustments)/\(.fixture_links)"')" "1/0/0/0/1"
  expect "a dry run writes nothing" "$(sql "select count(*) as n from public.teams where user_id='$UID_LK' and club_team_id is not null" | jq -r '.[0].n')$(owned games)" "00"
  expect "a player outside the roster is refused" "$(lerr "$JWT_LK" own "$L1" history '[{"player_id":"nobody","taso_player_id":"tp1"}]' '[]' true)" "bad_link"
  expect "a Taso player of another team is refused" "$(lerr "$JWT_LK" own "$L1" history '[{"player_id":"pa","taso_player_id":"tp9"}]' '[]' true)" "bad_link"
  expect "one Taso player for two players is refused" "$(lerr "$JWT_LK" own "$L1" history '[{"player_id":"pa","taso_player_id":"tp1"},{"player_id":"pb","taso_player_id":"tp1"}]' '[]' true)" "bad_link"
  expect "another team's fixture is refused" "$(lerr "$JWT_LK" own "$L1" history '[]' '[{"game_id":"g_old","taso_match_id":"m_other"}]' true)" "bad_link"
  expect "an old game cannot be linked in 'from now on'" "$(lerr "$JWT_LK" own "$L1" forward '[]' '[{"game_id":"g_old","taso_match_id":"m_past"}]' true)" "bad_link"
  expect "a link without a player id is refused" "$(lerr "$JWT_LK" own "$L1" history '[{"taso_player_id":"tp1"}]' '[]' true)" "bad_link"
  sql "update public.clubs set status='suspended' where id='$LC'" >/dev/null
  expect "a paused club refuses the link" "$(lerr "$JWT_LK" own "$L1" history '[]' '[]' true)" "paused"
  sql "update public.clubs set status='active' where id='$LC'" >/dev/null

  r=$(link "$JWT_LK" own "$L1" history "$PL" "$GL" false)
  expect "the history move runs" "$(echo "$r" | jq -r '"\(.ok)/\(.dry_run)/\(.linked_now)/\(.changed > 0)"')" "true/false/true/true"
  expect "the team is linked" "$(sql "select club_team_id from public.teams where user_id='$UID_LK' and id='own'" | jq -r '.[0].club_team_id')" "$L1"
  expect "roster, games, child rows, plan, session, adjustment are the team's" \
    "$(for t in players team_players games game_events playtime_plans training_sessions player_adjustments; do printf '%s,' "$(owned $t)"; done)" "3,3,2,1,1,1,1,"
  expect "the other team's game stays personal" "$(sql "select club_team_id is null as x from public.games where user_id='$UID_LK' and id='g_x'" | jq -r '.[0].x')" "true"
  expect "players and games are linked to Taso" "$(sql "select (select string_agg(id || '=' || taso_player_id, ',' order by id) from public.players where user_id='$UID_LK' and taso_player_id is not null) || '/' || (select string_agg(id || '=' || taso_match_id, ',' order by id) from public.games where user_id='$UID_LK' and taso_match_id is not null) as r" | jq -r '.[0].r')" "pa=tp1,pb=tp2/g_new=m_soon,g_old=m_past"
  expect "the game keeps its content (score, report, events)" "$(sql "select home_score || '-' || away_score || '/' || game_notes || '/' || (select count(*) from public.game_events where user_id='$UID_LK' and game_id='g_old') as r from public.games where user_id='$UID_LK' and id='g_old'" | jq -r '.[0].r')" "3-1/Hyvä peli/1"
  expect "a rerun changes nothing" "$(link "$JWT_LK" own "$L1" history "$PL" "$GL" false | jq -r '"\(.ok)/\(.changed)/\(.linked_now)/\(.to_move)"')" "true/0/false/0"
  expect "a Taso player already linked to another of the coach's players is refused" "$(lerr "$JWT_LK" own "$L1" history '[{"player_id":"pc","taso_player_id":"tp1"}]' '[]' true)" "bad_link"
  expect "the move is logged once (counts only)" "$(rest POST rpc/get_club_events "$JWT_LA" "{\"p_club_id\":\"$LC\"}" | cut -d' ' -f2- | jq -c 'map(select(.kind == "team_linked")) | map(.detail) ')" '[{"mode":"history","games":2,"plans":1,"players":3,"sessions":1,"fixture_links":2,"conflict_games":0,"merged_players":0}]'
  expect "a second own team cannot be linked to the same club team" "$(lerr "$JWT_LK" own2 "$L1" history '[]' '[]' true)" "other_team_linked"
  sql "insert into public.team_access (club_team_id, user_id, source) values ('$L2', '$UID_LK', 'operator')" >/dev/null
  expect "a linked team cannot move to another club team" "$(lerr "$JWT_LK" own "$L2" history '[]' '[]' true)" "already_linked"

  # A second coach links their own team to the same club team (owner decision
  # 2026-12-05): same person -> one player identity, same match -> the club
  # team keeps its game and the second coach's version stays theirs.
  read -r JWT_LM UID_LM <<<"$(signup)"; [ "$UID_LM" != "null" ] && USERS+=("$UID_LM")
  sql "insert into public.team_access (club_team_id, user_id, source) values ('$L1', '$UID_LM', 'operator')" >/dev/null
  rest PATCH "players?id=eq.pc" "$JWT_LK" '{"jersey_number":"5"}' >/dev/null
  lm() { rest POST "$1" "$JWT_LM" "$2" | cut -d' ' -f1; }
  lm teams "{\"id\":\"m\",\"user_id\":\"$UID_LM\",\"name\":\"Toisen valmentajan P11\"}" >/dev/null
  lm players "[{\"id\":\"qa\",\"user_id\":\"$UID_LM\",\"name\":\"Aada Aalto\",\"jersey_number\":\"7\"},{\"id\":\"qb\",\"user_id\":\"$UID_LM\",\"name\":\"Bea Berg\",\"jersey_number\":null},{\"id\":\"qc\",\"user_id\":\"$UID_LM\",\"name\":\" cecilia \",\"jersey_number\":\"05\"},{\"id\":\"qd\",\"user_id\":\"$UID_LM\",\"name\":\"Cecilia\",\"jersey_number\":\"6\"}]" >/dev/null
  lm team_players "[{\"id\":\"m_qa\",\"team_id\":\"m\",\"player_id\":\"qa\",\"user_id\":\"$UID_LM\",\"name\":\"Aada Aalto\"},{\"id\":\"m_qb\",\"team_id\":\"m\",\"player_id\":\"qb\",\"user_id\":\"$UID_LM\",\"name\":\"Bea Berg\"},{\"id\":\"m_qc\",\"team_id\":\"m\",\"player_id\":\"qc\",\"user_id\":\"$UID_LM\",\"name\":\"cecilia\"},{\"id\":\"m_qd\",\"team_id\":\"m\",\"player_id\":\"qd\",\"user_id\":\"$UID_LM\",\"name\":\"Cecilia\"}]" >/dev/null
  lm games "[{\"id\":\"h1\",\"user_id\":\"$UID_LM\",\"team_id\":\"m\",\"team_name\":\"T\",\"opponent_name\":\"fc  kontu\",\"game_date\":\"2026-10-01\",\"home_score\":2,\"away_score\":1,\"game_notes\":\"Minun versioni\"},{\"id\":\"h2\",\"user_id\":\"$UID_LM\",\"team_id\":\"m\",\"team_name\":\"T\",\"opponent_name\":\"HJK Valkoinen\",\"game_date\":\"$SOON\",\"home_score\":0,\"away_score\":0,\"game_notes\":\"\"},{\"id\":\"h3\",\"user_id\":\"$UID_LM\",\"team_id\":\"m\",\"team_name\":\"T\",\"opponent_name\":\"Uusi\",\"game_date\":\"2026-10-05\",\"home_score\":1,\"away_score\":1,\"game_notes\":\"\"}]" >/dev/null
  PL2='[{"player_id":"qa","taso_player_id":"tp1"}]'
  GL2='[{"game_id":"h2","taso_match_id":"m_soon"}]'
  r=$(link "$JWT_LM" m "$L1" history "$PL2" "$GL2" true)
  expect "second coach, dry run: Taso and name+number join existing players; same match = conflict" \
    "$(echo "$r" | jq -r '"\(.ok)/\(.players)/\(.merged_player_ids | sort | join(","))/\(.games)/\(.conflict_game_ids | sort | join(","))/\(.fixture_links)"')" "true/4/qa,qc/1/h1,h2/0"
  r=$(link "$JWT_LM" m "$L1" history "$PL2" "$GL2" false)
  expect "second coach: the move runs" "$(echo "$r" | jq -r '"\(.ok)/\(.linked_now)"')" "true/true"
  expect "one identity per person (Taso / name + number, "05" = "5"); same name other number and missing number stay new" \
    "$(sql "select string_agg(id || '=' || coalesce(club_player_ref, '-'), ',' order by id) as r from public.players where id in ('pa','pc','qa','qb','qc','qd') and (user_id='$UID_LK' or user_id='$UID_LM')" | jq -r '.[0].r')" \
    "pa=taso:tp1,pc=p:$UID_LK:pc,qa=taso:tp1,qb=-,qc=p:$UID_LK:pc,qd=-"
  expect "conflicting games stay the second coach's own; the club team's game is untouched" \
    "$(sql "select (select string_agg(id || '=' || coalesce(club_team_id::text, 'own') || ':' || coalesce(taso_match_id, '-'), ',' order by id) from public.games where user_id='$UID_LM') || '/' || (select home_score || '-' || away_score || ':' || game_notes from public.games where user_id='$UID_LK' and id='g_old') as r" | jq -r '.[0].r')" \
    "h1=own:-,h2=own:-,h3=$L1:-/3-1:Hyvä peli"
  expect "second coach: a rerun changes nothing" "$(link "$JWT_LM" m "$L1" history "$PL2" "$GL2" false | jq -r '"\(.changed)/\(.to_move)/\(.conflict_game_ids | length)"')" "0/0/2"
  expect "the second link is logged with merge counts" "$(rest POST rpc/get_club_events "$JWT_LA" "{\"p_club_id\":\"$LC\"}" | cut -d' ' -f2- | jq -c 'map(select(.kind == "team_linked")) | .[0].detail | {merged_players, conflict_games}')" '{"merged_players":2,"conflict_games":2}'

  lk games "{\"id\":\"g_next\",\"user_id\":\"$UID_LK\",\"team_id\":\"own\",\"team_name\":\"Oma P11\",\"opponent_name\":\"PK-35\",\"game_date\":\"$SOON\"}" >/dev/null
  lk game_events "{\"id\":\"e2\",\"game_id\":\"g_next\",\"user_id\":\"$UID_LK\",\"event_type\":\"goal\",\"time_seconds\":5,\"order_index\":0}" >/dev/null
  lk training_sessions "{\"user_id\":\"$UID_LK\",\"id\":\"s_new\",\"team_id\":\"own\",\"session_date\":\"$SOON\"}" >/dev/null
  lk games "{\"id\":\"g_y\",\"user_id\":\"$UID_LK\",\"team_id\":\"own2\",\"team_name\":\"Toinen\",\"opponent_name\":\"Y\",\"game_date\":\"$SOON\",\"club_team_id\":\"$L1\"}" >/dev/null
  expect "new records of the linked team are the team's" "$(sql "select (select club_team_id from public.games where user_id='$UID_LK' and id='g_next') = '$L1' and (select club_team_id from public.game_events where user_id='$UID_LK' and id='e2') = '$L1' and (select club_team_id from public.training_sessions where user_id='$UID_LK' and id='s_new') = '$L1' as x" | jq -r '.[0].x')" "true"
  expect "a personal team's new game stays personal (a sent owner is ignored)" "$(sql "select club_team_id is null as x from public.games where user_id='$UID_LK' and id='g_y'" | jq -r '.[0].x')" "true"
  rest PATCH "games?id=eq.g_old" "$JWT_LK" '{"club_team_id":null,"game_notes":"Muokattu"}' >/dev/null
  rest PATCH "players?id=eq.pa" "$JWT_LK" '{"club_team_id":null,"taso_player_id":"tp2"}' >/dev/null
  expect "a client cannot clear the owner or a Taso link (the edit itself goes through)" "$(sql "select (select club_team_id || '/' || game_notes from public.games where user_id='$UID_LK' and id='g_old') || '/' || (select club_team_id || '/' || taso_player_id from public.players where user_id='$UID_LK' and id='pa') as r" | jq -r '.[0].r')" "$L1/Muokattu/$L1/tp1"
  lk players "{\"id\":\"pd\",\"user_id\":\"$UID_LK\",\"name\":\"D\",\"club_team_id\":\"$L1\",\"taso_player_id\":\"tp1\"}" >/dev/null
  expect "a client cannot create a club-owned or Taso-linked player" "$(sql "select (club_team_id is null and taso_player_id is null) as x from public.players where user_id='$UID_LK' and id='pd'" | jq -r '.[0].x')" "true"
  lk team_players "{\"id\":\"own_pd\",\"team_id\":\"own\",\"player_id\":\"pd\",\"user_id\":\"$UID_LK\",\"name\":\"D\"}" >/dev/null
  expect "... but adding them to the linked team's roster hands them to the team" "$(sql "select club_team_id from public.players where user_id='$UID_LK' and id='pd'" | jq -r '.[0].club_team_id')" "$L1"
  code=$(rest POST rpc/club_link_own_team "$ANON" "{\"p_team_id\":\"own\",\"p_club_team_id\":\"$L1\",\"p_mode\":\"history\"}" | cut -d' ' -f1)
  case "$code" in 401|403|404) ok "anon cannot call club_link_own_team ($code)";; *) bad "anon cannot call club_link_own_team" "$code";; esac
  for f in club_owner_for_team club_owner_for_game club_keep_team_rows_on_account_delete; do
    row=$(sql "select bool_or(has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as x from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = '$f'")
    expect "$f is not callable by clients" "$(echo "$row" | jq -r '.[0].x')" "false"
  done

  lk seasons "[{\"id\":\"sea_kept\",\"user_id\":\"$UID_LK\",\"name\":\"Kausi\"},{\"id\":\"sea_own\",\"user_id\":\"$UID_LK\",\"name\":\"Oma kausi\"}]" >/dev/null
  rest PATCH "games?id=eq.g_old" "$JWT_LK" '{"season_id":"sea_kept"}' >/dev/null
  rest POST rpc/clear_all_user_data "$JWT_LK" '{}' >/dev/null
  expect "delete all: a season a kept team game links to stays (link intact); an unused one goes" \
    "$(sql "select (select string_agg(id, ',' order by id) from public.seasons where user_id='$UID_LK') || '/' || (select season_id from public.games where user_id='$UID_LK' and id='g_old') as r" | jq -r '.[0].r')" "sea_kept/sea_kept"
  expect "delete all cloud data: personal rows go, the team's rows and access stay" \
    "$(sql "select (select count(*) from public.games where user_id='$UID_LK' and club_team_id is null) || '/' || (select count(*) from public.teams where user_id='$UID_LK' and id='own2') || '/' || (select count(*) from public.games where user_id='$UID_LK' and club_team_id='$L1') || '/' || (select count(*) from public.players where user_id='$UID_LK') || '/' || (select count(*) from public.team_access where user_id='$UID_LK') as r" | jq -r '.[0].r')" "0/0/3/4/2"

  sql "delete from auth.users where id='$UID_LK'" >/dev/null
  expect "account deleted: its rows are gone from the coach tables" "$(sql "select count(*) as n from public.games where user_id='$UID_LK'" | jq -r '.[0].n')" "0"
  expect "... and kept with the team, without the creator" \
    "$(sql "select string_agg(source_table || '=' || n, ',' order by source_table) as r from (select source_table, count(*) n from public.club_team_kept_rows where club_team_id='$L1' group by 1) x" | jq -r '.[0].r')/$(sql "select count(*) as n from public.club_team_kept_rows where club_team_id='$L1' and data ? 'user_id'" | jq -r '.[0].n')" \
    "game_events=2,games=3,player_adjustments=1,players=4,playtime_plans=1,team_players=4,teams=1,training_sessions=2/0"
  expect "the club user reads the kept rows" "$(rest GET "club_team_kept_rows?select=id&source_table=eq.games" "$JWT_LA" | cut -d' ' -f2- | jq -r 'length')" "3"
  expect "an outsider reads none" "$(rest GET "club_team_kept_rows?select=id" "$JWT_B" | cut -d' ' -f2-)" "[]"
  code=$(rest POST club_team_kept_rows "$JWT_LA" "{\"club_team_id\":\"$L1\",\"source_table\":\"games\",\"row_id\":\"x\",\"data\":{}}" | cut -d' ' -f1)
  case "$code" in 401|403) ok "club_team_kept_rows not writable by clients ($code)";; *) bad "club_team_kept_rows not writable by clients" "$code";; esac
fi

echo "16. pre-move snapshot (078)"
if [ "$(sql "select to_regclass('public.club_move_snapshots') is not null as t" | jq -r '.[0].t')" != "true" ]; then
  echo "  skip migration 078 is not applied to staging"
else
  read -r JWT_SU UID_SU <<<"$(signup)"; [ "$UID_SU" != "null" ] && USERS+=("$UID_SU")   # club user
  read -r JWT_SK UID_SK <<<"$(signup)"; [ "$UID_SK" != "null" ] && USERS+=("$UID_SK")   # coach
  SNC=$(sql "insert into public.clubs (name, status) values ('$SMOKE_CLUB-snap', 'active') returning id" | jq -r '.[0].id')
  SN1=$(sql "insert into public.club_teams (club_id, name, enabled) values ('$SNC', 'S1', true) returning id" | jq -r '.[0].id')
  sql "insert into public.club_members (club_id, user_id) values ('$SNC', '$UID_SU');
       insert into public.team_access (club_team_id, user_id, source) values ('$SN1', '$UID_SK', 'operator');" >/dev/null
  sk() { rest POST "$1" "$JWT_SK" "$2" | cut -d' ' -f1; }
  sk teams "{\"id\":\"st\",\"user_id\":\"$UID_SK\",\"name\":\"Oma\"}" >/dev/null
  sk players "[{\"id\":\"sp1\",\"user_id\":\"$UID_SK\",\"name\":\"Aada\"},{\"id\":\"sp2\",\"user_id\":\"$UID_SK\",\"name\":\"Bea\"}]" >/dev/null
  sk team_players "[{\"id\":\"st_1\",\"team_id\":\"st\",\"player_id\":\"sp1\",\"user_id\":\"$UID_SK\",\"name\":\"Aada\"},{\"id\":\"st_2\",\"team_id\":\"st\",\"player_id\":\"sp2\",\"user_id\":\"$UID_SK\",\"name\":\"Bea\"}]" >/dev/null
  sk games "[{\"id\":\"sg1\",\"user_id\":\"$UID_SK\",\"team_id\":\"st\",\"team_name\":\"Oma\",\"opponent_name\":\"FC A\",\"game_date\":\"2026-09-01\",\"home_score\":2,\"away_score\":0,\"game_notes\":\"Raportti\"},{\"id\":\"sg2\",\"user_id\":\"$UID_SK\",\"team_id\":\"st\",\"team_name\":\"Oma\",\"opponent_name\":\"FC B\",\"game_date\":\"2026-09-08\",\"home_score\":1,\"away_score\":1,\"game_notes\":\"\"}]" >/dev/null
  sk game_events "{\"id\":\"se1\",\"game_id\":\"sg1\",\"user_id\":\"$UID_SK\",\"event_type\":\"goal\",\"time_seconds\":60,\"order_index\":0}" >/dev/null
  sk training_sessions "{\"user_id\":\"$UID_SK\",\"id\":\"ss1\",\"team_id\":\"st\",\"session_date\":\"2026-09-02\"}" >/dev/null
  snaps() { sql "select count(*) as n from public.club_move_snapshots where user_id='$UID_SK'" | jq -r '.[0].n'; }
  slink() { rest POST rpc/club_link_own_team "$JWT_SK" "{\"p_team_id\":\"st\",\"p_club_team_id\":\"$SN1\",\"p_mode\":\"history\",\"p_dry_run\":$1}" | cut -d' ' -f2-; }

  slink true >/dev/null
  expect "a dry run writes no snapshot" "$(snaps)" "0"
  r=$(slink false)
  expect "the move answers that a snapshot was taken" "$(echo "$r" | jq -r '"\(.ok)/\(.snapshot)"')" "true/true"
  expect "one snapshot: the rows re-owned, as they were (personal), counts = the summary" \
    "$(sql "select row_count || '/' || (select string_agg(k || '=' || jsonb_array_length(v), ',' order by k) from jsonb_each(rows) x(k, v)) || '/' || (counts->>'games') || ',' || (counts->>'players') || ',' || (counts->>'sessions') || '/' || (select bool_and(e->>'club_team_id' is null) from jsonb_array_elements(rows->'games') e) as r from public.club_move_snapshots where user_id='$UID_SK'" | jq -r '.[0].r')" \
    "9/game_events=1,games=2,players=2,team_players=2,teams=1,training_sessions=1/2,2,1/true"
  expect "the snapshot's counts equal the event log's" \
    "$(sql "select (s.counts->>'games' = e.detail->>'games' and s.counts->>'players' = e.detail->>'players' and s.counts->>'sessions' = e.detail->>'sessions') as x from public.club_move_snapshots s, public.club_events e where s.user_id='$UID_SK' and e.club_id='$SNC' and e.kind='team_linked'" | jq -r '.[0].x')" "true"
  slink false >/dev/null
  expect "a rerun that changes nothing writes no snapshot" "$(snaps)" "1"
  for who in "$JWT_SK" "$JWT_SU" "$JWT_B"; do
    code=$(rest GET "club_move_snapshots?select=id" "$who" | cut -d' ' -f1)
    case "$code" in 401|403|404) ok "a client cannot read club_move_snapshots ($code)";; *) bad "a client cannot read club_move_snapshots" "$code";; esac
  done
  code=$(rest GET "club_move_snapshots?select=id" "$ANON" | cut -d' ' -f1)
  case "$code" in 401|403|404) ok "anon cannot read club_move_snapshots ($code)";; *) bad "anon cannot read club_move_snapshots" "$code";; esac
  code=$(rest POST club_move_snapshots "$JWT_SK" "{\"user_id\":\"$UID_SK\",\"club_team_id\":\"$SN1\",\"team_id\":\"x\",\"mode\":\"history\",\"counts\":{},\"row_count\":1,\"rows\":{}}" | cut -d' ' -f1)
  case "$code" in 401|403|404) ok "a client cannot write club_move_snapshots ($code)";; *) bad "a client cannot write club_move_snapshots" "$code";; esac
  expect "no client grant, no policy" "$(sql "select (has_table_privilege('anon','public.club_move_snapshots','select') or has_table_privilege('authenticated','public.club_move_snapshots','select') or exists(select 1 from pg_policies where tablename='club_move_snapshots')) as x" | jq -r '.[0].x')" "false"
  for f in club_move_snapshot_restore club_move_snapshots_cleanup; do
    expect "$f is not callable by clients" "$(sql "select bool_or(has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute')) as x from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = '$f'" | jq -r '.[0].x')" "false"
  done
  code=$(rest POST rpc/club_move_snapshot_restore "$JWT_SK" "{\"p_snapshot_id\":\"$(sql "select id from public.club_move_snapshots where user_id='$UID_SK'" | jq -r '.[0].id')\"}" | cut -d' ' -f1)
  case "$code" in 401|403|404) ok "a coach cannot restore (support only) ($code)";; *) bad "a coach cannot restore (support only)" "$code";; esac

  rest PATCH "games?id=eq.sg2" "$JWT_SK" '{"game_notes":"Muokattu siirron jälkeen"}' >/dev/null
  sql "select public.club_move_snapshot_restore(id) from public.club_move_snapshots where user_id='$UID_SK'" >/dev/null
  expect "support's undo: every moved row is personal again; later edits stay" \
    "$(sql "select (select count(*) from public.teams where user_id='$UID_SK' and club_team_id is not null) + (select count(*) from public.players where user_id='$UID_SK' and club_team_id is not null) + (select count(*) from public.team_players where user_id='$UID_SK' and club_team_id is not null) + (select count(*) from public.games where user_id='$UID_SK' and club_team_id is not null) + (select count(*) from public.game_events where user_id='$UID_SK' and club_team_id is not null) + (select count(*) from public.training_sessions where user_id='$UID_SK' and club_team_id is not null) || '/' || (select home_score || '-' || away_score || ':' || game_notes from public.games where user_id='$UID_SK' and id='sg1') || '/' || (select game_notes from public.games where user_id='$UID_SK' and id='sg2') || '/' || (select restored_at is not null from public.club_move_snapshots where user_id='$UID_SK') as r" | jq -r '.[0].r')" \
    "0/2-0:Raportti/Muokattu siirron jälkeen/true"

  sql "update public.club_move_snapshots set created_at = now() - interval '91 days' where user_id='$UID_SK';
       insert into public.club_move_snapshots (user_id, club_team_id, team_id, mode, counts, row_count, rows) values ('$UID_SK', '$SN1', 'st', 'history', '{}', 1, '{\"teams\":[{}]}')" >/dev/null
  expect "retention: the job deletes snapshots older than 90 days only" "$(sql "select public.club_move_snapshots_cleanup() as n" | jq -r '.[0].n')/$(snaps)" "1/1"
  expect "the retention job is scheduled (pg_cron)" "$(sql "select count(*) as n from cron.job where jobname='club-move-snapshots-retention'" | jq -r '.[0].n')" "1"
  sql "delete from auth.users where id='$UID_SK'" >/dev/null
  expect "account deleted: its snapshots go with it" "$(snaps)" "0"
fi

echo
echo "passed $PASS, failed $FAIL"
[ "$FAIL" -eq 0 ]
