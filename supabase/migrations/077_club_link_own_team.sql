-- ============================================================================
-- 077: club layer - link an own team to a club team, move its history
-- ============================================================================
-- Phase 1, part 5 of docs/03-active-plans/club-layer-plan.md (sections 2.2,
-- 4.1, 4.4, 7.8; Q11, owner decisions 2026-12-04). Builds on 070 (club_teams,
-- team_access, teams.club_team_id + its guard), 075 (club_fixtures,
-- club_team_players, games.taso_match_id) and 076 (club_events). Staging only,
-- behind the `club_layer` account flag.
--
-- What it adds:
-- 1. The OWNER COLUMN club_team_id (nullable, NULL = personal, exactly as
--    today) on the team-owned tables (plan 4.1): players, team_players, games,
--    game_players, game_events, player_assessments, game_tactical_data,
--    playtime_plans, playtime_plan_links, playtime_game_subs,
--    training_sessions, player_adjustments. (teams has it since 070.)
--    Plus players.taso_player_id (plan 4.2): the coach's player linked to a
--    Taso player, so later roster changes match by id, not by name.
-- 2. "From now on": BEFORE INSERT/UPDATE triggers (club_owner_*) fill
--    club_team_id for NEW records of a linked team (a game, roster row,
--    training session, stat adjustment or plan of a team whose club_team_id
--    is set; a game's child rows from the game; a roster row also hands its
--    player to the team). A client can never set, change or clear the column:
--    on INSERT it is derived (whatever the client sent), on UPDATE it keeps
--    the old value. Ownership is one-way.
--    Derivation needs the record's creator to still have access to the club
--    team (any status but 'left'); a removed coach's new records stay personal.
-- 3. club_link_own_team(...): the ONE move RPC ("Liitä oma joukkue seuran
--    joukkueeseen", plan 7.8). SECURITY DEFINER, one transaction, all or
--    nothing, idempotent (a rerun changes nothing more; it only ever sets a
--    NULL club_team_id). p_dry_run = true answers the summary (counts) and
--    writes nothing. Modes:
--      'forward' ("vain tästä eteenpäin"): the team, its roster (players +
--                roster rows) and its UPCOMING records (games dated today or
--                later, with their child rows; training sessions dated today
--                or later). Older games, plans, reports and stat adjustments
--                stay personal.
--      'history' ("myös historia"): the team, its roster, ALL its games (and
--                child rows, planned subs, plan links), the playing-time
--                plans of the team or linked to its games, all its training
--                sessions and its stat adjustments. A one-way ownership
--                transfer to the club.
--    Confirmed matches ride along: own player -> Taso player
--    (players.taso_player_id) and own game -> Taso fixture
--    (games.taso_match_id; the game keeps its lineups, events and report, no
--    duplicate is created). Every match is validated (the player is in the
--    roster, the game is moved, the Taso row exists for this club team, no
--    player / fixture used twice, none already linked elsewhere).
--    Logged to the club event log as 'team_linked' (counts and the mode
--    only; no names, no player data), only when something changed.
-- 4. Account deletion keeps club-team data (owner decision 2026-12-04, plan
--    4.4): a BEFORE DELETE trigger on auth.users copies the deleted account's
--    team-owned rows into club_team_kept_rows (the row as JSON without the
--    creator id - "made by a former coach") before the ON DELETE CASCADE
--    removes them. Club users and the team's coaches can read them; nobody
--    writes them. They go with the club team (ON DELETE CASCADE).
-- 5. clear_all_user_data ("delete all cloud data", account kept) skips
--    team-owned rows: 071's body verbatim plus "AND club_team_id IS NULL" on
--    the tables that have the column, and keeps a season / tournament that a
--    kept team-owned game or stat adjustment still links to. Team access is kept (as before), so the
--    coach still reaches the team's data.
--
-- NOT here (the team-owned shared-data part, plan 4.1 / 4.3, next): RLS that
-- lets co-coaches and the club user read and write team-owned rows of the
-- existing tables, that locks a removed coach out of rows they created, and
-- the per-team sync scope. Rows keep (user_id, id) keys and today's own-row
-- policies; this migration does not add policies to existing tables (every
-- unfiltered read in the app, e.g. teams select('*'), would otherwise start
-- returning other coaches' rows).
--
-- Additive only: nullable columns (no row rewritten), one table, functions,
-- triggers; clear_all_user_data and the club_events kind list are replaced
-- (supersets). Re-runnable (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF
-- EXISTS). Production: needs 070, 075, 076 first, and the usual
-- pg_get_functiondef diff of clear_all_user_data against 071.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Owner columns
-- ----------------------------------------------------------------------------
-- ON DELETE RESTRICT, as teams.club_team_id (070): deleting a club team must
-- not silently turn its rows into someone's personal data.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'players', 'team_players', 'games', 'game_players', 'game_events', 'player_assessments',
    'game_tactical_data', 'playtime_plans', 'playtime_plan_links', 'playtime_game_subs',
    'training_sessions', 'player_adjustments'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS club_team_id uuid REFERENCES public.club_teams(id) ON DELETE RESTRICT', t);
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I (club_team_id) WHERE club_team_id IS NOT NULL', 'idx_' || t || '_club_team', t);
    EXECUTE format(
      'COMMENT ON COLUMN public.%I.club_team_id IS %L', t,
      'Club layer (077): the club team that owns this row. NULL = personal (unchanged). Set by club_link_own_team or derived for new records of a linked team; never set, changed or cleared by a client.');
  END LOOP;
END;
$$;

ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS taso_player_id text
  CHECK (taso_player_id IS NULL OR taso_player_id ~ '^[0-9A-Za-z_-]{1,32}$');

-- One person in a club team (owner decision 2026-12-05): when a second coach
-- links their team, a player who is already in the club team (same Taso
-- player, or same name + shirt number) keeps both rows (each coach's games
-- point at their own row) and both carry the same reference. Readers of the
-- club team count one player per reference:
--   coalesce(club_player_ref, 'taso:' || taso_player_id, 'p:' || user_id || ':' || id)
ALTER TABLE public.players
  ADD COLUMN IF NOT EXISTS club_player_ref text
  CHECK (club_player_ref IS NULL OR length(club_player_ref) <= 120);

COMMENT ON COLUMN public.players.club_player_ref IS
  'Club layer (077, owner decision 2026-12-05): the club-team identity of this player, shared by the rows of the same person recorded by different coaches. NULL = its own (taso:<id> or p:<user>:<id>). Server-written (club_link_own_team).';

COMMENT ON COLUMN public.players.taso_player_id IS
  'Club layer (077): the Taso player (club_team_players.taso_player_id of the player''s club team) this roster player is, confirmed by the coach. Server-written (club_link_own_team).';

-- ----------------------------------------------------------------------------
-- 2. Derivation helpers (internal: not callable by clients)
-- ----------------------------------------------------------------------------

-- The club team a NEW record of (p_user, p_team_id) belongs to: the team's
-- club_team_id while p_user still has access to that club team (club not
-- 'left'). NULL for a personal team or a coach who lost access.
CREATE OR REPLACE FUNCTION public.club_owner_for_team(p_user uuid, p_team_id text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT t.club_team_id
  FROM public.teams t
  JOIN public.team_access a ON a.club_team_id = t.club_team_id AND a.user_id = p_user
  JOIN public.club_teams ct ON ct.id = t.club_team_id
  JOIN public.clubs c ON c.id = ct.club_id
  WHERE t.user_id = p_user
    AND t.id = p_team_id
    AND c.status IN ('pilot', 'active', 'suspended');
$$;

-- The club team of a game (a child row follows its game).
CREATE OR REPLACE FUNCTION public.club_owner_for_game(p_user uuid, p_game_id text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT g.club_team_id FROM public.games g WHERE g.user_id = p_user AND g.id = p_game_id;
$$;

-- Writers that may set the column: the move RPC / the roster trigger (a
-- transaction-local flag they set and clear themselves; clients cannot call
-- set_config through PostgREST) and the service role (no end-user JWT).
CREATE OR REPLACE FUNCTION public.club_owner_writer()
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NULL
      OR coalesce(current_setting('matchops.club_move', true), '') = 'on';
$$;

-- ----------------------------------------------------------------------------
-- 3. Owner triggers ("from now on" + one-way pin)
-- ----------------------------------------------------------------------------

-- Tables with team_id: games, team_players, training_sessions, player_adjustments.
CREATE OR REPLACE FUNCTION public.club_owner_by_team()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.club_owner_writer() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.club_team_id IS NOT NULL OR NEW.team_id IS NOT DISTINCT FROM OLD.team_id THEN
      -- One-way: an owned row stays owned; an unmoved row stays personal.
      NEW.club_team_id := OLD.club_team_id;
      RETURN NEW;
    END IF;
  END IF;
  -- A new record, or a personal record put into another team: derived.
  NEW.club_team_id := public.club_owner_for_team(NEW.user_id, NEW.team_id);
  RETURN NEW;
END;
$$;

-- Tables with game_id: game_players, game_events, player_assessments,
-- game_tactical_data, playtime_plan_links, playtime_game_subs. Their rows are
-- deleted and re-inserted on every game save, so INSERT follows the game.
CREATE OR REPLACE FUNCTION public.club_owner_by_game()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.club_owner_writer() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.club_team_id := coalesce(OLD.club_team_id, public.club_owner_for_game(NEW.user_id, NEW.game_id));
    RETURN NEW;
  END IF;
  NEW.club_team_id := public.club_owner_for_game(NEW.user_id, NEW.game_id);
  RETURN NEW;
END;
$$;

-- playtime_plans: the plan's team is inside its JSON (data.teamId).
CREATE OR REPLACE FUNCTION public.club_owner_by_plan()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.club_owner_writer() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.club_team_id := OLD.club_team_id;
    RETURN NEW;
  END IF;
  NEW.club_team_id := CASE
    WHEN jsonb_typeof(NEW.data -> 'teamId') = 'string'
      THEN public.club_owner_for_team(NEW.user_id, NEW.data ->> 'teamId')
  END;
  RETURN NEW;
END;
$$;

-- players: never set by a client (a player joins a team through its roster
-- row, below, or the move RPC); taso_player_id is server-written too.
CREATE OR REPLACE FUNCTION public.club_owner_players()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.club_owner_writer() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.club_team_id := OLD.club_team_id;
    NEW.taso_player_id := OLD.taso_player_id;
    NEW.club_player_ref := OLD.club_player_ref;
  ELSE
    NEW.club_team_id := NULL;
    NEW.taso_player_id := NULL;
    NEW.club_player_ref := NULL;
  END IF;
  RETURN NEW;
END;
$$;

-- A roster row of a linked team hands its player to the team (the team's
-- roster is team data, plan 2.1). Only a personal player is taken; a player
-- already owned by another club team stays there.
CREATE OR REPLACE FUNCTION public.club_owner_roster_player()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_prev text := coalesce(current_setting('matchops.club_move', true), '');
BEGIN
  IF NEW.club_team_id IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('matchops.club_move', 'on', true);
  UPDATE public.players
     SET club_team_id = NEW.club_team_id
   WHERE user_id = NEW.user_id AND id = NEW.player_id AND club_team_id IS NULL;
  -- Back to the caller's value (a move RPC that inserts roster rows keeps its flag).
  PERFORM set_config('matchops.club_move', v_prev, true);
  RETURN NULL;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['games', 'team_players', 'training_sessions', 'player_adjustments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS club_owner ON public.%I', t);
    EXECUTE format('CREATE TRIGGER club_owner BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.club_owner_by_team()', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['game_players', 'game_events', 'player_assessments', 'game_tactical_data', 'playtime_plan_links', 'playtime_game_subs'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS club_owner ON public.%I', t);
    EXECUTE format('CREATE TRIGGER club_owner BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.club_owner_by_game()', t);
  END LOOP;
END;
$$;

DROP TRIGGER IF EXISTS club_owner ON public.playtime_plans;
CREATE TRIGGER club_owner BEFORE INSERT OR UPDATE ON public.playtime_plans
  FOR EACH ROW EXECUTE FUNCTION public.club_owner_by_plan();

DROP TRIGGER IF EXISTS club_owner ON public.players;
CREATE TRIGGER club_owner BEFORE INSERT OR UPDATE ON public.players
  FOR EACH ROW EXECUTE FUNCTION public.club_owner_players();

DROP TRIGGER IF EXISTS club_owner_roster_player ON public.team_players;
CREATE TRIGGER club_owner_roster_player AFTER INSERT ON public.team_players
  FOR EACH ROW EXECUTE FUNCTION public.club_owner_roster_player();

-- ----------------------------------------------------------------------------
-- 4. Event log: the 'team_linked' kind (076's list + one)
-- ----------------------------------------------------------------------------

ALTER TABLE public.club_events DROP CONSTRAINT IF EXISTS club_events_kind_check;
ALTER TABLE public.club_events ADD CONSTRAINT club_events_kind_check CHECK (kind IN (
  'key_added', 'key_changed', 'key_removed',
  'coach_invited', 'invitation_accepted', 'invitation_declined',
  'invitation_cancelled', 'invitation_expired',
  'coach_added', 'coach_removed', 'coach_left',
  'request_made', 'request_approved', 'request_rejected', 'request_withdrawn',
  'sync_run',
  'team_linked'));

-- ----------------------------------------------------------------------------
-- 5. The move RPC
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.club_link_own_team(
  p_team_id text,
  p_club_team_id uuid,
  p_mode text,
  p_player_links jsonb DEFAULT '[]'::jsonb,
  p_game_links jsonb DEFAULT '[]'::jsonb,
  p_dry_run boolean DEFAULT true
)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid       uuid := auth.uid();
  v_team      public.teams%ROWTYPE;
  v_club      uuid;
  v_today     date := (now() AT TIME ZONE 'Europe/Helsinki')::date;
  v_players   text[];
  v_games     text[];
  v_plans     text[] := '{}';
  v_sessions  text[];
  v_adjust    text[] := '{}';
  v_plinks    jsonb := coalesce(p_player_links, '[]'::jsonb);
  v_glinks    jsonb := coalesce(p_game_links, '[]'::jsonb);
  v_reports   integer;
  v_n         integer;
  v_changed   integer := 0;
  v_linked_now boolean := false;
  v_counts    jsonb;
  v_conflicts text[] := '{}';
  v_merges    jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('forward', 'history')
     OR jsonb_typeof(v_plinks) <> 'array' OR jsonb_typeof(v_glinks) <> 'array'
     OR jsonb_array_length(v_plinks) > 300 OR jsonb_array_length(v_glinks) > 500 THEN
    RETURN json_build_object('ok', false, 'error', 'invalid');
  END IF;
  -- Access first ('not_found' for a team the caller has nothing to do with),
  -- then the write rule (a suspended club is read-only, Q12).
  IF p_club_team_id IS NULL OR NOT public.club_team_has_access(p_club_team_id) THEN
    RETURN json_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF NOT public.club_team_can_write(p_club_team_id) THEN
    RETURN json_build_object('ok', false, 'error', 'paused');
  END IF;
  v_club := public.club_of_team(p_club_team_id);

  -- The club team row, then the team row, are locked for the rest of the
  -- transaction: two runs at once run one after the other - a retry while the
  -- first is still going, and two coaches linking into the same club team
  -- (each one's merge and conflict checks must see the other's moved rows).
  PERFORM 1 FROM public.club_teams WHERE id = p_club_team_id FOR UPDATE;
  SELECT * INTO v_team FROM public.teams
   WHERE user_id = v_uid AND id = p_team_id
   FOR UPDATE;
  IF NOT FOUND OR coalesce(v_team.archived, false) THEN
    RETURN json_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF v_team.club_team_id IS NOT NULL AND v_team.club_team_id <> p_club_team_id THEN
    RETURN json_build_object('ok', false, 'error', 'already_linked');
  END IF;
  IF EXISTS (SELECT 1 FROM public.teams
              WHERE user_id = v_uid AND club_team_id = p_club_team_id AND id <> p_team_id) THEN
    RETURN json_build_object('ok', false, 'error', 'other_team_linked');
  END IF;

  -- What moves (scope).
  v_players := ARRAY(SELECT DISTINCT tp.player_id FROM public.team_players tp
                      JOIN public.players p ON p.user_id = tp.user_id AND p.id = tp.player_id
                      WHERE tp.user_id = v_uid AND tp.team_id = p_team_id);
  v_games := ARRAY(SELECT g.id FROM public.games g
                    WHERE g.user_id = v_uid AND g.team_id = p_team_id
                      AND (p_mode = 'history' OR g.game_date >= v_today));
  v_sessions := ARRAY(SELECT s.id FROM public.training_sessions s
                       WHERE s.user_id = v_uid AND s.team_id = p_team_id
                         AND (p_mode = 'history' OR s.session_date >= v_today));
  IF p_mode = 'history' THEN
    v_plans := ARRAY(SELECT pl.id FROM public.playtime_plans pl
                      WHERE pl.user_id = v_uid
                        AND (pl.data ->> 'teamId' = p_team_id
                             OR pl.id IN (SELECT l.plan_id FROM public.playtime_plan_links l
                                           WHERE l.user_id = v_uid AND l.game_id = ANY (v_games))));
    v_adjust := ARRAY(SELECT a.id FROM public.player_adjustments a
                       WHERE a.user_id = v_uid AND a.team_id = p_team_id);
  END IF;

  -- Player matches: a roster player (personal or already this team's) to a
  -- current Taso player of this club team; each on both sides once; never a
  -- Taso player already linked to another of the coach's players.
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_plinks) e
     WHERE jsonb_typeof(e) <> 'object'
        OR NOT coalesce(e ->> 'player_id' = ANY (v_players), false)
        OR NOT EXISTS (SELECT 1 FROM public.club_team_players c
                        WHERE c.club_team_id = p_club_team_id AND c.taso_player_id = e ->> 'taso_player_id'
                          AND c.removed_at IS NULL)
        OR EXISTS (SELECT 1 FROM public.players p
                    WHERE p.user_id = v_uid AND p.id = e ->> 'player_id'
                      AND p.club_team_id IS NOT NULL AND p.club_team_id <> p_club_team_id)
        OR EXISTS (SELECT 1 FROM public.players p
                    WHERE p.user_id = v_uid AND p.taso_player_id = e ->> 'taso_player_id'
                      AND p.id <> e ->> 'player_id')
  ) OR (SELECT count(DISTINCT e ->> 'player_id') <> count(*) OR count(DISTINCT e ->> 'taso_player_id') <> count(*)
          FROM jsonb_array_elements(v_plinks) e) THEN
    RETURN json_build_object('ok', false, 'error', 'bad_link');
  END IF;

  -- A second coach (owner decision 2026-12-05): the club team may already hold
  -- games recorded by another coach (or the caller's earlier link). A game of
  -- this move that is the same match as one already in the club team (same
  -- Taso match, or same date + opponent) is a CONFLICT: the club team keeps
  -- its game, this one does not move and stays the caller's own (nothing is
  -- deleted or overwritten). The caller sees the list in the summary.
  v_conflicts := ARRAY(
    SELECT g.id FROM public.games g
     WHERE g.user_id = v_uid AND g.id = ANY (v_games)
       AND EXISTS (
         SELECT 1 FROM public.games x
          WHERE x.club_team_id = p_club_team_id
            AND NOT (x.user_id = v_uid AND x.id = ANY (v_games))
            AND (
              (x.taso_match_id IS NOT NULL AND x.taso_match_id = coalesce(
                 g.taso_match_id,
                 (SELECT e ->> 'taso_match_id' FROM jsonb_array_elements(v_glinks) e WHERE e ->> 'game_id' = g.id LIMIT 1)))
              OR (x.game_date = g.game_date
                  AND lower(btrim(regexp_replace(coalesce(x.opponent_name, ''), '\s+', ' ', 'g')))
                    = lower(btrim(regexp_replace(coalesce(g.opponent_name, ''), '\s+', ' ', 'g')))
                  AND btrim(coalesce(g.opponent_name, '')) <> ''))));
  IF cardinality(v_conflicts) > 0 THEN
    v_games := ARRAY(SELECT x FROM unnest(v_games) x WHERE x <> ALL (v_conflicts));
    v_glinks := coalesce((SELECT jsonb_agg(e) FROM jsonb_array_elements(v_glinks) e
                           WHERE NOT coalesce(e ->> 'game_id' = ANY (v_conflicts), false)), '[]'::jsonb);
  END IF;

  -- Game matches: a moved game to a fixture of this club team; each once; a
  -- game already linked to another fixture, or a fixture another of the
  -- coach's games already has, is refused (no duplicates).
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_glinks) e
     WHERE jsonb_typeof(e) <> 'object'
        OR NOT coalesce(e ->> 'game_id' = ANY (v_games), false)
        OR NOT EXISTS (SELECT 1 FROM public.club_fixtures f
                        WHERE f.club_team_id = p_club_team_id AND f.taso_match_id = e ->> 'taso_match_id')
        OR EXISTS (SELECT 1 FROM public.games g
                    WHERE g.user_id = v_uid AND g.id = e ->> 'game_id'
                      AND g.taso_match_id IS NOT NULL AND g.taso_match_id <> e ->> 'taso_match_id')
        OR EXISTS (SELECT 1 FROM public.games g
                    WHERE g.user_id = v_uid AND g.taso_match_id = e ->> 'taso_match_id' AND g.id <> e ->> 'game_id')
  ) OR (SELECT count(DISTINCT e ->> 'game_id') <> count(*) OR count(DISTINCT e ->> 'taso_match_id') <> count(*)
          FROM jsonb_array_elements(v_glinks) e) THEN
    RETURN json_build_object('ok', false, 'error', 'bad_link');
  END IF;

  -- Players already in the club team (owner decision 2026-12-05): a moved
  -- player is the same person as a club-team player of another row when they
  -- share the Taso player (confirmed link, or already on the row), or else
  -- when name and shirt number are both equal (a missing number never
  -- matches; "#7", "07" and "7" are one shirt, as in the app). Exactly one
  -- person must match; otherwise the player is new.
  -- Both rows stay (each coach's games point at their own row); they get the
  -- same club_player_ref, so the club team counts one player.
  WITH mine AS (
    SELECT p.id, p.club_player_ref,
           coalesce((SELECT e ->> 'taso_player_id' FROM jsonb_array_elements(v_plinks) e WHERE e ->> 'player_id' = p.id LIMIT 1),
                    p.taso_player_id) AS tid,
           lower(btrim(regexp_replace(coalesce(p.name, ''), '\s+', ' ', 'g'))) AS nm,
           nullif(regexp_replace(regexp_replace(lower(btrim(coalesce(p.jersey_number, ''))), '^#', ''), '^0+(?=[0-9])', ''), '') AS no
      FROM public.players p
     WHERE p.user_id = v_uid AND p.id = ANY (v_players)
  ), theirs AS (
    SELECT coalesce(x.club_player_ref, 'taso:' || x.taso_player_id, 'p:' || x.user_id::text || ':' || x.id) AS ref,
           x.user_id, x.id, x.taso_player_id AS tid,
           lower(btrim(regexp_replace(coalesce(x.name, ''), '\s+', ' ', 'g'))) AS nm,
           nullif(regexp_replace(regexp_replace(lower(btrim(coalesce(x.jersey_number, ''))), '^#', ''), '^0+(?=[0-9])', ''), '') AS no
      FROM public.players x
     WHERE x.club_team_id = p_club_team_id
       AND NOT (x.user_id = v_uid AND x.id = ANY (v_players))
  ), cand AS (
    SELECT m.id,
           (SELECT array_agg(DISTINCT t.ref) FROM theirs t WHERE m.tid IS NOT NULL AND t.tid = m.tid) AS by_taso,
           (SELECT array_agg(DISTINCT t.ref) FROM theirs t
             WHERE m.no IS NOT NULL AND t.no = m.no AND t.nm = m.nm AND m.nm <> ''
               AND (m.tid IS NULL OR t.tid IS NULL OR t.tid = m.tid)) AS by_name
      FROM mine m
     WHERE m.club_player_ref IS NULL
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('player_id', c.id,
           'ref', CASE WHEN cardinality(c.by_taso) = 1 THEN c.by_taso[1] ELSE c.by_name[1] END)), '[]'::jsonb)
    INTO v_merges
    FROM cand c
   WHERE cardinality(c.by_taso) = 1 OR (c.by_taso IS NULL AND cardinality(c.by_name) = 1);

  -- Reports that move: game reports (notes) of the moved games, day reports of the moved plans.
  v_reports := (SELECT count(*) FROM public.games g
                 WHERE g.user_id = v_uid AND g.id = ANY (v_games) AND nullif(trim(coalesce(g.game_notes, '')), '') IS NOT NULL)
             + (SELECT count(*) FROM public.playtime_plans pl
                 WHERE pl.user_id = v_uid AND pl.id = ANY (v_plans) AND nullif(trim(coalesce(pl.data ->> 'dayReport', '')), '') IS NOT NULL);

  v_counts := jsonb_build_object(
    'mode', p_mode,
    'players', cardinality(v_players),
    'games', cardinality(v_games),
    'plans', cardinality(v_plans),
    'sessions', cardinality(v_sessions),
    'adjustments', cardinality(v_adjust),
    'reports', v_reports,
    'player_links', jsonb_array_length(v_plinks),
    'fixture_links', jsonb_array_length(v_glinks),
    -- Rows of the scope still personal (0 on a rerun: nothing more moves).
    'to_move', (SELECT count(*) FROM public.players WHERE user_id = v_uid AND id = ANY (v_players) AND club_team_id IS NULL)
             + (SELECT count(*) FROM public.games WHERE user_id = v_uid AND id = ANY (v_games) AND club_team_id IS NULL)
             + (SELECT count(*) FROM public.playtime_plans WHERE user_id = v_uid AND id = ANY (v_plans) AND club_team_id IS NULL)
             + (SELECT count(*) FROM public.training_sessions WHERE user_id = v_uid AND id = ANY (v_sessions) AND club_team_id IS NULL)
             + (SELECT count(*) FROM public.player_adjustments WHERE user_id = v_uid AND id = ANY (v_adjust) AND club_team_id IS NULL),
    'team_linked', v_team.club_team_id IS NOT NULL,
    -- Already in the club team: players that join an existing person, games
    -- that stay the caller's own because the club team has the same match.
    'merged_player_ids', (SELECT coalesce(jsonb_agg(m ->> 'player_id'), '[]'::jsonb) FROM jsonb_array_elements(v_merges) m),
    'conflict_game_ids', to_jsonb(v_conflicts)
  );

  IF p_dry_run THEN
    RETURN (v_counts || jsonb_build_object('ok', true, 'dry_run', true))::json;
  END IF;

  IF NOT public.check_rate_limit('club-link:' || v_uid::text, 3600000, 20) THEN
    RETURN json_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  PERFORM set_config('matchops.club_move', 'on', true);

  IF v_team.club_team_id IS NULL THEN
    -- 070's guard lets the caller set NULL -> a club team it may write.
    UPDATE public.teams SET club_team_id = p_club_team_id WHERE user_id = v_uid AND id = p_team_id AND club_team_id IS NULL;
    v_linked_now := true;
  END IF;

  UPDATE public.players SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND id = ANY (v_players) AND club_team_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_changed := v_changed + v_n;
  UPDATE public.team_players SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND team_id = p_team_id AND club_team_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_changed := v_changed + v_n;

  UPDATE public.games SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND id = ANY (v_games) AND club_team_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_changed := v_changed + v_n;
  UPDATE public.game_players SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND game_id = ANY (v_games) AND club_team_id IS NULL;
  UPDATE public.game_events SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND game_id = ANY (v_games) AND club_team_id IS NULL;
  UPDATE public.player_assessments SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND game_id = ANY (v_games) AND club_team_id IS NULL;
  UPDATE public.game_tactical_data SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND game_id = ANY (v_games) AND club_team_id IS NULL;
  UPDATE public.playtime_plan_links SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND game_id = ANY (v_games) AND club_team_id IS NULL;
  UPDATE public.playtime_game_subs SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND game_id = ANY (v_games) AND club_team_id IS NULL;

  UPDATE public.playtime_plans SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND id = ANY (v_plans) AND club_team_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_changed := v_changed + v_n;
  UPDATE public.training_sessions SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND id = ANY (v_sessions) AND club_team_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_changed := v_changed + v_n;
  UPDATE public.player_adjustments SET club_team_id = p_club_team_id
   WHERE user_id = v_uid AND id = ANY (v_adjust) AND club_team_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_changed := v_changed + v_n;

  -- The same person: freeze the existing row's identity, then share it.
  UPDATE public.players x SET club_player_ref = m ->> 'ref'
    FROM jsonb_array_elements(v_merges) m
   WHERE x.club_team_id = p_club_team_id AND x.club_player_ref IS NULL
     AND coalesce('taso:' || x.taso_player_id, 'p:' || x.user_id::text || ':' || x.id) = m ->> 'ref'
     AND NOT (x.user_id = v_uid AND x.id = ANY (v_players));
  UPDATE public.players p SET club_player_ref = m ->> 'ref'
    FROM jsonb_array_elements(v_merges) m
   WHERE p.user_id = v_uid AND p.id = m ->> 'player_id' AND p.club_player_ref IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_changed := v_changed + v_n;

  -- Confirmed matches (unchanged values are not rewritten: a rerun is a no-op).
  UPDATE public.players p SET taso_player_id = e ->> 'taso_player_id'
    FROM jsonb_array_elements(v_plinks) e
   WHERE p.user_id = v_uid AND p.id = e ->> 'player_id'
     AND p.taso_player_id IS DISTINCT FROM e ->> 'taso_player_id';
  GET DIAGNOSTICS v_n = ROW_COUNT; v_changed := v_changed + v_n;
  UPDATE public.games g SET taso_match_id = e ->> 'taso_match_id'
    FROM jsonb_array_elements(v_glinks) e
   WHERE g.user_id = v_uid AND g.id = e ->> 'game_id' AND g.taso_match_id IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT; v_changed := v_changed + v_n;

  PERFORM set_config('matchops.club_move', '', true);

  IF v_linked_now OR v_changed > 0 THEN
    PERFORM public.club_event_log(v_club, 'team_linked', v_uid, p_club_team_id, NULL, NULL,
      jsonb_build_object(
        'mode', p_mode,
        'players', cardinality(v_players),
        'games', cardinality(v_games),
        'plans', cardinality(v_plans),
        'sessions', cardinality(v_sessions),
        'fixture_links', jsonb_array_length(v_glinks),
        'merged_players', jsonb_array_length(v_merges),
        'conflict_games', cardinality(v_conflicts)));
  END IF;

  RETURN (v_counts || jsonb_build_object('ok', true, 'dry_run', false, 'changed', v_changed, 'linked_now', v_linked_now))::json;
END;
$$;

COMMENT ON FUNCTION public.club_link_own_team(text, uuid, text, jsonb, jsonb, boolean) IS
  'Club layer (077, plan 2.2 / 7.8): link the caller''s own team to a club team they may write and move its rows to the team (forward: team, roster, upcoming games and sessions; history: also all games, plans, sessions, adjustments). One transaction, idempotent, one-way. A second coach merges: same person shares players.club_player_ref, same match stays the caller''s own (conflict_game_ids). p_dry_run answers the summary only.';

-- ----------------------------------------------------------------------------
-- 6. Account deletion keeps club-team data (plan 4.4)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.club_team_kept_rows (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_team_id uuid NOT NULL REFERENCES public.club_teams(id) ON DELETE CASCADE,
  source_table text NOT NULL CHECK (source_table IN (
                 'teams', 'players', 'team_players', 'games', 'game_players', 'game_events',
                 'player_assessments', 'game_tactical_data', 'playtime_plans', 'playtime_plan_links',
                 'playtime_game_subs', 'training_sessions', 'player_adjustments')),
  row_id       text NOT NULL,
  -- The row as it was, WITHOUT user_id: made by a former coach.
  data         jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  reason       text NOT NULL DEFAULT 'account_deleted' CHECK (reason IN ('account_deleted')),
  kept_at      timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.club_team_kept_rows IS
  'Club layer (077, plan 4.4, owner decision 2026-12-04): club-team rows of a deleted coach account, kept with the team ("made by a former coach"; no creator id). Written only by the auth.users delete trigger; read by the team''s coaches and the club''s club users; deleted with the club team.';

CREATE INDEX IF NOT EXISTS idx_club_team_kept_rows_team ON public.club_team_kept_rows (club_team_id, source_table);

ALTER TABLE public.club_team_kept_rows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.club_team_kept_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.club_team_kept_rows TO authenticated;

DROP POLICY IF EXISTS "Team coaches and club users read kept rows" ON public.club_team_kept_rows;
CREATE POLICY "Team coaches and club users read kept rows"
  ON public.club_team_kept_rows FOR SELECT
  TO authenticated
  USING (public.club_team_has_access(club_team_id) OR public.club_team_is_admin(club_team_id));

CREATE OR REPLACE FUNCTION public.club_keep_team_rows_on_account_delete()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  t text;
BEGIN
  -- Rows keyed by id; the three game_id-keyed tables use game_id as row id.
  FOREACH t IN ARRAY ARRAY[
    'teams', 'players', 'team_players', 'games', 'game_players', 'game_events', 'player_assessments',
    'playtime_plans', 'training_sessions', 'player_adjustments'
  ] LOOP
    EXECUTE format(
      'INSERT INTO public.club_team_kept_rows (club_team_id, source_table, row_id, data)
       SELECT r.club_team_id, %L, r.id, to_jsonb(r) - ''user_id''
         FROM public.%I r
        WHERE r.user_id = $1 AND r.club_team_id IS NOT NULL', t, t)
    USING OLD.id;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['game_tactical_data', 'playtime_plan_links', 'playtime_game_subs'] LOOP
    EXECUTE format(
      'INSERT INTO public.club_team_kept_rows (club_team_id, source_table, row_id, data)
       SELECT r.club_team_id, %L, r.game_id, to_jsonb(r) - ''user_id''
         FROM public.%I r
        WHERE r.user_id = $1 AND r.club_team_id IS NOT NULL', t, t)
    USING OLD.id;
  END LOOP;
  RETURN OLD;
END;
$$;

-- BEFORE the row goes: the ON DELETE CASCADE of every user table runs after.
-- Any deletion path (delete-account Edge Function, dashboard, SQL) passes here.
DROP TRIGGER IF EXISTS club_keep_team_rows ON auth.users;
CREATE TRIGGER club_keep_team_rows BEFORE DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.club_keep_team_rows_on_account_delete();

-- ----------------------------------------------------------------------------
-- 7. clear_all_user_data skips team-owned rows (071 verbatim + the filters)
-- ----------------------------------------------------------------------------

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
$$;

-- Restrict execute to authenticated users only
REVOKE ALL ON FUNCTION clear_all_user_data FROM PUBLIC;
GRANT EXECUTE ON FUNCTION clear_all_user_data TO authenticated;

-- ----------------------------------------------------------------------------
-- Grants
-- ----------------------------------------------------------------------------

REVOKE EXECUTE ON FUNCTION public.club_owner_for_team(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_owner_for_game(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_owner_writer() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_owner_by_team() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_owner_by_game() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_owner_by_plan() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_owner_players() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_owner_roster_player() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_keep_team_rows_on_account_delete() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_link_own_team(text, uuid, text, jsonb, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_link_own_team(text, uuid, text, jsonb, jsonb, boolean) TO authenticated;
