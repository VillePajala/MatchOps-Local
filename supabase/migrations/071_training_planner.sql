-- ============================================================================
-- 071: Training planner (Harjoitukset) - drills and training_sessions
-- ============================================================================
-- The coach's own drill library and dated training sessions. Plan:
-- docs/03-active-plans/training-planner-plan.md (section 4). Numbering: 064-067
-- are merged (Pelikirja), 068 is merged, 069 is the unmerged Taso read trial,
-- 070 is taken by the club layer PR.
--
-- Design:
--   * One row per record. A session's blocks (osiot, stations) and attendance,
--     and a drill's diagram, equipment and coaching points, are JSONB inside
--     the row: nothing queries them server-side, and one row keeps a save and
--     its sync atomic. The app normalizes them on read (src/training/types.ts).
--   * Composite PK (user_id, id) like every other user-content table (013):
--     ids are client-generated, so cross-user collisions are impossible by
--     construction.
--   * No FKs to teams / seasons / players / personnel / games: a record may
--     reach the cloud before what it points at (the queue pushes entities
--     independently), and deleting a team keeps its sessions (shown as
--     "no team"). Cascades of player / personnel deletion are done by the app.
--   * Sync: the non-game rule of 059 - the newer edit wins and a record deleted
--     on another device stays deleted. Both tables get edited_at, the two 059
--     triggers, and are added to sync_write_check's allow-list (below).
--   * Attendance is children's personal data: four statuses only (present /
--     absent / late / excused), no free text per child (plan Q6). The CHECK
--     keeps it an array; the app enforces the entry shape.
--
-- Access (MVP): RLS, own rows only, for every command; anon has no privileges.
-- Team sharing (club_team_id, team_access) is a later, additive migration
-- (plan section 4.3, Phase 6).
--
-- Lifetime:
--   * Account deletion: auth.users ON DELETE CASCADE.
--   * clear_all_user_data ("delete all cloud data", account kept): deletes
--     both tables - redefined below as VERBATIM migration 066 plus the two
--     DELETE lines (the same pattern 066 used for game_themes). Attendance is
--     children's personal data: a coach's "delete all cloud data" must remove
--     it from the day the tables exist.
--
-- REVIEW BEFORE PROD: this migration REPLACES two functions:
--   * sync_write_check (defined only in 059): 059's body verbatim with the two
--     table names added to the allow-list;
--   * clear_all_user_data (last defined in 066): 066's body verbatim plus two
--     DELETE lines.
-- Diff prod's pg_get_functiondef(...) of both against 059 / 066 first and apply
-- only when the differences are comments / whitespace (CLAUDE.md rule).
-- Staging was verified identical to 059 / 066 on 2026-12-04.
--
-- Additive and re-runnable (IF NOT EXISTS / DROP ... IF EXISTS / OR REPLACE).
-- ============================================================================

-- ── Drills ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS drills (
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id               text NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
  name             text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  category         text NOT NULL DEFAULT 'other' CHECK (category IN (
                     'warmup', 'technical', 'tactical', 'physical', 'small_sided_game',
                     'rondo', 'set_piece', 'goalkeeping', 'cooldown', 'other')),
  duration_minutes int  NOT NULL DEFAULT 0 CHECK (duration_minutes BETWEEN 0 AND 600),
  description      text CHECK (description IS NULL OR length(description) <= 4000),
  coaching_points  jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(coaching_points) = 'array'),
  equipment        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(equipment) = 'array'),
  diagram          jsonb CHECK (diagram IS NULL OR jsonb_typeof(diagram) = 'object'),
  game_type        text NOT NULL DEFAULT 'soccer' CHECK (game_type IN ('soccer', 'futsal')),
  is_favorite      boolean NOT NULL DEFAULT false,
  -- 'starter' drills ship with the app and are never stored per user.
  source           text NOT NULL DEFAULT 'own' CHECK (source = 'own' OR source ~ '^club:[^[:space:]]{1,128}$'),
  age_groups       text[],
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  edited_at        timestamptz,
  PRIMARY KEY (user_id, id)
);

COMMENT ON TABLE drills IS
  'Training planner: the coach''s own drills (harjoitteet). One row per drill; diagram / equipment / coaching points as JSONB. Removed with the account.';

-- ── Training sessions ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS training_sessions (
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id               text NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
  team_id          text NOT NULL CHECK (length(team_id) BETWEEN 1 AND 200),
  season_id        text CHECK (season_id IS NULL OR length(season_id) BETWEEN 1 AND 200),
  session_date     date NOT NULL,
  start_time       text CHECK (start_time IS NULL OR start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- Only when the coach overrides the blocks' total.
  duration_minutes int  CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 0 AND 600),
  location         text CHECK (location IS NULL OR length(location) <= 500),
  theme            text CHECK (theme IS NULL OR length(theme) <= 500),
  coach_ids        text[] NOT NULL DEFAULT '{}',
  status           text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done', 'cancelled')),
  blocks           jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(blocks) = 'array'),
  attendance       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(attendance) = 'array'),
  next_note        text CHECK (next_note IS NULL OR length(next_note) <= 4000),
  -- Reserved for Phase 5 (a session that prepares a game).
  linked_game_id   text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  edited_at        timestamptz,
  PRIMARY KEY (user_id, id)
);

COMMENT ON TABLE training_sessions IS
  'Training planner: dated sessions (harjoitukset) of a team. Blocks and attendance (present/absent/late/excused only) as JSONB. Removed with the account.';

-- The week view and the date-range read.
CREATE INDEX IF NOT EXISTS idx_training_sessions_user_date
  ON training_sessions (user_id, session_date);

-- ── RLS: users touch only their own rows ───────────────────────────────────
ALTER TABLE drills ENABLE ROW LEVEL SECURITY;
ALTER TABLE training_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON drills, training_sessions FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON drills, training_sessions TO authenticated;

DROP POLICY IF EXISTS "Users can only access their own drills" ON drills;
CREATE POLICY "Users can only access their own drills"
  ON drills FOR ALL
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can only access their own training sessions" ON training_sessions;
CREATE POLICY "Users can only access their own training sessions"
  ON training_sessions FOR ALL
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- ── Sync (059): edit-time stamp and deletion records ───────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['drills', 'training_sessions'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS sync_stamp_edited_at ON %I', t);
    EXECUTE format('CREATE TRIGGER sync_stamp_edited_at BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION sync_stamp_edited_at()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS sync_record_tombstone ON %I', t);
    EXECUTE format('CREATE TRIGGER sync_record_tombstone AFTER DELETE ON %I FOR EACH ROW EXECUTE FUNCTION sync_record_tombstone()', t);
  END LOOP;
END $$;

-- ── sync_write_check: 059 verbatim + 'drills', 'training_sessions' ─────────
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
  IF p_table NOT IN ('players','teams','seasons','tournaments','personnel','user_settings','player_adjustments','warmup_plans','drills','training_sessions') THEN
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

-- ── clear_all_user_data: 066 verbatim + drills, training_sessions ───────────
CREATE OR REPLACE FUNCTION clear_all_user_data()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp  -- REQUIRED: Prevents search_path injection
AS $$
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
$$;

-- Restrict execute to authenticated users only
REVOKE ALL ON FUNCTION clear_all_user_data FROM PUBLIC;
GRANT EXECUTE ON FUNCTION clear_all_user_data TO authenticated;
