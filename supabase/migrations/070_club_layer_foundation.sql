-- ============================================================================
-- 070: club layer foundation - clubs, club users, club teams, coach access
-- ============================================================================
-- Phase 1, first slice of docs/03-active-plans/club-layer-plan.md (owner
-- decisions 2026-12-04). This migration only lays the data model and the read
-- rules; invitations, requests, Taso fixtures/rosters, the key, notices, the
-- audit log and the team-owned RLS on existing tables come in later migrations.
--
-- Numbering: 064-068 are on master; 069 is the unmerged Taso read trial
-- (staging only). The club layer starts at 070 (plan section 4.1).
--
-- Tables (plan section 4.2):
-- - clubs          one row per club.
-- - club_members   the club users (role 'club_admin'). Coaches are NOT listed
--                  here: a coach's link to a club goes through team_access.
-- - club_teams     the club's teams (Taso team <-> MatchOps club team).
-- - team_access    THE permission: which coach (account) sees which club team.
-- And one nullable column on an existing table:
-- - teams.club_team_id  a coach's MatchOps team that belongs to a club team.
--                       NULL (every existing row) = a personal team, exactly
--                       as today.
--
-- Access (plan section 4.3; all new tables: RLS on, anon gets nothing):
-- - clubs:        SELECT for a club user of the club, or a coach with access
--                 to any of its teams.
-- - club_members: SELECT for the club's own club users.
-- - club_teams:   SELECT for a coach with access to the team, or a club user
--                 of its club.
-- - team_access:  a coach SELECTs their own rows; a club user SELECTs all rows
--                 of their club's teams.
-- - Nothing is writable by clients yet: rows are created by the operator
--   (service role / SQL). The write RPCs (accept invite, approve request,
--   remove, leave, enable team) come with the flows that need them.
-- - Club status (owner decision 2026-12-04):
--   - 'pilot' / 'active': club users and coaches read as above.
--   - 'suspended': the club stays visible READ-ONLY to its club users AND its
--     coaches (owner decisions 2026-12-04, plan 3.8 / Q12; the app shows a
--     "club paused" notice). Clients cannot write these tables anyway; every
--     write path must require a 'pilot'/'active' club: the read helpers
--     (club_is_admin, club_team_is_admin, club_team_has_access,
--     club_has_access) answer true for a suspended club, the write helper
--     club_team_can_write does not. Personal teams are unaffected.
--   - 'left': invisible to everyone (plan 3.7: "all coaches' access to the
--     club's data ends immediately").
-- - The RLS checks go through SECURITY DEFINER helpers (club_is_admin,
--   club_has_access, club_team_is_admin, club_team_has_access) that only ever
--   answer for the CALLER (auth.uid()), never for a user id passed in. They
--   read the access tables without RLS, which avoids policy recursion
--   (club_members' policy needs club_members) and keeps each policy a single
--   indexed lookup.
--
-- teams.club_team_id guard: an authenticated client may set it only from
-- NULL to a club team it may write (access + a pilot/active club); changing or clearing it afterwards is
-- service-role only (the later "link own team" move RPC runs as definer).
-- Without the guard a coach could later re-label a club team's row as
-- personal (club data leaving the club) or attach a row to a team they were
-- never given. The FK is ON DELETE RESTRICT for the same reason: deleting a
-- club team must not silently turn its team-owned rows into someone's personal
-- data (SET NULL would); the club-leaves deletion (plan 8.4) handles them first.
--
-- Lifetime (plan section 4.4):
-- - Account deletion: club_members and team_access rows cascade
--   (auth.users ON DELETE CASCADE); granted_by / verified_by are set NULL.
-- - clear_all_user_data ("delete all cloud data", account kept) does NOT touch
--   club_members or team_access: access is given by the club (same rule as
--   account_features and playbook_access; the function lists its tables
--   explicitly, so nothing changes there).
-- - Deleting a club cascades to its club users, teams and team access.
--
-- Additive only: new tables, one nullable column, one trigger that does
-- nothing for rows whose club_team_id stays NULL. No existing row is rewritten.
--
-- Follow-up: a linked team row is still edited under today's own-row RLS on
-- teams; the team-owned RLS migration (plan 4.3) must use club_team_can_write
-- so a suspended club's data is read-only for its coaches there too.
-- Re-runnable (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Tables
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.clubs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (length(trim(name)) > 0),
  taso_club_id  text CHECK (taso_club_id IS NULL OR length(trim(taso_club_id)) > 0),
  status        text NOT NULL DEFAULT 'pilot'
                CHECK (status IN ('pilot', 'active', 'suspended', 'left')),
  theme         jsonb CHECK (theme IS NULL OR jsonb_typeof(theme) = 'object'),
  dpa_signed_at timestamptz,
  dpa_version   text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.clubs IS
  'Club layer (070): one row per club. Written by the operator (service role). Readable by the club''s club users and by coaches with access to any of its teams while pilot/active/suspended (suspended = read-only).';
COMMENT ON COLUMN public.clubs.taso_club_id IS
  'Taso club_id once known; the Taso key is validated against it (plan 3.1). NULL = no Taso link (the club layer also runs without Taso, Q6).';
COMMENT ON COLUMN public.clubs.theme IS
  'Club look (display name, crest path, primary + accent colour); see src/types/club.ts ClubTheme.';

-- One club per Taso club.
CREATE UNIQUE INDEX IF NOT EXISTS clubs_taso_club_id_key
  ON public.clubs (taso_club_id) WHERE taso_club_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.club_members (
  club_id       uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role          text NOT NULL DEFAULT 'club_admin' CHECK (role IN ('club_admin')),
  verified_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_note text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_id, user_id, role)
);

COMMENT ON TABLE public.club_members IS
  'Club layer (070): the club users (seurakayttaja) of a club. Written only by the operator after verifying the person with the club. Coaches are not here; see team_access.';
COMMENT ON COLUMN public.club_members.verified_note IS
  'How the operator verified the person (e.g. "email from the board, 2026-12-10"). Visible to the club''s club users.';

CREATE INDEX IF NOT EXISTS idx_club_members_user ON public.club_members (user_id);

CREATE TABLE IF NOT EXISTS public.club_teams (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id        uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  taso_team_id   text CHECK (taso_team_id IS NULL OR length(trim(taso_team_id)) > 0),
  name           text NOT NULL CHECK (length(trim(name)) > 0),
  category_name  text,
  kit_color      text,
  crest_path     text,
  enabled        boolean NOT NULL DEFAULT false,
  last_synced_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.club_teams IS
  'Club layer (070): a club''s team (Taso team <-> MatchOps club team). Taso fields written by the sync job, enabled by the club user (via a later RPC).';
COMMENT ON COLUMN public.club_teams.taso_team_id IS
  'Taso team_id. NULL for a team created without Taso (Q6: the club layer also runs without Taso).';

-- UNIQUE (club_id, taso_team_id) from the plan; teams without a Taso id do not collide.
CREATE UNIQUE INDEX IF NOT EXISTS club_teams_club_taso_team_key
  ON public.club_teams (club_id, taso_team_id) WHERE taso_team_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_club_teams_club ON public.club_teams (club_id);

CREATE TABLE IF NOT EXISTS public.team_access (
  club_team_id uuid NOT NULL REFERENCES public.club_teams(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source       text NOT NULL CHECK (source IN ('invite', 'request', 'operator')),
  granted_by   uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  granted_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (club_team_id, user_id)
);

COMMENT ON TABLE public.team_access IS
  'Club layer (070): which coach account may see and (later) edit which club team''s data. The one permission table every club RLS check goes through. Kept by clear_all_user_data, removed with the account.';

CREATE INDEX IF NOT EXISTS idx_team_access_user ON public.team_access (user_id);

-- The team <-> club link on the coach's MatchOps team (plan 2.2 / 4.2).
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS club_team_id uuid REFERENCES public.club_teams(id) ON DELETE RESTRICT;

COMMENT ON COLUMN public.teams.club_team_id IS
  'Club layer (070): the club team this MatchOps team belongs to. NULL = personal team (unchanged). Set once by a coach with access, changed only by the service role (guard trigger).';

CREATE INDEX IF NOT EXISTS idx_teams_club_team
  ON public.teams (club_team_id) WHERE club_team_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- Access helpers (caller-only; SECURITY DEFINER to read the access tables
-- without RLS recursion). search_path is empty: every name is qualified.
-- ----------------------------------------------------------------------------

-- Is the caller a club user of this club (pilot/active, or suspended: a
-- suspended club stays readable to its club users)? A READ check: write RPCs
-- must also require status IN ('pilot', 'active').
CREATE OR REPLACE FUNCTION public.club_is_admin(p_club_id uuid)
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
      AND c.status IN ('pilot', 'active', 'suspended')
  );
$$;

-- Does the caller have READ access to this club team (pilot/active, or
-- suspended: a coach keeps read-only access while the club is paused)?
CREATE OR REPLACE FUNCTION public.club_team_has_access(p_club_team_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.team_access a
    JOIN public.club_teams t ON t.id = a.club_team_id
    JOIN public.clubs c ON c.id = t.club_id
    WHERE a.club_team_id = p_club_team_id
      AND a.user_id = (SELECT auth.uid())
      AND c.status IN ('pilot', 'active', 'suspended')
  );
$$;

-- May the caller WRITE club-team data (link a team, later team-owned rows)?
-- Access to the team AND a pilot/active club: a suspended club is read-only.
CREATE OR REPLACE FUNCTION public.club_team_can_write(p_club_team_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.team_access a
    JOIN public.club_teams t ON t.id = a.club_team_id
    JOIN public.clubs c ON c.id = t.club_id
    WHERE a.club_team_id = p_club_team_id
      AND a.user_id = (SELECT auth.uid())
      AND c.status IN ('pilot', 'active')
  );
$$;

-- Is the caller a club user of the club this team belongs to (pilot/active/
-- suspended; same READ semantics as club_is_admin)?
CREATE OR REPLACE FUNCTION public.club_team_is_admin(p_club_team_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.club_teams t
    JOIN public.club_members m ON m.club_id = t.club_id
    JOIN public.clubs c ON c.id = t.club_id
    WHERE t.id = p_club_team_id
      AND m.user_id = (SELECT auth.uid())
      AND m.role = 'club_admin'
      AND c.status IN ('pilot', 'active', 'suspended')
  );
$$;

-- Does the caller see this club at all (club user, or coach of any of its
-- teams; pilot/active/suspended)?
CREATE OR REPLACE FUNCTION public.club_has_access(p_club_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.club_is_admin(p_club_id)
      OR EXISTS (
        SELECT 1
        FROM public.team_access a
        JOIN public.club_teams t ON t.id = a.club_team_id
        JOIN public.clubs c ON c.id = t.club_id
        WHERE t.club_id = p_club_id
          AND a.user_id = (SELECT auth.uid())
          AND c.status IN ('pilot', 'active', 'suspended')
      );
$$;

-- Supabase's default privileges grant EXECUTE to anon and authenticated
-- directly (README "Service-only functions"); anon gets nothing here.
REVOKE EXECUTE ON FUNCTION public.club_is_admin(uuid)        FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.club_team_has_access(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.club_team_can_write(uuid)  FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.club_team_is_admin(uuid)   FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.club_has_access(uuid)      FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_is_admin(uuid)        TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.club_team_has_access(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.club_team_can_write(uuid)  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.club_team_is_admin(uuid)   TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.club_has_access(uuid)      TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- RLS + privileges
-- ----------------------------------------------------------------------------

ALTER TABLE public.clubs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_teams   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_access  ENABLE ROW LEVEL SECURITY;

-- Same reasoning as 064/065: RLS alone would refuse writes; the REVOKE states
-- the intent and survives a policy mistake later. service_role keeps its
-- default privileges (operator SQL / Management API).
REVOKE ALL ON public.clubs, public.club_members, public.club_teams, public.team_access
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.clubs, public.club_members, public.club_teams, public.team_access
  TO authenticated;

DROP POLICY IF EXISTS "Club users and coaches can read their clubs" ON public.clubs;
CREATE POLICY "Club users and coaches can read their clubs"
  ON public.clubs FOR SELECT
  TO authenticated
  USING (public.club_has_access(id));

DROP POLICY IF EXISTS "Club users can read their club's club users" ON public.club_members;
CREATE POLICY "Club users can read their club's club users"
  ON public.club_members FOR SELECT
  TO authenticated
  USING (public.club_is_admin(club_id));

DROP POLICY IF EXISTS "Coaches read their teams, club users their club's teams" ON public.club_teams;
CREATE POLICY "Coaches read their teams, club users their club's teams"
  ON public.club_teams FOR SELECT
  TO authenticated
  USING (public.club_team_has_access(id) OR public.club_is_admin(club_id));

DROP POLICY IF EXISTS "Coaches read their own access, club users their club's" ON public.team_access;
CREATE POLICY "Coaches read their own access, club users their club's"
  ON public.team_access FOR SELECT
  TO authenticated
  USING (
    (user_id = (SELECT auth.uid()) AND public.club_team_has_access(club_team_id))
    OR public.club_team_is_admin(club_team_id)
  );

-- ----------------------------------------------------------------------------
-- teams.club_team_id guard
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.guard_team_club_link()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  -- Service role / SQL editor (no end-user JWT): the operator and the later
  -- definer RPCs may set, move or clear the link.
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.club_team_id IS NOT NULL AND NOT public.club_team_can_write(NEW.club_team_id) THEN
      RAISE EXCEPTION 'club team access required' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: unchanged link (every personal-team update) passes untouched.
  IF NEW.club_team_id IS NOT DISTINCT FROM OLD.club_team_id THEN
    RETURN NEW;
  END IF;
  -- Only NULL -> a team the caller has access to.
  IF OLD.club_team_id IS NULL AND public.club_team_can_write(NEW.club_team_id) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'club team link cannot be changed' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS teams_guard_club_link ON public.teams;
CREATE TRIGGER teams_guard_club_link
  BEFORE INSERT OR UPDATE OF club_team_id ON public.teams
  FOR EACH ROW EXECUTE FUNCTION public.guard_team_club_link();
