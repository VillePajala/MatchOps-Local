-- 085: Training planner - a drill's technical and tactical content lists
--
-- Owner decision 2026-12-17 (batch r29, O10): "Painopisteet", "Tekninen
-- sisältö" and "Taktinen sisältö" are three DIFFERENT lists, not three
-- headings for one list. coaching_points (071) stays the Painopisteet list;
-- two optional lists join it:
-- - drills.technical_points: "Tekninen sisältö", a JSON array of short texts;
-- - drills.tactical_points: "Taktinen sisältö", the same shape.
-- NULL (or an empty array) = no such list; the app hides an empty list.
--
-- drills.points_heading (080) is no longer read or written by the app: the
-- Painopisteet list always has that heading. The column is kept (a later
-- CONTRACT migration may drop it); its few non-default values are ignored.
-- A session's copy of the lists lives inside training_sessions.blocks (JSONB):
-- no column there.
--
-- ADDITIVE ONLY: two nullable columns with CHECKs. No data rewrite, no function
-- or policy change (RLS, the 059 sync triggers, sync_write_check,
-- clear_all_user_data and the club functions work per row / via to_jsonb and are
-- unaffected). Depends on 071. Apply BEFORE a client that writes these columns
-- reaches an environment: PostgREST rejects unknown columns.

ALTER TABLE drills
  ADD COLUMN IF NOT EXISTS technical_points jsonb
    CHECK (technical_points IS NULL OR jsonb_typeof(technical_points) = 'array'),
  ADD COLUMN IF NOT EXISTS tactical_points jsonb
    CHECK (tactical_points IS NULL OR jsonb_typeof(tactical_points) = 'array');

COMMENT ON COLUMN drills.technical_points IS
  'The drill''s "Tekninen sisältö" list: a JSON array of short texts; NULL = none.';
COMMENT ON COLUMN drills.tactical_points IS
  'The drill''s "Taktinen sisältö" list: a JSON array of short texts; NULL = none.';
COMMENT ON COLUMN drills.points_heading IS
  'No longer read or written (085): coaching_points is always the Painopisteet list. Kept until a CONTRACT migration.';
