import logger from '@/utils/logger';
import { getErrorMessage, isNetworkLikeMessage } from '@/utils/transientErrors';
import { ClubReadError } from '@/club/clubActions';
import type {
  ClubFixture,
  ClubFixtureStatus,
  ClubSyncOutcome,
  ClubTasoState,
  ClubTasoStatus,
  TasoOfficialSuggestion,
} from '@/types/club';

/**
 * Club layer part 4 (migration 075, club-layer-plan.md 3.1 / 3.5 / 6 / 7.3):
 * the club's Taso key, the server sync and the fixture list, as the app sees
 * them.
 *
 * - The key goes to the `club-sync` Edge Function once (set_key) and never
 *   comes back: the app only ever reads the connection STATE
 *   (get_club_taso_status).
 * - The app never calls Taso. It reads the club tables the sync writes
 *   (club_fixtures; the roster table club_team_players is read by the
 *   roster matching of part 5), which RLS limits to the coach's own
 *   teams (all teams for the club user).
 *
 * Actions never throw: they answer a ClubTasoResult with a fixed error code
 * the UI has a message for. Reads throw ClubReadError (no server detail).
 */

export type ClubTasoError =
  | 'not_found'
  | 'paused'
  | 'not_linked'
  | 'invalid_key'
  | 'wrong_club'
  | 'not_configured'
  | 'busy'
  | 'too_soon'
  | 'no_taso_team'
  | 'taso_rejected_key'
  | 'taso_unavailable'
  | 'rate_limited'
  | 'offline'
  | 'failed';

export interface ClubSyncSummary {
  outcome: ClubSyncOutcome;
  teams: number;
  fixturesChanged: number;
  playersChanged: number;
  mock: boolean;
}

export type ClubTasoResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: ClubTasoError };

const REFUSALS: ReadonlySet<string> = new Set([
  'not_found',
  'paused',
  'not_linked',
  'invalid_key',
  'wrong_club',
  'not_configured',
  'busy',
  'too_soon',
  'no_taso_team',
  'taso_rejected_key',
  'taso_unavailable',
]);

/** The coach's fixture window (owner decision Q4: 14 days back, ~60 ahead). */
export const FIXTURE_DAYS_BACK = 14;
export const FIXTURE_DAYS_AHEAD = 60;

async function client() {
  const { getSupabaseClient } = await import('@/datastore/supabase/client');
  return getSupabaseClient();
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// ---------------------------------------------------------------------------
// Parsing (exported for the contract tests)
// ---------------------------------------------------------------------------

const STATUSES: ReadonlySet<string> = new Set([
  'fixture', 'planned', 'live', 'played', 'canceled', 'suspended', 'abandoned', 'reschedule', 'unknown',
]);

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** One club_fixtures row; null when a required field is missing. */
export function parseFixtureRow(row: unknown): ClubFixture | null {
  if (!isRecord(row)) return null;
  const clubTeamId = text(row.club_team_id);
  const tasoMatchId = text(row.taso_match_id);
  const date = text(row.date);
  const opponentName = text(row.opponent_name);
  if (!clubTeamId || !tasoMatchId || !date || !/^\d{4}-\d{2}-\d{2}/.test(date) || !opponentName) return null;
  const status = typeof row.status === 'string' && STATUSES.has(row.status) ? (row.status as ClubFixtureStatus) : 'unknown';
  const ours = num(row.fs_own);
  const theirs = num(row.fs_opp);
  return {
    clubTeamId,
    tasoMatchId,
    date: date.slice(0, 10),
    time: text(row.time),
    status,
    isHome: row.is_home === true,
    opponentName,
    venueName: text(row.venue_name),
    venueCity: text(row.venue_city),
    venueLat: num(row.venue_lat),
    venueLon: num(row.venue_lon),
    competitionType: row.competition_type === 'tournament' ? 'tournament' : 'league',
    tasoCompetitionId: text(row.taso_competition_id),
    competitionName: text(row.competition_name),
    categoryName: text(row.category_name),
    groupName: text(row.group_name),
    periodCount: num(row.period_count),
    periodMinutes: num(row.period_min),
    officialScore: status === 'played' && ours !== null && theirs !== null ? { ours, theirs } : null,
  };
}

const TASO_STATES: ReadonlySet<string> = new Set(['ok', 'key_rejected', 'unavailable']);
const OUTCOMES: ReadonlySet<string> = new Set(['ok', 'partial', 'unavailable', 'key_rejected', 'error', 'abandoned']);

/** get_club_taso_status's answer; null for "not your club". */
export function parseTasoStatus(data: unknown): ClubTasoStatus | null {
  if (!isRecord(data) || (data.role !== 'admin' && data.role !== 'coach')) return null;
  const run = isRecord(data.last_run) ? data.last_run : null;
  return {
    role: data.role,
    connected: data.connected === true,
    state: typeof data.state === 'string' && TASO_STATES.has(data.state) ? (data.state as ClubTasoState) : null,
    lastOkAt: text(data.last_ok_at),
    setAt: text(data.set_at),
    setBy: text(data.set_by),
    linked: data.linked === true,
    lastRun: run && text(run.started_at)
      ? {
          startedAt: run.started_at as string,
          finishedAt: text(run.finished_at),
          outcome: typeof run.outcome === 'string' && OUTCOMES.has(run.outcome) ? (run.outcome as ClubSyncOutcome) : null,
          teams: num(run.teams) ?? 0,
          fixturesChanged: num(run.fixtures_changed) ?? 0,
          playersChanged: num(run.players_changed) ?? 0,
          mock: run.mock === true,
        }
      : null,
    fixtures: num(data.fixtures) ?? 0,
    players: num(data.players) ?? 0,
  };
}

/** The club-sync function's answer to an action. */
export function parseFunctionAnswer(data: unknown): { ok: true; body: Record<string, unknown> } | { ok: false; error: ClubTasoError } {
  if (!isRecord(data)) return { ok: false, error: 'failed' };
  if (data.ok === true) return { ok: true, body: data };
  if (typeof data.error === 'string' && REFUSALS.has(data.error)) return { ok: false, error: data.error as ClubTasoError };
  return { ok: false, error: 'failed' };
}

// ---------------------------------------------------------------------------
// Club user: the key, the sync, the officials suggestion (Edge Function)
// ---------------------------------------------------------------------------

/** The HTTP status of a functions.invoke error, when it has one. */
function statusOf(error: unknown): number | null {
  if (!isRecord(error)) return null;
  const ctx = error.context;
  return isRecord(ctx) && typeof ctx.status === 'number' ? ctx.status : null;
}

async function invoke(body: Record<string, unknown>): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; error: ClubTasoError }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error: 'offline' };
  try {
    const { data, error } = await (await client()).functions.invoke('club-sync', { body });
    if (error) {
      const status = statusOf(error);
      if (status === 429) return { ok: false, error: 'rate_limited' };
      const message = getErrorMessage(error);
      if (status === null && isNetworkLikeMessage(message)) return { ok: false, error: 'offline' };
      // Never the body: it is ours, but the rule is no server detail in logs either.
      logger.warn('[Club] club-sync failed', { action: body.action, status });
      return { ok: false, error: 'failed' };
    }
    const answer = parseFunctionAnswer(data);
    if (!answer.ok && answer.error === 'failed') logger.warn('[Club] Unexpected club-sync answer', { action: body.action });
    return answer;
  } catch (error) {
    if (isNetworkLikeMessage(getErrorMessage(error))) return { ok: false, error: 'offline' };
    logger.warn('[Club] club-sync failed', { action: body.action });
    return { ok: false, error: 'failed' };
  }
}

/** Store (or replace) the club's Taso key. The key is sent once and never read back. */
export async function setClubTasoKey(clubId: string, key: string): Promise<ClubTasoResult<{ mock: boolean }>> {
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > 512 || /\s/.test(trimmed)) return { ok: false, error: 'invalid_key' };
  const r = await invoke({ action: 'set_key', club_id: clubId, key: trimmed });
  return r.ok ? { ok: true, mock: r.body.mock === true } : r;
}

export async function removeClubTasoKey(clubId: string): Promise<ClubTasoResult> {
  const r = await invoke({ action: 'remove_key', club_id: clubId });
  return r.ok ? { ok: true } : r;
}

/** "Hae nyt": one sync of the club now (the server allows one per 10 minutes). */
export async function syncClubNow(clubId: string): Promise<ClubTasoResult<{ summary: ClubSyncSummary }>> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error: 'offline' };
  try {
    const { data, error } = await (await client()).functions.invoke('club-sync', { body: { action: 'sync', club_id: clubId } });
    if (error) {
      if (statusOf(error) === 429) return { ok: false, error: 'rate_limited' };
      if (statusOf(error) === null && isNetworkLikeMessage(getErrorMessage(error))) return { ok: false, error: 'offline' };
      logger.warn('[Club] club-sync sync failed', { status: statusOf(error) });
      return { ok: false, error: 'failed' };
    }
    if (!isRecord(data)) return { ok: false, error: 'failed' };
    // A run that happened but failed still answers its outcome.
    if (typeof data.outcome === 'string' && OUTCOMES.has(data.outcome)) {
      const summary: ClubSyncSummary = {
        outcome: data.outcome as ClubSyncOutcome,
        teams: num(data.teams) ?? 0,
        fixturesChanged: num(data.fixtures_changed) ?? 0,
        playersChanged: num(data.players_changed) ?? 0,
        mock: data.mock === true,
      };
      if (summary.outcome === 'ok' || summary.outcome === 'partial') return { ok: true, summary };
      return { ok: false, error: summary.outcome === 'key_rejected' ? 'taso_rejected_key' : 'taso_unavailable' };
    }
    const answer = parseFunctionAnswer(data);
    return answer.ok ? { ok: false, error: 'failed' } : answer;
  } catch (error) {
    if (isNetworkLikeMessage(getErrorMessage(error))) return { ok: false, error: 'offline' };
    logger.warn('[Club] club-sync sync failed');
    return { ok: false, error: 'failed' };
  }
}

/** Taso's officials of one club team (names + roles), as an invite suggestion. Empty on any failure. */
export async function loadOfficialSuggestions(clubTeamId: string): Promise<TasoOfficialSuggestion[]> {
  const r = await invoke({ action: 'officials', club_team_id: clubTeamId });
  if (!r.ok || !Array.isArray(r.body.officials)) return [];
  return r.body.officials.flatMap((o: unknown) =>
    isRecord(o) && typeof o.name === 'string' && o.name.trim()
      ? [{ name: o.name.trim().slice(0, 80), role: typeof o.role === 'string' && o.role.trim() ? o.role.trim().slice(0, 60) : null }]
      : [],
  );
}

// ---------------------------------------------------------------------------
// Reads (RLS: own teams for a coach, the whole club for its club user)
// ---------------------------------------------------------------------------

function readFailed(name: string, error: unknown): never {
  const message = getErrorMessage(error);
  logger.warn(`[Club] ${name} failed`, message);
  throw new ClubReadError(isNetworkLikeMessage(message));
}

export async function loadClubTasoStatus(clubId: string): Promise<ClubTasoStatus | null> {
  const { data, error } = await (await client()).rpc('get_club_taso_status', { p_club_id: clubId });
  if (error) readFailed('get_club_taso_status', error);
  return parseTasoStatus(data);
}

const FIXTURE_COLUMNS =
  'club_team_id, taso_match_id, date, time, status, is_home, opponent_name, venue_name, venue_city, venue_lat, venue_lon, competition_type, taso_competition_id, competition_name, category_name, group_name, period_count, period_min, fs_own, fs_opp';

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The window the coach's list shows, around `nowMs` (YYYY-MM-DD). */
export function coachFixtureWindow(nowMs: number): { from: string; to: string } {
  return { from: isoDay(nowMs - FIXTURE_DAYS_BACK * 86_400_000), to: isoDay(nowMs + FIXTURE_DAYS_AHEAD * 86_400_000) };
}

/** The live (not removed) fixtures of these club teams inside the window, by date and time. */
export async function loadClubFixtures(clubTeamIds: string[], window: { from: string; to: string }): Promise<ClubFixture[]> {
  if (clubTeamIds.length === 0) return [];
  const { data, error } = await (await client())
    .from('club_fixtures')
    .select(FIXTURE_COLUMNS)
    .in('club_team_id', clubTeamIds)
    .gte('date', window.from)
    .lte('date', window.to)
    .is('removed_at', null)
    .order('date', { ascending: true })
    .order('time', { ascending: true, nullsFirst: false });
  if (error) readFailed('club_fixtures', error);
  return (data ?? []).flatMap((row: unknown) => {
    const f = parseFixtureRow(row);
    return f ? [f] : [];
  });
}
