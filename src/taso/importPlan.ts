import type { AppState, SavedGamesCollection } from '@/types/game';
import type { Player, TeamPlayer } from '@/types';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import type { TasoFixture, TasoPlayerLite, TasoPreviewPayload } from './types';

/**
 * Taso read trial: what an import WOULD do, computed without touching storage,
 * so the preview shows exactly what the import then performs.
 *
 * Players (never deleted, never renamed):
 * - matched to the club roster by name + shirt number first, then by a unique
 *   name alone (a changed shirt number is not a new child);
 * - an archived match is left alone (the coach archived that player on purpose);
 * - otherwise created with name and shirt number only;
 * - matched and created players are added to the chosen team if not in it yet.
 *
 * Fixtures become upcoming games:
 * - only those still to be played (not played, cancelled, suspended or
 *   abandoned, and not before today);
 * - a fixture already imported (same Taso match id) updates that game's
 *   opponent, date, time, venue (with its pin), home/away and format - but
 *   only while the game is
 *   untouched (not started, nothing recorded, not marked played). A game the
 *   coach has used is never changed by an import.
 */

export type PlayerAction = 'link' | 'create' | 'archived';

export interface PlannedPlayer {
  taso: TasoPlayerLite;
  name: string;
  jerseyNumber?: string;
  action: PlayerAction;
  /** The roster player it matched ('link' / 'archived'). */
  playerId?: string;
  /** Already in the chosen team's roster. */
  inTeam: boolean;
}

export type FixtureAction = 'create' | 'update' | 'unchanged' | 'skip';
export type FixtureSkipReason = 'past' | 'played' | 'canceled' | 'started';

export interface PlannedFixture {
  fixture: TasoFixture;
  action: FixtureAction;
  reason?: FixtureSkipReason;
  /** The existing game ('update' / 'unchanged' / 'skip' with reason 'started'). */
  gameId?: string;
}

export interface TasoImportPlan {
  players: PlannedPlayer[];
  fixtures: PlannedFixture[];
  counts: {
    playersToCreate: number;
    playersToLink: number;
    playersToAddToTeam: number;
    gamesToCreate: number;
    gamesToUpdate: number;
  };
}

export interface PlanInput {
  payload: TasoPreviewPayload;
  /** The club roster (all players, archived included). */
  roster: Player[];
  /** The chosen MatchOps team's roster. */
  teamRoster: TeamPlayer[];
  games: SavedGamesCollection;
  /** YYYY-MM-DD */
  today: string;
}

/** Case-, accent-form- and whitespace-insensitive name key. */
export function nameKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('fi');
}

const numberKey = (n: string | null | undefined): string => (n ?? '').trim().replace(/^0+(?=\d)/, '');

export function tasoPlayerName(p: TasoPlayerLite): string {
  return `${p.first_name} ${p.last_name}`.trim().replace(/\s+/g, ' ').slice(0, VALIDATION_LIMITS.PLAYER_NAME_MAX);
}

export function planPlayers(players: TasoPlayerLite[], roster: Player[], teamRoster: TeamPlayer[]): PlannedPlayer[] {
  const inTeam = new Set(teamRoster.map((p) => p.id));
  const claimed = new Set<string>();
  const byName = new Map<string, Player[]>();
  for (const p of roster) {
    const k = nameKey(p.name);
    byName.set(k, [...(byName.get(k) ?? []), p]);
  }
  return players.map((taso) => {
    const name = tasoPlayerName(taso);
    const number = numberKey(taso.shirt_number);
    const candidates = (byName.get(nameKey(name)) ?? []).filter((p) => !claimed.has(p.id));
    const exact = number ? candidates.filter((p) => numberKey(p.jerseyNumber) === number) : [];
    const match = exact.length === 1 ? exact[0] : candidates.length === 1 ? candidates[0] : undefined;
    const base = { taso, name, jerseyNumber: number || undefined };
    if (!match) return { ...base, action: 'create' as const, inTeam: false };
    claimed.add(match.id);
    return {
      ...base,
      action: match.archived ? ('archived' as const) : ('link' as const),
      playerId: match.id,
      inTeam: inTeam.has(match.id),
    };
  });
}

/** Untouched = nothing about the match has happened in the app yet. */
export function isUntouchedGame(game: AppState): boolean {
  return (
    (game.gameStatus ?? 'notStarted') === 'notStarted' &&
    !game.isPlayed &&
    (game.timeElapsedInSeconds ?? 0) === 0 &&
    (game.gameEvents ?? []).length === 0
  );
}

/** The game fields an import owns, from a fixture. */
export type FixtureFields = Pick<AppState, 'opponentName' | 'gameDate' | 'gameTime' | 'gameLocation' | 'homeOrAway'> &
  Partial<Pick<AppState, 'locationLat' | 'locationLng' | 'numberOfPeriods' | 'periodDurationMinutes'>>;

/**
 * The venue pin follows the venue: always present as keys (undefined when
 * Taso has no coordinates), so a moved fixture never keeps the old venue's
 * pin. The format is only set when Taso has a count the app supports (1 or 2
 * periods) and a length; otherwise the game keeps its own.
 */
export function fixtureFields(f: TasoFixture): FixtureFields {
  const fields: FixtureFields = {
    opponentName: f.opponent.slice(0, VALIDATION_LIMITS.TEAM_NAME_MAX),
    gameDate: f.date,
    gameTime: f.time ?? '',
    gameLocation: f.venue ?? '',
    homeOrAway: f.home_or_away,
    locationLat: f.venue_lat ?? undefined,
    locationLng: f.venue_lon ?? undefined,
  };
  if ((f.period_count === 1 || f.period_count === 2) && f.period_min !== null) {
    fields.numberOfPeriods = f.period_count;
    fields.periodDurationMinutes = f.period_min;
  }
  return fields;
}

const SKIP_STATUS: Partial<Record<TasoFixture['status'], FixtureSkipReason>> = {
  played: 'played',
  canceled: 'canceled',
  abandoned: 'canceled',
  suspended: 'canceled',
};

export function planFixtures(fixtures: TasoFixture[], games: SavedGamesCollection, today: string): PlannedFixture[] {
  const byTasoId = new Map<string, [string, AppState]>();
  for (const [id, g] of Object.entries(games)) {
    if (g?.tasoMatchId) byTasoId.set(g.tasoMatchId, [id, g]);
  }
  return fixtures.map((fixture) => {
    const existing = byTasoId.get(fixture.taso_match_id);
    const statusSkip = SKIP_STATUS[fixture.status];
    if (statusSkip) return { fixture, action: 'skip', reason: statusSkip, gameId: existing?.[0] };
    if (fixture.date < today) return { fixture, action: 'skip', reason: 'past', gameId: existing?.[0] };
    if (!existing) return { fixture, action: 'create' };
    const [gameId, game] = existing;
    if (!isUntouchedGame(game)) return { fixture, action: 'skip', reason: 'started', gameId };
    const next = fixtureFields(fixture);
    const changed = (Object.keys(next) as (keyof typeof next)[]).some((k) => (game[k] ?? '') !== (next[k] ?? ''));
    return { fixture, action: changed ? 'update' : 'unchanged', gameId };
  });
}

export function planTasoImport(input: PlanInput): TasoImportPlan {
  const players = planPlayers(input.payload.players, input.roster, input.teamRoster);
  const fixtures = planFixtures(input.payload.fixtures, input.games, input.today);
  return {
    players,
    fixtures,
    counts: {
      playersToCreate: players.filter((p) => p.action === 'create').length,
      playersToLink: players.filter((p) => p.action === 'link').length,
      playersToAddToTeam: players.filter((p) => p.action === 'create' || (p.action === 'link' && !p.inTeam)).length,
      gamesToCreate: fixtures.filter((f) => f.action === 'create').length,
      gamesToUpdate: fixtures.filter((f) => f.action === 'update').length,
    },
  };
}

/** For the picked team: the shape a team roster entry takes from a club roster player. */
export function toTeamPlayer(p: Player): TeamPlayer {
  return {
    id: p.id,
    name: p.name,
    nickname: p.nickname,
    jerseyNumber: p.jerseyNumber,
    isGoalie: p.isGoalie,
    color: p.color,
    notes: p.notes,
  };
}

