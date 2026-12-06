-- 080: Training planner - the heading of a drill's goals list (iteration 1, PR 3)
--
-- Owner observation 2026-12-06 (training-planner-plan.md, section 13, #9): a
-- harjoite has a goals list (the existing coaching_points) under a heading the
-- coach picks: "Tavoitteet" (the default), "Tekninen sisältö" or "Taktinen
-- sisältö". drills.points_heading stores the choice; NULL = the default
-- (Tavoitteet), so every existing row keeps its meaning.
--
-- The diagram itself needs no change: drills.diagram is a JSONB object (071,
-- CHECK jsonb_typeof = 'object' only) and the app reads version 1 and 2
-- diagrams (src/training/types.ts, normalizeDrillDiagram). A session's copy of
-- the heading lives inside training_sessions.blocks (JSONB): no column.
--
-- ADDITIVE ONLY: one nullable column. No data rewrite, no function or policy
-- change (RLS, the 059 sync triggers, sync_write_check, clear_all_user_data and
-- the club functions work per row / via to_jsonb and are unaffected). Depends
-- on 071. Apply BEFORE a client that writes this column reaches an environment:
-- PostgREST rejects unknown columns.

ALTER TABLE drills
  ADD COLUMN IF NOT EXISTS points_heading text
    CHECK (points_heading IS NULL OR points_heading IN ('technical', 'tactical'));

COMMENT ON COLUMN drills.points_heading IS
  'Heading of the coaching_points list: technical (Tekninen sisältö) or tactical (Taktinen sisältö); NULL = goals (Tavoitteet), the default.';
