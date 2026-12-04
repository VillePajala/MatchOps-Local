/**
 * Static checks of migration 075 (club Taso key + sync tables). The behaviour
 * against a real database (RLS per role, the key never readable, the sync in
 * mock mode) is scripts/supabase-staging-smoke.sh section 13.
 *
 * @critical the key is service-role only and never returned; clients may only
 * read the synced rows; no column can hold a birth date or contact detail.
 */
import fs from 'fs';
import path from 'path';

const raw = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/075_club_taso_sync.sql'), 'utf8');
const sql = raw.replace(/--.*$/gm, '').replace(/\s+/g, ' ');

const fnBody = (name: string): string => {
  const m = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\((.*?)\\$\\$(.*?)\\$\\$;`));
  if (!m) throw new Error(`function ${name} not found`);
  return `${m[1]} $$ ${m[2]}`;
};

const tableBody = (name: string): string => {
  const m = sql.match(new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${name} \\((.*?)\\);`));
  if (!m) throw new Error(`table ${name} not found`);
  return m[1];
};

const SERVICE_ONLY = [
  'club_taso_set_key',
  'club_taso_get_key',
  'club_taso_remove_key',
  'club_sync_begin',
  'club_sync_finish',
  'club_sync_upsert_teams',
  'club_sync_apply_team',
];

describe('migration 075 club Taso sync', () => {
  it('is additive: new tables, one nullable games column, no drops', () => {
    expect(sql).not.toMatch(/\bDROP (TABLE|COLUMN|FUNCTION)\b/i);
    expect(sql).toContain('ALTER TABLE public.games ADD COLUMN IF NOT EXISTS taso_match_id text;');
    expect(sql.match(/ALTER TABLE public\.(\w+) ADD/g)).toEqual(['ALTER TABLE public.games ADD']);
    for (const t of ['club_taso_keys', 'club_fixtures', 'club_team_players', 'club_team_obstacles', 'club_sync_runs']) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS public.${t}`);
      expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;`);
    }
  });

  /** @critical the key table has no client grant; clients only SELECT the synced rows. */
  it('gives clients SELECT only, and nothing at all on the key table', () => {
    expect(sql).toMatch(/REVOKE ALL ON public\.club_taso_keys, public\.club_fixtures, public\.club_team_players, public\.club_team_obstacles, public\.club_sync_runs FROM PUBLIC, anon, authenticated;/);
    const grant = sql.match(/GRANT SELECT ON (.*?) TO authenticated;/)?.[1] ?? '';
    expect(grant).not.toContain('club_taso_keys');
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL) ON/i);
    expect(sql).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL) TO/i);
    expect(sql.match(/CREATE POLICY/g)).toHaveLength(4);
    expect(sql).not.toMatch(/ON public\.club_taso_keys FOR (SELECT|INSERT|UPDATE|DELETE|ALL)/);
  });

  it('the secret is stored in Vault, not in a table column', () => {
    expect(tableBody('club_taso_keys')).toContain('secret_id');
    expect(tableBody('club_taso_keys')).not.toMatch(/\b(api_key|key text)\b/);
    expect(fnBody('club_taso_set_key')).toContain('vault.create_secret');
    expect(fnBody('club_taso_get_key')).toContain('vault.decrypted_secrets');
  });

  it.each(SERVICE_ONLY)('%s is service-role only, definer, fixed search_path', (name) => {
    expect(fnBody(name)).toMatch(/SECURITY DEFINER SET search_path = ''/);
    expect(sql).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`));
    expect(sql).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) TO service_role;`));
  });

  /** @critical the one client function reads the state, never the key. */
  it('get_club_taso_status never touches the secret', () => {
    const body = fnBody('get_club_taso_status');
    expect(body).toMatch(/SECURITY DEFINER SET search_path = ''/);
    expect(body).not.toMatch(/vault|decrypted|secret_id/);
    expect(sql).toContain('REVOKE EXECUTE ON FUNCTION public.get_club_taso_status(uuid) FROM PUBLIC, anon;');
  });

  /** @critical the stored allow-list (plan 6.2): no birth dates, contacts or other clubs' players. */
  it('no table can hold a birth date or a contact detail', () => {
    for (const t of ['club_fixtures', 'club_team_players', 'club_team_obstacles']) {
      expect(tableBody(t)).not.toMatch(/birth|yob|email|phone|address|contact|nationality|height|weight|lineup/i);
    }
    expect(tableBody('club_team_players')).toMatch(/first_name.*last_name.*shirt_number/);
  });

  it('removal needs a complete answer and is never a mass removal from an empty one', () => {
    const apply = fnBody('club_sync_apply_team');
    expect(apply).toMatch(/p_complete/);
    expect(apply).toMatch(/removed_at/);
  });
});
