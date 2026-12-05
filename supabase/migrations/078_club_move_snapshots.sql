-- ============================================================================
-- 078: club layer - the pre-move snapshot (server-side backup before a move)
-- ============================================================================
-- Owner decision 2026-12-05, docs/03-active-plans/club-layer-plan.md section
-- 13 ("Requirement (3): automatic backup before a one-way history move").
-- Builds on 077 (club_link_own_team). Staging only, behind the `club_layer`
-- account flag.
--
-- 1. club_move_snapshots: every row a link run re-owns or relinks, as it was
--    just before the move (the whole row, the coach's own data), plus the
--    counts the coach confirmed. Readable ONLY by MatchOps support (service
--    role): RLS on, no policy, every client grant revoked - the coach, the
--    co-coaches and the club user all get nothing. Used only to undo a
--    mistaken move (club_move_snapshot_restore, below).
-- 2. club_link_own_team: 077's body verbatim plus the snapshot, written in
--    the same transaction BEFORE the first UPDATE (a failed snapshot insert
--    rolls the whole move back). Both modes are snapshotted ("vain tästä
--    eteenpäin" re-owns the team, roster and upcoming records one-way too).
--    A dry run and a rerun that changes nothing write none. The answer says
--    whether one was taken ('snapshot').
-- 3. Retention: 90 days, then pg_cron deletes it daily
--    (club_move_snapshots_cleanup). Deleted at once with the coach's account
--    (user_id ON DELETE CASCADE; the moved data itself stays with the club
--    team, 077's club_team_kept_rows).
-- 4. club_move_snapshot_restore(snapshot id): support's undo. Puts every
--    snapshotted row back as the coach's personal data (owner column, Taso
--    links and the shared player identity as they were); edits made after
--    the move stay. Service role only.
--
-- Additive: one new table, functions, one cron job; club_link_own_team
-- replaced (a superset). Re-runnable. Production: needs 077 first; add the
-- cron job to the production step list (plan 6.1).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.club_move_snapshots (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The coach whose rows moved; the snapshot goes with the account.
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- No FK: the undo copy does not depend on the club team still existing.
  club_team_id uuid NOT NULL,
  team_id      text NOT NULL,
  mode         text NOT NULL CHECK (mode IN ('forward', 'history')),
  -- The summary the coach confirmed (the dry run's counts).
  counts       jsonb NOT NULL CHECK (jsonb_typeof(counts) = 'object'),
  row_count    integer NOT NULL CHECK (row_count > 0),
  -- {table: [row, ...]}, each row exactly as it was before the move.
  rows         jsonb NOT NULL CHECK (jsonb_typeof(rows) = 'object'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  restored_at  timestamptz
);

COMMENT ON TABLE public.club_move_snapshots IS
  'Club layer (078, plan section 13 requirement 3, owner decision 2026-12-05): the rows a club_link_own_team run re-owned, as they were before. Service role only (support undo). Kept 90 days (pg_cron), deleted with the account.';

CREATE INDEX IF NOT EXISTS idx_club_move_snapshots_user ON public.club_move_snapshots (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_club_move_snapshots_created ON public.club_move_snapshots (created_at);

ALTER TABLE public.club_move_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.club_move_snapshots FROM PUBLIC, anon, authenticated;
-- No policy on purpose: no client reads or writes it.

-- ----------------------------------------------------------------------------
-- The move RPC with the snapshot (077 verbatim + the snapshot block)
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
  v_snapshot  jsonb;
  v_snap_rows integer;
  v_snap_id   uuid;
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

  -- 078: the PRE-MOVE SNAPSHOT (club-layer-plan.md section 13, requirement
  -- 3). Every row this run is about to re-own or relink, exactly as it is now,
  -- written BEFORE any UPDATE in the same transaction: if the insert fails,
  -- nothing moves. Only what this run changes is captured, so a rerun that
  -- changes nothing writes no snapshot.
  v_snapshot := jsonb_strip_nulls(jsonb_build_object(
    'teams', CASE WHEN v_team.club_team_id IS NULL THEN jsonb_build_array(to_jsonb(v_team)) END,
    'players', (SELECT jsonb_agg(to_jsonb(p)) FROM public.players p
                 WHERE p.user_id = v_uid AND p.id = ANY (v_players)
                   AND (p.club_team_id IS NULL
                        OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_plinks) e
                                    WHERE e ->> 'player_id' = p.id AND p.taso_player_id IS DISTINCT FROM e ->> 'taso_player_id')
                        OR (p.club_player_ref IS NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_merges) m WHERE m ->> 'player_id' = p.id)))),
    'team_players', (SELECT jsonb_agg(to_jsonb(r)) FROM public.team_players r
                      WHERE r.user_id = v_uid AND r.team_id = p_team_id AND r.club_team_id IS NULL),
    'games', (SELECT jsonb_agg(to_jsonb(g)) FROM public.games g
               WHERE g.user_id = v_uid AND g.id = ANY (v_games)
                 AND (g.club_team_id IS NULL
                      OR (g.taso_match_id IS NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_glinks) e WHERE e ->> 'game_id' = g.id)))),
    'game_players', (SELECT jsonb_agg(to_jsonb(r)) FROM public.game_players r
                      WHERE r.user_id = v_uid AND r.game_id = ANY (v_games) AND r.club_team_id IS NULL),
    'game_events', (SELECT jsonb_agg(to_jsonb(r)) FROM public.game_events r
                     WHERE r.user_id = v_uid AND r.game_id = ANY (v_games) AND r.club_team_id IS NULL),
    'player_assessments', (SELECT jsonb_agg(to_jsonb(r)) FROM public.player_assessments r
                            WHERE r.user_id = v_uid AND r.game_id = ANY (v_games) AND r.club_team_id IS NULL),
    'game_tactical_data', (SELECT jsonb_agg(to_jsonb(r)) FROM public.game_tactical_data r
                            WHERE r.user_id = v_uid AND r.game_id = ANY (v_games) AND r.club_team_id IS NULL),
    'playtime_plan_links', (SELECT jsonb_agg(to_jsonb(r)) FROM public.playtime_plan_links r
                             WHERE r.user_id = v_uid AND r.game_id = ANY (v_games) AND r.club_team_id IS NULL),
    'playtime_game_subs', (SELECT jsonb_agg(to_jsonb(r)) FROM public.playtime_game_subs r
                            WHERE r.user_id = v_uid AND r.game_id = ANY (v_games) AND r.club_team_id IS NULL),
    'playtime_plans', (SELECT jsonb_agg(to_jsonb(r)) FROM public.playtime_plans r
                        WHERE r.user_id = v_uid AND r.id = ANY (v_plans) AND r.club_team_id IS NULL),
    'training_sessions', (SELECT jsonb_agg(to_jsonb(r)) FROM public.training_sessions r
                           WHERE r.user_id = v_uid AND r.id = ANY (v_sessions) AND r.club_team_id IS NULL),
    'player_adjustments', (SELECT jsonb_agg(to_jsonb(r)) FROM public.player_adjustments r
                            WHERE r.user_id = v_uid AND r.id = ANY (v_adjust) AND r.club_team_id IS NULL)
  ));
  v_snap_rows := (SELECT coalesce(sum(jsonb_array_length(v)), 0) FROM jsonb_each(v_snapshot) AS x(k, v));
  IF v_snap_rows > 0 THEN
    INSERT INTO public.club_move_snapshots (user_id, club_team_id, team_id, mode, counts, row_count, rows)
    VALUES (v_uid, p_club_team_id, p_team_id, p_mode, v_counts, v_snap_rows, v_snapshot)
    RETURNING id INTO v_snap_id;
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

  RETURN (v_counts || jsonb_build_object('ok', true, 'dry_run', false, 'changed', v_changed, 'linked_now', v_linked_now,
                                         'snapshot', v_snap_id IS NOT NULL))::json;
END;
$$;

COMMENT ON FUNCTION public.club_link_own_team(text, uuid, text, jsonb, jsonb, boolean) IS
  'Club layer (077 + 078, plan 2.2 / 7.8 / 13): link the caller''s own team to a club team they may write and move its rows to the team (forward: team, roster, upcoming games and sessions; history: also all games, plans, sessions, adjustments). One transaction, idempotent, one-way; a pre-move snapshot (club_move_snapshots) is written before the first update. A second coach merges: same person shares players.club_player_ref, same match stays the caller''s own (conflict_game_ids). p_dry_run answers the summary only.';

REVOKE EXECUTE ON FUNCTION public.club_link_own_team(text, uuid, text, jsonb, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_link_own_team(text, uuid, text, jsonb, jsonb, boolean) TO authenticated;

-- ----------------------------------------------------------------------------
-- Retention: 90 days
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.club_move_snapshots_cleanup()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_n integer;
BEGIN
  DELETE FROM public.club_move_snapshots WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('club-move-snapshots-retention', '25 3 * * *', 'SELECT public.club_move_snapshots_cleanup()');
  END IF;
END;
$$;

-- ----------------------------------------------------------------------------
-- Support's undo: back to personal data
-- ----------------------------------------------------------------------------
-- Run as the service role (Management API / SQL editor; no end-user JWT, so
-- the 070 / 077 guards let it clear the owner column). For every snapshotted
-- row that still exists: club_team_id back to the snapshot's value (NULL),
-- and the Taso links / shared player identity back to what they were. Other
-- columns keep their current value (edits made after the move are not lost).
-- A game's child rows follow their game. Returns the number of rows put back.

CREATE OR REPLACE FUNCTION public.club_move_snapshot_restore(p_snapshot_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s       public.club_move_snapshots%ROWTYPE;
  v_n     integer := 0;
  v_k     integer;
  v_games text[];
  t       text;
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL THEN
    RAISE EXCEPTION 'support only' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.club_move_snapshots WHERE id = p_snapshot_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'snapshot not found';
  END IF;

  UPDATE public.teams x SET club_team_id = r.club_team_id
    FROM jsonb_populate_recordset(NULL::public.teams, coalesce(s.rows -> 'teams', '[]')) r
   WHERE x.user_id = s.user_id AND x.id = r.id;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;

  UPDATE public.players x SET club_team_id = r.club_team_id, taso_player_id = r.taso_player_id, club_player_ref = r.club_player_ref
    FROM jsonb_populate_recordset(NULL::public.players, coalesce(s.rows -> 'players', '[]')) r
   WHERE x.user_id = s.user_id AND x.id = r.id;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;

  UPDATE public.games x SET club_team_id = r.club_team_id, taso_match_id = r.taso_match_id
    FROM jsonb_populate_recordset(NULL::public.games, coalesce(s.rows -> 'games', '[]')) r
   WHERE x.user_id = s.user_id AND x.id = r.id;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;

  -- Child rows follow their game: every child row of a restored game (also
  -- ones re-saved since the move) is personal again.
  v_games := ARRAY(SELECT r ->> 'id' FROM jsonb_array_elements(coalesce(s.rows -> 'games', '[]')) r
                    WHERE r ->> 'club_team_id' IS NULL);
  FOREACH t IN ARRAY ARRAY['game_players', 'game_events', 'player_assessments', 'game_tactical_data',
                           'playtime_plan_links', 'playtime_game_subs'] LOOP
    EXECUTE format('UPDATE public.%I SET club_team_id = NULL WHERE user_id = $1 AND game_id = ANY ($2) AND club_team_id IS NOT NULL', t)
      USING s.user_id, v_games;
    GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  END LOOP;

  FOREACH t IN ARRAY ARRAY['team_players', 'playtime_plans', 'training_sessions', 'player_adjustments'] LOOP
    EXECUTE format(
      'UPDATE public.%1$I x SET club_team_id = NULL
         FROM jsonb_array_elements($2) r
        WHERE x.user_id = $1 AND x.id = r ->> ''id'' AND r ->> ''club_team_id'' IS NULL AND x.club_team_id IS NOT NULL', t)
      USING s.user_id, coalesce(s.rows -> t, '[]'::jsonb);
    GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  END LOOP;

  UPDATE public.club_move_snapshots SET restored_at = now() WHERE id = p_snapshot_id;
  RETURN v_n;
END;
$$;

COMMENT ON FUNCTION public.club_move_snapshot_restore(uuid) IS
  'Club layer (078): support''s undo of a club_link_own_team run from its pre-move snapshot; the rows become the coach''s personal data again. Service role only.';

REVOKE EXECUTE ON FUNCTION public.club_move_snapshots_cleanup() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_move_snapshot_restore(uuid) FROM PUBLIC, anon, authenticated;
