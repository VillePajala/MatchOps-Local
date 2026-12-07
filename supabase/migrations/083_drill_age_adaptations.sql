-- 083: Training planner - a drill's age range and its "Helpota" / "Vaikeuta" notes
--
-- Owner decision 2026-12-07 (training-planner-plan.md, section 13.12, #31): one
-- drill carries its age adaptations instead of a separate drill per age:
-- - drills.easier / drills.harder: short notes on how to make the drill easier
--   ("Helpota") or harder ("Vaikeuta"); NULL = none.
-- - drills.age_min / drills.age_max: the ages the drill suits, in whole years
--   (3-25), a library filter for the coach's own drills as well as the starter
--   drills. Either end may be open (NULL); when both are set, min <= max.
--
-- drills.age_groups (071, text[]) is no longer written by the app: the range
-- replaces it, and a row that still carries age groups (an own copy of a starter
-- drill made before this change) is read as the range they cover. The column is
-- kept (a later CONTRACT migration may drop it). A session's copy of the notes
-- lives inside training_sessions.blocks (JSONB): no column there.
--
-- ADDITIVE ONLY: four nullable columns with CHECKs. No data rewrite, no function
-- or policy change (RLS, the 059 sync triggers, sync_write_check,
-- clear_all_user_data and the club functions work per row / via to_jsonb and are
-- unaffected). Depends on 071. Apply BEFORE a client that writes these columns
-- reaches an environment: PostgREST rejects unknown columns.

ALTER TABLE drills
  ADD COLUMN IF NOT EXISTS easier text
    CHECK (easier IS NULL OR char_length(easier) <= 1000),
  ADD COLUMN IF NOT EXISTS harder text
    CHECK (harder IS NULL OR char_length(harder) <= 1000),
  ADD COLUMN IF NOT EXISTS age_min smallint
    CHECK (age_min IS NULL OR age_min BETWEEN 3 AND 25),
  ADD COLUMN IF NOT EXISTS age_max smallint
    CHECK (age_max IS NULL OR age_max BETWEEN 3 AND 25);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'drills_age_range_order' AND conrelid = 'public.drills'::regclass
  ) THEN
    ALTER TABLE drills
      ADD CONSTRAINT drills_age_range_order
        CHECK (age_min IS NULL OR age_max IS NULL OR age_min <= age_max);
  END IF;
END $$;

COMMENT ON COLUMN drills.easier IS
  'How to make the drill easier ("Helpota"), at most 1000 characters; NULL = none.';
COMMENT ON COLUMN drills.harder IS
  'How to make the drill harder ("Vaikeuta"), at most 1000 characters; NULL = none.';
COMMENT ON COLUMN drills.age_min IS
  'Youngest age the drill suits, in years (3-25); NULL = open. Replaces age_groups, which the app no longer writes.';
COMMENT ON COLUMN drills.age_max IS
  'Oldest age the drill suits, in years (3-25, >= age_min); NULL = open.';
