# Angle: security (MatchOps)

MatchOps is a local-first PWA for one soccer/futsal coach per account, with an
optional Supabase cloud backend (EU, RLS, email/password auth), Supabase Edge
Functions and a club layer where a club sees its teams' data. Data is match
stats and player names, not health or payment data. Hunt for holes that let one
user read or change another user's data, leak a secret, or bypass auth.

## Scope (pick one or two areas per night and go deep)
- **RLS and RPCs:** `supabase/migrations/*.sql`. Every table with user data
  must have RLS enabled and policies scoped to `auth.uid()`. `SECURITY DEFINER`
  functions must pin `search_path` and must not trust a client-supplied
  `user_id`/`game_id` (Rule 15 in CLAUDE.md). Club tables: a member must only
  see clubs they belong to; an invite token must not grant more than intended.
  The LATEST definition of a function wins: check the newest migration that
  recreates it.
- **Edge functions:** `supabase/functions/*/index.ts` and `_shared/`. Auth
  checked before any work, the service-role client never used on behalf of an
  unverified user, CORS not reflecting arbitrary origins with credentials,
  errors not leaking internals (CLAUDE.md: error messages must be sanitized).
- **Client secrets and config:** `next.config.ts` (CSP, headers),
  `src/app/api/**` routes, `NEXT_PUBLIC_*` usage (a service-role key or other
  secret must never be public), `.env*` files committed to git (the staging anon
  key in `.env.development` is public by design: do not flag it).
- **Input handling:** imports of user files (`src/utils/gameImport*.ts`,
  `src/utils/fullBackup.ts`), anything rendered with
  `dangerouslySetInnerHTML`, URLs built from user input, deep links/invite
  links (`src/club/ClubJoin*`).
- **Auth flows:** `src/auth/SupabaseAuthService.ts`, `src/auth/cachedSession.ts`.
  Session data of a previous user left readable after sign-out or account
  switch; account deletion that leaves data behind (`supabase/functions/delete-account`).

## Do NOT flag (see "For Code Reviewers" in CLAUDE.md)
- Rate limiting, audit logging, RBAC, multi-tenant isolation beyond RLS,
  request signing, OAuth, client-side encryption, key management.
- The Supabase anon key being public (it is designed to be).
- `logger.debug` output (suppressed in production).
- Missing private-mode detection.
- Theoretical issues that need an attacker who already controls the user's
  device or Supabase dashboard.
