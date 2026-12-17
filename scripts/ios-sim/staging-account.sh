#!/usr/bin/env bash
# Throwaway STAGING account for the iOS Simulator check.
#   staging-account.sh create <email> <password>   -> prints the user id
#   staging-account.sh delete <email> <password>   -> deletes the account (delete-account Edge Function)
# Staging only: the project is fixed here; .env.development must point at it.
set -euo pipefail
STAGING_URL="https://uncyxrffqrloypgjalzz.supabase.co"
ENV_URL=$(grep '^NEXT_PUBLIC_SUPABASE_URL=' .env.development | cut -d= -f2-)
[ "$ENV_URL" = "$STAGING_URL" ] || { echo "Refusing: .env.development is not staging" >&2; exit 2; }
KEY=$(grep '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' .env.development | cut -d= -f2-)
cmd=$1 email=$2 pass=$3
[[ "$email" =~ ^ios-sim-[a-z0-9-]+@example\.com$ ]] || { echo "Refusing: not a throwaway address" >&2; exit 2; }
body=$(jq -n --arg e "$email" --arg p "$pass" '{email:$e,password:$p}')
case "$cmd" in
  create)
    curl -sS --http1.1 -X POST "$STAGING_URL/auth/v1/signup" -H "apikey: $KEY" -H 'Content-Type: application/json' -d "$body" \
      | jq -er '.user.id // .id' ;;
  delete)
    tok=$(curl -sS --http1.1 -X POST "$STAGING_URL/auth/v1/token?grant_type=password" -H "apikey: $KEY" -H 'Content-Type: application/json' -d "$body" | jq -r '.access_token // empty')
    [ -n "$tok" ] || { echo "Account not found or already deleted"; exit 0; }
    curl -sS --http1.1 -X POST "$STAGING_URL/functions/v1/delete-account" -H "apikey: $KEY" -H "Authorization: Bearer $tok" -H 'Content-Type: application/json' -d '{}' -w '\nHTTP %{http_code}\n' ;;
  *) echo "usage: $0 create|delete <email> <password>" >&2; exit 2 ;;
esac
