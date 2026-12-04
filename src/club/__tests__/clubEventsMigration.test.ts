/**
 * Static checks of migration 076 (club event log). Behaviour against a real
 * database: scripts/supabase-staging-smoke.sh section 14.
 *
 * @critical events are written only by SECURITY DEFINER functions, read only
 * by the club's club users, and never hold player data or key material.
 */
import fs from 'fs';
import path from 'path';

const raw = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/076_club_events.sql'), 'utf8');
const sql = raw.replace(/--.*$/gm, '').replace(/\s+/g, ' ');

const fnBody = (name: string): string => {
  const m = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\((.*?)\\$\\$(.*?)\\$\\$;`));
  if (!m) throw new Error(`function ${name} not found`);
  return `${m[1]} $$ ${m[2]}`;
};

const FUNCTIONS = [
  'club_event_log', 'club_of_team', 'club_events_on_taso_key', 'club_events_on_invitation', 'club_events_on_request',
  'club_events_on_team_access', 'club_events_on_sync_run', 'club_taso_remove_key', 'club_sync_scheduled_clubs',
  'club_events_cleanup', 'get_club_events',
];

describe('migration 076 club event log', () => {
  it('is additive: one new table, triggers, no drops and no rewritten RPC of 074/075', () => {
    expect(sql).not.toMatch(/\bDROP (TABLE|COLUMN|FUNCTION)\b/i);
    expect(sql).not.toMatch(/ALTER TABLE public\.(?!club_events)\w+/);
    for (const old of ['club_invite_coach', 'respond_club_invitation', 'club_decide_request', 'club_remove_coach', 'club_sync_finish', 'club_taso_set_key(p_club_id uuid, p_api_key']) {
      expect(sql).not.toContain(`FUNCTION public.${old}`);
    }
  });

  /** @critical no client can write or read the table directly. */
  it('gives clients nothing on the table; the only read is get_club_events', () => {
    expect(sql).toContain('ALTER TABLE public.club_events ENABLE ROW LEVEL SECURITY;');
    expect(sql).toContain('REVOKE ALL ON public.club_events FROM PUBLIC, anon, authenticated;');
    expect(sql).not.toMatch(/GRANT [A-Z, ]+ ON public\.club_events/);
    expect(sql).not.toMatch(/CREATE POLICY/);
    expect(fnBody('get_club_events')).toContain('public.club_is_admin(p_club_id)');
  });

  it.each(FUNCTIONS)('%s is SECURITY DEFINER with a fixed search_path', (name) => {
    expect(fnBody(name)).toMatch(/SECURITY DEFINER SET search_path = ''/);
  });

  it('the writer and the triggers are not callable by clients', () => {
    for (const name of FUNCTIONS.filter((n) => n !== 'get_club_events')) {
      expect(sql).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`));
    }
    expect(sql).not.toMatch(/GRANT EXECUTE ON FUNCTION public\.club_event_log/);
  });

  /** @critical nothing of the key and no player data in the log. */
  it('no column or detail field can hold the key or player data', () => {
    const table = sql.match(/CREATE TABLE IF NOT EXISTS public\.club_events \((.*?)\); COMMENT/)?.[1] ?? '';
    expect(table).not.toMatch(/secret|api_key|player|birth|phone/i);
    const sync = fnBody('club_events_on_sync_run');
    expect(sync).not.toMatch(/secret|key/i);
    expect(fnBody('club_events_on_taso_key')).not.toMatch(/secret_id|decrypted/);
  });

  it('keeps 12 months, scheduled only where pg_cron exists', () => {
    expect(fnBody('club_events_cleanup')).toContain("interval '12 months'");
    expect(sql).toMatch(/IF EXISTS \(SELECT 1 FROM pg_extension WHERE extname = 'pg_cron'\) THEN PERFORM cron\.schedule\('club-events-retention'/);
  });

  it('a deleted club logs nothing (its log goes with it)', () => {
    expect(fnBody('club_event_log')).toContain('WHERE EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id)');
    expect(sql).toContain('REFERENCES public.clubs(id) ON DELETE CASCADE');
  });
});
