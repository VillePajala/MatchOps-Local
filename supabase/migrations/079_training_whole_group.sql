-- 079: Training planner - a practice for the whole age group (iteration 1, PR 2)
--
-- Owner observations 2026-12-06 (training-planner-plan.md, section 13, #2 / #3 /
-- #13):
--  #2  A practice is for the whole age group (the whole roster), not one team:
--      training_sessions.team_id becomes OPTIONAL. Existing sessions keep their
--      team (the club layer still moves a team's sessions by team_id, 077/078).
--  #3  A practice has an expected count (how many are coming), used to size the
--      groups: training_sessions.expected_count.
--  #13 Training settings of the coach (name-by-name attendance on / off, the
--      player level names and each player's level): user_settings.training_settings,
--      a JSONB object the app checks on read (src/training/types.ts,
--      normalizeTrainingSettings). Training-local: the core players table is
--      not touched.
--
-- ADDITIVE ONLY: one NOT NULL relaxed, two nullable columns. No data rewrite, no
-- function or policy change (RLS, the 059 sync triggers, sync_write_check,
-- clear_all_user_data and the club functions work per row / via to_jsonb and
-- are unaffected). Depends on 071 (training_sessions) and 062 (user_settings).
-- Apply BEFORE a client that writes these columns reaches an environment:
-- PostgREST rejects unknown columns, and a team-less session needs the NULL.
-- 078 is the club layer's (078_club_move_snapshots.sql).

ALTER TABLE training_sessions ALTER COLUMN team_id DROP NOT NULL;

ALTER TABLE training_sessions
  ADD COLUMN IF NOT EXISTS expected_count int
    CHECK (expected_count IS NULL OR expected_count BETWEEN 0 AND 200);

ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS training_settings jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_settings_training_settings_object' AND conrelid = 'public.user_settings'::regclass
  ) THEN
    ALTER TABLE user_settings ADD CONSTRAINT user_settings_training_settings_object
      CHECK (training_settings IS NULL OR jsonb_typeof(training_settings) = 'object');
  END IF;
END $$;

COMMENT ON COLUMN training_sessions.team_id IS
  'The team the session was made for; NULL = the whole age group (079). The club layer moves a team''s sessions by it.';
COMMENT ON COLUMN training_sessions.expected_count IS
  'How many players are expected (0-200), for group sizing; NULL = not set (079).';
COMMENT ON COLUMN user_settings.training_settings IS
  'Training planner settings: {attendanceEnabled, levels: [{id, name}], playerLevels: {playerId: levelId}}. Checked by the app on read (079).';
