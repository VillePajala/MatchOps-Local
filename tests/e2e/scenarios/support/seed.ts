/**
 * Seed for the staging scenario suite: throwaway accounts (auth sign-up,
 * staging auto-confirm) and a fictional club per scenario, named with the run
 * prefix so the cleanup (globalTeardown, scripts/e2e-scenarios-staging-cleanup.sh)
 * finds them. Server-side rows are written through the Management API (the
 * operator's path), never through a client grant.
 *
 * The Taso mock: club-sync on staging runs with TASO_MOCK=1. A club's key
 * `mock:<taso club id>` answers the base fixtures; `mock:<id>:changed` and
 * `mock:<id>:failing` select the scenario variants (supabase/functions/club-sync/mock.ts).
 */
import { grantFeatures, q, rest, signUp, sql, type Account } from './staging';

export function runPrefix(): string {
  const p = process.env.E2E_RUN_PREFIX;
  if (!p) throw new Error('E2E_RUN_PREFIX is not set (globalSetup sets it)');
  return p;
}

let counter = 0;
/** A unique label inside the run (scenario + actor). */
const uniq = (label: string) => `${label}-${(counter++).toString(36)}`;

/**
 * A throwaway account with its account flags, past the first-sign-in setup
 * wizard (settings row: full layout, wizard skipped, guide seen), so the app
 * opens straight on Home as for an existing coach.
 */
export async function actor(label: string, features: string[] = ['club_layer']): Promise<Account> {
  const acc = await signUp(runPrefix(), uniq(label));
  await grantFeatures(acc.id, features);
  const now = new Date().toISOString();
  await sql(
    `insert into public.user_settings (user_id, language, app_layout, has_seen_app_guide, onboarding_milestones)
     values (${q(acc.id)}, 'fi', 'full', true, ${q(JSON.stringify({ signedUp: now, wizardSkipped: now }))}::jsonb)
     on conflict (user_id) do update set app_layout = 'full', has_seen_app_guide = true, onboarding_milestones = excluded.onboarding_milestones`,
  );
  return acc;
}

export interface SeededClub {
  id: string;
  name: string;
  tasoClubId: string;
  teams: Record<string, string>; // name -> club_team id
}

/** A fictional club with teams (in use unless listed in `off`), named `<prefix> <name>`. */
export async function seedClub(
  name: string,
  teamNames: string[],
  opts: { status?: 'pilot' | 'active' | 'suspended'; off?: string[]; tasoTeamIds?: Record<string, string> } = {},
): Promise<SeededClub> {
  // A Taso club id unique to the run (clubs.taso_club_id is unique); the mock
  // answers any id given in the key.
  const tasoClubId = String(700000000 + Math.floor(Math.random() * 99999999));
  const fullName = `${runPrefix()} ${name}`;
  const [club] = await sql<{ id: string }>(
    `insert into public.clubs (name, status, taso_club_id) values (${q(fullName)}, ${q(opts.status ?? 'active')}, ${q(tasoClubId)}) returning id`,
  );
  const teams: Record<string, string> = {};
  for (const t of teamNames) {
    const taso = opts.tasoTeamIds?.[t] ?? null;
    const [row] = await sql<{ id: string }>(
      `insert into public.club_teams (club_id, name, enabled, taso_team_id) values (${q(club.id)}, ${q(t)}, ${!(opts.off ?? []).includes(t)}, ${q(taso)}) returning id`,
    );
    teams[t] = row.id;
  }
  return { id: club.id, name: fullName, tasoClubId, teams };
}

export const addClubUser = (clubId: string, userId: string) =>
  sql(`insert into public.club_members (club_id, user_id, role, verified_note) values (${q(clubId)}, ${q(userId)}, 'club_admin', 'e2e scenario') on conflict do nothing`);

export const addCoach = (clubTeamId: string, userId: string) =>
  sql(`insert into public.team_access (club_team_id, user_id, source) values (${q(clubTeamId)}, ${q(userId)}, 'operator') on conflict do nothing`);

export const setClubStatus = (clubId: string, status: 'pilot' | 'active' | 'suspended' | 'left') =>
  sql(`update public.clubs set status = ${q(status)} where id = ${q(clubId)}`);

/** Taso roster rows and fixtures for a club team (what a sync would have written). */
export async function seedTaso(
  clubTeamId: string,
  players: { id: string; first: string; last: string; shirt?: string }[],
  fixtures: { id: string; date: string; opponent: string; status?: string; home?: boolean }[],
): Promise<void> {
  if (players.length) {
    await sql(
      `insert into public.club_team_players (club_team_id, taso_player_id, first_name, last_name, shirt_number, content_hash) values ${players
        .map((p) => `(${q(clubTeamId)}, ${q(p.id)}, ${q(p.first)}, ${q(p.last)}, ${q(p.shirt ?? null)}, 'e2e')`)
        .join(', ')}`,
    );
  }
  if (fixtures.length) {
    await sql(
      `insert into public.club_fixtures (club_team_id, taso_match_id, date, status, is_home, opponent_name, content_hash) values ${fixtures
        .map((f) => `(${q(clubTeamId)}, ${q(f.id)}, ${q(f.date)}, ${q(f.status ?? 'fixture')}, ${f.home ?? true}, ${q(f.opponent)}, 'e2e')`)
        .join(', ')}`,
    );
  }
}

/** yyyy-mm-dd, `days` from today in Helsinki. */
export function day(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki' }).format(d);
}

export interface OwnData {
  teamId: string;
  teamName: string;
  /** The team's age group ("U10"): the training pickers start on it (#31). */
  ageGroup?: string;
  players?: { id: string; name: string; no?: string }[];
  games?: { id: string; date: string; opponent: string; notes?: string; home?: number; away?: number; goals?: number; time?: string }[];
  sessions?: {
    id: string; date: string; time?: string; theme?: string; blocks?: unknown[]; attendance?: unknown[];
    /** Training iteration 1 (079): a session for the whole age group (no team) and its expected count. */
    teamless?: boolean; expected?: number;
  }[];
  /** Coaches (personnel) of the coach, e.g. for the group / piste coaches of a practice. */
  personnel?: { id: string; name: string; role?: string }[];
}

/**
 * A coach's own (personal) team with players, games and practices, written as
 * that coach through PostgREST - what the app would have synced. A fresh
 * device of the coach pulls it on sign-in.
 */
export async function seedOwnData(acc: Account, d: OwnData): Promise<void> {
  const post = async (table: string, rows: unknown) => {
    const r = await rest('POST', table, acc.jwt, rows);
    if (r.status >= 300) throw new Error(`seed ${table} failed (${r.status}): ${JSON.stringify(r.body)}`);
  };
  await post('teams', { id: d.teamId, user_id: acc.id, name: d.teamName, ...(d.ageGroup ? { age_group: d.ageGroup } : {}) });
  if (d.personnel?.length) {
    await post('personnel', d.personnel.map((p) => ({ id: p.id, user_id: acc.id, name: p.name, role: p.role ?? 'coach' })));
  }
  const players = d.players ?? [];
  if (players.length) {
    await post('players', players.map((p) => ({ id: p.id, user_id: acc.id, name: p.name, jersey_number: p.no ?? null })));
    await post('team_players', players.map((p) => ({
      id: `${d.teamId}_${p.id}`, team_id: d.teamId, player_id: p.id, user_id: acc.id, name: p.name, jersey_number: p.no ?? null,
    })));
  }
  for (const g of d.games ?? []) {
    await post('games', {
      id: g.id, user_id: acc.id, team_id: d.teamId, team_name: d.teamName, opponent_name: g.opponent, game_date: g.date,
      home_score: g.home ?? 0, away_score: g.away ?? 0, game_notes: g.notes ?? '', is_played: g.date < day(0),
      ...(g.time ? { game_time: g.time } : {}),
    });
    if (players.length) {
      await post('game_players', players.map((p) => ({
        id: `${g.id}_${p.id}`, game_id: g.id, player_id: p.id, user_id: acc.id, player_name: p.name, jersey_number: p.no ?? null, is_selected: true,
      })));
    }
    for (let i = 0; i < (g.goals ?? 0); i++) {
      await post('game_events', {
        id: `${g.id}_e${i}`, game_id: g.id, user_id: acc.id, event_type: 'goal', time_seconds: 60 * (i + 1), order_index: i,
        scorer_id: players[i % Math.max(players.length, 1)]?.id ?? null,
      });
    }
  }
  // Dated an hour back, as a session synced earlier is: a row stamped seconds before
  // a launch counts as "just changed" there, and hydration's deletion pass keeps it
  // until a later launch (RECENT_LOCAL_CHANGE_MARGIN_MS in reverseMigrationService).
  const earlier = new Date(Date.now() - 3_600_000).toISOString();
  for (const s of d.sessions ?? []) {
    await post('training_sessions', {
      user_id: acc.id, id: s.id, team_id: s.teamless ? null : d.teamId, session_date: s.date, start_time: s.time ?? null, theme: s.theme ?? null,
      blocks: s.blocks ?? [], attendance: s.attendance ?? [], created_at: earlier, updated_at: earlier,
      ...(s.expected !== undefined ? { expected_count: s.expected } : {}),
    });
  }
}
