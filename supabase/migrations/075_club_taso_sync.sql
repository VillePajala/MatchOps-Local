-- ============================================================================
-- 075: club layer - the club's Taso key, the server sync, fixtures and rosters
-- ============================================================================
-- Phase 1, part 4 of docs/03-active-plans/club-layer-plan.md (sections 3.1
-- step 4, 3.5, 4.2, 4.3, 6 and 8). Builds on 070 (clubs, club_teams,
-- team_access, read helpers) and 074 (club_admin_can_write). Staging only,
-- behind the `club_layer` account flag, MOCK DATA ONLY (TASO_MOCK=1 on the
-- club-sync Edge Function): no real Taso key is stored and no real club data
-- is synced before the legal gate of plan section 9.
--
-- Supersedes the read trial's per-coach key (069 taso_connections, PR #1134,
-- never merged): ONE key per CLUB, one server sync per club. The trial's
-- games.taso_match_id is added here with IF NOT EXISTS (plan 4.1), so a
-- database without 069 (production, later) gets it from this migration.
--
-- Tables (plan 4.2):
-- - club_taso_keys       where the club's key is (Vault secret id), never the
--                        key. No client privileges at all.
-- - club_fixtures        the light fixture list (plan 7.3), per club team.
-- - club_team_players    the team's Taso roster: first + last name and shirt
--                        number ONLY (plan 8.1: players are children).
-- - club_team_obstacles  the team's reported unavailable dates (date range +
--                        short description) for the training calendar.
-- - club_sync_runs       sync status and history (90 days).
--
-- Who reads what (plan 4.3; RLS on, anon nothing, no client writes):
-- - fixtures, players, obstacles: a coach with access to the team, or a club
--   user of its club (plan 2.1: the club user sees every team's data).
-- - club_sync_runs: the club's club users.
-- - club_taso_keys: nobody but the service role. The connection state is
--   exposed through get_club_taso_status (club user: state, when and by whom
--   the key was set, the last run; coach: the state only).
--
-- Who writes (service role only - the club-sync Edge Function):
-- - club_taso_set_key / club_taso_get_key / club_taso_remove_key: the Vault
--   functions, the 069 shape keyed by club. The key travels as a bound
--   parameter (never inside SQL text), is never returned to any client and
--   never logged. A delete trigger removes the Vault secret with the row, so a
--   deleted club (CASCADE) leaves no orphaned key.
-- - club_sync_begin / club_sync_finish: one run per club at a time (a partial
--   unique index is the lock), "Hae nyt" at most once per 10 minutes.
-- - club_sync_upsert_teams: the club's Taso teams (new ones arrive switched
--   OFF; the club user decides which teams are in use).
-- - club_sync_apply_team: one team's fixtures / players / obstacles in one
--   transaction. A row is written only when its content hash changed (so
--   updated_at is a real change marker for later delta fetches). removed_at
--   is set only from a COMPLETE answer, and never when Taso suddenly answers
--   nothing where there was data (plan 12: a shape change must not wipe the
--   list). The column lists of jsonb_to_recordset ARE the allow-list on the
--   database side: a key that is not a column is never stored.
--
-- Retention (plan 8.3, applied by every sync of the team): fixtures 12 months
-- after the match date, roster rows 30 days after removed_at, sync runs 90
-- days.
--
-- Schedule (plan 6.1): NOT created here. The daily run per club needs pg_cron
-- + pg_net (not enabled on this project) and a service-role call to club-sync;
-- it comes with the pilot. Until then "Hae nyt" in Seuran hallinta is the only
-- trigger; club_sync_runs.trigger already allows 'schedule'.
--
-- Not yet (later parts): the audit log (key_set / key_replaced / key_removed /
-- key_rejected events, plan 6.6), notices and emails on a rejected key, coach
-- pull-to-refresh syncs, "Poista Taso-tiedot".
--
-- Additive only: new tables and functions, one nullable column on games.
-- Re-runnable (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;

-- ----------------------------------------------------------------------------
-- games.taso_match_id (plan 4.1 / 7.4)
-- ----------------------------------------------------------------------------
-- save_game_with_relations inserts the game row with jsonb_populate_record
-- (column-agnostic), so a new game carries the id; its ON CONFLICT DO UPDATE
-- list does not name the column, so a later save never changes or clears it.
ALTER TABLE public.games ADD COLUMN IF NOT EXISTS taso_match_id text;

COMMENT ON COLUMN public.games.taso_match_id IS
  'Taso match_id this game was created from (club fixture, migration 075; read trial 069). Set when the game is created; save_game_with_relations never updates it. NULL = not from Taso.';

-- ----------------------------------------------------------------------------
-- Tables
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.club_taso_keys (
  club_id    uuid PRIMARY KEY REFERENCES public.clubs(id) ON DELETE CASCADE,
  secret_id  uuid NOT NULL,
  set_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  set_at     timestamptz NOT NULL DEFAULT now(),
  state      text NOT NULL DEFAULT 'ok' CHECK (state IN ('ok', 'key_rejected', 'unavailable')),
  last_ok_at timestamptz
);

COMMENT ON TABLE public.club_taso_keys IS
  'Club layer (075): the Vault id of a club''s Taso REST key and the connection state. Service role only; clients read the state through get_club_taso_status.';

CREATE TABLE IF NOT EXISTS public.club_fixtures (
  club_team_id        uuid NOT NULL REFERENCES public.club_teams(id) ON DELETE CASCADE,
  taso_match_id       text NOT NULL CHECK (taso_match_id ~ '^[0-9A-Za-z_-]{1,32}$'),
  date                date NOT NULL,
  time                text CHECK (time IS NULL OR time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  status              text NOT NULL CHECK (status IN ('fixture', 'planned', 'live', 'played', 'canceled', 'suspended', 'abandoned', 'reschedule', 'unknown')),
  is_home             boolean NOT NULL,
  opponent_name       text NOT NULL CHECK (length(opponent_name) BETWEEN 1 AND 120),
  venue_name          text CHECK (venue_name IS NULL OR length(venue_name) <= 160),
  venue_lat           double precision CHECK (venue_lat IS NULL OR venue_lat BETWEEN -90 AND 90),
  venue_lon           double precision CHECK (venue_lon IS NULL OR venue_lon BETWEEN -180 AND 180),
  venue_city          text CHECK (venue_city IS NULL OR length(venue_city) <= 120),
  competition_type    text NOT NULL DEFAULT 'league' CHECK (competition_type IN ('league', 'tournament')),
  taso_competition_id text CHECK (taso_competition_id IS NULL OR taso_competition_id ~ '^[0-9A-Za-z_-]{1,32}$'),
  competition_name    text CHECK (competition_name IS NULL OR length(competition_name) <= 160),
  category_name       text CHECK (category_name IS NULL OR length(category_name) <= 120),
  group_name          text CHECK (group_name IS NULL OR length(group_name) <= 120),
  period_count        smallint CHECK (period_count IS NULL OR period_count BETWEEN 1 AND 9),
  period_min          smallint CHECK (period_min IS NULL OR period_min BETWEEN 1 AND 120),
  fs_own              smallint CHECK (fs_own IS NULL OR fs_own BETWEEN 0 AND 999),
  fs_opp              smallint CHECK (fs_opp IS NULL OR fs_opp BETWEEN 0 AND 999),
  hts_own             smallint CHECK (hts_own IS NULL OR hts_own BETWEEN 0 AND 999),
  hts_opp             smallint CHECK (hts_opp IS NULL OR hts_opp BETWEEN 0 AND 999),
  content_hash        text NOT NULL,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  removed_at          timestamptz,
  PRIMARY KEY (club_team_id, taso_match_id)
);

COMMENT ON TABLE public.club_fixtures IS
  'Club layer (075): a club team''s Taso fixtures (league and tournament), from the team''s point of view. Written only by the club-sync job; read by the team''s coaches and the club''s club users. A fixture is not a game until a coach opens it.';

CREATE INDEX IF NOT EXISTS idx_club_fixtures_team_date ON public.club_fixtures (club_team_id, date);

CREATE TABLE IF NOT EXISTS public.club_team_players (
  club_team_id   uuid NOT NULL REFERENCES public.club_teams(id) ON DELETE CASCADE,
  taso_player_id text NOT NULL CHECK (taso_player_id ~ '^[0-9A-Za-z_-]{1,32}$'),
  first_name     text NOT NULL CHECK (length(first_name) <= 80),
  last_name      text NOT NULL CHECK (length(last_name) <= 80),
  shirt_number   text CHECK (shirt_number IS NULL OR length(shirt_number) <= 4),
  content_hash   text NOT NULL,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  removed_at     timestamptz,
  PRIMARY KEY (club_team_id, taso_player_id)
);

COMMENT ON TABLE public.club_team_players IS
  'Club layer (075): a club team''s Taso roster - first name, last name and shirt number only (no birth year, contact or statistics). Written only by the club-sync job.';

CREATE TABLE IF NOT EXISTS public.club_team_obstacles (
  club_team_id     uuid NOT NULL REFERENCES public.club_teams(id) ON DELETE CASCADE,
  taso_obstacle_id text NOT NULL CHECK (taso_obstacle_id ~ '^[0-9A-Za-z_-]{1,32}$'),
  date             date NOT NULL,
  date_end         date,
  description      text CHECK (description IS NULL OR length(description) <= 200),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_team_id, taso_obstacle_id)
);

COMMENT ON TABLE public.club_team_obstacles IS
  'Club layer (075): the team''s unavailable dates reported in Taso (date range + short description), for the training calendar. Written only by the club-sync job.';

CREATE TABLE IF NOT EXISTS public.club_sync_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id          uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  trigger          text NOT NULL CHECK (trigger IN ('schedule', 'club_user', 'coach')),
  started_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  started_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz,
  outcome          text CHECK (outcome IS NULL OR outcome IN ('ok', 'partial', 'unavailable', 'key_rejected', 'error', 'abandoned')),
  teams            integer NOT NULL DEFAULT 0,
  fixtures_changed integer NOT NULL DEFAULT 0,
  players_changed  integer NOT NULL DEFAULT 0,
  taso_calls       integer NOT NULL DEFAULT 0,
  error_kind       text CHECK (error_kind IS NULL OR error_kind ~ '^[a-z_]{1,40}$'),
  mock             boolean NOT NULL DEFAULT false
);

COMMENT ON TABLE public.club_sync_runs IS
  'Club layer (075): one row per club-sync run (status for Seuran hallinta). mock = answered by the fictional fixtures (TASO_MOCK=1), Taso was not called.';

-- The per-club lock: at most one unfinished run per club.
CREATE UNIQUE INDEX IF NOT EXISTS club_sync_runs_one_running
  ON public.club_sync_runs (club_id) WHERE finished_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_club_sync_runs_club_started ON public.club_sync_runs (club_id, started_at DESC);

-- ----------------------------------------------------------------------------
-- RLS + privileges
-- ----------------------------------------------------------------------------

ALTER TABLE public.club_taso_keys      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_fixtures       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_team_players   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_team_obstacles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_sync_runs      ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.club_taso_keys, public.club_fixtures, public.club_team_players,
  public.club_team_obstacles, public.club_sync_runs
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.club_fixtures, public.club_team_players, public.club_team_obstacles,
  public.club_sync_runs
  TO authenticated;
-- club_taso_keys: no client grant at all (like 069's taso_connections).

DROP POLICY IF EXISTS "Coaches and club users read the team's fixtures" ON public.club_fixtures;
CREATE POLICY "Coaches and club users read the team's fixtures"
  ON public.club_fixtures FOR SELECT
  TO authenticated
  USING (public.club_team_has_access(club_team_id) OR public.club_team_is_admin(club_team_id));

DROP POLICY IF EXISTS "Coaches and club users read the team's Taso roster" ON public.club_team_players;
CREATE POLICY "Coaches and club users read the team's Taso roster"
  ON public.club_team_players FOR SELECT
  TO authenticated
  USING (public.club_team_has_access(club_team_id) OR public.club_team_is_admin(club_team_id));

DROP POLICY IF EXISTS "Coaches and club users read the team's obstacles" ON public.club_team_obstacles;
CREATE POLICY "Coaches and club users read the team's obstacles"
  ON public.club_team_obstacles FOR SELECT
  TO authenticated
  USING (public.club_team_has_access(club_team_id) OR public.club_team_is_admin(club_team_id));

DROP POLICY IF EXISTS "Club users read their club's sync runs" ON public.club_sync_runs;
CREATE POLICY "Club users read their club's sync runs"
  ON public.club_sync_runs FOR SELECT
  TO authenticated
  USING (public.club_is_admin(club_id));

-- ----------------------------------------------------------------------------
-- Key management (service role only; the 069 shape, keyed by club)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.club_taso_set_key(p_club_id uuid, p_api_key text, p_set_by uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_secret_id uuid;
  v_key text := btrim(coalesce(p_api_key, ''));
BEGIN
  -- Messages never echo the key.
  IF v_key = '' OR length(v_key) > 512 THEN
    RAISE EXCEPTION 'Invalid key' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id) THEN
    RAISE EXCEPTION 'Unknown club' USING ERRCODE = '22023';
  END IF;

  SELECT secret_id INTO v_secret_id FROM public.club_taso_keys WHERE club_id = p_club_id FOR UPDATE;
  IF FOUND THEN
    PERFORM vault.update_secret(v_secret_id, v_key);
    UPDATE public.club_taso_keys
       SET set_by = p_set_by, set_at = now(), state = 'ok', last_ok_at = now()
     WHERE club_id = p_club_id;
  ELSE
    -- Vault secret names are unique: the club id makes it one per club.
    v_secret_id := vault.create_secret(v_key, 'club_taso_key_' || p_club_id::text, 'Taso club REST key (club layer, migration 075)');
    INSERT INTO public.club_taso_keys (club_id, secret_id, set_by, state, last_ok_at)
      VALUES (p_club_id, v_secret_id, p_set_by, 'ok', now());
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.club_taso_get_key(p_club_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.decrypted_secret
  FROM public.club_taso_keys k
  JOIN vault.decrypted_secrets s ON s.id = k.secret_id
  WHERE k.club_id = p_club_id;
$$;

CREATE OR REPLACE FUNCTION public.club_taso_remove_key(p_club_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- The trigger below deletes the Vault secret with the row. Synced data
  -- stays (plan 3.5: read-only until "Poista Taso-tiedot" or retention).
  DELETE FROM public.club_taso_keys WHERE club_id = p_club_id;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.club_taso_keys_delete_secret()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM vault.secrets WHERE id = OLD.secret_id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS club_taso_keys_delete_secret ON public.club_taso_keys;
CREATE TRIGGER club_taso_keys_delete_secret
  AFTER DELETE ON public.club_taso_keys
  FOR EACH ROW EXECUTE FUNCTION public.club_taso_keys_delete_secret();

-- ----------------------------------------------------------------------------
-- Sync runs (service role only)
-- ----------------------------------------------------------------------------

-- Starts a run: {ok: true, run_id} or {ok: false, error: 'busy' | 'too_soon'}.
-- p_min_interval_seconds applies to runs of the same trigger (the club user's
-- "Hae nyt": 600). A run left unfinished for 15 minutes is closed as
-- 'abandoned' so a crashed function never locks the club for good.
CREATE OR REPLACE FUNCTION public.club_sync_begin(
  p_club_id uuid,
  p_trigger text,
  p_started_by uuid,
  p_min_interval_seconds integer,
  p_mock boolean
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.club_sync_runs
     SET finished_at = now(), outcome = 'abandoned'
   WHERE club_id = p_club_id AND finished_at IS NULL AND started_at < now() - interval '15 minutes';
  DELETE FROM public.club_sync_runs
   WHERE club_id = p_club_id AND started_at < now() - interval '90 days';

  IF EXISTS (SELECT 1 FROM public.club_sync_runs WHERE club_id = p_club_id AND finished_at IS NULL) THEN
    RETURN json_build_object('ok', false, 'error', 'busy');
  END IF;
  IF coalesce(p_min_interval_seconds, 0) > 0 AND EXISTS (
    SELECT 1 FROM public.club_sync_runs
    WHERE club_id = p_club_id AND trigger = p_trigger
      AND outcome IS DISTINCT FROM 'abandoned'
      AND started_at > now() - make_interval(secs => p_min_interval_seconds)
  ) THEN
    RETURN json_build_object('ok', false, 'error', 'too_soon');
  END IF;

  BEGIN
    INSERT INTO public.club_sync_runs (club_id, trigger, started_by, mock)
      VALUES (p_club_id, p_trigger, p_started_by, coalesce(p_mock, false))
      RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN json_build_object('ok', false, 'error', 'busy');
  END;
  RETURN json_build_object('ok', true, 'run_id', v_id);
END;
$$;

-- Finishes a run and records the key state it implies.
CREATE OR REPLACE FUNCTION public.club_sync_finish(
  p_run_id uuid,
  p_outcome text,
  p_teams integer,
  p_fixtures_changed integer,
  p_players_changed integer,
  p_taso_calls integer,
  p_error_kind text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_club uuid;
BEGIN
  UPDATE public.club_sync_runs
     SET finished_at = now(), outcome = p_outcome,
         teams = coalesce(p_teams, 0), fixtures_changed = coalesce(p_fixtures_changed, 0),
         players_changed = coalesce(p_players_changed, 0), taso_calls = coalesce(p_taso_calls, 0),
         error_kind = p_error_kind
   WHERE id = p_run_id AND finished_at IS NULL
   RETURNING club_id INTO v_club;
  IF v_club IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.club_taso_keys
     SET state = CASE p_outcome
                   WHEN 'key_rejected' THEN 'key_rejected'
                   WHEN 'unavailable' THEN 'unavailable'
                   WHEN 'ok' THEN 'ok'
                   WHEN 'partial' THEN 'ok'
                   ELSE state
                 END,
         last_ok_at = CASE WHEN p_outcome IN ('ok', 'partial') THEN now() ELSE last_ok_at END
   WHERE club_id = v_club;
END;
$$;

-- The club's Taso teams (getClub teams[]): names and categories refreshed,
-- new teams added switched OFF. Teams are never deleted here.
CREATE OR REPLACE FUNCTION public.club_sync_upsert_teams(p_club_id uuid, p_teams jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer := 0;
  v_n integer;
  r record;
BEGIN
  FOR r IN
    SELECT * FROM jsonb_to_recordset(coalesce(p_teams, '[]'::jsonb))
      AS x(taso_team_id text, name text, category_name text)
    WHERE x.taso_team_id ~ '^[0-9A-Za-z_-]{1,32}$' AND length(trim(coalesce(x.name, ''))) > 0
  LOOP
    UPDATE public.club_teams
       SET name = left(r.name, 120), category_name = left(r.category_name, 120)
     WHERE club_id = p_club_id AND taso_team_id = r.taso_team_id
       AND (name IS DISTINCT FROM left(r.name, 120) OR category_name IS DISTINCT FROM left(r.category_name, 120));
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_count := v_count + v_n;
    IF NOT EXISTS (SELECT 1 FROM public.club_teams WHERE club_id = p_club_id AND taso_team_id = r.taso_team_id) THEN
      INSERT INTO public.club_teams (club_id, taso_team_id, name, category_name, enabled)
        VALUES (p_club_id, r.taso_team_id, left(r.name, 120), left(r.category_name, 120), false);
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

-- One team's data from one run, in one transaction.
-- p_complete: every call for the team succeeded, so what Taso did not list
-- inside the window is gone (removed_at). Answers the changed row counts.
CREATE OR REPLACE FUNCTION public.club_sync_apply_team(
  p_club_team_id uuid,
  p_fixtures jsonb,
  p_players jsonb,
  p_obstacles jsonb,
  p_kit_color text,
  p_window_start date,
  p_window_end date,
  p_complete boolean
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_fx integer := 0;
  v_pl integer := 0;
  v_n integer;
  v_incoming_fx integer;
  v_incoming_pl integer;
BEGIN
  -- Fixtures. The recordset's column list is the stored allow-list.
  SELECT count(*) INTO v_incoming_fx FROM jsonb_array_elements(coalesce(p_fixtures, '[]'::jsonb));

  INSERT INTO public.club_fixtures AS f (
    club_team_id, taso_match_id, date, time, status, is_home, opponent_name, venue_name, venue_lat,
    venue_lon, venue_city, competition_type, taso_competition_id, competition_name, category_name,
    group_name, period_count, period_min, fs_own, fs_opp, hts_own, hts_opp, content_hash, updated_at, removed_at
  )
  SELECT DISTINCT ON (x.taso_match_id)
         p_club_team_id, x.taso_match_id, x.date, x.time, x.status, x.is_home, x.opponent_name, x.venue_name,
         x.venue_lat, x.venue_lon, x.venue_city, coalesce(x.competition_type, 'league'), x.taso_competition_id,
         x.competition_name, x.category_name, x.group_name, x.period_count, x.period_min,
         x.fs_own, x.fs_opp, x.hts_own, x.hts_opp,
         md5(jsonb_build_array(x.date, x.time, x.status, x.is_home, x.opponent_name, x.venue_name,
             x.venue_lat, x.venue_lon, x.venue_city, coalesce(x.competition_type, 'league'), x.taso_competition_id,
             x.competition_name, x.category_name, x.group_name, x.period_count, x.period_min,
             x.fs_own, x.fs_opp, x.hts_own, x.hts_opp)::text),
         now(), NULL
  FROM jsonb_to_recordset(coalesce(p_fixtures, '[]'::jsonb)) AS x(
    taso_match_id text, date date, time text, status text, is_home boolean, opponent_name text,
    venue_name text, venue_lat double precision, venue_lon double precision, venue_city text,
    competition_type text, taso_competition_id text, competition_name text, category_name text,
    group_name text, period_count smallint, period_min smallint, fs_own smallint, fs_opp smallint,
    hts_own smallint, hts_opp smallint
  )
  ON CONFLICT (club_team_id, taso_match_id) DO UPDATE SET
    date = EXCLUDED.date, time = EXCLUDED.time, status = EXCLUDED.status, is_home = EXCLUDED.is_home,
    opponent_name = EXCLUDED.opponent_name, venue_name = EXCLUDED.venue_name, venue_lat = EXCLUDED.venue_lat,
    venue_lon = EXCLUDED.venue_lon, venue_city = EXCLUDED.venue_city, competition_type = EXCLUDED.competition_type,
    taso_competition_id = EXCLUDED.taso_competition_id, competition_name = EXCLUDED.competition_name,
    category_name = EXCLUDED.category_name, group_name = EXCLUDED.group_name,
    period_count = EXCLUDED.period_count, period_min = EXCLUDED.period_min,
    fs_own = EXCLUDED.fs_own, fs_opp = EXCLUDED.fs_opp, hts_own = EXCLUDED.hts_own, hts_opp = EXCLUDED.hts_opp,
    content_hash = EXCLUDED.content_hash, updated_at = now(), removed_at = NULL
  WHERE f.content_hash IS DISTINCT FROM EXCLUDED.content_hash OR f.removed_at IS NOT NULL;
  GET DIAGNOSTICS v_fx = ROW_COUNT;

  -- Gone from Taso: only from a complete answer, and never all at once from
  -- an empty one (plan 12: a changed envelope must not wipe the list).
  IF p_complete AND v_incoming_fx > 0 THEN
    UPDATE public.club_fixtures f
       SET removed_at = now(), updated_at = now()
     WHERE f.club_team_id = p_club_team_id AND f.removed_at IS NULL
       AND f.date BETWEEN p_window_start AND p_window_end
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_to_recordset(p_fixtures) AS x(taso_match_id text) WHERE x.taso_match_id = f.taso_match_id
       );
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_fx := v_fx + v_n;
  END IF;

  -- Players: first + last name and shirt number only.
  SELECT count(*) INTO v_incoming_pl FROM jsonb_array_elements(coalesce(p_players, '[]'::jsonb));
  INSERT INTO public.club_team_players AS p (club_team_id, taso_player_id, first_name, last_name, shirt_number, content_hash, updated_at, removed_at)
  SELECT DISTINCT ON (x.taso_player_id) p_club_team_id, x.taso_player_id, left(coalesce(x.first_name, ''), 80), left(coalesce(x.last_name, ''), 80),
         left(x.shirt_number, 4),
         md5(jsonb_build_array(left(coalesce(x.first_name, ''), 80), left(coalesce(x.last_name, ''), 80), left(x.shirt_number, 4))::text),
         now(), NULL
  FROM jsonb_to_recordset(coalesce(p_players, '[]'::jsonb)) AS x(taso_player_id text, first_name text, last_name text, shirt_number text)
  ON CONFLICT (club_team_id, taso_player_id) DO UPDATE SET
    first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name, shirt_number = EXCLUDED.shirt_number,
    content_hash = EXCLUDED.content_hash, updated_at = now(), removed_at = NULL
  WHERE p.content_hash IS DISTINCT FROM EXCLUDED.content_hash OR p.removed_at IS NOT NULL;
  GET DIAGNOSTICS v_pl = ROW_COUNT;

  IF p_complete AND v_incoming_pl > 0 THEN
    UPDATE public.club_team_players p
       SET removed_at = now(), updated_at = now()
     WHERE p.club_team_id = p_club_team_id AND p.removed_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_to_recordset(p_players) AS x(taso_player_id text) WHERE x.taso_player_id = p.taso_player_id
       );
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_pl := v_pl + v_n;
  END IF;

  -- Obstacles: replaced as a whole from a complete answer (no delta fetch reads them).
  IF p_complete THEN
    DELETE FROM public.club_team_obstacles WHERE club_team_id = p_club_team_id;
    INSERT INTO public.club_team_obstacles (club_team_id, taso_obstacle_id, date, date_end, description)
    SELECT DISTINCT ON (x.taso_obstacle_id) p_club_team_id, x.taso_obstacle_id, x.date, x.date_end, left(x.description, 200)
    FROM jsonb_to_recordset(coalesce(p_obstacles, '[]'::jsonb)) AS x(taso_obstacle_id text, date date, date_end date, description text)
    WHERE x.taso_obstacle_id IS NOT NULL AND x.date IS NOT NULL;
  END IF;

  -- Retention (plan 8.3).
  DELETE FROM public.club_fixtures WHERE club_team_id = p_club_team_id AND date < current_date - 365;
  DELETE FROM public.club_team_players
   WHERE club_team_id = p_club_team_id AND removed_at IS NOT NULL AND removed_at < now() - interval '30 days';

  UPDATE public.club_teams
     SET kit_color = coalesce(CASE WHEN p_kit_color ~ '^#[0-9a-f]{6}$' THEN p_kit_color END, kit_color),
         last_synced_at = CASE WHEN p_complete THEN now() ELSE last_synced_at END
   WHERE id = p_club_team_id;

  RETURN json_build_object('fixtures_changed', v_fx, 'players_changed', v_pl);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.club_taso_set_key(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_taso_get_key(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_taso_remove_key(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_taso_keys_delete_secret() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_sync_begin(uuid, text, uuid, integer, boolean) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_sync_finish(uuid, text, integer, integer, integer, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_sync_upsert_teams(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_sync_apply_team(uuid, jsonb, jsonb, jsonb, text, date, date, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.club_taso_set_key(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.club_taso_get_key(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.club_taso_remove_key(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.club_sync_begin(uuid, text, uuid, integer, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.club_sync_finish(uuid, text, integer, integer, integer, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.club_sync_upsert_teams(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.club_sync_apply_team(uuid, jsonb, jsonb, jsonb, text, date, date, boolean) TO service_role;

-- ----------------------------------------------------------------------------
-- Client read: the connection state (plan 4.3 "status through an RPC")
-- ----------------------------------------------------------------------------
-- Club user (pilot/active/suspended): connected, state, when and by whom the
-- key was set (name, else email), the last run and the stored counts.
-- Coach of any of the club's teams: connected + state + last_ok_at only.
-- Anyone else: NULL. Never any part of the key.
CREATE OR REPLACE FUNCTION public.get_club_taso_status(p_club_id uuid)
RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key public.club_taso_keys%ROWTYPE;
  v_run json;
  v_by text;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_key FROM public.club_taso_keys WHERE club_id = p_club_id;

  IF public.club_is_admin(p_club_id) THEN
    SELECT coalesce(nullif(trim(coalesce(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name')), ''), lower(u.email))
      INTO v_by
      FROM auth.users u WHERE u.id = v_key.set_by;
    SELECT json_build_object(
             'started_at', r.started_at, 'finished_at', r.finished_at, 'outcome', r.outcome,
             'trigger', r.trigger, 'teams', r.teams, 'fixtures_changed', r.fixtures_changed,
             'players_changed', r.players_changed, 'mock', r.mock)
      INTO v_run
      FROM public.club_sync_runs r
     WHERE r.club_id = p_club_id
     ORDER BY r.started_at DESC
     LIMIT 1;
    RETURN json_build_object(
      'role', 'admin',
      'connected', v_key.club_id IS NOT NULL,
      'state', v_key.state,
      'set_at', v_key.set_at,
      'set_by', v_by,
      'last_ok_at', v_key.last_ok_at,
      'linked', (SELECT taso_club_id IS NOT NULL FROM public.clubs WHERE id = p_club_id),
      'last_run', v_run,
      'fixtures', (SELECT count(*) FROM public.club_fixtures f JOIN public.club_teams t ON t.id = f.club_team_id
                    WHERE t.club_id = p_club_id AND f.removed_at IS NULL),
      'players', (SELECT count(*) FROM public.club_team_players p JOIN public.club_teams t ON t.id = p.club_team_id
                   WHERE t.club_id = p_club_id AND p.removed_at IS NULL)
    );
  ELSIF public.club_has_access(p_club_id) THEN
    RETURN json_build_object(
      'role', 'coach',
      'connected', v_key.club_id IS NOT NULL,
      'state', v_key.state,
      'last_ok_at', v_key.last_ok_at
    );
  END IF;
  RETURN NULL;
END;
$$;

COMMENT ON FUNCTION public.get_club_taso_status(uuid) IS
  'Club layer (075): the club''s Taso connection state. Club user: connected, state, set_at, set_by (name or email), last run, counts. Coach of the club: connected, state, last_ok_at. Others: NULL. Never the key.';

REVOKE EXECUTE ON FUNCTION public.get_club_taso_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_club_taso_status(uuid) TO authenticated, service_role;
