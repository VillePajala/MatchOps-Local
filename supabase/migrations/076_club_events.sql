-- =============================================================================
-- 076: club event log (club layer phase 1, part 4 follow-up; owner decision
-- 2026-12-04, club-layer-plan.md 6.6 / 7.1 "Tapahtumat").
--
-- One row per thing that happened in a club, for the club user's view in
-- Seuran hallinta, newest first:
--   key_added / key_changed / key_removed           (club_taso_keys)
--   coach_invited / invitation_accepted / invitation_declined /
--   invitation_cancelled / invitation_expired         (club_invitations)
--   coach_added (operator) / coach_removed / coach_left (team_access)
--   request_made / request_approved / request_rejected /
--   request_withdrawn                                 (team_access_requests)
--   sync_run (outcome, error kind, counts)            (club_sync_runs)
--
-- What is NOT in it: player data, the key or anything derived from it, Taso
-- payloads. A row holds ids (actor, team, target user), the invited email for
-- invitation rows (the club user typed it), and for sync runs only numbers and
-- fixed codes. Names are resolved at read time.
--
-- Writes: ONLY the SECURITY DEFINER trigger functions below (no client grant,
-- no RPC that takes an event from a client). Triggers, so 074's and 075's RPCs
-- are not rewritten. Read: get_club_events(), club users of the club only.
--
-- Retention: 12 months - club_events_cleanup(), scheduled daily by pg_cron
-- where pg_cron is enabled (guarded below; staging only today, see the plan
-- for the production step). A deleted club takes its events with it.
--
-- Additive and re-runnable. Separate from 075 so 075 (already on staging and
-- smoke-tested) is not re-applied.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.club_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id        uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  at             timestamptz NOT NULL DEFAULT now(),
  kind           text NOT NULL CHECK (kind IN (
                   'key_added', 'key_changed', 'key_removed',
                   'coach_invited', 'invitation_accepted', 'invitation_declined',
                   'invitation_cancelled', 'invitation_expired',
                   'coach_added', 'coach_removed', 'coach_left',
                   'request_made', 'request_approved', 'request_rejected', 'request_withdrawn',
                   'sync_run')),
  -- Plain ids, no FKs: an account or team deleted later must not block or
  -- cascade the log; the reader shows "removed" for an id that is gone.
  actor_id       uuid,
  club_team_id   uuid,
  target_user_id uuid,
  target_email   text CHECK (target_email IS NULL OR length(target_email) <= 320),
  detail         jsonb CHECK (detail IS NULL OR jsonb_typeof(detail) = 'object')
);

COMMENT ON TABLE public.club_events IS
  'Club layer (076): the club event log for Seuran hallinta. Written only by SECURITY DEFINER trigger functions; read through get_club_events (club users). No player data, no key material. Kept 12 months (club_events_cleanup).';

CREATE INDEX IF NOT EXISTS idx_club_events_club_at ON public.club_events (club_id, at DESC);

ALTER TABLE public.club_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.club_events FROM PUBLIC, anon, authenticated;
-- No client grant and no policy: the only read path is get_club_events().

-- ----------------------------------------------------------------------------
-- The one writer
-- ----------------------------------------------------------------------------

-- The actor: an explicit one, else a service-side function's
-- `matchops.club_actor` setting (transaction-local), else the signed-in caller.
CREATE OR REPLACE FUNCTION public.club_event_log(
  p_club_id uuid,
  p_kind text,
  p_actor uuid DEFAULT NULL,
  p_club_team_id uuid DEFAULT NULL,
  p_target_user uuid DEFAULT NULL,
  p_target_email text DEFAULT NULL,
  p_detail jsonb DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := p_actor;
  v_setting text;
BEGIN
  IF v_actor IS NULL THEN
    v_setting := nullif(current_setting('matchops.club_actor', true), '');
    IF v_setting ~ '^[0-9a-fA-F-]{36}$' THEN
      v_actor := v_setting::uuid;
    ELSE
      v_actor := (SELECT auth.uid());
    END IF;
  END IF;
  -- A club being deleted cascades its rows; their triggers must not log
  -- (the club, and with it its log, is gone).
  INSERT INTO public.club_events (club_id, kind, actor_id, club_team_id, target_user_id, target_email, detail)
  SELECT p_club_id, p_kind, v_actor, p_club_team_id, p_target_user, left(p_target_email, 320), p_detail
  WHERE EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_of_team(p_club_team_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT club_id FROM public.club_teams WHERE id = p_club_team_id;
$$;

-- ----------------------------------------------------------------------------
-- Triggers
-- ----------------------------------------------------------------------------

-- The Taso key: added, changed (set_at moves only when a key is saved), removed.
CREATE OR REPLACE FUNCTION public.club_events_on_taso_key()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.club_event_log(NEW.club_id, 'key_added', NEW.set_by);
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.set_at IS DISTINCT FROM OLD.set_at THEN
      PERFORM public.club_event_log(NEW.club_id, 'key_changed', NEW.set_by);
    END IF;
  ELSE
    PERFORM public.club_event_log(OLD.club_id, 'key_removed');
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS club_events_on_taso_key ON public.club_taso_keys;
CREATE TRIGGER club_events_on_taso_key
  AFTER INSERT OR UPDATE OR DELETE ON public.club_taso_keys
  FOR EACH ROW EXECUTE FUNCTION public.club_events_on_taso_key();

-- Invitations: made (or re-opened), and every way they close.
CREATE OR REPLACE FUNCTION public.club_events_on_invitation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kind text;
  v_actor uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'pending' THEN
      PERFORM public.club_event_log(NEW.club_id, 'coach_invited', NEW.created_by, NEW.club_team_id, NULL, NEW.email);
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;
  v_kind := CASE NEW.status
    WHEN 'pending'  THEN 'coach_invited'
    WHEN 'accepted' THEN 'invitation_accepted'
    WHEN 'declined' THEN 'invitation_declined'
    WHEN 'revoked'  THEN CASE WHEN OLD.expires_at <= now() THEN 'invitation_expired' ELSE 'invitation_cancelled' END
  END;
  IF v_kind IS NULL THEN
    RETURN NULL;
  END IF;
  v_actor := CASE WHEN v_kind = 'invitation_expired' THEN NULL WHEN v_kind = 'invitation_accepted' THEN NEW.accepted_by END;
  IF v_kind = 'invitation_expired' THEN
    PERFORM public.club_event_log(NEW.club_id, v_kind, '00000000-0000-0000-0000-000000000000'::uuid, NEW.club_team_id, NULL, NEW.email);
  ELSE
    PERFORM public.club_event_log(NEW.club_id, v_kind, v_actor, NEW.club_team_id, NEW.accepted_by, NEW.email);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS club_events_on_invitation ON public.club_invitations;
CREATE TRIGGER club_events_on_invitation
  AFTER INSERT OR UPDATE OF status ON public.club_invitations
  FOR EACH ROW EXECUTE FUNCTION public.club_events_on_invitation();

-- Requests to join a team.
CREATE OR REPLACE FUNCTION public.club_events_on_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_club uuid := public.club_of_team(NEW.club_team_id);
  v_kind text;
  v_actor uuid := (SELECT auth.uid());
BEGIN
  IF v_club IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'pending' THEN
      PERFORM public.club_event_log(v_club, 'request_made', NEW.user_id, NEW.club_team_id, NEW.user_id);
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  END IF;
  -- Accepting an invitation closes the coach's own open request: the
  -- invitation_accepted row already says it.
  IF NEW.status = 'approved' AND v_actor IS NOT DISTINCT FROM NEW.user_id THEN
    RETURN NULL;
  END IF;
  v_kind := CASE NEW.status
    WHEN 'pending'   THEN 'request_made'
    WHEN 'approved'  THEN 'request_approved'
    WHEN 'rejected'  THEN 'request_rejected'
    WHEN 'withdrawn' THEN 'request_withdrawn'
  END;
  IF v_kind IS NOT NULL THEN
    PERFORM public.club_event_log(
      v_club, v_kind,
      CASE WHEN v_kind IN ('request_made', 'request_withdrawn') THEN NEW.user_id ELSE NULL END,
      NEW.club_team_id, NEW.user_id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS club_events_on_request ON public.team_access_requests;
CREATE TRIGGER club_events_on_request
  AFTER INSERT OR UPDATE OF status ON public.team_access_requests
  FOR EACH ROW EXECUTE FUNCTION public.club_events_on_request();

-- Team access: an operator grant, a removal, a coach leaving. Grants from an
-- invitation or a request are already logged by those rows. An access row
-- that goes because the account itself was deleted is not a "removal".
CREATE OR REPLACE FUNCTION public.club_events_on_team_access()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_club uuid;
  v_actor uuid := (SELECT auth.uid());
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.source = 'operator' THEN
      v_club := public.club_of_team(NEW.club_team_id);
      IF v_club IS NOT NULL THEN
        PERFORM public.club_event_log(v_club, 'coach_added', NEW.granted_by, NEW.club_team_id, NEW.user_id);
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  v_club := public.club_of_team(OLD.club_team_id);
  IF v_club IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = OLD.user_id) THEN
    RETURN NULL;
  END IF;
  PERFORM public.club_event_log(
    v_club,
    CASE WHEN v_actor IS NOT DISTINCT FROM OLD.user_id THEN 'coach_left' ELSE 'coach_removed' END,
    NULL, OLD.club_team_id, OLD.user_id);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS club_events_on_team_access ON public.team_access;
CREATE TRIGGER club_events_on_team_access
  AFTER INSERT OR DELETE ON public.team_access
  FOR EACH ROW EXECUTE FUNCTION public.club_events_on_team_access();

-- Sync runs, when they finish: outcome, error kind and counts only.
CREATE OR REPLACE FUNCTION public.club_events_on_sync_run()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.finished_at IS NULL AND NEW.finished_at IS NOT NULL THEN
    PERFORM public.club_event_log(
      NEW.club_id, 'sync_run',
      coalesce(NEW.started_by, '00000000-0000-0000-0000-000000000000'::uuid),
      NULL, NULL, NULL,
      jsonb_build_object(
        'trigger', NEW.trigger,
        'outcome', NEW.outcome,
        'error_kind', NEW.error_kind,
        'teams', NEW.teams,
        'fixtures_changed', NEW.fixtures_changed,
        'players_changed', NEW.players_changed,
        'mock', NEW.mock));
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS club_events_on_sync_run ON public.club_sync_runs;
CREATE TRIGGER club_events_on_sync_run
  AFTER UPDATE OF finished_at ON public.club_sync_runs
  FOR EACH ROW EXECUTE FUNCTION public.club_events_on_sync_run();

-- ----------------------------------------------------------------------------
-- Key removal with its actor (the club-sync function calls this; 075's
-- one-argument version stays for compatibility).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.club_taso_remove_key(p_club_id uuid, p_removed_by uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM set_config('matchops.club_actor', coalesce(p_removed_by::text, ''), true);
  DELETE FROM public.club_taso_keys WHERE club_id = p_club_id;
  RETURN FOUND;
END;
$$;

-- ----------------------------------------------------------------------------
-- Scheduled runs: which clubs the daily job syncs (service role only).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.club_sync_scheduled_clubs()
RETURNS TABLE (club_id uuid, taso_club_id text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id, c.taso_club_id
  FROM public.club_taso_keys k
  JOIN public.clubs c ON c.id = k.club_id
  WHERE c.status IN ('pilot', 'active') AND c.taso_club_id IS NOT NULL
  ORDER BY c.id;
$$;

-- ----------------------------------------------------------------------------
-- Retention (12 months)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.club_events_cleanup()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_n integer;
BEGIN
  DELETE FROM public.club_events WHERE at < now() - interval '12 months';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- ----------------------------------------------------------------------------
-- Read: the club user's "Tapahtumat", newest first
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_club_events(
  p_club_id uuid,
  p_limit integer DEFAULT 50,
  p_before timestamptz DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.club_is_admin(p_club_id) THEN
    RETURN NULL;
  END IF;
  RETURN coalesce((
    SELECT json_agg(row_to_json(x) ORDER BY x.at DESC, x.id)
    FROM (
      SELECT
        e.id,
        e.at,
        e.kind,
        e.actor_id IS NULL AS by_operator,
        e.actor_id = '00000000-0000-0000-0000-000000000000'::uuid AS by_system,
        coalesce(nullif(trim(coalesce(a.raw_user_meta_data ->> 'name', a.raw_user_meta_data ->> 'full_name')), ''), lower(a.email)) AS actor_name,
        t.name AS team_name,
        coalesce(nullif(trim(coalesce(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name')), ''), lower(u.email), e.target_email) AS target_name,
        e.detail
      FROM public.club_events e
      LEFT JOIN auth.users a ON a.id = e.actor_id
      LEFT JOIN auth.users u ON u.id = e.target_user_id
      LEFT JOIN public.club_teams t ON t.id = e.club_team_id
      WHERE e.club_id = p_club_id
        AND (p_before IS NULL OR e.at < p_before)
      ORDER BY e.at DESC, e.id
      LIMIT greatest(1, least(coalesce(p_limit, 50), 100))
    ) x
  ), '[]'::json);
END;
$$;

COMMENT ON FUNCTION public.get_club_events(uuid, integer, timestamptz) IS
  'Club layer (076): the club event log, newest first (max 100 per call, p_before pages). Club users of the club only; others get NULL. Names resolved now (actor, team, target); no player data, no key.';

-- ----------------------------------------------------------------------------
-- Grants
-- ----------------------------------------------------------------------------

REVOKE EXECUTE ON FUNCTION public.club_event_log(uuid, text, uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_of_team(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_events_on_taso_key() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_events_on_invitation() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_events_on_request() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_events_on_team_access() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_events_on_sync_run() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_taso_remove_key(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_sync_scheduled_clubs() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.club_events_cleanup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.club_taso_remove_key(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.club_sync_scheduled_clubs() TO service_role;
GRANT EXECUTE ON FUNCTION public.club_events_cleanup() TO service_role;
REVOKE EXECUTE ON FUNCTION public.get_club_events(uuid, integer, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_club_events(uuid, integer, timestamptz) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- Retention job, only where pg_cron is enabled (staging today; production
-- later, see club-layer-plan.md). The daily club sync job is NOT created
-- here: it needs the project's function URL and a Vault secret, so it is set
-- up per environment (plan, "Daily sync").
-- ----------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('club-events-retention', '15 3 * * *', 'SELECT public.club_events_cleanup()');
  END IF;
END;
$$;
