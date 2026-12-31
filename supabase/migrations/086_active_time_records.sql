-- ============================================================================
-- 086: Aktiivinen aika (active time) measurements - active_time_records
-- ============================================================================
-- The coach's own clock (Treenit, owner 2026-12-18): how much of a practice the
-- harjoitteet were running. It never measures players. One row per
-- measurement: start, end, the pause intervals, optionally the practice it is
-- attached to, and the age group it was measured for. Plan runs also keep when
-- each block started (the run summary's per-drill rows). App model and rules:
-- src/training/activeTime.ts.
--
-- Design (the 071 pattern):
--   * One row per record; pauses / blocks are JSONB (nothing queries them
--     server-side; the app normalizes them on read).
--   * Composite PK (user_id, id); ids are client-generated.
--   * session_id is NOT a foreign key: deleting a practice must not delete its
--     measurement (the app detaches it). A record may also reach the cloud
--     before its practice (the queue pushes entities independently).
--   * Sync: the non-game rule of 059 (newer edit wins, a deleted record stays
--     deleted): edited_at, the two 059 triggers, sync_write_check allow-list.
--
-- Access: RLS, own rows only; anon has no privileges.
--
-- Lifetime:
--   * Account deletion: auth.users ON DELETE CASCADE.
--   * clear_all_user_data ("delete all cloud data", account kept): deletes the
--     table (redefined below, the current body verbatim plus one DELETE line).
--
-- REVIEW BEFORE PROD: this migration REPLACES two functions:
--   * sync_write_check (last defined in 071): 071's body verbatim with
--     'active_time_records' added to the allow-list;
--   * clear_all_user_data: the CURRENT body plus one DELETE line. The current
--     body depends on the environment: with the club layer (077, staging) it
--     is 077's; without it (production as of 2026-12-18) it is 071's. The DO
--     block below picks the variant by whether training_sessions.club_team_id
--     exists, so this file applies unchanged to both.
-- Diff the target's pg_get_functiondef(...) of both against 071 / 077 first and
-- apply only when the differences are comments / whitespace (CLAUDE.md rule).
-- Staging (uncyxrffqrloypgjalzz) was verified identical to 071 / 077 on
-- 2026-12-18.
--
-- Additive and re-runnable (IF NOT EXISTS / DROP ... IF EXISTS / OR REPLACE).
-- ============================================================================

CREATE TABLE IF NOT EXISTS active_time_records (
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id               text NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
  source           text NOT NULL DEFAULT 'clock' CHECK (source IN ('clock', 'run')),
  started_at       timestamptz NOT NULL,
  ended_at         timestamptz NOT NULL,
  pauses           jsonb NOT NULL DEFAULT '[]'::jsonb
                     CHECK (jsonb_typeof(pauses) = 'array' AND jsonb_array_length(pauses) <= 500),
  blocks           jsonb NOT NULL DEFAULT '[]'::jsonb
                     CHECK (jsonb_typeof(blocks) = 'array' AND jsonb_array_length(blocks) <= 120),
  planned_minutes  int  CHECK (planned_minutes IS NULL OR planned_minutes BETWEEN 1 AND 600),
  -- The attached practice. Not a FK on purpose (see the header).
  session_id       text CHECK (session_id IS NULL OR length(session_id) BETWEEN 1 AND 200),
  team_id          text CHECK (team_id IS NULL OR length(team_id) BETWEEN 1 AND 200),
  age_group        text CHECK (age_group IS NULL OR length(age_group) <= 50),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  edited_at        timestamptz,
  PRIMARY KEY (user_id, id),
  CONSTRAINT active_time_records_end_after_start CHECK (ended_at >= started_at)
);

COMMENT ON TABLE active_time_records IS
  'Treenit: Aktiivinen aika measurements (the coach''s clock, not player tracking). Pauses / block marks as JSONB; session_id optional, not a FK. Removed with the account.';

CREATE INDEX IF NOT EXISTS idx_active_time_records_user_started
  ON active_time_records (user_id, started_at);

-- ── RLS: users touch only their own rows ───────────────────────────────────
ALTER TABLE active_time_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON active_time_records FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON active_time_records TO authenticated;

DROP POLICY IF EXISTS "Users can only access their own active time records" ON active_time_records;
CREATE POLICY "Users can only access their own active time records"
  ON active_time_records FOR ALL
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- ── Sync (059): edit-time stamp and deletion records ───────────────────────
DROP TRIGGER IF EXISTS sync_stamp_edited_at ON active_time_records;
CREATE TRIGGER sync_stamp_edited_at BEFORE INSERT OR UPDATE ON active_time_records
  FOR EACH ROW EXECUTE FUNCTION sync_stamp_edited_at();
DROP TRIGGER IF EXISTS sync_record_tombstone ON active_time_records;
CREATE TRIGGER sync_record_tombstone AFTER DELETE ON active_time_records
  FOR EACH ROW EXECUTE FUNCTION sync_record_tombstone();

-- ── sync_write_check: 071 verbatim + 'active_time_records' ─────────────────
CREATE OR REPLACE FUNCTION sync_write_check(p_table text, p_row_id text, p_edit_age_ms bigint)
RETURNS TABLE (verdict text, edit_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_edit_at timestamptz := now() - make_interval(secs => GREATEST(COALESCE(p_edit_age_ms, 0), 0) / 1000.0);
  v_tolerance interval := interval '30 seconds';
  v_row_edited timestamptz;
  v_found boolean;
  v_deleted_at timestamptz;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF p_table NOT IN ('players','teams','seasons','tournaments','personnel','user_settings','player_adjustments','warmup_plans','drills','training_sessions','active_time_records') THEN
    RAISE EXCEPTION 'Unsupported table';
  END IF;

  -- Prune deletion records no stale device could still need (PK-prefix delete).
  DELETE FROM sync_tombstones t WHERE t.user_id = v_user_id AND t.deleted_at < now() - interval '180 days';

  -- The warmup plan's row id is derived from the user (the app's id is 'default').
  IF p_table = 'warmup_plans' THEN
    p_row_id := 'warmup_plan_' || v_user_id;
  END IF;

  -- One row per user: settings (no id) and the warmup plan.
  IF p_table IN ('user_settings', 'warmup_plans') THEN
    EXECUTE format('SELECT edited_at, true FROM %I WHERE user_id = $1 LIMIT 1', p_table)
      INTO v_row_edited, v_found USING v_user_id;
  ELSE
    EXECUTE format('SELECT edited_at, true FROM %I WHERE user_id = $1 AND id = $2', p_table)
      INTO v_row_edited, v_found USING v_user_id, p_row_id;
  END IF;

  IF v_found THEN
    IF v_row_edited IS NOT NULL AND v_edit_at < v_row_edited - v_tolerance THEN
      RETURN QUERY SELECT 'stale'::text, v_edit_at;
    ELSE
      RETURN QUERY SELECT 'apply'::text, v_edit_at;
    END IF;
    RETURN;
  END IF;

  SELECT t.deleted_at INTO v_deleted_at
  FROM sync_tombstones t
  WHERE t.user_id = v_user_id AND t.table_name = p_table AND t.row_id = p_row_id;

  IF v_deleted_at IS NOT NULL AND v_deleted_at > v_edit_at + v_tolerance THEN
    RETURN QUERY SELECT 'deleted'::text, v_edit_at;
    RETURN;
  END IF;

  -- (Re)creating: the edit is newer than any deletion. The deletion record is
  -- removed by the insert itself (sync_stamp_edited_at), not here.
  RETURN QUERY SELECT 'apply'::text, v_edit_at;
END;
$$;

REVOKE ALL ON FUNCTION sync_write_check(text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION sync_write_check(text, text, bigint) TO authenticated;

-- ── clear_all_user_data: the current body + active_time_records ────────────
-- With the club layer (077): 077 verbatim + one line. Without it: 071 verbatim
-- + one line. Chosen by whether 077's training_sessions.club_team_id exists.
DO $do$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'training_sessions' AND column_name = 'club_team_id'
  ) THEN
    EXECUTE $sql077$
CREATE OR REPLACE FUNCTION clear_all_user_data()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp  -- REQUIRED: Prevents search_path injection
AS $fn$
DECLARE
  v_user_id uuid;
BEGIN
  -- CRITICAL: Get authenticated user ID from Supabase Auth
  -- This ensures user can only delete their own data
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Delete in FK-compliant order: child tables first, then parent tables
  -- This respects foreign key constraints even without CASCADE
  --
  -- FK Constraints (from supabase-schema.md):
  -- - game_events, game_players, game_tactical_data, player_assessments:
  --     game_id REFERENCES games(id) ON DELETE CASCADE
  -- - games:
  --     season_id REFERENCES seasons(id) ON DELETE SET NULL
  --     tournament_id REFERENCES tournaments(id) ON DELETE SET NULL
  --     team_id REFERENCES teams(id) ON DELETE SET NULL
  -- - player_adjustments:
  --     season_id REFERENCES seasons(id) ON DELETE SET NULL
  --     tournament_id REFERENCES tournaments(id) ON DELETE SET NULL
  -- - team_players:
  --     team_id REFERENCES teams(id) ON DELETE CASCADE
  --
  -- Club layer (077): rows owned by a club team (club_team_id set) belong to
  -- the team, not the coach; "delete all cloud data" deletes personal rows only.

  -- Game child tables first (would CASCADE from games, but explicit is clearer)
  DELETE FROM game_events WHERE user_id = v_user_id AND club_team_id IS NULL;
  DELETE FROM game_players WHERE user_id = v_user_id AND club_team_id IS NULL;
  DELETE FROM game_tactical_data WHERE user_id = v_user_id AND club_team_id IS NULL;
  DELETE FROM player_assessments WHERE user_id = v_user_id AND club_team_id IS NULL;

  -- Playtime planner stores (036; delete order matters since 038's link->plan FK)
  DELETE FROM playtime_game_subs WHERE user_id = v_user_id AND club_team_id IS NULL;
  DELETE FROM playtime_plan_links WHERE user_id = v_user_id AND club_team_id IS NULL;
  DELETE FROM playtime_plans WHERE user_id = v_user_id AND club_team_id IS NULL;

  -- Pelitapa game themes (066; no FKs)
  DELETE FROM game_themes WHERE user_id = v_user_id;

  -- Training planner (071; no FKs, one row per record)
  DELETE FROM training_sessions WHERE user_id = v_user_id AND club_team_id IS NULL;
  DELETE FROM drills WHERE user_id = v_user_id;

  -- Aktiivinen aika measurements (086; no FKs, session_id is not a FK)
  DELETE FROM active_time_records WHERE user_id = v_user_id;

  -- Games next (SET NULL on seasons/tournaments/teams)
  DELETE FROM games WHERE user_id = v_user_id AND club_team_id IS NULL;

  -- Player adjustments (SET NULL on seasons/tournaments)
  DELETE FROM player_adjustments WHERE user_id = v_user_id AND club_team_id IS NULL;

  -- Team players (would CASCADE from teams)
  DELETE FROM team_players WHERE user_id = v_user_id AND club_team_id IS NULL;

  -- Independent entities last
  DELETE FROM teams WHERE user_id = v_user_id AND club_team_id IS NULL;
  -- A season or tournament still used by a kept team-owned game or stat
  -- adjustment stays (deleting it would SET NULL the kept row's link).
  DELETE FROM tournaments t WHERE t.user_id = v_user_id
    AND NOT EXISTS (SELECT 1 FROM games g WHERE g.user_id = v_user_id AND g.tournament_id = t.id AND g.club_team_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM player_adjustments a WHERE a.user_id = v_user_id AND a.tournament_id = t.id AND a.club_team_id IS NOT NULL);
  DELETE FROM seasons s WHERE s.user_id = v_user_id
    AND NOT EXISTS (SELECT 1 FROM games g WHERE g.user_id = v_user_id AND g.season_id = s.id AND g.club_team_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM player_adjustments a WHERE a.user_id = v_user_id AND a.season_id = s.id AND a.club_team_id IS NOT NULL);
  DELETE FROM personnel WHERE user_id = v_user_id;
  DELETE FROM players WHERE user_id = v_user_id AND club_team_id IS NULL;
  DELETE FROM warmup_plans WHERE user_id = v_user_id;
  DELETE FROM user_settings WHERE user_id = v_user_id;

  -- NOTE: The following tables are intentionally NOT deleted here:
  --
  -- 1. user_consents: GDPR compliance requires retaining consent records.
  --    "Clear Cloud Data" = user keeps account, consents remain linked.
  --    Account deletion = ON DELETE SET NULL anonymizes (user_id → NULL).
  --    See migration 008_user_consents.sql for design rationale.
  --
  -- 2. user_subscriptions (if/when added): Subscription status must survive
  --    data clearing. A user who clears their game data should retain their
  --    paid subscription entitlements.
  --
  -- 3. account_features (064) and playbook_access (065): granted to the
  --    account by the owner/club, not the coach's data.
  --
  -- 4. team_access (070) and rows owned by a club team (077): given by / owned
  --    by the club.

END;
$fn$
$sql077$;
  ELSE
    EXECUTE $sql071$
CREATE OR REPLACE FUNCTION clear_all_user_data()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp  -- REQUIRED: Prevents search_path injection
AS $fn$
DECLARE
  v_user_id uuid;
BEGIN
  -- CRITICAL: Get authenticated user ID from Supabase Auth
  -- This ensures user can only delete their own data
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Delete in FK-compliant order: child tables first, then parent tables
  -- This respects foreign key constraints even without CASCADE
  --
  -- FK Constraints (from supabase-schema.md):
  -- - game_events, game_players, game_tactical_data, player_assessments:
  --     game_id REFERENCES games(id) ON DELETE CASCADE
  -- - games:
  --     season_id REFERENCES seasons(id) ON DELETE SET NULL
  --     tournament_id REFERENCES tournaments(id) ON DELETE SET NULL
  --     team_id REFERENCES teams(id) ON DELETE SET NULL
  -- - player_adjustments:
  --     season_id REFERENCES seasons(id) ON DELETE SET NULL
  --     tournament_id REFERENCES tournaments(id) ON DELETE SET NULL
  -- - team_players:
  --     team_id REFERENCES teams(id) ON DELETE CASCADE

  -- Game child tables first (would CASCADE from games, but explicit is clearer)
  DELETE FROM game_events WHERE user_id = v_user_id;
  DELETE FROM game_players WHERE user_id = v_user_id;
  DELETE FROM game_tactical_data WHERE user_id = v_user_id;
  DELETE FROM player_assessments WHERE user_id = v_user_id;

  -- Playtime planner stores (036; delete order matters since 038's link->plan FK)
  DELETE FROM playtime_game_subs WHERE user_id = v_user_id;
  DELETE FROM playtime_plan_links WHERE user_id = v_user_id;
  DELETE FROM playtime_plans WHERE user_id = v_user_id;

  -- Pelitapa game themes (066; no FKs)
  DELETE FROM game_themes WHERE user_id = v_user_id;

  -- Training planner (071; no FKs, one row per record)
  DELETE FROM training_sessions WHERE user_id = v_user_id;
  DELETE FROM drills WHERE user_id = v_user_id;

  -- Aktiivinen aika measurements (086; no FKs, session_id is not a FK)
  DELETE FROM active_time_records WHERE user_id = v_user_id;

  -- Games next (SET NULL on seasons/tournaments/teams)
  DELETE FROM games WHERE user_id = v_user_id;

  -- Player adjustments (SET NULL on seasons/tournaments)
  DELETE FROM player_adjustments WHERE user_id = v_user_id;

  -- Team players (would CASCADE from teams)
  DELETE FROM team_players WHERE user_id = v_user_id;

  -- Independent entities last
  DELETE FROM teams WHERE user_id = v_user_id;
  DELETE FROM tournaments WHERE user_id = v_user_id;
  DELETE FROM seasons WHERE user_id = v_user_id;
  DELETE FROM personnel WHERE user_id = v_user_id;
  DELETE FROM players WHERE user_id = v_user_id;
  DELETE FROM warmup_plans WHERE user_id = v_user_id;
  DELETE FROM user_settings WHERE user_id = v_user_id;

  -- NOTE: The following tables are intentionally NOT deleted here:
  --
  -- 1. user_consents: GDPR compliance requires retaining consent records.
  --    "Clear Cloud Data" = user keeps account, consents remain linked.
  --    Account deletion = ON DELETE SET NULL anonymizes (user_id → NULL).
  --    See migration 008_user_consents.sql for design rationale.
  --
  -- 2. user_subscriptions (if/when added): Subscription status must survive
  --    data clearing. A user who clears their game data should retain their
  --    paid subscription entitlements.
  --
  -- 3. account_features (064) and playbook_access (065): granted to the
  --    account by the owner/club, not the coach's data.

END;
$fn$
$sql071$;
  END IF;
END
$do$;

-- Restrict execute to authenticated users only
REVOKE ALL ON FUNCTION clear_all_user_data FROM PUBLIC;
GRANT EXECUTE ON FUNCTION clear_all_user_data TO authenticated;
