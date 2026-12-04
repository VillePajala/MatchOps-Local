import logger from '@/utils/logger';
import { getErrorMessage, isNetworkLikeMessage } from '@/utils/transientErrors';
import { ClubReadError } from '@/club/clubActions';
import { parseFixtureRow } from '@/club/clubTaso';
import { isOpenable } from '@/club/fixtureGame';
import type { DataStore } from '@/interfaces/DataStore';
import type { AppState, SavedGamesCollection } from '@/types/game';
import type { ClubFixture } from '@/types/club';

/**
 * Club layer part 5 (migration 077, club-layer-plan.md 2.2 / 7.8): "Liitä oma
 * joukkue seuran joukkueeseen". A coach with access to a club team links one
 * of their own teams to it and chooses what moves to the club:
 *
 * - 'forward' ("vain tästä eteenpäin"): the team, its roster and its upcoming
 *   games and training sessions (today or later). Older games, plans,
 *   reports and stat adjustments stay personal.
 * - 'history' ("myös historia"): also every old game, the team's plans and
 *   reports, sessions and stat adjustments. A one-way transfer to the club.
 *
 * Players are matched to the club team's Taso roster by name and shirt number
 * and games to its fixtures by date and opponent (pure functions below, the
 * app suggests, the coach confirms). The move itself is ONE server RPC
 * (club_link_own_team): all or nothing, idempotent, and a dry run of the same
 * RPC gives the summary the coach sees before confirming.
 *
 * Nothing in the game changes: a linked game keeps its lineups, events and
 * report, so statistics stay the same; they now sit under the club team.
 */

export type LinkMode = 'forward' | 'history';

// ---------------------------------------------------------------------------
// Matching (pure)
// ---------------------------------------------------------------------------

/** A Taso roster row of the club team (club_team_players). */
export interface TasoRosterPlayer {
  tasoPlayerId: string;
  firstName: string;
  lastName: string;
  shirtNumber: string | null;
}

export interface OwnPlayer {
  id: string;
  name: string;
  nickname?: string;
  jerseyNumber?: string;
}

/**
 * strong: name and number agree (or name agrees and a number is missing) -
 *   preselected.
 * check: a likely match the coach must look at (same name, different number)
 *   - suggested, not preselected.
 */
export type MatchConfidence = 'strong' | 'check';

export interface PlayerSuggestion {
  playerId: string;
  /** The suggested Taso player, null when there is none (or it is ambiguous). */
  tasoPlayerId: string | null;
  confidence: MatchConfidence | null;
  /** Why there is no strong suggestion, when it helps the coach. */
  note: 'number_differs' | 'ambiguous' | null;
}

/** Case-, accent-form-, dot- and whitespace-insensitive name key. */
export function personKey(name: string): string {
  return name.normalize('NFC').replace(/[.,]/g, ' ').trim().replace(/\s+/g, ' ').toLocaleLowerCase('fi');
}

/** "07", "#7" and "7" are the same shirt; null when there is no number. */
export function shirtKey(n: string | null | undefined): string | null {
  if (n == null) return null;
  const v = n.trim().replace(/^#/, '');
  if (!v) return null;
  return /^\d+$/.test(v) ? String(parseInt(v, 10)) : v.toLocaleLowerCase('fi');
}

/** Pair score: 4 name + number, 3 name (number missing) or short name + number, 2 name with another number. */
function playerScore(own: OwnPlayer, taso: TasoRosterPlayer): number {
  const ownKeys = [personKey(own.name), own.nickname ? personKey(own.nickname) : ''].filter(Boolean);
  const first = personKey(taso.firstName);
  const last = personKey(taso.lastName);
  const full = new Set([`${first} ${last}`, `${last} ${first}`].map((s) => s.trim()));
  const short = new Set([first, last ? `${first} ${last[0]}` : first].filter(Boolean));
  const ownNo = shirtKey(own.jerseyNumber);
  const tasoNo = shirtKey(taso.shirtNumber);
  const numbers: 'same' | 'differ' | 'unknown' = ownNo === null || tasoNo === null ? 'unknown' : ownNo === tasoNo ? 'same' : 'differ';
  if (ownKeys.some((k) => full.has(k))) return numbers === 'same' ? 4 : numbers === 'unknown' ? 3 : 2;
  // A first name alone (or with an initial) is only good enough with the same number.
  if (ownKeys.some((k) => short.has(k)) && numbers === 'same') return 3;
  return 0;
}

/**
 * Suggest a Taso player for each own player. Never a Taso player twice, never
 * a guess: when two candidates tie (two Aadas without numbers, two own
 * players with the same name), nobody gets that suggestion and the coach picks.
 */
export function suggestPlayerMatches(own: OwnPlayer[], taso: TasoRosterPlayer[]): PlayerSuggestion[] {
  const best = new Map<string, { tasoPlayerId: string; score: number } | 'ambiguous'>();
  for (const p of own) {
    let top = 0;
    let ids: string[] = [];
    for (const t of taso) {
      const s = playerScore(p, t);
      if (s > top) {
        top = s;
        ids = [t.tasoPlayerId];
      } else if (s === top && s > 0) ids.push(t.tasoPlayerId);
    }
    if (top >= 2) best.set(p.id, ids.length === 1 ? { tasoPlayerId: ids[0], score: top } : 'ambiguous');
  }
  // A Taso player claimed by several own players: the single highest score
  // keeps it; a tie leaves it to the coach.
  const claims = new Map<string, { playerId: string; score: number }[]>();
  for (const [playerId, b] of best) {
    if (b === 'ambiguous') continue;
    claims.set(b.tasoPlayerId, [...(claims.get(b.tasoPlayerId) ?? []), { playerId, score: b.score }]);
  }
  const winner = new Map<string, string | null>();
  for (const [tasoId, list] of claims) {
    const top = Math.max(...list.map((c) => c.score));
    const tops = list.filter((c) => c.score === top);
    winner.set(tasoId, tops.length === 1 ? tops[0].playerId : null);
  }
  return own.map((p) => {
    const b = best.get(p.id);
    if (!b) return { playerId: p.id, tasoPlayerId: null, confidence: null, note: null };
    if (b === 'ambiguous' || winner.get(b.tasoPlayerId) === null) {
      return { playerId: p.id, tasoPlayerId: null, confidence: null, note: 'ambiguous' };
    }
    if (winner.get(b.tasoPlayerId) !== p.id) return { playerId: p.id, tasoPlayerId: null, confidence: null, note: null };
    return b.score >= 3
      ? { playerId: p.id, tasoPlayerId: b.tasoPlayerId, confidence: 'strong', note: null }
      : { playerId: p.id, tasoPlayerId: b.tasoPlayerId, confidence: 'check', note: 'number_differs' };
  });
}

/** Taso player ids chosen for more than one own player (the coach must fix them). */
export function duplicateSelections(selected: Record<string, string | null>): Set<string> {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const id of Object.values(selected)) {
    if (!id) continue;
    if (seen.has(id)) dup.add(id);
    seen.add(id);
  }
  return dup;
}

/** Today in Finland (YYYY-MM-DD): the server's "from now on" boundary too. */
export function helsinkiToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Does a game of the team move in this mode? (Same rule as the RPC.) */
export function gameInScope(gameDate: string, mode: LinkMode, today: string): boolean {
  return mode === 'history' || (gameDate ?? '').slice(0, 10) >= today;
}

export interface OwnGame {
  id: string;
  gameDate: string;
  gameTime?: string;
  opponentName: string;
  tasoMatchId?: string;
}

export interface GameSuggestion {
  gameId: string;
  tasoMatchId: string;
  confidence: MatchConfidence;
}

function opponentMatch(own: string, taso: string): MatchConfidence | null {
  const a = personKey(own);
  const b = personKey(taso);
  if (!a || !b) return null;
  if (a === b) return 'strong';
  // "FC Kontu" vs "FC Kontu P11 Valkoinen": one inside the other, long enough to mean it.
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.length >= 4 && longer.includes(shorter) ? 'check' : null;
}

/**
 * Suggest a fixture for each own game of the team in scope: the same date and
 * opponent. Each fixture and each game at most once; a game already linked
 * to a fixture, a fixture another game already has, and a cancelled fixture
 * are left out. Two candidates on the same day (a tournament with two games
 * against the same team) are told apart by kick-off time, or left to the coach.
 */
export function suggestGameMatches(
  games: OwnGame[],
  fixtures: ClubFixture[],
  mode: LinkMode,
  today: string,
  takenMatchIds: ReadonlySet<string>,
): GameSuggestion[] {
  const open = fixtures.filter((f) => isOpenable(f) && !takenMatchIds.has(f.tasoMatchId));
  const candidates = new Map<string, { fixture: ClubFixture; confidence: MatchConfidence }[]>();
  for (const g of games) {
    if (g.tasoMatchId || !gameInScope(g.gameDate, mode, today)) continue;
    const list = open.flatMap((f) => {
      if (f.date !== g.gameDate.slice(0, 10)) return [];
      const c = opponentMatch(g.opponentName, f.opponentName);
      return c ? [{ fixture: f, confidence: c }] : [];
    });
    if (list.length > 0) candidates.set(g.id, list);
  }
  const byFixture = new Map<string, string[]>();
  for (const [gameId, list] of candidates) {
    for (const c of list) byFixture.set(c.fixture.tasoMatchId, [...(byFixture.get(c.fixture.tasoMatchId) ?? []), gameId]);
  }
  const timeOf = new Map(games.map((g) => [g.id, (g.gameTime ?? '').slice(0, 5)]));
  const out: GameSuggestion[] = [];
  const used = new Set<string>();
  for (const g of games) {
    const list = candidates.get(g.id);
    if (!list) continue;
    let pick = list;
    // Several fixtures for the game, or several games for its fixture: the kick-off time decides.
    if (list.length > 1 || list.some((c) => (byFixture.get(c.fixture.tasoMatchId) ?? []).length > 1)) {
      const t = timeOf.get(g.id);
      pick = t ? list.filter((c) => c.fixture.time === t) : [];
      if (pick.length === 1) {
        const rivals = (byFixture.get(pick[0].fixture.tasoMatchId) ?? []).filter((id) => id !== g.id && timeOf.get(id) === t);
        if (rivals.length > 0) pick = [];
      }
    }
    if (pick.length !== 1 || used.has(pick[0].fixture.tasoMatchId)) continue;
    used.add(pick[0].fixture.tasoMatchId);
    out.push({ gameId: g.id, tasoMatchId: pick[0].fixture.tasoMatchId, confidence: pick[0].confidence });
  }
  return out;
}

/** The team's games as matching input. */
export function teamGames(games: SavedGamesCollection, teamId: string): OwnGame[] {
  return Object.entries(games).flatMap(([id, g]) =>
    g && (g.teamId ?? '') === teamId
      ? [{ id, gameDate: g.gameDate ?? '', gameTime: g.gameTime || undefined, opponentName: g.opponentName ?? '', tasoMatchId: g.tasoMatchId || undefined }]
      : [],
  );
}

// ---------------------------------------------------------------------------
// The RPC (dry run = summary; then the move)
// ---------------------------------------------------------------------------

export type LinkError =
  | 'not_found'
  | 'paused'
  | 'invalid'
  | 'already_linked'
  | 'other_team_linked'
  | 'bad_link'
  | 'rate_limited'
  | 'offline'
  | 'failed';

const REFUSALS: ReadonlySet<string> = new Set([
  'not_found', 'paused', 'invalid', 'already_linked', 'other_team_linked', 'bad_link', 'rate_limited',
]);

export interface LinkCounts {
  mode: LinkMode;
  players: number;
  games: number;
  plans: number;
  sessions: number;
  adjustments: number;
  reports: number;
  playerLinks: number;
  fixtureLinks: number;
  /** Rows of the scope still personal (0 = everything has moved already). */
  toMove: number;
  /** The team was already linked to this club team before. */
  teamLinked: boolean;
  /** The real run only: rows written now (0 on a rerun). */
  changed: number;
  /**
   * A club team another coach already linked (owner decision 2026-12-05):
   * the caller's players that are the same person as a player already in the
   * club team (same Taso player, or same name + shirt number).
   */
  mergedPlayerIds: string[];
  /**
   * The caller's games that are the same match as a game already in the club
   * team (same Taso match, or same date + opponent): the club team keeps its
   * game, these stay the caller's own and do not move.
   */
  conflictGameIds: string[];
}

export type LinkResult = { ok: true; counts: LinkCounts } | { ok: false; error: LinkError };

export interface LinkRequest {
  teamId: string;
  clubTeamId: string;
  mode: LinkMode;
  playerLinks: { playerId: string; tasoPlayerId: string }[];
  gameLinks: { gameId: string; tasoMatchId: string }[];
}

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** club_link_own_team's answer (exported for the contract tests). */
export function parseLinkAnswer(data: unknown): LinkResult {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, error: 'failed' };
  const d = data as Record<string, unknown>;
  if (d.ok === false) {
    return { ok: false, error: typeof d.error === 'string' && REFUSALS.has(d.error) ? (d.error as LinkError) : 'failed' };
  }
  if (d.ok !== true || (d.mode !== 'forward' && d.mode !== 'history')) return { ok: false, error: 'failed' };
  return {
    ok: true,
    counts: {
      mode: d.mode,
      players: n(d.players),
      games: n(d.games),
      plans: n(d.plans),
      sessions: n(d.sessions),
      adjustments: n(d.adjustments),
      reports: n(d.reports),
      playerLinks: n(d.player_links),
      fixtureLinks: n(d.fixture_links),
      toMove: n(d.to_move),
      teamLinked: d.team_linked === true,
      changed: n(d.changed),
      mergedPlayerIds: ids(d.merged_player_ids),
      conflictGameIds: ids(d.conflict_game_ids),
    },
  };
}

async function client() {
  const { getSupabaseClient } = await import('@/datastore/supabase/client');
  return getSupabaseClient();
}

/** The RPC arguments (exported for the contract tests). */
export function linkArgs(req: LinkRequest, dryRun: boolean) {
  return {
    p_team_id: req.teamId,
    p_club_team_id: req.clubTeamId,
    p_mode: req.mode,
    p_player_links: req.playerLinks.map((l) => ({ player_id: l.playerId, taso_player_id: l.tasoPlayerId })),
    p_game_links: req.gameLinks.map((l) => ({ game_id: l.gameId, taso_match_id: l.tasoMatchId })),
    p_dry_run: dryRun,
  };
}

/** Ask for the summary (dryRun) or do the move. Never throws. */
export async function linkOwnTeam(req: LinkRequest, dryRun: boolean): Promise<LinkResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error: 'offline' };
  try {
    // The RPC is newer than the generated types (migration 077, staging only).
    const { data, error } = await (await client()).rpc('club_link_own_team' as never, linkArgs(req, dryRun) as never);
    if (error) {
      const message = getErrorMessage(error);
      if (isNetworkLikeMessage(message)) return { ok: false, error: 'offline' };
      logger.warn('[Club] club_link_own_team failed', message);
      return { ok: false, error: 'failed' };
    }
    const result = parseLinkAnswer(data);
    if (!result.ok && result.error === 'failed') logger.warn('[Club] Unexpected club_link_own_team answer');
    return result;
  } catch (error) {
    const message = getErrorMessage(error);
    if (isNetworkLikeMessage(message)) return { ok: false, error: 'offline' };
    logger.warn('[Club] club_link_own_team failed', message);
    return { ok: false, error: 'failed' };
  }
}

// ---------------------------------------------------------------------------
// Reads: the club team's Taso roster and every stored fixture
// ---------------------------------------------------------------------------

function readFailed(name: string, error: unknown): never {
  const message = getErrorMessage(error);
  logger.warn(`[Club] ${name} failed`, message);
  throw new ClubReadError(isNetworkLikeMessage(message));
}

/** One club_team_players row; null when it has no id. */
export function parseRosterRow(row: unknown): TasoRosterPlayer | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as Record<string, unknown>;
  if (typeof r.taso_player_id !== 'string' || !r.taso_player_id) return null;
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return {
    tasoPlayerId: r.taso_player_id,
    firstName: s(r.first_name),
    lastName: s(r.last_name),
    shirtNumber: s(r.shirt_number) || null,
  };
}

export async function loadClubTeamRoster(clubTeamId: string): Promise<TasoRosterPlayer[]> {
  const { data, error } = await (await client())
    .from('club_team_players')
    .select('taso_player_id, first_name, last_name, shirt_number')
    .eq('club_team_id', clubTeamId)
    .is('removed_at', null)
    .order('last_name', { ascending: true });
  if (error) readFailed('club_team_players', error);
  return (data ?? []).flatMap((row: unknown) => {
    const p = parseRosterRow(row);
    return p ? [p] : [];
  });
}

/** Every stored fixture of the club team (12 months, plan 8.3) - history needs the past ones too. */
export async function loadAllClubTeamFixtures(clubTeamId: string): Promise<ClubFixture[]> {
  const { data, error } = await (await client())
    .from('club_fixtures')
    .select(
      'club_team_id, taso_match_id, date, time, status, is_home, opponent_name, venue_name, venue_city, venue_lat, venue_lon, competition_type, taso_competition_id, competition_name, category_name, group_name, period_count, period_min, fs_own, fs_opp',
    )
    .eq('club_team_id', clubTeamId)
    .is('removed_at', null)
    .order('date', { ascending: true });
  if (error) readFailed('club_fixtures', error);
  return (data ?? []).flatMap((row: unknown) => {
    const f = parseFixtureRow(row);
    return f ? [f] : [];
  });
}

// ---------------------------------------------------------------------------
// After the move: this device's copy
// ---------------------------------------------------------------------------

/**
 * The server rows have moved; this device's copy learns the two things the
 * app reads: the team's club link (fixtures open in this team) and each
 * linked game's fixture (the "Game" mark, no duplicate when the fixture is
 * opened). Idempotent; a failure is counted, and the coach can run the link
 * again (the RPC then changes nothing more and this step is retried).
 */
export async function applyLinkLocally(
  store: Pick<DataStore, 'getTeams' | 'updateTeam' | 'getGames' | 'saveGame'>,
  teamId: string,
  clubTeamId: string,
  gameLinks: { gameId: string; tasoMatchId: string }[],
): Promise<{ failed: number }> {
  let failed = 0;
  try {
    const team = (await store.getTeams(true)).find((t) => t.id === teamId);
    if (team && team.clubTeamId !== clubTeamId) await store.updateTeam(teamId, { clubTeamId });
  } catch (error) {
    logger.warn('[Club] Local team link failed', getErrorMessage(error));
    failed += 1;
  }
  if (gameLinks.length === 0) return { failed };
  let games: SavedGamesCollection = {};
  try {
    games = await store.getGames();
  } catch (error) {
    logger.warn('[Club] Local games read failed', getErrorMessage(error));
    return { failed: failed + gameLinks.length };
  }
  for (const link of gameLinks) {
    const game: AppState | undefined = games[link.gameId];
    if (!game || game.tasoMatchId === link.tasoMatchId) continue;
    try {
      await store.saveGame(link.gameId, { ...game, tasoMatchId: link.tasoMatchId });
    } catch (error) {
      logger.warn('[Club] Local game link failed', getErrorMessage(error));
      failed += 1;
    }
  }
  return { failed };
}
