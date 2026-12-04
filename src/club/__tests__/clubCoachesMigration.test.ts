/**
 * Static checks of migration 072 (get_club_coaches). The behaviour against a
 * real database (club user gets the emails, a coach / outsider / anon get
 * nothing) is scripts/supabase-staging-smoke.sh section 10.
 *
 * @critical the only client path to another account's email.
 */
import fs from 'fs';
import path from 'path';

const raw = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/072_club_coaches.sql'), 'utf8');
const sql = raw.replace(/--.*$/gm, '').replace(/\s+/g, ' ');

describe('migration 072 get_club_coaches', () => {
  it('adds one function and changes nothing else', () => {
    expect(sql).not.toMatch(/\b(CREATE|ALTER|DROP) (TABLE|POLICY|TRIGGER|INDEX)\b/i);
    expect(sql).not.toMatch(/\b(INSERT INTO|UPDATE public|DELETE FROM|TRUNCATE)\b/i);
    expect(sql.match(/CREATE OR REPLACE FUNCTION/gi)).toHaveLength(1);
    // The only DROP: this function, so a changed result type re-applies.
    expect(sql.match(/\bDROP \w+/gi)).toEqual(['DROP FUNCTION']);
    expect(sql).toContain('DROP FUNCTION IF EXISTS public.get_club_coaches(uuid);');
  });

  it('is a caller-only, read-only definer function with a fixed search_path', () => {
    const def = sql.match(/CREATE OR REPLACE FUNCTION public\.get_club_coaches\(p_club_id uuid\) RETURNS TABLE \(user_id uuid, email text, name text\) (.*?)\$\$(.*?)\$\$;/);
    expect(def).not.toBeNull();
    const [, attrs, body] = def as RegExpMatchArray;
    expect(attrs).toMatch(/STABLE SECURITY DEFINER/);
    expect(attrs).toMatch(/SET search_path = ''/);
    // Only for a club user of THIS club, and only accounts with access to one of its teams.
    expect(body).toContain('public.club_is_admin(p_club_id)');
    expect(body).toMatch(/FROM public\.team_access a JOIN public\.club_teams t ON t\.id = a\.club_team_id JOIN auth\.users u ON u\.id = a\.user_id WHERE t\.club_id = p_club_id/);
    // Nothing but the id, the email and the profile name leaves auth.users.
    expect(body).toMatch(
      /^ SELECT DISTINCT a\.user_id, lower\(u\.email\)::text, nullif\(trim\(coalesce\(u\.raw_user_meta_data ->> 'name', u\.raw_user_meta_data ->> 'full_name'\)\), ''\) FROM/,
    );
  });

  it('is closed to anon', () => {
    expect(sql).toContain('REVOKE EXECUTE ON FUNCTION public.get_club_coaches(uuid) FROM PUBLIC, anon;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.get_club_coaches(uuid) TO authenticated, service_role;');
  });
});
