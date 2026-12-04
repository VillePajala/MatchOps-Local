/**
 * Static checks of migration 070 (club layer foundation).
 *
 * The RLS itself can only run against a real database: that is
 * scripts/supabase-staging-smoke.sh, section 10 (coach A / coach B / coach C /
 * club user / outsider). These tests pin the parts of the SQL text that make
 * the rules hold and that the owner decided (club-layer-plan.md, 2026-12-04):
 * additive only, RLS on, read-only for clients, caller-only helpers.
 *
 * @critical
 */
import fs from 'fs';
import path from 'path';

const raw = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/070_club_layer_foundation.sql'), 'utf8');
/** The SQL without comments, whitespace collapsed. */
const sql = raw.replace(/--.*$/gm, '').replace(/\s+/g, ' ');

const NEW_TABLES = ['clubs', 'club_members', 'club_teams', 'team_access'];
const HELPERS = ['club_is_admin', 'club_team_has_access', 'club_team_can_write', 'club_team_is_admin', 'club_has_access'];

describe('migration 070 club layer foundation', () => {
  it('is additive: no drops, rewrites or deletes of existing data', () => {
    expect(sql).not.toMatch(/\bDROP (TABLE|COLUMN|SCHEMA|FUNCTION|INDEX)\b/i);
    expect(sql).not.toMatch(/\bALTER COLUMN\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    expect(sql).not.toMatch(/\bDELETE FROM\b/i);
    expect(sql).not.toMatch(/\bUPDATE public\.\w+ SET\b/i);
    // The only change to an existing table: one nullable column.
    expect(sql.match(/ALTER TABLE public\.\w+/gi)).toEqual([
      'ALTER TABLE public.teams',
      'ALTER TABLE public.clubs',
      'ALTER TABLE public.club_members',
      'ALTER TABLE public.club_teams',
      'ALTER TABLE public.team_access',
    ]);
    expect(sql).toMatch(/ALTER TABLE public\.teams ADD COLUMN IF NOT EXISTS club_team_id uuid REFERENCES public\.club_teams\(id\) ON DELETE RESTRICT;/);
  });

  it('does not touch clear_all_user_data (club access survives a data clear)', () => {
    expect(sql).not.toMatch(/FUNCTION public\.clear_all_user_data/i);
  });

  it.each(NEW_TABLES)('%s: RLS on, closed to anon, SELECT-only for authenticated', (table) => {
    expect(sql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
    expect(sql).toMatch(new RegExp(`CREATE POLICY "[^"]+" ON public\\.${table} FOR SELECT TO authenticated USING`));
  });

  it('revokes everything from clients and grants only SELECT', () => {
    expect(sql).toContain(
      'REVOKE ALL ON public.clubs, public.club_members, public.club_teams, public.team_access FROM PUBLIC, anon, authenticated;',
    );
    expect(sql).toContain(
      'GRANT SELECT ON public.clubs, public.club_members, public.club_teams, public.team_access TO authenticated;',
    );
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)\b/i);
    expect(sql).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL)\b/i);
  });

  it.each(HELPERS)('%s answers only for the caller (no user id parameter) with a fixed search_path', (fn) => {
    const def = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(([^)]*)\\) RETURNS boolean (.*?)\\$\\$(.*?)\\$\\$;`));
    expect(def).not.toBeNull();
    const [, params, attrs, body] = def as RegExpMatchArray;
    expect(params.trim().split(/\s*,\s*/)).toHaveLength(1);
    expect(params).toMatch(/^p_club(_team)?_id uuid$/);
    expect(attrs).toMatch(/SECURITY DEFINER/);
    expect(attrs).toMatch(/SET search_path = ''/);
    if (fn !== 'club_has_access') expect(body).toContain('auth.uid()');
    expect(sql).toContain(`REVOKE EXECUTE ON FUNCTION public.${fn}(uuid) FROM PUBLIC, anon;`);
  });

  /**
   * @critical plan 3.7 / 3.8 + owner decisions 2026-12-04 (Q12): a club that
   * left gives nobody access; a suspended club stays READABLE to its club users
   * and coaches, but nothing may be written for it.
   */
  it('read helpers allow pilot/active/suspended; the write helper only pilot/active', () => {
    const bodyOf = (fn: string) => sql.match(new RegExp(`FUNCTION public\\.${fn}\\(.*?\\$\\$(.*?)\\$\\$;`))?.[1] ?? '';
    for (const fn of ['club_is_admin', 'club_team_is_admin', 'club_team_has_access', 'club_has_access']) {
      expect(bodyOf(fn)).toContain("c.status IN ('pilot', 'active', 'suspended')");
    }
    expect(bodyOf('club_team_can_write')).toContain("c.status IN ('pilot', 'active')");
    expect(bodyOf('club_team_can_write')).not.toContain('suspended');
    // 'left' never gives access.
    expect(sql).not.toMatch(/c\.status IN \([^)]*'left'/);
  });

  it('a coach reads only their own access rows; a club user reads their club\'s', () => {
    expect(sql).toMatch(
      /ON public\.team_access FOR SELECT TO authenticated USING \( \(user_id = \(SELECT auth\.uid\(\)\) AND public\.club_team_has_access\(club_team_id\)\) OR public\.club_team_is_admin\(club_team_id\) \);/,
    );
  });

  it('guards teams.club_team_id: set once with access, changed only by the service role', () => {
    expect(sql).toContain('BEFORE INSERT OR UPDATE OF club_team_id ON public.teams FOR EACH ROW EXECUTE FUNCTION public.guard_team_club_link();');
    expect(sql).toMatch(/IF \(SELECT auth\.uid\(\)\) IS NULL THEN RETURN NEW;/);
    expect(sql).toMatch(/IF OLD\.club_team_id IS NULL AND public\.club_team_can_write\(NEW\.club_team_id\) THEN RETURN NEW;/);
    expect(sql).toMatch(/IF NEW\.club_team_id IS NOT NULL AND NOT public\.club_team_can_write\(NEW\.club_team_id\) THEN/);
    expect(sql).toContain("RAISE EXCEPTION 'club team link cannot be changed' USING ERRCODE = '42501';");
  });

  it('removes club users and access with the account, never the club', () => {
    expect(sql).toMatch(/club_members \( club_id uuid NOT NULL REFERENCES public\.clubs\(id\) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES auth\.users\(id\) ON DELETE CASCADE/);
    expect(sql).toMatch(/team_access \( club_team_id uuid NOT NULL REFERENCES public\.club_teams\(id\) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES auth\.users\(id\) ON DELETE CASCADE/);
    expect(sql).not.toMatch(/clubs \([^;]*REFERENCES auth\.users/);
  });
});
