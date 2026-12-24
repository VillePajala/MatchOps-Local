-- ============================================================================
-- 089: Pelikirja own concepts (Omat) - own_concepts
-- ============================================================================
-- A coach's own playing concepts (Issue #1270, owner 2026-12-23/24): copies of
-- a MatchOps or club concept ("Kopioi omaksi konseptiksi") and, later, concepts
-- made from scratch in the steps editor. They are listed in the Pelikirja
-- library's "Omat" collection and can be picked as match themes
-- (game_themes, 066: playbook_id 'own'). App model and rules:
-- src/playbook/ownConcepts.ts. 088 is taken by merge_settings_runs.
--
-- Design (the 071 / 086 pattern):
--   * One row per concept. The picture and the texts (players, steps, the
--     question, tags) are one JSONB `body`: nothing queries them server-side,
--     and one row keeps a save and its sync atomic. The app validates the whole
--     concept (validateConcept) on save and on read; the DB checks shape only.
--   * title / format / sport / phase are columns (the library lists and filters
--     on them); the format is fixed after creation (the app copies to change it).
--   * Composite PK (user_id, id); ids are client-generated.
--   * source: where a copy came from ('copy:<playbookId>/<conceptId>'), NULL for
--     a concept made from scratch. Informational only, not a FK: the copy stays
--     the coach's own when the original or the club access goes away (owner
--     2026-12-24).
--   * Size guard: body at most 64 KB (a concept is a few KB).
--   * Not in the drills table on purpose: an older app would list them as drills.
--   * Sync: the non-game rule of 059 (newer edit wins, a deleted record stays
--     deleted): edited_at, the two 059 triggers, sync_write_check allow-list.
--
-- Access: RLS, own rows only; anon has no privileges. Never shared with other
-- coaches or clubs in this feature.
--
-- Lifetime:
--   * Account deletion: auth.users ON DELETE CASCADE.
--   * clear_all_user_data ("delete all cloud data", account kept): deletes the
--     table (redefined below, the current body verbatim plus one DELETE line).
--
-- REVIEW BEFORE PROD: this migration REPLACES two functions:
--   * sync_write_check (last defined in 086): 086's body verbatim with
--     'own_concepts' added to the allow-list;
--   * clear_all_user_data (last defined in 086): 086's body verbatim plus one
--     DELETE line. Like 086, the DO block picks the club-layer (077) variant or
--     the 071 variant by whether training_sessions.club_team_id exists, so this
--     file applies unchanged to both environments.
-- Requires 086 (and 059, 071) to be applied first. Diff the target's
-- pg_get_functiondef(...) of both against 086 first and apply only when the
-- differences are comments / whitespace (CLAUDE.md rule). Staging
-- (uncyxrffqrloypgjalzz) was verified identical to 086 on 2026-12-24.
--
-- Additive and re-runnable (IF NOT EXISTS / DROP ... IF EXISTS / OR REPLACE).
-- ============================================================================

CREATE TABLE IF NOT EXISTS own_concepts (
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id          text NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
  -- The concept title limit (it must fit the players' view on a 360 px phone).
  title       text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 36),
  format      text NOT NULL CHECK (format IN ('5v5', '8v8', '11v11')),
  -- NULL = football on grass; 'futsal' = drawn on the futsal court.
  sport       text CHECK (sport IS NULL OR sport = 'futsal'),
  phase       text NOT NULL CHECK (length(btrim(phase)) BETWEEN 1 AND 100),
  -- players, steps, question, tags (the rest of the app's Concept).
  body        jsonb NOT NULL CHECK (jsonb_typeof(body) = 'object' AND pg_column_size(body) <= 65536),
  -- 'copy:<playbookId>/<conceptId>' for a copy; NULL when made from scratch.
  source      text CHECK (source IS NULL OR source ~ '^copy:[^[:space:]/]{1,128}/[^[:space:]]{1,128}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  edited_at   timestamptz,
  PRIMARY KEY (user_id, id)
);

COMMENT ON TABLE own_concepts IS
  'Pelikirja: the coach''s own concepts (Omat). One row per concept; players / steps / question as JSONB body. Never shared. Removed with the account.';

-- ── RLS: users touch only their own rows ───────────────────────────────────
ALTER TABLE own_concepts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON own_concepts FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON own_concepts TO authenticated;

DROP POLICY IF EXISTS "Users can only access their own concepts" ON own_concepts;
CREATE POLICY "Users can only access their own concepts"
  ON own_concepts FOR ALL
  TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- ── Sync (059): edit-time stamp and deletion records ───────────────────────
DROP TRIGGER IF EXISTS sync_stamp_edited_at ON own_concepts;
CREATE TRIGGER sync_stamp_edited_at BEFORE INSERT OR UPDATE ON own_concepts
  FOR EACH ROW EXECUTE FUNCTION sync_stamp_edited_at();
DROP TRIGGER IF EXISTS sync_record_tombstone ON own_concepts;
CREATE TRIGGER sync_record_tombstone AFTER DELETE ON own_concepts
  FOR EACH ROW EXECUTE FUNCTION sync_record_tombstone();

-- ── sync_write_check: 086 verbatim + 'own_concepts' ────────────────────────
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
  IF p_table NOT IN ('players','teams','seasons','tournaments','personnel','user_settings','player_adjustments','warmup_plans','drills','training_sessions','active_time_records','own_concepts') THEN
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

-- ── clear_all_user_data: the current body (086) + own_concepts ─────────────
-- With the club layer (077): 086's 077 variant verbatim + one line. Without it:
-- 086's 071 variant verbatim + one line. Chosen by whether 077's training_sessions.club_team_id exists.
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

  -- Pelikirja own concepts (089; no FKs)
  DELETE FROM own_concepts WHERE user_id = v_user_id;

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

  -- Pelikirja own concepts (089; no FKs)
  DELETE FROM own_concepts WHERE user_id = v_user_id;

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
