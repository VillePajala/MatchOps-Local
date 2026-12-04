import { AGE_GROUPS } from '@/config/gameOptions';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import { AlreadyExistsError } from '@/interfaces/DataStoreErrors';
import type { DataStore } from '@/interfaces/DataStore';
import type { Player, Season, Team, Tournament } from '@/types';
import type { AppState, SavedGamesCollection } from '@/types/game';
import type { ClubFixture, ClubTeam } from '@/types/club';

/**
 * Club layer part 4 (club-layer-plan.md 7.4 / 7.5): a club fixture becomes a
 * MatchOps game only when the coach opens it (a fixture never opened never
 * becomes a game, so saved games and statistics stay clean).
 *
 * - The coach's MatchOps team for the club team (`teams.club_team_id`) is
 *   found, or created on first use and linked (070's guard lets a client set
 *   the link once, from NULL, to a club team it may write).
 * - The game is created prefilled: opponent, date, time, venue + map pin,
 *   home/away, the format when Taso has one the app supports, the tournament
 *   (found by name, or created) or the league's season (found by name only:
 *   a season is the coach's own structure, a tournament is one event), and
 *   the team's roster as the available players. A played fixture opens with
 *   the official result.
 * - No duplicates: a game already linked to the fixture (tasoMatchId) for that
 *   team opens instead. Deterministic shared game ids for co-coaches come with
 *   the team-owned games of part 5 (plan 4.1); today games are per account.
 * - Not here yet (part 5, plan 7.8): matching the Taso roster to the team's
 *   players. The game uses the roster the coach's team already has.
 */

/** Case-, form- and whitespace-insensitive name key. */
export function nameKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('fi');
}

/** A tournament of the same name (and start date, when both have one). */
export function findTournamentFor(tournaments: Tournament[], name: string, date: string): Tournament | undefined {
  const key = nameKey(name);
  return tournaments.find(
    (t) => !t.archived && nameKey(t.name) === key && (!t.startDate || !t.endDate || (t.startDate <= date && date <= t.endDate)),
  );
}

/** A season of the same name (not archived). */
export function findSeasonFor(seasons: Season[], name: string): Season | undefined {
  const key = nameKey(name);
  return seasons.find((s) => !s.archived && nameKey(s.name) === key);
}

/** The coach's MatchOps team of this club team (not archived). */
export function findLinkedTeam(teams: Team[], clubTeamId: string): Team | undefined {
  return teams.find((t) => t.clubTeamId === clubTeamId && !t.archived);
}

/** The game already created from this fixture for this team, if any. */
export function findFixtureGame(games: SavedGamesCollection, tasoMatchId: string, teamId: string): string | undefined {
  for (const [id, g] of Object.entries(games)) {
    if (g?.tasoMatchId === tasoMatchId && (g.teamId ?? '') === teamId) return id;
  }
  return undefined;
}

/** The prefilled fields of a new game from a fixture (pure). */
export function fixtureGameFields(fixture: ClubFixture, team: Team): Partial<AppState> {
  const fields: Partial<AppState> = {
    teamName: team.name,
    teamId: team.id,
    opponentName: fixture.opponentName.slice(0, VALIDATION_LIMITS.TEAM_NAME_MAX),
    gameDate: fixture.date,
    gameTime: fixture.time ?? '',
    gameLocation: (fixture.venueName ?? fixture.venueCity ?? '').slice(0, 200),
    homeOrAway: fixture.isHome ? 'home' : 'away',
    gameType: team.gameType ?? 'soccer',
    ageGroup: team.ageGroup && AGE_GROUPS.includes(team.ageGroup) ? team.ageGroup : '',
    isFriendly: false,
    tasoMatchId: fixture.tasoMatchId,
    // A fixture still to be played is never "played" (a 0-0 would count as a draw).
    isPlayed: false,
  };
  if (fixture.venueLat !== null && fixture.venueLon !== null) {
    fields.locationLat = fixture.venueLat;
    fields.locationLng = fixture.venueLon;
  }
  if ((fixture.periodCount === 1 || fixture.periodCount === 2) && fixture.periodMinutes !== null) {
    fields.numberOfPeriods = fixture.periodCount;
    fields.periodDurationMinutes = fixture.periodMinutes;
  }
  if (fixture.status === 'played' && fixture.officialScore) {
    const { ours, theirs } = fixture.officialScore;
    fields.homeScore = fixture.isHome ? ours : theirs;
    fields.awayScore = fixture.isHome ? theirs : ours;
    fields.isPlayed = true;
    fields.gameStatus = 'gameEnd';
  }
  return fields;
}

type Store = Pick<
  DataStore,
  'getTeams' | 'createTeam' | 'getTeamRoster' | 'getPlayers' | 'getGames' | 'createGame' | 'getTournaments' | 'createTournament' | 'getSeasons'
>;

/** The coach's team for the club team: found, or created and linked. */
export async function ensureLinkedTeam(store: Store, clubTeam: ClubTeam, clubName: string): Promise<Team> {
  const existing = findLinkedTeam(await store.getTeams(true), clubTeam.id);
  if (existing) return existing;
  const max = VALIDATION_LIMITS.TEAM_NAME_MAX;
  try {
    return await store.createTeam({ name: clubTeam.name.slice(0, max), clubTeamId: clubTeam.id });
  } catch (error) {
    // A personal team already has the name: the club team gets "<team> · <club>".
    // (Linking an own team to the club team is the coach's explicit choice, part 5.)
    if (!(error instanceof AlreadyExistsError)) throw error;
    return store.createTeam({ name: `${clubTeam.name} · ${clubName}`.slice(0, max), clubTeamId: clubTeam.id });
  }
}

async function competitionFields(store: Store, fixture: ClubFixture, team: Team): Promise<Partial<AppState>> {
  if (!fixture.competitionName) return {};
  if (fixture.competitionType === 'tournament') {
    const found = findTournamentFor(await store.getTournaments(), fixture.competitionName, fixture.date);
    const tournament =
      found ??
      (await store.createTournament(fixture.competitionName.slice(0, VALIDATION_LIMITS.TOURNAMENT_NAME_MAX), {
        startDate: fixture.date,
        gameType: team.gameType ?? 'soccer',
        location: fixture.venueName ?? undefined,
      }));
    return { tournamentId: tournament.id };
  }
  const season = findSeasonFor(await store.getSeasons(), fixture.competitionName);
  return season ? { seasonId: season.id } : {};
}

async function teamPlayers(store: Store, team: Team): Promise<Player[]> {
  const [roster, players] = await Promise.all([store.getTeamRoster(team.id), store.getPlayers()]);
  const byId = new Map(players.map((p) => [p.id, p]));
  return roster.flatMap((tp) => {
    const p = byId.get(tp.id);
    if (!p || p.archived) return [];
    const { relX: _x, relY: _y, ...rest } = p;
    return [rest];
  });
}

export interface OpenFixtureResult {
  gameId: string;
  created: boolean;
}

/** Open a fixture as a game: the existing one, or a new prefilled one. */
export async function openFixtureAsGame(
  store: Store,
  fixture: ClubFixture,
  clubTeam: ClubTeam,
  clubName: string,
): Promise<OpenFixtureResult> {
  const team = await ensureLinkedTeam(store, clubTeam, clubName);
  const existing = findFixtureGame(await store.getGames(), fixture.tasoMatchId, team.id);
  if (existing) return { gameId: existing, created: false };
  const available = await teamPlayers(store, team);
  const { gameId } = await store.createGame({
    ...fixtureGameFields(fixture, team),
    ...(await competitionFields(store, fixture, team)),
    availablePlayers: available,
    selectedPlayerIds: available.map((p) => p.id),
  });
  return { gameId, created: true };
}

export interface CreateAllResult {
  created: number;
  existing: number;
  failed: number;
}

/**
 * "Luo kaikki pelit" (plan 7.5): every still-to-be-played game of a
 * tournament at once, each linked to the fixture. Counts, never throws per game.
 */
export async function createTournamentGames(
  store: Store,
  fixtures: ClubFixture[],
  clubTeam: ClubTeam,
  clubName: string,
): Promise<CreateAllResult> {
  const result: CreateAllResult = { created: 0, existing: 0, failed: 0 };
  for (const fixture of fixtures) {
    if (!isOpenable(fixture)) continue;
    try {
      const r = await openFixtureAsGame(store, fixture, clubTeam, clubName);
      if (r.created) result.created += 1;
      else result.existing += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

/** A cancelled or abandoned fixture is shown but never becomes a game. */
export function isOpenable(fixture: Pick<ClubFixture, 'status'>): boolean {
  return fixture.status !== 'canceled' && fixture.status !== 'abandoned';
}
