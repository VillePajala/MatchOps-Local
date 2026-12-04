/**
 * Static checks of migration 074 (club invitations, requests, removal). The
 * behaviour against a real database is scripts/supabase-staging-smoke.sh
 * section 12.
 *
 * @critical every club write is an RPC; RLS stays read-only for clients.
 */
import fs from 'fs';
import path from 'path';

const raw = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/074_club_invitations_requests.sql'), 'utf8');
const sql = raw.replace(/--.*$/gm, '').replace(/\s+/g, ' ');

const fnBody = (name: string): string => {
  const m = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\((.*?)\\$\\$(.*?)\\$\\$;`));
  if (!m) throw new Error(`function ${name} not found`);
  return `${m[1]} $$ ${m[2]}`;
};

const WRITE_RPCS = [
  'club_invite_coach',
  'club_cancel_invitation',
  'club_decide_request',
  'club_remove_coach',
  'respond_club_invitation',
  'request_team_access',
  'withdraw_team_access_request',
];

describe('migration 074 club invitations and requests', () => {
  it('is additive: new tables and functions only, no existing table changed', () => {
    expect(sql).not.toMatch(/\bALTER TABLE public\.(?!club_invitations|team_access_requests)/);
    expect(sql).not.toMatch(/\bDROP (TABLE|COLUMN|FUNCTION)\b/i);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.club_invitations');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.team_access_requests');
  });

  it('gives clients SELECT only on the new tables, with RLS on', () => {
    expect(sql).toContain('ALTER TABLE public.club_invitations ENABLE ROW LEVEL SECURITY;');
    expect(sql).toContain('ALTER TABLE public.team_access_requests ENABLE ROW LEVEL SECURITY;');
    expect(sql).toContain('REVOKE ALL ON public.club_invitations, public.team_access_requests FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT SELECT ON public.club_invitations, public.team_access_requests TO authenticated;');
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)/i);
    expect(sql.match(/CREATE POLICY/g)).toHaveLength(2);
    expect(sql).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL) TO/i);
  });

  it.each(WRITE_RPCS)('%s is a definer RPC with a fixed search_path that requires a signed-in caller', (name) => {
    const body = fnBody(name);
    expect(body).toMatch(/SECURITY DEFINER SET search_path = ''/);
    expect(body).toMatch(/IF (v_uid|auth\.uid\(\)) IS NULL THEN RAISE EXCEPTION 'Not authenticated'/);
  });

  /** @critical plan 3.8: a paused club refuses every club-user write. */
  it('checks the club user AND a pilot/active club for every club-user write', () => {
    for (const name of ['club_invite_coach', 'club_cancel_invitation', 'club_decide_request', 'club_remove_coach']) {
      expect(fnBody(name)).toContain('public.club_team_manage_error(');
    }
    const manage = fnBody('club_team_manage_error');
    expect(manage).toContain("NOT public.club_is_admin(t.club_id) THEN 'not_found'");
    expect(manage).toContain("NOT public.club_admin_can_write(t.club_id) THEN 'paused'");
    expect(fnBody('club_admin_can_write')).toContain("c.status IN ('pilot', 'active')");
  });

  it('binds an invitation to the caller\'s verified email and an active club', () => {
    expect(fnBody('club_caller_email')).toContain('u.email_confirmed_at IS NOT NULL');
    const respond = fnBody('respond_club_invitation');
    expect(respond).toContain('v_inv.email <> v_email');
    expect(respond).toContain("v_club_status NOT IN ('pilot', 'active')");
    expect(respond).toContain('v_inv.expires_at <= now()');
    expect(fnBody('get_my_club_invitations')).toContain('i.email = public.club_caller_email()');
  });

  it('removes only the access row (team-owned data stays with the team)', () => {
    const body = fnBody('club_remove_coach');
    expect(body.match(/DELETE FROM [\w.]+/g)).toEqual(['DELETE FROM public.team_access']);
  });

  it('rate-limits invitations, requests and the club search', () => {
    expect(fnBody('club_invite_coach')).toContain("public.check_rate_limit('club-invite:'");
    expect(fnBody('request_team_access')).toContain("public.check_rate_limit('club-request:'");
    expect(fnBody('search_join_clubs')).toContain("public.check_rate_limit('club-search:'");
  });

  it('keeps one pending request per team and coach, with a 7-day wait after a rejection', () => {
    expect(sql).toContain("ON public.team_access_requests (club_team_id, user_id) WHERE status = 'pending'");
    expect(fnBody('request_team_access')).toContain("decided_at > now() - interval '7 days'");
  });

  it('closes every function to anon and keeps the internal helpers from clients', () => {
    expect(sql).toContain("EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f);");
    for (const name of [...WRITE_RPCS, 'get_club_pending', 'get_my_club_invitations', 'search_join_clubs', 'get_join_club_teams', 'get_my_team_access_requests']) {
      expect(sql).toContain(`'public.${name}(`);
    }
    expect(sql).toContain('REVOKE EXECUTE ON FUNCTION public.club_caller_email() FROM authenticated;');
    expect(sql).toContain('REVOKE EXECUTE ON FUNCTION public.club_team_manage_error(uuid) FROM authenticated;');
  });
});
