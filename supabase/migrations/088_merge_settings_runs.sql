-- ============================================================================
-- 088: practice results are merged on the server - merge_settings_runs (one
--      transaction) and a trigger that keeps the stored runs on every
--      settings update (final review S4, third pass)
-- ============================================================================
-- The practice results ("runs": sessionId -> {startedAt, endedAt, done,
-- rating?, savedAt?}) live inside user_settings.training_settings (079). When
-- a queued settings write loses to a newer cloud copy (059 'stale'), the
-- device adopts the cloud copy and pushes the runs the cloud lacks back. That
-- push-back was a read-merge-write from the client, which left two holes:
--   1. another device's settings write landing between the last read and the
--      write (a fraction of a second) was overwritten;
--   2. the push-back was a full-row write stamped as an edit (edited_at), so
--      it could outrank an older queued edit of OTHER settings from an offline
--      device, which 059's check then judged stale and dropped.
--
-- This function closes both. It locks the caller's settings row, merges the
-- given runs into the stored runs per run id with the client's rules
-- (mergeRunsAfterRefusedWrite in src/training/types.ts):
--   * a run the row lacks is added;
--   * the later endedAt wins;
--   * at the same endedAt: when BOTH copies have savedAt, the later savedAt
--     wins (a re-rating); otherwise a rated copy beats an unrated one (an
--     older app strips savedAt); otherwise the stored copy stays;
--   * a merge never removes a run; only the RUNS_MAX (100) cap drops the
--     oldest (by endedAt), as the client does;
-- and updates ONLY training_settings.runs (every other key and column is
-- untouched). The row's edited_at is moved by 1 microsecond instead of being
-- stamped now(): the 059 trigger (sync_stamp_edited_at) stamps now() on any
-- UPDATE that leaves edited_at unchanged, and +1 us is the smallest change it
-- keeps. Against the check's 30 s tolerance that is no newer edit, so a later
-- queued edit of other settings is still applied. updated_at (push time,
-- hydration) is set to now(): the row did change.
--
-- Incoming runs are checked like the client's normalizeRuns: a run whose
-- startedAt/endedAt is not a sane epoch ms (2020..2100) or ends before it
-- starts is skipped; only the known fields are stored. A stored run that fails
-- the same check counts as absent (the client drops it on read).
--
-- Returns one row (status, runs): 'merged' (written; runs = the stored runs
-- after the merge), 'unchanged' (nothing the row lacks or holds older; not
-- written) or 'no_row' (the caller has no settings row; the client falls back
-- to a full settings write, which creates it).
--
-- The other direction: an ordinary whole-row settings write from another
-- device (it read the cloud runs, passed sync_write_check, then upserts) that
-- read the row before a merge committed would drop the merged runs. The
-- BEFORE UPDATE trigger user_settings_keep_runs closes that: on every update
-- of the row the stored runs are merged into the incoming row with the same
-- rules (the incoming row is the base: it keeps a run unless the stored copy
-- is newer by the rules). So no settings write can drop a stored run; a newer
-- copy (later end, a re-rating) still replaces the older one. It changes only
-- training_settings.runs, never edited_at or another column, and fires only
-- when the stored row has runs and the update changes them (WHEN clause). A
-- NULL training_settings in the update becomes {"runs": <stored runs>}.
-- No app path removes a run today. A future "delete a result" / restore-over
-- feature needs a dedicated SECURITY DEFINER RPC that switches the trigger off
-- for its update (e.g. a transaction-local setting the trigger checks).
--
-- One merge function, merge_training_runs(base, incoming), holds the rules;
-- the RPC and the trigger both call it.
--
-- merge_settings_runs is SECURITY INVOKER: the caller's own RLS policy on
-- user_settings applies on top of the auth.uid() filter. EXECUTE to
-- authenticated only. merge_training_runs is a pure function (no table
-- access): EXECUTE to authenticated (the RPC runs as the caller). The trigger
-- function is SECURITY DEFINER (it only reads OLD / NEW), so a write by any
-- role (service role, support) is covered without a grant.
-- Idempotent: CREATE OR REPLACE, DROP TRIGGER IF EXISTS; grants re-applied.
-- No schema change.
--
-- DEPLOY ORDER (prod): apply 088 before or with the app version that calls it.
-- An app that finds the function missing (PGRST202 / 42883) falls back to its
-- client-side merge, so either order is safe; the trigger protects every app
-- version from the moment it is applied.
-- ============================================================================

-- 1. The merge rules, in one place. p_base and p_incoming are runs objects
--    (sessionId -> run) or NULL. Returns the base with every incoming run that
--    wins added (only its known fields), capped at the newest 100, and whether
--    anything was added. Base runs that fail the check count as absent; when
--    nothing is added, `runs` is the checked base.
CREATE OR REPLACE FUNCTION merge_training_runs(p_base jsonb, p_incoming jsonb, OUT runs jsonb, OUT changed boolean)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  c_min_ms  constant numeric := 1577836800000;  -- 2020-01-01, as epochMs() in the client
  c_max_ms  constant numeric := 4102444800000;  -- 2100-01-01
  c_runs_max constant int := 100;                -- TRAINING_LIMITS.RUNS_MAX
  v_base jsonb := '{}'::jsonb;
  v_key text;
  v_mine jsonb;
  v_theirs jsonb;
  m_start numeric; m_end numeric; m_saved numeric; m_rating text;
  t_end numeric; t_saved numeric; t_rating text;
  v_mine_wins boolean;
BEGIN
  changed := false;
  -- The base runs, each checked; a malformed one counts as absent.
  IF jsonb_typeof(p_base) = 'object' THEN
    SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb) INTO v_base
    FROM jsonb_each(p_base) e
    WHERE length(e.key) BETWEEN 1 AND 200
      AND jsonb_typeof(e.value) = 'object'
      AND jsonb_typeof(e.value -> 'startedAt') = 'number'
      AND jsonb_typeof(e.value -> 'endedAt') = 'number'
      AND (e.value ->> 'startedAt')::numeric BETWEEN c_min_ms AND c_max_ms
      AND (e.value ->> 'endedAt')::numeric BETWEEN c_min_ms AND c_max_ms
      AND (e.value ->> 'endedAt')::numeric >= (e.value ->> 'startedAt')::numeric;
  END IF;
  runs := v_base;
  IF jsonb_typeof(p_incoming) IS DISTINCT FROM 'object' THEN
    RETURN;
  END IF;

  FOR v_key, v_mine IN SELECT e.key, e.value FROM jsonb_each(p_incoming) e LOOP
    -- IS DISTINCT FROM, not <>: a missing key gives NULL, and CONTINUE WHEN NULL would not skip.
    CONTINUE WHEN length(v_key) NOT BETWEEN 1 AND 200 OR jsonb_typeof(v_mine) IS DISTINCT FROM 'object';
    CONTINUE WHEN jsonb_typeof(v_mine -> 'startedAt') IS DISTINCT FROM 'number'
               OR jsonb_typeof(v_mine -> 'endedAt') IS DISTINCT FROM 'number';
    m_start := (v_mine ->> 'startedAt')::numeric;
    m_end := (v_mine ->> 'endedAt')::numeric;
    CONTINUE WHEN m_start NOT BETWEEN c_min_ms AND c_max_ms OR m_end NOT BETWEEN c_min_ms AND c_max_ms OR m_end < m_start;
    m_saved := CASE WHEN jsonb_typeof(v_mine -> 'savedAt') = 'number'
                     AND (v_mine ->> 'savedAt')::numeric BETWEEN c_min_ms AND c_max_ms
                    THEN round((v_mine ->> 'savedAt')::numeric) END;
    m_rating := CASE WHEN v_mine ->> 'rating' IN ('rough', 'ok', 'good') THEN v_mine ->> 'rating' END;

    v_theirs := v_base -> v_key;
    IF v_theirs IS NULL THEN
      v_mine_wins := true;
    ELSE
      t_end := (v_theirs ->> 'endedAt')::numeric;
      t_saved := CASE WHEN jsonb_typeof(v_theirs -> 'savedAt') = 'number'
                       AND (v_theirs ->> 'savedAt')::numeric BETWEEN c_min_ms AND c_max_ms
                      THEN round((v_theirs ->> 'savedAt')::numeric) END;
      t_rating := CASE WHEN v_theirs ->> 'rating' IN ('rough', 'ok', 'good') THEN v_theirs ->> 'rating' END;
      v_mine_wins := round(m_end) > round(t_end)
        OR (round(m_end) = round(t_end) AND (
              CASE WHEN m_saved IS NOT NULL AND t_saved IS NOT NULL
                   THEN m_saved > t_saved
                   ELSE m_rating IS NOT NULL AND t_rating IS NULL
              END));
    END IF;

    IF v_mine_wins THEN
      -- Only the known fields; `done` as sent when it is an array (the client checks its items on read).
      runs := runs || jsonb_build_object(v_key, jsonb_strip_nulls(jsonb_build_object(
        'startedAt', round(m_start),
        'endedAt', round(m_end),
        'done', CASE WHEN jsonb_typeof(v_mine -> 'done') = 'array' AND jsonb_array_length(v_mine -> 'done') <= 200
                     THEN v_mine -> 'done' ELSE '[]'::jsonb END,
        'rating', m_rating,
        'savedAt', m_saved)));
      changed := true;
    END IF;
  END LOOP;

  IF changed THEN
    -- At most RUNS_MAX, the newest (by endedAt) kept.
    SELECT COALESCE(jsonb_object_agg(k.key, k.value), '{}'::jsonb) INTO runs
    FROM (
      SELECT e.key, e.value
      FROM jsonb_each(runs) e
      ORDER BY (e.value ->> 'endedAt')::numeric DESC NULLS LAST, e.key
      LIMIT c_runs_max
    ) k;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION merge_training_runs(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION merge_training_runs(jsonb, jsonb) TO authenticated;

-- 2. The RPC: a device's runs into its own row, the row locked.
CREATE OR REPLACE FUNCTION merge_settings_runs(p_runs jsonb)
RETURNS TABLE (status text, runs jsonb)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_training jsonb;
  v_edited timestamptz;
  v_merged jsonb;
  v_changed boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_runs IS NULL OR jsonb_typeof(p_runs) <> 'object' THEN
    RAISE EXCEPTION 'Invalid runs' USING ERRCODE = '22023';
  END IF;
  -- The client sends at most RUNS_MAX (100); twice that is the most normalizeRuns reads.
  IF (SELECT count(*) FROM jsonb_object_keys(p_runs)) > 200 THEN
    RAISE EXCEPTION 'Too many runs' USING ERRCODE = '22023';
  END IF;

  -- Lock the row: a concurrent settings write or merge waits, then sees this one.
  SELECT s.training_settings, s.edited_at INTO v_training, v_edited
  FROM user_settings s
  WHERE s.user_id = v_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'no_row'::text, NULL::jsonb;
    RETURN;
  END IF;

  SELECT m.runs, m.changed INTO v_merged, v_changed
  FROM merge_training_runs(v_training -> 'runs', p_runs) m;

  IF NOT v_changed THEN
    RETURN QUERY SELECT 'unchanged'::text, v_merged;
    RETURN;
  END IF;

  UPDATE user_settings s
  SET training_settings = (CASE WHEN jsonb_typeof(v_training) = 'object' THEN v_training ELSE '{}'::jsonb END)
                          || jsonb_build_object('runs', v_merged),
      -- Not a newer edit of the other settings (see the header): +1 us, which the 059
      -- trigger keeps; a NULL edited_at (never after 059) is stamped by the trigger.
      edited_at = v_edited + interval '1 microsecond',
      updated_at = now()
  WHERE s.user_id = v_user_id;

  RETURN QUERY SELECT 'merged'::text, v_merged;
END;
$$;

REVOKE ALL ON FUNCTION merge_settings_runs(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION merge_settings_runs(jsonb) TO authenticated;

COMMENT ON FUNCTION merge_settings_runs(jsonb) IS
  'Merges a device''s practice results into user_settings.training_settings.runs in one transaction (newer endedAt / savedAt wins, a rating beats none, never removes a run; RUNS_MAX 100). Does not count as a newer edit of the other settings (edited_at +1 us). Migration 088.';

-- 3. Every update of a settings row keeps the stored runs (the incoming row is the base).
CREATE OR REPLACE FUNCTION user_settings_keep_runs()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_runs jsonb;
  v_changed boolean;
BEGIN
  SELECT m.runs, m.changed INTO v_runs, v_changed
  FROM merge_training_runs(NEW.training_settings -> 'runs', OLD.training_settings -> 'runs') m;
  IF v_changed THEN
    -- Only the runs key; the rest of the incoming training settings (and every column) as sent.
    NEW.training_settings := (CASE WHEN jsonb_typeof(NEW.training_settings) = 'object' THEN NEW.training_settings ELSE '{}'::jsonb END)
                             || jsonb_build_object('runs', v_runs);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION user_settings_keep_runs() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS user_settings_keep_runs ON user_settings;
CREATE TRIGGER user_settings_keep_runs
  BEFORE UPDATE ON user_settings
  FOR EACH ROW
  -- Cheap: only when the stored row has runs and the update changes them.
  WHEN (jsonb_typeof(OLD.training_settings -> 'runs') = 'object'
        AND (OLD.training_settings -> 'runs') IS DISTINCT FROM (NEW.training_settings -> 'runs'))
  EXECUTE FUNCTION user_settings_keep_runs();
