#!/usr/bin/env bash
# =============================================================================
# Taso read trial (migration 069): add, check or remove an account's Taso club key
# =============================================================================
# The key is stored in Supabase Vault through taso_set_key, called over
# PostgREST with the service role, so it travels as a bound JSON parameter -
# never inside SQL text (statement logs), never on the command line (shell
# history, `ps`), never printed. It is read from the terminal with echo off.
#
# STAGING ONLY while this is a trial: the target is fixed to the staging
# project (no override), the same allowlist as supabase-staging-smoke.sh.
#
# Usage:
#   scripts/taso-key.sh set    <user-id>   # prompts for the key (hidden input)
#   scripts/taso-key.sh status <user-id>   # configured yes/no + picked Taso team
#   scripts/taso-key.sh remove <user-id>   # deletes the key (Vault) and the row
#
# The account also needs the flag, granted separately (docs 10.4):
#   insert into public.account_features (user_id, feature) values ('<user-id>', 'taso_trial');
#
# Needs: curl, jq, ~/.supabase/access-token (`supabase login`).
# =============================================================================
set -euo pipefail

STAGING_REF="uncyxrffqrloypgjalzz"
REF="$STAGING_REF"
if [ -n "${TASO_PROJECT_REF:-}" ] && [ "$TASO_PROJECT_REF" != "$STAGING_REF" ]; then
  echo "Refusing: this script only runs against staging ($STAGING_REF)." >&2
  exit 2
fi
URL="https://$REF.supabase.co"

ACTION="${1:-}"
USER_ID="${2:-}"
case "$ACTION" in set|status|remove) ;; *) sed -n '14,16p' "$0" >&2; exit 2;; esac
[[ "$USER_ID" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || { echo "Give the account's user id (uuid)." >&2; exit 2; }

TOKEN=$(cat ~/.supabase/access-token 2>/dev/null || true)
[ -n "$TOKEN" ] || { echo "No ~/.supabase/access-token (run: supabase login)" >&2; exit 2; }

sql() {
  curl -s -X POST "https://api.supabase.com/v1/projects/$REF/database/query" \
    -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
    --data-binary "$(jq -n --arg s "$1" '{query:$s}')"
}

if [ "$ACTION" = "status" ]; then
  # The key itself is never selected - only whether there is one.
  sql "select (count(*) > 0) as configured, max(taso_team_id) as taso_team_id, max(updated_at) as updated_at from public.taso_connections where user_id = '$USER_ID'" | jq '.[0]'
  sql "select count(*) > 0 as flag from public.account_features where user_id = '$USER_ID' and feature = 'taso_trial' and enabled" | jq '.[0]'
  exit 0
fi

# Service role key for PostgREST, fetched for this call only and kept in a
# private temp file (curl reads headers from it, so it is not in argv either).
HDR=$(mktemp); chmod 600 "$HDR"; trap 'rm -f "$HDR"' EXIT
SERVICE=$(curl -s "https://api.supabase.com/v1/projects/$REF/api-keys?reveal=true" -H "Authorization: Bearer $TOKEN" \
  | jq -r '[.[] | select(.name == "service_role")][0].api_key // empty')
[ -n "$SERVICE" ] || { echo "Could not read the staging service role key." >&2; exit 1; }
printf 'apikey: %s\nAuthorization: Bearer %s\nContent-Type: application/json\n' "$SERVICE" "$SERVICE" > "$HDR"
unset SERVICE

rpc() {  # fn, JSON body on stdin -> prints "<http code>"
  curl -s --http1.1 -o /dev/null -w "%{http_code}" -X POST "$URL/rest/v1/rpc/$1" -H @"$HDR" --data-binary @-
}

if [ "$ACTION" = "remove" ]; then
  code=$(jq -n --arg u "$USER_ID" '{p_user_id:$u}' | rpc taso_remove_key)
  [ "$code" = "200" ] && echo "Removed (if there was a key)." || { echo "Failed ($code)." >&2; exit 1; }
  exit 0
fi

# set
IFS= read -r -s -p "Taso club REST key (input hidden): " KEY || true; echo
[ -n "$KEY" ] || { echo "No key given." >&2; exit 2; }
code=$(printf '%s' "$KEY" | jq -Rs --arg u "$USER_ID" '{p_user_id:$u, p_api_key:.}' | rpc taso_set_key)
unset KEY
[ "$code" = "204" ] || [ "$code" = "200" ] && echo "Key stored in Vault for $USER_ID." || { echo "Failed ($code)." >&2; exit 1; }
