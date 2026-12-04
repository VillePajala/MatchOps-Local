-- 073: Training planner - drill player count (min-max) and focus tags
--
-- Owner decision 2026-12-04 (training-planner-plan.md, section 4.1): a drill
-- names how many players it suits (min - max) and its focus tags (painopisteet):
-- ids from a fixed list the app translates (passing, dribbling, ...) plus the
-- coach's own free-text tags, in one array. The library filters on both.
--
-- ADDITIVE ONLY: three nullable / defaulted columns on drills (071). No data
-- rewrite, no function or policy change (RLS, the 059 sync triggers,
-- sync_write_check and clear_all_user_data work per row and are unaffected).
-- Depends on 071. Apply together with 071 (and before a client that writes
-- these columns reaches an environment): PostgREST rejects unknown columns.
-- 072 is the club layer's (072_club_coaches.sql, PR #1149).

ALTER TABLE drills
  ADD COLUMN IF NOT EXISTS player_count_min int
    CHECK (player_count_min IS NULL OR player_count_min BETWEEN 1 AND 99),
  ADD COLUMN IF NOT EXISTS player_count_max int
    CHECK (player_count_max IS NULL OR player_count_max BETWEEN 1 AND 99),
  ADD COLUMN IF NOT EXISTS focus_tags text[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(focus_tags) <= 20);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'drills_player_count_order' AND conrelid = 'public.drills'::regclass
  ) THEN
    ALTER TABLE drills ADD CONSTRAINT drills_player_count_order
      CHECK (player_count_min IS NULL OR player_count_max IS NULL OR player_count_min <= player_count_max);
  END IF;
END $$;

COMMENT ON COLUMN drills.player_count_min IS 'Fewest players the drill suits (1-99); NULL = not set.';
COMMENT ON COLUMN drills.player_count_max IS 'Most players the drill suits (1-99, >= min); NULL = not set.';
COMMENT ON COLUMN drills.focus_tags IS
  'Focus tags: fixed ids the app translates (warmup, passing, dribbling, shooting, defending, attacking, transitions, goalkeeping, small_sided, physical) and the coach''s own free-text tags. At most 20.';
