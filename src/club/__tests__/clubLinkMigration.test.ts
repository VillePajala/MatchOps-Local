/**
 * Static checks of migration 077 (link an own team, move its history, keep
 * club-team data on account deletion). Behaviour against a real database:
 * scripts/supabase-staging-smoke.sh section 15.
 *
 * @critical the move is one SECURITY DEFINER RPC that only ever sets a NULL
 * owner; clients can never set, change or clear the owner; personal data is
 * unchanged; deleting the account or "delete all cloud data" never deletes
 * club-team rows.
 */
import fs from 'fs';
import path from 'path';

const raw = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/077_club_link_own_team.sql'), 'utf8');
const sql = raw.replace(/--.*$/gm, '').replace(/\s+/g, ' ');

const fnBody = (name: string): string => {
  const m = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION (?:public\\.)?${name}\\((.*?)\\$\\$(.*?)\\$\\$;`));
  if (!m) throw new Error(`function ${name} not found`);
  return `${m[1]} $$ ${m[2]}`;
};

const OWNED = [
  'players', 'team_players', 'games', 'game_players', 'game_events', 'player_assessments', 'game_tactical_data',
  'playtime_plans', 'playtime_plan_links', 'playtime_game_subs', 'training_sessions', 'player_adjustments',
];

describe('migration 077 link own team', () => {
  it('is additive: nullable columns, no dropped table / column / function, no row rewritten outside the RPC', () => {
    expect(sql).not.toMatch(/\bDROP (TABLE|COLUMN|FUNCTION)\b/i);
    expect(sql).not.toMatch(/NOT NULL DEFAULT[^,]*club_team_id/);
    for (const t of OWNED) expect(raw).toContain(`'${t}'`);
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS club_team_id uuid REFERENCES public.club_teams(id) ON DELETE RESTRICT');
    // Top-level UPDATEs would rewrite existing rows: every UPDATE lives inside a function body.
    const outside = sql.replace(/\$\$.*?\$\$/g, '');
    expect(outside).not.toMatch(/\bUPDATE public\./);
  });

  /** @critical one transaction, caller-only, only NULL -> the club team. */
  it('the move RPC checks the caller and only fills a NULL owner', () => {
    const body = fnBody('club_link_own_team');
    expect(body).toMatch(/SECURITY DEFINER SET search_path = ''/);
    expect(body).toContain("v_uid uuid := auth.uid()");
    expect(body).toContain('public.club_team_has_access(p_club_team_id)');
    expect(body).toContain('public.club_team_can_write(p_club_team_id)');
    expect(body).toContain('FOR UPDATE');
    const updates = body.match(/UPDATE public\.\w+ SET club_team_id = p_club_team_id WHERE [^;]*;/g) ?? [];
    expect(updates.length).toBe(13);
    for (const u of updates) {
      expect(u).toContain('user_id = v_uid');
      expect(u).toContain('club_team_id IS NULL');
    }
    expect(body).toContain("IF p_dry_run THEN");
    expect(body).toContain("check_rate_limit('club-link:'");
  });

  it('logs the move with counts only, and only when something changed', () => {
    const body = fnBody('club_link_own_team');
    expect(body).toMatch(/IF v_linked_now OR v_changed > 0 THEN PERFORM public\.club_event_log\(v_club, 'team_linked'/);
    const detail = body.match(/'team_linked'.*?jsonb_build_object\((.*?)\)\);/)?.[1] ?? '';
    expect(detail).not.toMatch(/name|notes|first|last|email/i);
    expect(sql).toMatch(/club_events_kind_check CHECK \(kind IN \(.*'sync_run', 'team_linked'\)\)/);
  });

  it('clients cannot set, change or clear the owner (derived on insert, pinned on update)', () => {
    for (const fn of ['club_owner_by_team', 'club_owner_by_game', 'club_owner_by_plan', 'club_owner_players']) {
      const body = fnBody(fn);
      expect(body).toMatch(/SECURITY DEFINER SET search_path = ''/);
      expect(body).toContain('public.club_owner_writer()');
      expect(body).toContain('OLD.club_team_id');
    }
    expect(fnBody('club_owner_players')).toContain('NEW.taso_player_id := OLD.taso_player_id');
    expect(fnBody('club_owner_players')).toContain('NEW.club_player_ref := OLD.club_player_ref');
    expect(fnBody('club_owner_players')).toContain('NEW.club_player_ref := NULL');
    expect(fnBody('club_owner_writer')).toContain("current_setting('matchops.club_move', true)");
    // The bypass flag is always cleared again in the same function that sets
    // it; the roster trigger restores the caller's value (a move RPC keeps its flag).
    for (const fn of ['club_owner_roster_player', 'club_link_own_team']) {
      expect(fnBody(fn)).toContain("set_config('matchops.club_move', 'on', true)");
    }
    expect(fnBody('club_link_own_team')).toContain("set_config('matchops.club_move', '', true)");
    expect(fnBody('club_owner_roster_player')).toContain("v_prev text := coalesce(current_setting('matchops.club_move', true), '')");
    expect(fnBody('club_owner_roster_player')).toContain("set_config('matchops.club_move', v_prev, true)");
  });

  /** @critical owner decision 2026-12-05: a second coach merges, never duplicates or overwrites. */
  it('a second coach: same person shares one identity, same match stays the coach\'s own', () => {
    const body = fnBody('club_link_own_team');
    // The same-user rule stays; there is no rule against other coaches' teams.
    expect(body).toContain("WHERE user_id = v_uid AND club_team_id = p_club_team_id AND id <> p_team_id");
    // Conflicts: same Taso match or same date + opponent, removed from the move before anything is written.
    expect(body).toMatch(/v_conflicts := ARRAY\( SELECT g\.id FROM public\.games g/);
    expect(body).toContain('x.game_date = g.game_date');
    expect(body).toContain('v_games := ARRAY(SELECT x FROM unnest(v_games) x WHERE x <> ALL (v_conflicts))');
    expect(body.indexOf('v_conflicts := ARRAY(')).toBeLessThan(body.indexOf('IF p_dry_run THEN'));
    // Another coach's game is never written.
    expect(body).not.toMatch(/UPDATE public\.games x/);
    // Merges: a missing number never matches; exactly one person must match.
    expect(body).toContain('m.no IS NOT NULL AND t.no = m.no AND t.nm = m.nm');
    expect(body).toContain('WHERE cardinality(c.by_taso) = 1 OR (c.by_taso IS NULL AND cardinality(c.by_name) = 1)');
    // Only the identity column of another coach's player is touched, and only once.
    const other = body.match(/UPDATE public\.players x SET [^;]*;/g) ?? [];
    expect(other).toHaveLength(1);
    expect(other[0]).toMatch(/^UPDATE public\.players x SET club_player_ref = m ->> 'ref'/);
    expect(other[0]).toContain('x.club_player_ref IS NULL');
    expect(body).toContain("'merged_player_ids'");
    expect(body).toContain("'conflict_game_ids'");
  });

  it('a removed coach\'s new records stay personal (derivation needs access)', () => {
    const body = fnBody('club_owner_for_team');
    expect(body).toContain('JOIN public.team_access a ON a.club_team_id = t.club_team_id AND a.user_id = p_user');
    expect(body).toContain("c.status IN ('pilot', 'active', 'suspended')");
  });

  /** @critical owner decision 2026-12-04 (plan 4.4). */
  it('account deletion keeps club-team rows with the team, without the creator', () => {
    expect(sql).toContain('CREATE TRIGGER club_keep_team_rows BEFORE DELETE ON auth.users');
    const body = fnBody('club_keep_team_rows_on_account_delete');
    expect(body).toContain("to_jsonb(r) - ''user_id''");
    expect(body).toContain('r.club_team_id IS NOT NULL');
    for (const t of [...OWNED, 'teams']) expect(body).toContain(`'${t}'`);
    expect(sql).toContain('REVOKE ALL ON public.club_team_kept_rows FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT SELECT ON public.club_team_kept_rows TO authenticated;');
    expect(sql).toContain('USING (public.club_team_has_access(club_team_id) OR public.club_team_is_admin(club_team_id))');
    expect(sql).not.toMatch(/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*club_team_kept_rows/);
  });

  it('"delete all cloud data" deletes personal rows only', () => {
    const body = fnBody('clear_all_user_data');
    for (const t of [...OWNED.filter((x) => x !== 'player_assessments'), 'player_assessments', 'teams']) {
      expect(body).toContain(`DELETE FROM ${t} WHERE user_id = v_user_id AND club_team_id IS NULL;`);
    }
    // Tables without an owner column are deleted as before (071).
    for (const t of ['game_themes', 'drills', 'personnel', 'warmup_plans', 'user_settings']) {
      expect(body).toContain(`DELETE FROM ${t} WHERE user_id = v_user_id;`);
    }
    // Seasons / tournaments go unless a kept team-owned game or adjustment
    // links to one (deleting it would SET NULL the kept row's link).
    for (const [t, a, col] of [['tournaments', 't', 'tournament_id'], ['seasons', 's', 'season_id']]) {
      expect(body).toContain(`DELETE FROM ${t} ${a} WHERE ${a}.user_id = v_user_id`);
      expect(body).toContain(`g.${col} = ${a}.id AND g.club_team_id IS NOT NULL`);
      expect(body).toContain(`a.${col} = ${a}.id AND a.club_team_id IS NOT NULL`);
    }
    expect(body).not.toContain('DELETE FROM team_access');
  });

  it('internal helpers and triggers are not callable by clients; the RPC is (authenticated only)', () => {
    for (const fn of ['club_owner_for_team', 'club_owner_for_game', 'club_owner_writer', 'club_owner_by_team', 'club_owner_by_game',
      'club_owner_by_plan', 'club_owner_players', 'club_owner_roster_player', 'club_keep_team_rows_on_account_delete']) {
      expect(sql).toMatch(new RegExp(`REVOKE EXECUTE ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`));
      expect(sql).not.toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\(`));
    }
    expect(sql).toContain('REVOKE EXECUTE ON FUNCTION public.club_link_own_team(text, uuid, text, jsonb, jsonb, boolean) FROM PUBLIC, anon;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.club_link_own_team(text, uuid, text, jsonb, jsonb, boolean) TO authenticated;');
  });

  it('adds no policy to the existing tables (team-owned sharing is a later part)', () => {
    const policies = sql.match(/CREATE POLICY "[^"]+" ON public\.(\w+)/g) ?? [];
    expect(policies).toEqual(['CREATE POLICY "Team coaches and club users read kept rows" ON public.club_team_kept_rows']);
  });
});
