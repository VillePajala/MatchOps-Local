-- ============================================================================
-- 072: club layer - who the coaches of a club's teams are (read-only RPC)
-- ============================================================================
-- Phase 1, second slice of docs/03-active-plans/club-layer-plan.md (section
-- 7.1, "Seuran hallinta": the club user sees the coaches per team).
--
-- team_access (070) names a coach only by account id. The club user needs to
-- recognise the person: owner decision 2026-12-04 - show each coach by NAME
-- with the email underneath; the name comes from the coach's profile (or, from
-- part 3 on, the name given in the invitation); no name -> the email alone.
-- Club users may see their coaches' emails (covered by the DPA).
-- Both live in auth.users, which clients cannot read, so this SECURITY DEFINER
-- function returns them - and nothing else - for the coaches of ONE club, and
-- only to a club user of that club.
-- - name: the profile name in the account's user metadata ('name', else
--   'full_name'); NULL when none is set. MatchOps has no profile editor yet;
--   the invitation name is added to this function with the invitations
--   migration (part 3).
--
-- - Caller-only: the answer depends on auth.uid() through club_is_admin (070);
--   anyone else (a coach, an outsider, another club's club user) gets zero
--   rows, not an error.
-- - A suspended club stays readable to its club users (070, plan 3.8): this is
--   a read, so it answers for a suspended club too. A club that left answers
--   nothing (club_is_admin is false for 'left').
-- - Only accounts with a team_access row in the club are listed: a club user
--   cannot look up arbitrary accounts. The email is the one the coach signs in
--   with (the same one the club user will invite by in part 3).
-- - Read-only: no table, no write, no change to existing objects.
--
-- Re-runnable (DROP IF EXISTS + CREATE: an earlier staging version returned
-- no name, and a changed result type cannot be replaced in place).
-- ============================================================================

DROP FUNCTION IF EXISTS public.get_club_coaches(uuid);

CREATE OR REPLACE FUNCTION public.get_club_coaches(p_club_id uuid)
RETURNS TABLE (user_id uuid, email text, name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT
    a.user_id,
    lower(u.email)::text,
    nullif(trim(coalesce(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name')), '')
  FROM public.team_access a
  JOIN public.club_teams t ON t.id = a.club_team_id
  JOIN auth.users u ON u.id = a.user_id
  WHERE t.club_id = p_club_id
    AND public.club_is_admin(p_club_id);
$$;

COMMENT ON FUNCTION public.get_club_coaches(uuid) IS
  'Club layer (072): user id, sign-in email and profile name (NULL if none) of every coach with access to a team of the club. Answers only to a club user of that club (pilot/active/suspended); everyone else gets no rows.';

REVOKE EXECUTE ON FUNCTION public.get_club_coaches(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_club_coaches(uuid) TO authenticated, service_role;
