# Supabase Migration Files

This directory contains SQL migration files for the MatchOps-Local cloud backend.

## Files

| File | Description |
|------|-------------|
| `000_schema.sql` | Creates all tables and indexes |
| `001_rpc_functions.sql` | Creates atomic transaction functions (RPC) |
| `002_rls_policies.sql` | Enables Row Level Security on all tables |
| `003_fix_composite_uniqueness.sql` | Removes overly restrictive unique constraints |
| `004_add_series_gin_index.sql` | Adds GIN index for tournaments.series JSONB queries |
| `005_clear_all_user_data.sql` | Adds RPC for atomic deletion of all user data |
| `006_backfill_games_created_at.sql` | Backfills created_at for existing games |
| `007_add_tactical_data_user_index.sql` | Adds missing user_id index on game_tactical_data |
| `008_user_consents.sql` | Creates user_consents table for GDPR compliance |
| `009_fix_user_consents_gdpr.sql` | Fixes ON DELETE to SET NULL for consent retention |
| `010_subscriptions.sql` | Creates subscriptions table for Play Store billing |
| `011_add_game_version_column.sql` | Adds version column to games table for optimistic locking |
| `012_optimistic_locking.sql` | Updates save_game_with_relations for optimistic locking |
| `013_composite_primary_keys.sql` | Changes PRIMARY KEY (id) → PRIMARY KEY (user_id, id) for user isolation |
| `014_update_rpc_for_composite_keys.sql` | Updates save_game_with_relations for composite keys |
| `015_composite_fk_indexes.sql` | Performance indexes for composite FK CASCADE operations (optional) |
| `016_optimize_rls_policies_initplan.sql` | **PERFORMANCE**: Optimizes RLS policies to cache auth.uid() once per query |
| `068_competition_report_text.sql` | Adds nullable `report_text` to `seasons` and `tournaments` (saved league / tournament report). Apply BEFORE releasing the client that writes it. |
| `082_competition_venue.sql` | Adds nullable `location_address`, `location_lat`, `location_lng` (+ both-or-neither / range CHECK) to `seasons` and `tournaments`, so a competition's venue address and pin are picked once and copied to its games. Apply BEFORE releasing the client that writes it. |
| `084_stats_name_style.sql` | Adds nullable `user_settings.stats_name_style` (CHECK `'full'` / `'nickname'`; NULL = full name): how player names appear in the statistics. Apply BEFORE releasing the client that writes it. |
| `085_drill_technical_tactical_points.sql` | Adds nullable `drills.technical_points` / `drills.tactical_points` (JSONB arrays, CHECK array): a drill's "Tekninen sisältö" and "Taktinen sisältö" lists beside the Painopisteet (`coaching_points`). `points_heading` (080) is no longer read or written. Apply BEFORE releasing the client that writes them. |
| `086_active_time_records.sql` | New table `active_time_records` (Aktiivinen aika measurements: start, end, pauses, optional practice id - not a FK - and age group snapshot), RLS own rows, 059 sync triggers; replaces `sync_write_check` (071 + the table) and `clear_all_user_data` (current body + one DELETE). Apply BEFORE releasing the client that reads it. |
| `087_active_time_original.sql` | Adds nullable `active_time_records.original` (JSONB object: the raw measurement `{startedAt, endedAt, pauses}` kept on the first "Muokkaa mittausta" edit) and `measure_edited_at` (when the coach last saved an edit; not the sync `edited_at`). Additive, no function change. An older client's upsert omits both keys, so it never wipes them. Apply BEFORE releasing the client that writes them (its saves fail on the unknown column until then). |
| `088_merge_settings_runs.sql` | New RPC `merge_settings_runs(p_runs jsonb)`: locks the caller's `user_settings` row and merges a device's practice results into `training_settings.runs` per run (later end / later save wins, a rating beats none, never removes one; 100 cap), writing only that key and not counting as a newer edit of the other settings (`edited_at` +1 us). SECURITY INVOKER, EXECUTE to authenticated only. Also a BEFORE UPDATE trigger `user_settings_keep_runs` that merges the stored runs into every settings update (no save can drop one); both use `merge_training_runs`. No schema change. The app falls back to its client merge while the RPC is missing. |
| `089_own_concepts.sql` | New table `own_concepts` (Pelikirja own concepts "Omat": title 1-36, format, sport, phase, `body` JSONB object <= 64 KB, `source` 'copy:<playbook>/<concept>'), RLS own rows, 059 sync triggers; replaces `sync_write_check` (086 + the table) and `clear_all_user_data` (086's body + one DELETE, 077 / 071 variant by environment). Apply BEFORE releasing the client that reads it. |

The table lists 000-016 and selected later files; every migration's own header
explains what it does and what it depends on.

**Numbering:** 064-068 are merged. 069 is the unmerged Taso read trial
(`feat/taso-read-trial`), 070 the club layer PR, 071 the training planner
(`071_training_planner.sql`: `drills`, `training_sessions`, and
`sync_write_check` replaced with both tables in its allow-list, `clear_all_user_data`
replaced to delete both). 072 is the club layer part 2 (`072_club_coaches.sql`, PR #1149),
073 the drill player count and focus tags (`073_drill_players_and_focus_tags.sql`, additive
columns on `drills`; on prod since 2026-12-05, together with 071). 074 is the club layer
part 3 (`074_club_invitations_requests.sql`: invitations, access requests, removal RPCs;
staging only). 075 is the club layer part 4 (`075_club_taso_sync.sql`: the club's Taso key in
Vault, `club_fixtures`, `club_team_players`, `club_team_obstacles`, `club_sync_runs`, the
service-role sync RPCs, `get_club_taso_status`, `games.taso_match_id`; staging only; used by the
`club-sync` Edge Function). 076 is the club event log (`076_club_events.sql`: `club_events`,
written only by SECURITY DEFINER triggers, read by `get_club_events`, 12-month cleanup scheduled
by pg_cron where enabled; also `club_sync_scheduled_clubs` for the daily job and the two-argument
`club_taso_remove_key`; staging only). 077 is the club layer part 5 (`077_club_link_own_team.sql`:
owner column `club_team_id` on the team-owned tables + `players.taso_player_id`, owner triggers,
the move RPC `club_link_own_team`, `club_team_kept_rows` + a `BEFORE DELETE` trigger on
`auth.users`, `clear_all_user_data` replaced to skip team-owned rows, the `team_linked` event kind;
staging only). 078 is the pre-move backup (`078_club_move_snapshots.sql`: `club_move_snapshots`, a
service-role-only table of the rows a `club_link_own_team` move re-owns, written in the same
transaction before the move; `club_link_own_team` re-created as 077 + the snapshot block;
`club_move_snapshots_cleanup()` + pg_cron `club-move-snapshots-retention` (90 days);
`club_move_snapshot_restore(id)` for support's undo; snapshots go with the account; staging only).
079 is the training planner's whole-group change (`079_training_whole_group.sql`: optional
`training_sessions.team_id`, `expected_count`, `user_settings.training_settings`). 080 is the
heading of a drill's goals list (`080_drill_points_heading.sql`: `drills.points_heading`, NULL =
Tavoitteet; staging only until the PR that writes it merges). 081 adds two drill categories
(`081_drill_categories_finishing_game.sql`: `finishing`, `game` in the `drills.category` CHECK;
staging only until the PR that writes them merges). 082 is the competition venue
(`082_competition_venue.sql`: `location_address`, `location_lat`, `location_lng` on `seasons` and
`tournaments`; staging only until the PR that writes them merges, PROD before that merge). 083 is
a drill's ages and its Helpota / Vaikeuta notes (`083_drill_age_adaptations.sql`: `drills.easier`,
`drills.harder` (each at most 1000 characters), `drills.age_min` / `drills.age_max` (3-25 years, min
<= max, either end open); `age_groups` is no longer written; staging only until the PR that writes
them merges, PROD before that merge). 084 is the stats name style
(`084_stats_name_style.sql`: `user_settings.stats_name_style`, `'full'` / `'nickname'`, NULL = full
name; applied to staging and PROD before the PR that writes it merges). 085 is a drill's technical and
tactical lists (`085_drill_technical_tactical_points.sql`: `drills.technical_points`,
`drills.tactical_points`, JSONB arrays, NULL = none; `points_heading` is no longer read or written;
applied to STAGING 2026-12-17, PROD before the release that writes them). 086 is the Aktiivinen aika
measurements (`086_active_time_records.sql`: table `active_time_records`, own rows, `session_id` not a
FK; replaces `sync_write_check` and `clear_all_user_data` - the latter picks 077's or 071's body by
whether the club layer is there; applied to STAGING 2026-12-18, PROD before the release that reads it:
the hydration, migration and "has cloud data" checks list the table for every account). 087 is
"Muokkaa mittausta" (`087_active_time_original.sql`: `active_time_records.original` jsonb +
`measure_edited_at`, nullable, additive; applied to STAGING 2026-12-19, PROD before the release that
writes them). 088 is the practice results' server-side merge (`088_merge_settings_runs.sql`: RPC
`merge_settings_runs(p_runs jsonb)`, SECURITY INVOKER, authenticated only, + trigger
`user_settings_keep_runs`; no schema change; applied
to STAGING 2026-12-24, PROD with the release that calls it - an app without it falls back to the
client merge). 089 is the Pelikirja own concepts (`089_own_concepts.sql`: table `own_concepts`, own
rows; replaces `sync_write_check` and `clear_all_user_data` like 086; applied to STAGING 2026-12-24,
PROD before the release that reads it: the hydration, migration and "has cloud data" checks list the
table for every account).
Next free number: 090.

## Deployment Order

**Run these in order via Supabase Dashboard > SQL Editor:**

1. `000_schema.sql` - Creates all tables and indexes
2. `001_rpc_functions.sql` - Creates atomic transaction functions
3. `002_rls_policies.sql` - Enables Row Level Security
4. `003_fix_composite_uniqueness.sql` - Fixes unique constraints for composite keys
5. `004_add_series_gin_index.sql` - Adds performance index for tournaments
6. `005_clear_all_user_data.sql` - Adds RPC for "Clear All Cloud Data" feature
7. `006_backfill_games_created_at.sql` - Backfills created_at for existing games
8. `007_add_tactical_data_user_index.sql` - Adds missing user_id index for RLS performance
9. `008_user_consents.sql` - Creates GDPR consent tracking table
10. `009_fix_user_consents_gdpr.sql` - Fixes consent retention on account deletion
11. `010_subscriptions.sql` - Creates subscription tracking for billing
12. `011_add_game_version_column.sql` - Adds version column for optimistic locking
13. `012_optimistic_locking.sql` - Updates RPC for optimistic locking
14. `013_composite_primary_keys.sql` - **CRITICAL**: Composite keys for user isolation
15. `014_update_rpc_for_composite_keys.sql` - Updates RPC for composite keys
16. `015_composite_fk_indexes.sql` - (Optional) Performance indexes for CASCADE operations
17. `016_optimize_rls_policies_initplan.sql` - **RECOMMENDED**: Fixes RLS performance (10x+ faster)

### Deployment Order - CRITICAL

**Scenario 1: Initial Deployment (No Existing Users)**
1. Run all migrations 000-015 (no client needed first)
2. Deploy client application
3. Verify end-to-end functionality

**Scenario 2: Production Update (Active Users)**
1. Deploy client code first (handles both old and new schemas)
2. Run migrations 013-014 during low-traffic window
3. Verify RPC and RLS still work
4. Monitor for errors

**Why client-first matters for Scenario 2:**
- Old client + new schema = broken (client expects single-column PK behavior)
- New client + old schema = works (client uses RPC which is schema-agnostic)
- New client + new schema = works (target state)

### Migration 013-014 Timing Estimates

These migrations acquire table locks during PK changes. Expected duration:

| Data Volume | Estimated Time | Notes |
|-------------|----------------|-------|
| Empty/Small (<100 games) | ~1-2 seconds | Typical for new deployments |
| Medium (100-500 games) | ~5-10 seconds | Monitor for completion |
| Large (500+ games) | ~30-60 seconds | Schedule during low-traffic |

If migration appears stalled beyond these times, check for:
- Active transactions holding locks (check `pg_stat_activity`)
- Large table requiring index rebuild

**Timing Methodology:**
Estimates based on PostgreSQL `ALTER TABLE` lock duration:
- Base overhead: ~1-2 seconds per table (13 tables in migration 013)
- Data-dependent: minimal for typical app scale (<10,000 rows total)
- Formula approximation: `time ≈ (num_tables × 2s) + (total_rows × 0.0001s)`

For datasets significantly larger than 500 games, consider:
- Running during maintenance window
- Monitoring `pg_stat_activity` for lock wait times

### Post-Migration: Validate NOT VALID Constraints

Migration 013 uses `NOT VALID` for nullable FKs to allow NULL values without validation errors.
After deployment, validate constraints to catch any orphaned references:

```sql
-- Run during low-traffic window (no locks, but CPU-intensive scan)
-- If any fail, investigate orphaned data before proceeding
ALTER TABLE games VALIDATE CONSTRAINT games_season_fkey;
ALTER TABLE games VALIDATE CONSTRAINT games_tournament_fkey;
ALTER TABLE games VALIDATE CONSTRAINT games_team_fkey;
ALTER TABLE player_adjustments VALIDATE CONSTRAINT player_adjustments_season_fkey;
ALTER TABLE player_adjustments VALIDATE CONSTRAINT player_adjustments_tournament_fkey;
```

If validation fails, query for orphaned references:
```sql
-- Example: Find games with invalid season_id
SELECT id, season_id FROM games
WHERE season_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM seasons WHERE seasons.id = games.season_id AND seasons.user_id = games.user_id);
```

---

## Production Deployment Runbook

### Pre-Deployment Checklist

Before deploying to production, verify:

- [ ] All migrations tested on staging/local Supabase instance
- [ ] `npm test` passes locally
- [ ] `npm run build` passes locally
- [ ] Supabase project exists and is accessible
- [ ] You have the project ref (from Supabase Dashboard > Settings > General)
- [ ] Database password available (for CLI linking)
- [ ] Service role key available (for Edge Functions)

### Step 1: Deploy Database Migrations

#### Option A: Supabase CLI (Recommended)

```bash
# 1. Install Supabase CLI if needed
npm install -g supabase

# 2. Login to Supabase
supabase login

# 3. Link to your production project
supabase link --project-ref YOUR_PROJECT_REF
# You'll be prompted for database password

# 4. Check migration status (see what's pending)
supabase db diff

# 5. Push all migrations
supabase db push

# 6. Verify migrations applied
supabase db remote commit
```

#### Option B: Manual via SQL Editor

1. Open Supabase Dashboard > SQL Editor
2. Copy/paste each migration file in order (000 → 014)
3. Run each script individually
4. Verify no errors before proceeding to next

**Important**: If a migration fails partway through, you may need to manually fix the state before retrying. See Rollback section below.

### Step 2: Deploy Edge Functions

Two Edge Functions require deployment:

#### deploy-account (Account Deletion)

```bash
# Deploy the function
supabase functions deploy delete-account --project-ref YOUR_PROJECT_REF

# No additional secrets required (uses built-in service role)
```

#### verify-subscription (Play Store Billing)

```bash
# Deploy the function
supabase functions deploy verify-subscription --project-ref YOUR_PROJECT_REF

# Set required secrets for production
supabase secrets set GOOGLE_SERVICE_ACCOUNT_JSON='{"type":"service_account",...}'

# For staging/development only (enables test tokens):
# supabase secrets set MOCK_BILLING=true
```

**Google Service Account Setup** (for production billing):
1. Go to Google Cloud Console > IAM & Admin > Service Accounts
2. Create service account with "Android Publisher" role
3. Generate JSON key
4. Copy entire JSON content to GOOGLE_SERVICE_ACCOUNT_JSON secret

### Step 3: Configure Environment Variables

#### Supabase Dashboard Secrets

Set these in Supabase Dashboard > Settings > Edge Functions > Secrets:

| Secret | Required | Description |
|--------|----------|-------------|
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Production | Google Play API credentials (full JSON) |
| `MOCK_BILLING` | Staging only | Set to `true` to accept test tokens |

#### Application Environment (.env.production)

```bash
# Supabase connection
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key-here

# Backend mode (enables cloud features)
NEXT_PUBLIC_BACKEND_MODE=cloud
```

### Step 4: Post-Deployment Verification

Run these queries in Supabase Dashboard > SQL Editor:

```sql
-- 1. Check all tables exist (should show 16 tables)
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;

-- Expected: game_events, game_players, game_tactical_data, games,
-- personnel, player_adjustments, player_assessments, players,
-- seasons, subscriptions, team_players, teams, tournaments,
-- user_consents, user_settings, warmup_plans

-- 2. Verify RLS is enabled on all tables
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public';
-- All should have rowsecurity = true

-- 3. Check RPC functions exist
SELECT routine_name FROM information_schema.routines
WHERE routine_schema = 'public' AND routine_type = 'FUNCTION'
ORDER BY routine_name;

-- Expected: clear_all_user_data, delete_personnel_cascade,
-- get_subscription_status, get_user_consent, record_user_consent,
-- save_game_with_relations, set_team_roster, update_updated_at_column,
-- upsert_subscription

-- 4. Check subscription status enum exists
SELECT enumlabel FROM pg_enum
WHERE enumtypid = 'subscription_status'::regtype;

-- Expected: none, active, cancelled, grace, expired

-- 5. Verify indexes exist
SELECT indexname FROM pg_indexes
WHERE schemaname = 'public'
ORDER BY indexname;
-- Should include idx_* for all tables

-- 6. Verify composite primary keys (after migration 013)
SELECT tc.table_name, kcu.column_name, kcu.ordinal_position
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name
WHERE tc.constraint_type = 'PRIMARY KEY'
  AND tc.table_schema = 'public'
  AND tc.table_name IN ('players', 'teams', 'seasons', 'tournaments',
    'personnel', 'games', 'game_events', 'game_players',
    'game_tactical_data', 'player_assessments', 'player_adjustments',
    'warmup_plans', 'team_players')
ORDER BY tc.table_name, kcu.ordinal_position;
-- Expected: Each table should have (user_id, id) or (user_id, game_id) as composite PK

-- 7. Verify composite foreign keys exist
SELECT conname, conrelid::regclass AS table_name,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE contype = 'f' AND connamespace = 'public'::regnamespace
  AND conname IN ('game_events_game_fkey', 'game_players_game_fkey',
    'game_tactical_data_game_fkey', 'player_assessments_game_fkey',
    'games_season_fkey', 'games_tournament_fkey', 'games_team_fkey',
    'player_adjustments_season_fkey', 'player_adjustments_tournament_fkey',
    'team_players_team_fkey')
ORDER BY conname;
-- Expected: All FKs reference (user_id, ...) composite columns

-- 8. Security test: Verify same ID allowed for different users
-- (Run this AFTER creating test data for two users)
-- INSERT INTO players (user_id, id, name) VALUES
--   ('user-a-uuid', 'test-id', 'Player A'),
--   ('user-b-uuid', 'test-id', 'Player B');
-- Should succeed (composite PK allows same id for different users)
-- SELECT user_id, id, name FROM players WHERE id = 'test-id';
-- Should return both rows
```

#### Verify Migration 013-014 (Composite Keys)

**Full verification script**: `supabase/migrations/__tests__/013_014_composite_keys.verification.sql`

Run the complete verification script in Supabase Dashboard > SQL Editor. It includes:
- Test 1: Composite key enforcement (same ID for different users)
- Test 2: Foreign key cascade behavior (game deletion)
- Test 3: Version SELECT security (user isolation in RPC)
- Test 4: Nullable foreign key references
- Test 5: Primary key structure verification

Quick security checks (if not running full script):

```sql
-- A. Verify save_game_with_relations uses user-scoped version check
-- This query shows the function definition - look for:
-- "WHERE user_id = v_user_id AND id = v_game_id" in the version SELECT
SELECT pg_get_functiondef(oid)
FROM pg_proc
WHERE proname = 'save_game_with_relations';

-- B. Test cascade delete behavior (games → child tables)
-- 1. Create test game as user A
INSERT INTO games (user_id, id, team_name, opponent_name)
VALUES ('test-user-a', 'cascade-test-game', 'Test Team', 'Opponent');

-- 2. Add child records
INSERT INTO game_events (user_id, id, game_id, event_type, time_seconds, order_index)
VALUES ('test-user-a', 'test-event', 'cascade-test-game', 'goal', 300, 0);

-- 3. Delete the game
DELETE FROM games WHERE user_id = 'test-user-a' AND id = 'cascade-test-game';

-- 4. Verify child records are gone (CASCADE worked)
SELECT COUNT(*) FROM game_events WHERE game_id = 'cascade-test-game';
-- Expected: 0

-- C. Test user isolation (CRITICAL security verification)
-- Create same entity ID for two users
INSERT INTO players (user_id, id, name)
VALUES ('user-a-uuid', 'isolation-test', 'User A Player');

INSERT INTO players (user_id, id, name)
VALUES ('user-b-uuid', 'isolation-test', 'User B Player');
-- Should succeed (no constraint violation)

-- Verify isolation
SELECT user_id, name FROM players WHERE id = 'isolation-test';
-- Expected: Two rows, each with correct user's data

-- Cleanup test data
DELETE FROM players WHERE id = 'isolation-test';
```

#### Test Edge Functions

```bash
# Test delete-account (requires valid JWT)
curl -X POST 'https://YOUR_PROJECT.supabase.co/functions/v1/delete-account' \
  -H 'Authorization: Bearer YOUR_JWT_TOKEN' \
  -H 'Content-Type: application/json'

# Test verify-subscription (mock mode)
curl -X POST 'https://YOUR_PROJECT.supabase.co/functions/v1/verify-subscription' \
  -H 'Authorization: Bearer YOUR_JWT_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"purchaseToken": "test-valid-token", "productId": "matchops_premium_monthly"}'
```

### Rollback Procedures

#### Rolling Back a Single Migration

If a specific migration fails and you need to undo it:

```sql
-- Example: Rollback 010_subscriptions.sql
DROP TABLE IF EXISTS subscriptions;
DROP TYPE IF EXISTS subscription_status;
DROP FUNCTION IF EXISTS get_subscription_status();
DROP FUNCTION IF EXISTS upsert_subscription(uuid, subscription_status, text, text, text, timestamptz, timestamptz, timestamptz);
```

Each migration file should have a corresponding rollback. Common patterns:

| Migration | Rollback Command |
|-----------|------------------|
| CREATE TABLE x | DROP TABLE IF EXISTS x |
| CREATE INDEX x | DROP INDEX IF EXISTS x |
| CREATE FUNCTION x | DROP FUNCTION IF EXISTS x |
| ALTER TABLE ADD COLUMN | ALTER TABLE DROP COLUMN |
| CREATE TYPE x | DROP TYPE IF EXISTS x |

#### Full Database Reset (Development Only)

**WARNING: This deletes ALL data. Never run in production with real users.**

```sql
-- Drop all tables and recreate schema
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
GRANT ALL ON SCHEMA public TO postgres;
GRANT ALL ON SCHEMA public TO public;

-- Then re-run all migrations in order
```

#### Edge Function Rollback

```bash
# List function versions
supabase functions list --project-ref YOUR_PROJECT_REF

# Redeploy previous version (if you have the code)
git checkout PREVIOUS_COMMIT -- supabase/functions/verify-subscription/
supabase functions deploy verify-subscription --project-ref YOUR_PROJECT_REF
```

### Troubleshooting

#### Migration Fails with "relation already exists"

The table/index already exists. This is safe to ignore if the structure is correct, or drop and retry:

```sql
DROP TABLE IF EXISTS table_name CASCADE;
-- Then re-run migration
```

#### RLS Policy Errors

If queries return empty results unexpectedly:

```sql
-- Check if RLS is blocking (run as service role in Dashboard)
SET ROLE postgres;
SELECT * FROM table_name LIMIT 5;
-- If data exists, RLS policy is the issue

-- Verify policy
SELECT * FROM pg_policies WHERE tablename = 'table_name';
```

#### Edge Function Returns 500

Check function logs:

```bash
supabase functions logs delete-account --project-ref YOUR_PROJECT_REF
supabase functions logs verify-subscription --project-ref YOUR_PROJECT_REF
```

Common issues:
- Missing secrets (GOOGLE_SERVICE_ACCOUNT_JSON)
- Invalid JWT token
- CORS origin not in allowlist

#### "permission denied for table" Error

RLS is enabled but no policy matches:

```sql
-- Check existing policies
SELECT * FROM pg_policies WHERE tablename = 'your_table';

-- Ensure user_id column matches auth.uid()
SELECT auth.uid();  -- Returns current user's ID
```

---

## Quick Deploy (Development)

### Option 1: Supabase CLI (Recommended)

```bash
# Install Supabase CLI if needed
npm install -g supabase

# Link to your project
supabase link --project-ref YOUR_PROJECT_REF

# Push migrations
supabase db push
```

### Option 2: Manual via SQL Editor

1. Open Supabase Dashboard > SQL Editor
2. Copy/paste each file in order (000 → 014)
3. Run each script and verify no errors

---

## Documentation

- [Schema Documentation](../../docs/02-technical/database/supabase-schema.md)
- [Implementation Guide](../../docs/03-active-plans/supabase-implementation-guide.md)
- [Billing Implementation](../../docs/03-active-plans/billing-implementation-plan.md)

## Service-only functions (review 6.6)

Supabase's default privileges grant `EXECUTE` on every new function in `public` to
`anon` and `authenticated` directly. `REVOKE ... FROM PUBLIC` does not remove those
grants. A function that only Edge Functions may call (with the service role) must
revoke from all three roles and grant to `service_role` explicitly:

```sql
REVOKE EXECUTE ON FUNCTION public.my_fn(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_fn(text) TO service_role;
```

`service_role` is not a superuser: it bypasses RLS, not `EXECUTE` checks. See migration 057.
