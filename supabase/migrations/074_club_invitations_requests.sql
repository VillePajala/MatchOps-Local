-- ============================================================================
-- 074: club layer - invitations, access requests, removal (write RPCs)
-- ============================================================================
-- Phase 1, part 3 of docs/03-active-plans/club-layer-plan.md (sections 3.2,
-- 3.3, 3.4, 3.8 and 4.3). Builds on 070 (tables, read helpers) and 072
-- (get_club_coaches). Staging only, behind the `club_layer` account flag.
--
-- Flows:
-- - INVITE (3.2): a club user invites a coach to one of the club's teams by
--   email (+ an optional name). The invited person sees the invitation in the
--   app once signed in with that email (verified: auth.users.email_confirmed_at)
--   and accepts or declines. Accepting creates the team_access row
--   (source 'invite'). Invitations expire after 14 days. The club user sees the
--   pending ones and can cancel them.
--   No email link / token yet: the invitation is matched to the account by its
--   verified sign-in email, which is the same binding the plan's token link
--   would end in. The emailed link (token stored hashed, plan 8.5) comes with
--   the email sender; see "Email" below.
-- - REQUEST (3.3): a coach finds an active club by name (search_join_clubs,
--   only id + name of pilot/active clubs, at least 3 characters, max 10 hits),
--   picks one of its teams in use (names only) and asks for access. One pending
--   request per (team, coach); after a rejection the coach can ask again after
--   7 days. The club user approves (team_access, source 'request') or rejects.
--   A coach can withdraw their own pending request.
-- - REMOVE (3.4): a club user removes a coach from a team: the team_access row
--   is deleted at once, so RLS stops every read of the team. Nothing else is
--   deleted: team-owned data stays with the team (owner decision 2026-12-04).
-- - PAUSED (3.8): every write RPC here requires a pilot/active club. A
--   suspended club stays readable (070) but nothing can be invited, accepted,
--   requested, decided or removed until it is active again.
--
-- Security (plan 4.3 / 8.5):
-- - RLS stays SELECT-only for clients: club users read their club's
--   invitations and requests; a coach reads their own requests. No client
--   INSERT/UPDATE/DELETE privilege on either table; every write is one of the
--   SECURITY DEFINER RPCs below, each checking the caller (auth.uid()), the
--   club's status and that the team belongs to the club.
-- - Write RPCs answer json {ok: true, ...} or {ok: false, error: <code>} with
--   a fixed set of codes (no detail beyond them); an unknown or foreign id
--   answers 'not_found', so ids of other clubs cannot be probed.
-- - Rate limits (check_rate_limit, 024): invitations 30/hour per club user,
--   requests 10/hour per coach, club search 30/minute per account.
-- - The invited email is stored lower-case. The coach-side read
--   (get_my_club_invitations) returns club + team names only, never who else
--   is invited.
--
-- Email (plan 7.1): no email is sent by this migration. Sending (Resend from
-- an Edge Function with a RESEND_API_KEY function secret) needs owner setup;
-- until then the in-app lists are the delivery: the coach sees the invitation
-- on sign-in, the club user sees requests under "Pending".
--
-- 072 replaced: get_club_coaches now falls back to the name given in the
-- accepted invitation when the coach's profile has none (plan Q13).
--
-- Lifetime: requests go with the requesting account (CASCADE); created_by /
-- decided_by / accepted_by are set NULL. clear_all_user_data does not touch
-- these tables (it lists its tables explicitly). Deleting a club or a club
-- team deletes its invitations and requests.
--
-- Additive only: two new tables, new functions, one replaced read function.
-- Re-runnable (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Tables
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.club_invitations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id      uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  club_team_id uuid NOT NULL REFERENCES public.club_teams(id) ON DELETE CASCADE,
  email        text NOT NULL CHECK (email = lower(trim(email)) AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND length(email) <= 254),
  name         text CHECK (name IS NULL OR length(trim(name)) BETWEEN 1 AND 80),
  status       text NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
  expires_at   timestamptz NOT NULL DEFAULT now() + interval '14 days',
  created_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  accepted_by  uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at   timestamptz
);

COMMENT ON TABLE public.club_invitations IS
  'Club layer (074): a club user''s invitation of a coach (by email) to one club team. Pending until accepted / declined by the invited account, revoked by a club user, or past expires_at (14 days). Written only through RPCs.';
COMMENT ON COLUMN public.club_invitations.name IS
  'Optional name the club user gave; shown for the coach in Seuran hallinta when their profile has no name (072 get_club_coaches).';

-- One open invitation per (team, email); an expired one is replaced by the RPC.
CREATE UNIQUE INDEX IF NOT EXISTS club_invitations_pending_key
  ON public.club_invitations (club_team_id, email) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_club_invitations_club ON public.club_invitations (club_id);
CREATE INDEX IF NOT EXISTS idx_club_invitations_email
  ON public.club_invitations (email) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.team_access_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_team_id uuid NOT NULL REFERENCES public.club_teams(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  decided_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.team_access_requests IS
  'Club layer (074): a coach''s request to join a club team ("Liity seuran joukkueeseen"). One pending per (team, coach); after a rejection the coach may ask again after 7 days. Written only through RPCs.';

CREATE UNIQUE INDEX IF NOT EXISTS team_access_requests_pending_key
  ON public.team_access_requests (club_team_id, user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_team_access_requests_user ON public.team_access_requests (user_id);

-- ----------------------------------------------------------------------------
-- RLS + privileges: SELECT only, writes through the RPCs below.
-- ----------------------------------------------------------------------------

ALTER TABLE public.club_invitations     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_access_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.club_invitations, public.team_access_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.club_invitations, public.team_access_requests TO authenticated;

DROP POLICY IF EXISTS "Club users read their club's invitations" ON public.club_invitations;
CREATE POLICY "Club users read their club's invitations"
  ON public.club_invitations FOR SELECT
  TO authenticated
  USING (public.club_is_admin(club_id));

DROP POLICY IF EXISTS "Coaches read their own requests, club users their club's" ON public.team_access_requests;
CREATE POLICY "Coaches read their own requests, club users their club's"
  ON public.team_access_requests FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.club_team_is_admin(club_team_id));

-- ----------------------------------------------------------------------------
-- Write helper: may the caller MANAGE this club (club user of a pilot/active
-- club)? The 070 read helper club_is_admin also answers for a suspended club.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.club_admin_can_write(p_club_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.club_members m
    JOIN public.clubs c ON c.id = m.club_id
    WHERE m.club_id = p_club_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role = 'club_admin'
      AND c.status IN ('pilot', 'active')
  );
$$;

-- The caller's verified sign-in email (lower-case), NULL when unverified.
CREATE OR REPLACE FUNCTION public.club_caller_email()
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT lower(u.email)::text
  FROM auth.users u
  WHERE u.id = (SELECT auth.uid())
    AND u.email IS NOT NULL
    AND u.email_confirmed_at IS NOT NULL;
$$;

-- Answers ok=false with a reason when the caller is not a club user of a
-- pilot/active club owning this team; NULL when the caller may manage it.
-- 'not_found' for a team the caller has nothing to do with (no probing);
-- 'paused' for the club user of a suspended club.
CREATE OR REPLACE FUNCTION public.club_team_manage_error(p_club_team_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN t.id IS NULL OR NOT public.club_is_admin(t.club_id) THEN 'not_found'
    WHEN NOT public.club_admin_can_write(t.club_id) THEN 'paused'
    ELSE NULL
  END
  FROM (SELECT 1) one
  LEFT JOIN public.club_teams t ON t.id = p_club_team_id;
$$;

-- ----------------------------------------------------------------------------
-- Club user: invite, cancel, decide, remove, list pending
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.club_invite_coach(p_club_team_id uuid, p_email text, p_name text DEFAULT NULL)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_err   text;
  v_club  uuid;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name  text := nullif(trim(coalesce(p_name, '')), '');
  v_id    uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  v_err := public.club_team_manage_error(p_club_team_id);
  IF v_err IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'error', v_err);
  END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_email) > 254 THEN
    RETURN json_build_object('ok', false, 'error', 'invalid_email');
  END IF;
  IF v_name IS NOT NULL AND length(v_name) > 80 THEN
    v_name := left(v_name, 80);
  END IF;
  IF NOT public.check_rate_limit('club-invite:' || v_uid::text, 3600000, 30) THEN
    RETURN json_build_object('ok', false, 'error', 'rate_limited');
  END IF;

  SELECT club_id INTO v_club FROM public.club_teams WHERE id = p_club_team_id;

  IF EXISTS (
    SELECT 1 FROM public.team_access a JOIN auth.users u ON u.id = a.user_id
    WHERE a.club_team_id = p_club_team_id AND lower(u.email) = v_email
  ) THEN
    RETURN json_build_object('ok', false, 'error', 'already_coach');
  END IF;

  -- An expired pending invitation is closed so a fresh one can be made.
  UPDATE public.club_invitations
     SET status = 'revoked', decided_at = now()
   WHERE club_team_id = p_club_team_id AND email = v_email
     AND status = 'pending' AND expires_at <= now();
  IF EXISTS (
    SELECT 1 FROM public.club_invitations
    WHERE club_team_id = p_club_team_id AND email = v_email AND status = 'pending'
  ) THEN
    RETURN json_build_object('ok', false, 'error', 'already_invited');
  END IF;

  INSERT INTO public.club_invitations (club_id, club_team_id, email, name, created_by)
    VALUES (v_club, p_club_team_id, v_email, v_name, v_uid)
    RETURNING id INTO v_id;
  -- TODO(club-layer email): send the invitation email (Resend from an Edge
  -- Function) once the owner has set the RESEND_API_KEY function secret.
  RETURN json_build_object('ok', true, 'invitation_id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_cancel_invitation(p_invitation_id uuid)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_team uuid;
  v_err  text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT club_team_id INTO v_team FROM public.club_invitations WHERE id = p_invitation_id;
  v_err := public.club_team_manage_error(v_team);
  IF v_err IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'error', v_err);
  END IF;
  UPDATE public.club_invitations
     SET status = 'revoked', decided_at = now()
   WHERE id = p_invitation_id AND status = 'pending';
  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'error', 'not_pending');
  END IF;
  RETURN json_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_decide_request(p_request_id uuid, p_approve boolean)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req public.team_access_requests%ROWTYPE;
  v_err text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_req FROM public.team_access_requests WHERE id = p_request_id FOR UPDATE;
  v_err := public.club_team_manage_error(v_req.club_team_id);
  IF v_err IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'error', v_err);
  END IF;
  IF v_req.status <> 'pending' THEN
    RETURN json_build_object('ok', false, 'error', 'not_pending');
  END IF;
  UPDATE public.team_access_requests
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = v_uid, decided_at = now()
   WHERE id = p_request_id;
  IF p_approve THEN
    INSERT INTO public.team_access (club_team_id, user_id, source, granted_by)
      VALUES (v_req.club_team_id, v_req.user_id, 'request', v_uid)
      ON CONFLICT (club_team_id, user_id) DO NOTHING;
  END IF;
  -- TODO(club-layer email): tell the coach the outcome (plan 7.1).
  RETURN json_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.club_remove_coach(p_club_team_id uuid, p_user_id uuid)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_err text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  v_err := public.club_team_manage_error(p_club_team_id);
  IF v_err IS NOT NULL THEN
    RETURN json_build_object('ok', false, 'error', v_err);
  END IF;
  -- Only the access row: team-owned data stays with the team (plan 2.1 / 3.4).
  DELETE FROM public.team_access WHERE club_team_id = p_club_team_id AND user_id = p_user_id;
  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'error', 'not_found');
  END IF;
  RETURN json_build_object('ok', true);
END;
$$;

-- The club's open invitations and requests, for its club user (also while
-- suspended: a read). Requests carry the coach's sign-in email and profile
-- name, like get_club_coaches. Expired invitations are not listed.
CREATE OR REPLACE FUNCTION public.get_club_pending(p_club_id uuid)
RETURNS TABLE (kind text, id uuid, club_team_id uuid, email text, name text, created_at timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT 'invitation'::text, i.id, i.club_team_id, i.email, i.name, i.created_at, i.expires_at
  FROM public.club_invitations i
  WHERE i.club_id = p_club_id
    AND i.status = 'pending'
    AND i.expires_at > now()
    AND public.club_is_admin(p_club_id)
  UNION ALL
  SELECT 'request'::text, r.id, r.club_team_id, lower(u.email)::text,
         nullif(trim(coalesce(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name')), ''),
         r.created_at, NULL::timestamptz
  FROM public.team_access_requests r
  JOIN public.club_teams t ON t.id = r.club_team_id
  JOIN auth.users u ON u.id = r.user_id
  WHERE t.club_id = p_club_id
    AND r.status = 'pending'
    AND public.club_is_admin(p_club_id)
  ORDER BY 6;
$$;

-- ----------------------------------------------------------------------------
-- Coach: invitations addressed to me, respond; find a club, request, withdraw
-- ----------------------------------------------------------------------------

-- Pending, unexpired invitations to the caller's VERIFIED email, of pilot/
-- active clubs (a paused club accepts nothing, so its invitations wait).
CREATE OR REPLACE FUNCTION public.get_my_club_invitations()
RETURNS TABLE (id uuid, club_id uuid, club_name text, club_team_id uuid, team_name text, created_at timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT i.id, c.id, c.name, t.id, t.name, i.created_at, i.expires_at
  FROM public.club_invitations i
  JOIN public.club_teams t ON t.id = i.club_team_id
  JOIN public.clubs c ON c.id = i.club_id
  WHERE i.email = public.club_caller_email()
    AND i.status = 'pending'
    AND i.expires_at > now()
    AND c.status IN ('pilot', 'active')
    AND NOT EXISTS (
      SELECT 1 FROM public.team_access a
      WHERE a.club_team_id = i.club_team_id AND a.user_id = (SELECT auth.uid())
    )
  ORDER BY i.created_at;
$$;

CREATE OR REPLACE FUNCTION public.respond_club_invitation(p_invitation_id uuid, p_accept boolean)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_email text := public.club_caller_email();
  v_inv   public.club_invitations%ROWTYPE;
  v_club_status text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  SELECT * INTO v_inv FROM public.club_invitations WHERE id = p_invitation_id FOR UPDATE;
  -- Someone else's invitation, an unknown id or an unverified email: the
  -- same plain answer (plan 3.2 step 4: no detail).
  IF v_inv.id IS NULL OR v_email IS NULL OR v_inv.email <> v_email THEN
    RETURN json_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF v_inv.status <> 'pending' OR v_inv.expires_at <= now() THEN
    RETURN json_build_object('ok', false, 'error', 'not_valid');
  END IF;
  SELECT status INTO v_club_status FROM public.clubs WHERE id = v_inv.club_id;
  IF v_club_status NOT IN ('pilot', 'active') THEN
    RETURN json_build_object('ok', false, 'error', 'paused');
  END IF;

  UPDATE public.club_invitations
     SET status = CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END,
         accepted_by = CASE WHEN p_accept THEN v_uid ELSE NULL END,
         decided_at = now()
   WHERE id = p_invitation_id;
  IF p_accept THEN
    INSERT INTO public.team_access (club_team_id, user_id, source, granted_by)
      VALUES (v_inv.club_team_id, v_uid, 'invite', v_inv.created_by)
      ON CONFLICT (club_team_id, user_id) DO NOTHING;
    -- An open request for the same team is answered by the invitation.
    UPDATE public.team_access_requests
       SET status = 'approved', decided_at = now()
     WHERE club_team_id = v_inv.club_team_id AND user_id = v_uid AND status = 'pending';
  END IF;
  RETURN json_build_object('ok', true);
END;
$$;

-- Club search for "Liity seuran joukkueeseen" (plan 3.3 / 4.3): id + name of
-- pilot/active clubs whose name contains the query; at least 3 characters,
-- at most 10 hits. Never a full list.
CREATE OR REPLACE FUNCTION public.search_join_clubs(p_query text)
RETURNS TABLE (id uuid, name text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_q text := trim(coalesce(p_query, ''));
BEGIN
  IF auth.uid() IS NULL OR length(v_q) < 3 OR length(v_q) > 80 THEN
    RETURN;
  END IF;
  -- Typing-speed searches are fine; scraping the club list is not.
  IF NOT public.check_rate_limit('club-search:' || auth.uid()::text, 60000, 30) THEN
    RAISE EXCEPTION 'rate_limited' USING ERRCODE = 'P0001';
  END IF;
  RETURN QUERY
    SELECT c.id, c.name
    FROM public.clubs c
    WHERE c.status IN ('pilot', 'active')
      AND c.name ILIKE '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
    ORDER BY c.name
    LIMIT 10;
END;
$$;

-- A club's teams in use (names only), for a coach choosing what to ask for,
-- with whether the caller already coaches it or has a pending request.
CREATE OR REPLACE FUNCTION public.get_join_club_teams(p_club_id uuid)
RETURNS TABLE (id uuid, name text, category_name text, has_access boolean, request_pending boolean)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT t.id, t.name, t.category_name,
         EXISTS (SELECT 1 FROM public.team_access a WHERE a.club_team_id = t.id AND a.user_id = (SELECT auth.uid())),
         EXISTS (SELECT 1 FROM public.team_access_requests r
                 WHERE r.club_team_id = t.id AND r.user_id = (SELECT auth.uid()) AND r.status = 'pending')
  FROM public.club_teams t
  JOIN public.clubs c ON c.id = t.club_id
  WHERE t.club_id = p_club_id
    AND t.enabled
    AND c.status IN ('pilot', 'active')
    AND (SELECT auth.uid()) IS NOT NULL
  ORDER BY t.name;
$$;

CREATE OR REPLACE FUNCTION public.request_team_access(p_club_team_id uuid)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.club_teams t JOIN public.clubs c ON c.id = t.club_id
    WHERE t.id = p_club_team_id AND t.enabled AND c.status IN ('pilot', 'active')
  ) THEN
    RETURN json_build_object('ok', false, 'error', 'not_found');
  END IF;
  IF EXISTS (SELECT 1 FROM public.team_access WHERE club_team_id = p_club_team_id AND user_id = v_uid) THEN
    RETURN json_build_object('ok', false, 'error', 'already_coach');
  END IF;
  IF EXISTS (SELECT 1 FROM public.team_access_requests
             WHERE club_team_id = p_club_team_id AND user_id = v_uid AND status = 'pending') THEN
    RETURN json_build_object('ok', false, 'error', 'already_requested');
  END IF;
  IF EXISTS (SELECT 1 FROM public.team_access_requests
             WHERE club_team_id = p_club_team_id AND user_id = v_uid
               AND status = 'rejected' AND decided_at > now() - interval '7 days') THEN
    RETURN json_build_object('ok', false, 'error', 'too_soon');
  END IF;
  IF NOT public.check_rate_limit('club-request:' || v_uid::text, 3600000, 10) THEN
    RETURN json_build_object('ok', false, 'error', 'rate_limited');
  END IF;
  INSERT INTO public.team_access_requests (club_team_id, user_id)
    VALUES (p_club_team_id, v_uid)
    RETURNING id INTO v_id;
  -- TODO(club-layer email): notify the club user(s) of the new request.
  RETURN json_build_object('ok', true, 'request_id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.withdraw_team_access_request(p_request_id uuid)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  UPDATE public.team_access_requests
     SET status = 'withdrawn', decided_at = now()
   WHERE id = p_request_id AND user_id = (SELECT auth.uid()) AND status = 'pending';
  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'error', 'not_found');
  END IF;
  RETURN json_build_object('ok', true);
END;
$$;

-- The caller's own pending requests with club + team names (a coach cannot
-- read a team it has no access to through RLS).
CREATE OR REPLACE FUNCTION public.get_my_team_access_requests()
RETURNS TABLE (id uuid, club_name text, club_team_id uuid, team_name text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id, c.name, t.id, t.name, r.created_at
  FROM public.team_access_requests r
  JOIN public.club_teams t ON t.id = r.club_team_id
  JOIN public.clubs c ON c.id = t.club_id
  WHERE r.user_id = (SELECT auth.uid())
    AND r.status = 'pending'
    AND c.status IN ('pilot', 'active', 'suspended')
  ORDER BY r.created_at;
$$;

-- ----------------------------------------------------------------------------
-- 072 replaced: the invitation name as the fallback name (plan Q13).
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_club_coaches(p_club_id uuid)
RETURNS TABLE (user_id uuid, email text, name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT ON (a.user_id)
    a.user_id,
    lower(u.email)::text,
    coalesce(
      nullif(trim(coalesce(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name')), ''),
      (SELECT i.name FROM public.club_invitations i
        WHERE i.club_id = p_club_id AND i.accepted_by = a.user_id AND i.name IS NOT NULL
        ORDER BY i.decided_at DESC NULLS LAST LIMIT 1)
    )
  FROM public.team_access a
  JOIN public.club_teams t ON t.id = a.club_team_id
  JOIN auth.users u ON u.id = a.user_id
  WHERE t.club_id = p_club_id
    AND public.club_is_admin(p_club_id)
  ORDER BY a.user_id;
$$;

COMMENT ON FUNCTION public.get_club_coaches(uuid) IS
  'Club layer (072, name fallback 074): user id, sign-in email and name (profile name, else the name given in the accepted invitation, else NULL) of every coach with access to a team of the club. Answers only to a club user of that club; everyone else gets no rows.';

-- ----------------------------------------------------------------------------
-- Grants: authenticated only (Supabase's default privileges also grant anon).
-- ----------------------------------------------------------------------------

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.club_admin_can_write(uuid)',
    'public.club_caller_email()',
    'public.club_team_manage_error(uuid)',
    'public.club_invite_coach(uuid, text, text)',
    'public.club_cancel_invitation(uuid)',
    'public.club_decide_request(uuid, boolean)',
    'public.club_remove_coach(uuid, uuid)',
    'public.get_club_pending(uuid)',
    'public.get_my_club_invitations()',
    'public.respond_club_invitation(uuid, boolean)',
    'public.search_join_clubs(text)',
    'public.get_join_club_teams(uuid)',
    'public.request_team_access(uuid)',
    'public.withdraw_team_access_request(uuid)',
    'public.get_my_team_access_requests()',
    'public.get_club_coaches(uuid)'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f);
  END LOOP;
END $$;

-- The internal helpers are not part of the client API.
REVOKE EXECUTE ON FUNCTION public.club_caller_email() FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.club_team_manage_error(uuid) FROM authenticated;
