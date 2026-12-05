/**
 * Static checks of migration 078 (the pre-move snapshot, club-layer-plan.md
 * section 13, requirement 3). The behaviour on a real database is covered by
 * scripts/supabase-staging-smoke.sh section 16 and the staging scenario C5.
 * @critical
 */
import fs from 'fs';
import path from 'path';

const dir = path.join(process.cwd(), 'supabase/migrations');
const raw = fs.readFileSync(path.join(dir, '078_club_move_snapshots.sql'), 'utf8');
const sql = raw.replace(/--[^\n]*/g, '');
const rpcOf = (text: string) => {
  const start = text.indexOf('CREATE OR REPLACE FUNCTION public.club_link_own_team(');
  return text.slice(start, text.indexOf('$$;', text.indexOf('AS $$', start)) + 3);
};

describe('migration 078 pre-move snapshot', () => {
  const rpc = rpcOf(sql);

  it('writes the snapshot in the RPC before any UPDATE, after the dry-run return', () => {
    const insert = rpc.indexOf('INSERT INTO public.club_move_snapshots');
    expect(insert).toBeGreaterThan(rpc.indexOf('IF p_dry_run THEN'));
    expect(insert).toBeLessThan(rpc.indexOf('UPDATE public.'));
    expect(insert).toBeLessThan(rpc.indexOf("set_config('matchops.club_move', 'on', true)"));
    // Only when this run changes something (a no-op rerun writes none).
    expect(rpc).toContain('IF v_snap_rows > 0 THEN');
    // The counts the coach confirmed are stored with it.
    expect(rpc).toContain('VALUES (v_uid, p_club_team_id, p_team_id, p_mode, v_counts, v_snap_rows, v_snapshot)');
  });

  it("is 077's RPC plus the snapshot block (nothing else changed)", () => {
    const base = rpcOf(fs.readFileSync(path.join(dir, '077_club_link_own_team.sql'), 'utf8').replace(/--[^\n]*/g, ''));
    const strip = (t: string) =>
      t
        .replace(/v_snapshot := jsonb_strip_nulls[\s\S]*?RETURNING id INTO v_snap_id;\s*END IF;/, '')
        .replace(/\s+v_snapshot\s+jsonb;\s+v_snap_rows\s+integer;\s+v_snap_id\s+uuid;/, '')
        .replace(/,\s*'snapshot', v_snap_id IS NOT NULL/, '')
        .replace(/\s+/g, ' ');
    expect(strip(rpc)).toBe(strip(base));
  });

  it('snapshots every table the move re-owns', () => {
    for (const t of ['teams', 'players', 'team_players', 'games', 'game_players', 'game_events', 'player_assessments',
      'game_tactical_data', 'playtime_plan_links', 'playtime_game_subs', 'playtime_plans', 'training_sessions', 'player_adjustments']) {
      expect(rpc).toContain(`'${t}',`);
    }
  });

  it('is closed to every client: RLS on, no policy, no grant', () => {
    expect(sql).toContain('ALTER TABLE public.club_move_snapshots ENABLE ROW LEVEL SECURITY;');
    expect(sql).toContain('REVOKE ALL ON public.club_move_snapshots FROM PUBLIC, anon, authenticated;');
    expect(sql).not.toMatch(/CREATE POLICY[^;]*club_move_snapshots/);
    expect(sql).not.toMatch(/GRANT [^;]*ON public\.club_move_snapshots/);
    for (const fn of ['club_move_snapshots_cleanup()', 'club_move_snapshot_restore(uuid)']) {
      expect(sql).toContain(`REVOKE EXECUTE ON FUNCTION public.${fn} FROM PUBLIC, anon, authenticated;`);
    }
  });

  it('90-day retention by pg_cron; deleted with the account', () => {
    expect(sql).toContain("DELETE FROM public.club_move_snapshots WHERE created_at < now() - interval '90 days';");
    expect(sql).toContain("cron.schedule('club-move-snapshots-retention'");
    expect(sql).toContain('user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE');
  });

  it('restore is support-only and puts rows back as personal data', () => {
    const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.club_move_snapshot_restore');
    const body = sql.slice(start, sql.indexOf('$$;', sql.indexOf('AS $$', start)));
    expect(body).toContain("IF (SELECT auth.uid()) IS NOT NULL THEN");
    expect(body).toContain('SET club_team_id = r.club_team_id');
    expect(body).toContain('SET club_team_id = NULL');
  });
});
