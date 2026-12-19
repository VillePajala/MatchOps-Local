-- ============================================================================
-- 087: "Muokkaa mittausta" - an edited Aktiivinen aika measurement keeps its
--      raw measurement (active_time_records.original, .measure_edited_at)
-- ============================================================================
-- The seam editor (owner 2026-12-18, mock D): the coach fixes a forgotten
-- press afterwards by moving a pause's start / end (or the stand-alone clock's
-- end) to another clock time. The edited times are stored in the existing
-- columns (pauses, ended_at), so every reader shows the edited figures. The
-- raw measurement is kept once, on the first edit:
--
--   original           jsonb {startedAt, endedAt, pauses} (epoch ms, the app's
--                      own shape, see src/training/activeTime.ts). NULL = not
--                      edited. "Palauta alkuperäinen mittaus" writes it back to
--                      pauses / ended_at and sets this NULL again.
--   measure_edited_at  when the coach last saved an edit. NOT the sync column
--                      edited_at (086, stamped by sync_stamp_edited_at), which
--                      is the newer-edit-wins clock of every row.
--
-- Additive only: two nullable columns, no default rewrite, no data change, no
-- function or policy change (RLS of 086 covers the new columns; the
-- sync_write_check allow-list already has the table).
--
-- An app version from before 087 never wipes `original`: its upsert payload
-- has no `original` / `measure_edited_at` key, and PostgREST's upsert
-- (INSERT ... ON CONFLICT DO UPDATE) only sets the columns in the payload, so
-- its re-save of an edited record (a detach, a sync replay) keeps the stored
-- raw measurement. The app from 087 on always sends both keys (NULL after a
-- reset). Checked on staging by scripts/supabase-staging-smoke.sh.
--
-- DEPLOY ORDER (prod): apply 087 BEFORE the app version that sends these
-- columns reaches production users; otherwise its active-time saves fail with
-- an unknown-column error until it is applied.
-- ============================================================================

ALTER TABLE active_time_records
  ADD COLUMN IF NOT EXISTS original jsonb NULL,
  ADD COLUMN IF NOT EXISTS measure_edited_at timestamptz NULL;

-- The raw measurement is an object (the app normalizes its fields on read).
-- Dropped first so a re-run does not fail on the existing constraint.
ALTER TABLE active_time_records DROP CONSTRAINT IF EXISTS active_time_records_original_object;
ALTER TABLE active_time_records
  ADD CONSTRAINT active_time_records_original_object
  CHECK (original IS NULL OR (jsonb_typeof(original) = 'object' AND pg_column_size(original) <= 65536));

COMMENT ON COLUMN active_time_records.original IS
  'Muokkaa mittausta: the raw measurement {startedAt, endedAt, pauses} kept on the first edit; NULL = not edited.';
COMMENT ON COLUMN active_time_records.measure_edited_at IS
  'When the coach last saved an edit of the measurement (not the sync edited_at).';
