/**
 * Club layer part 4 (club-layer-plan.md 7.4 / 7.5): a club fixture becomes a
 * game only when the coach opens it - prefilled, linked to the fixture, never
 * twice - in the coach's MatchOps team for the club team.
 */
import {
  createTournamentGames,
  ensureLinkedTeam,
  findFixtureGame,
  findTournamentFor,
  fixtureGameFields,
  isOpenable,
  nameKey,
  openFixtureAsGame,
} from '@/club/fixtureGame';
import { AlreadyExistsError } from '@/interfaces/DataStoreErrors';
import type { Player, Season, Team, TeamPlayer, Tournament } from '@/types';
import type { AppState, SavedGamesCollection } from '@/types/game';
import type { ClubFixture, ClubTeam } from '@/types/club';

const CLUB_TEAM: ClubTeam = {
  id: 'ct1', clubId: 'c1', tasoTeamId: '880015', name: 'P2015', categoryName: 'P11', kitColor: null, crestPath: null, enabled: true, lastSyncedAt: null,
};

const fixture = (over: Partial<ClubFixture> = {}): ClubFixture => ({
  clubTeamId: 'ct1',
  tasoMatchId: '5101505',
  date: '2026-12-07',
  time: '17:30',
  status: 'fixture',
  isHome: false,
  opponentName: 'Harjoitusjoen Jalkapallo',
  venueName: 'Esimerkkikenttä TN',
  venueCity: 'Esimerkkilä',
  venueLat: 61.2,
  venueLon: 25.1,
  competitionType: 'league',
  tasoCompetitionId: null,
  competitionName: 'Esimerkkiliiga 2026',
  categoryName: 'P11',
  groupName: 'Lohko 1',
  periodCount: 2,
  periodMinutes: 25,
  officialScore: null,
  ...over,
});

const team = (over: Partial<Team> = {}): Team => ({ id: 'team_1', name: 'P2015', createdAt: '', updatedAt: '', ...over });

function fakeStore(init: { teams?: Team[]; games?: SavedGamesCollection; tournaments?: Tournament[]; seasons?: Season[]; roster?: TeamPlayer[]; players?: Player[] } = {}) {
  const teams = [...(init.teams ?? [])];
  const games: SavedGamesCollection = { ...(init.games ?? {}) };
  const tournaments = [...(init.tournaments ?? [])];
  let n = 0;
  const store = {
    getTeams: jest.fn(async () => teams),
    createTeam: jest.fn(async (t: Partial<Team>) => {
      if (teams.some((x) => x.name === t.name)) throw new AlreadyExistsError('team', t.name ?? '');
      const created = { ...t, id: `team_new_${teams.length}`, createdAt: '', updatedAt: '' } as Team;
      teams.push(created);
      return created;
    }),
    getTeamRoster: jest.fn(async () => init.roster ?? []),
    getPlayers: jest.fn(async () => init.players ?? []),
    getGames: jest.fn(async () => games),
    createGame: jest.fn(async (g: Partial<AppState>) => {
      n += 1;
      const gameId = `game_${n}`;
      games[gameId] = g as AppState;
      return { gameId, gameData: g as AppState };
    }),
    getTournaments: jest.fn(async () => tournaments),
    createTournament: jest.fn(async (name: string, extra?: Partial<Tournament>) => {
      const t = { id: `tour_${tournaments.length}`, name, ...extra } as Tournament;
      tournaments.push(t);
      return t;
    }),
    getSeasons: jest.fn(async () => init.seasons ?? []),
  };
  return { store, teams, games, tournaments };
}

describe('pure helpers', () => {
  it('nameKey ignores case and whitespace', () => {
    expect(nameKey('  Esimerkkiturnaus   TALVI 2026 ')).toBe('esimerkkiturnaus talvi 2026');
  });

  it('a tournament matches by name and, when it has dates, by the date', () => {
    const t = [
      { id: 'old', name: 'Talviturnaus', startDate: '2025-12-01', endDate: '2025-12-02' },
      { id: 'new', name: 'talviturnaus', startDate: '2026-12-18', endDate: '2026-12-19' },
    ] as Tournament[];
    expect(findTournamentFor(t, 'Talviturnaus', '2026-12-18')?.id).toBe('new');
    expect(findTournamentFor([{ id: 'x', name: 'Talviturnaus', archived: true } as Tournament], 'Talviturnaus', '2026-12-18')).toBeUndefined();
  });

  it('a game is "the fixture\'s" only for the same team', () => {
    const games = { g1: { tasoMatchId: '5101505', teamId: 'other' }, g2: { tasoMatchId: '5101505', teamId: 'team_1' } } as unknown as SavedGamesCollection;
    expect(findFixtureGame(games, '5101505', 'team_1')).toBe('g2');
    expect(findFixtureGame(games, '999', 'team_1')).toBeUndefined();
  });

  it('cancelled and abandoned fixtures never become games', () => {
    expect(isOpenable({ status: 'canceled' })).toBe(false);
    expect(isOpenable({ status: 'abandoned' })).toBe(false);
    expect(isOpenable({ status: 'reschedule' })).toBe(true);
  });

  /** @critical the prefill: what the coach would otherwise type. */
  it('prefills opponent, date, time, venue + pin, home/away, format and the link', () => {
    const f = fixtureGameFields(fixture(), team({ ageGroup: 'U11', gameType: 'soccer' }));
    expect(f).toEqual(expect.objectContaining({
      teamName: 'P2015', teamId: 'team_1', opponentName: 'Harjoitusjoen Jalkapallo', gameDate: '2026-12-07', gameTime: '17:30',
      gameLocation: 'Esimerkkikenttä TN', locationLat: 61.2, locationLng: 25.1, homeOrAway: 'away', numberOfPeriods: 2,
      periodDurationMinutes: 25, tasoMatchId: '5101505', isPlayed: false,
    }));
  });

  it('leaves the format alone when Taso has none the app supports; no pin without coordinates', () => {
    const f = fixtureGameFields(fixture({ periodCount: 3, venueLat: null }), team());
    expect(f.numberOfPeriods).toBeUndefined();
    expect(f.locationLat).toBeUndefined();
    expect(f.gameTime).toBe('17:30');
    expect(fixtureGameFields(fixture({ time: null }), team()).gameTime).toBe('');
  });

  it('a played fixture opens with the official result on the right side', () => {
    const away = fixtureGameFields(fixture({ status: 'played', officialScore: { ours: 3, theirs: 1 } }), team());
    expect(away).toEqual(expect.objectContaining({ homeScore: 1, awayScore: 3, isPlayed: true, gameStatus: 'gameEnd' }));
    const home = fixtureGameFields(fixture({ isHome: true, status: 'played', officialScore: { ours: 3, theirs: 1 } }), team());
    expect(home).toEqual(expect.objectContaining({ homeScore: 3, awayScore: 1 }));
  });
});

describe('ensureLinkedTeam', () => {
  it('uses the linked team; otherwise creates one linked to the club team', async () => {
    const linked = fakeStore({ teams: [team({ clubTeamId: 'ct1' })] });
    await expect(ensureLinkedTeam(linked.store, CLUB_TEAM, 'Esimerkkiseura FC')).resolves.toEqual(expect.objectContaining({ id: 'team_1' }));
    expect(linked.store.createTeam).not.toHaveBeenCalled();

    const fresh = fakeStore();
    const t = await ensureLinkedTeam(fresh.store, CLUB_TEAM, 'Esimerkkiseura FC');
    expect(t).toEqual(expect.objectContaining({ name: 'P2015', clubTeamId: 'ct1' }));
  });

  it('never takes over a personal team of the same name', async () => {
    const s = fakeStore({ teams: [team()] });
    const t = await ensureLinkedTeam(s.store, CLUB_TEAM, 'Esimerkkiseura FC');
    expect(t).toEqual(expect.objectContaining({ name: 'P2015 · Esimerkkiseura FC', clubTeamId: 'ct1' }));
    expect(s.teams[0].clubTeamId).toBeUndefined();
  });

  it('ignores an archived linked team', async () => {
    const s = fakeStore({ teams: [team({ clubTeamId: 'ct1', archived: true, name: 'Old' })] });
    await ensureLinkedTeam(s.store, CLUB_TEAM, 'X');
    expect(s.store.createTeam).toHaveBeenCalled();
  });
});

describe('openFixtureAsGame', () => {
  /** @critical opening twice never makes a second game. */
  it('creates the game once, then opens the same one', async () => {
    const s = fakeStore({ teams: [team({ clubTeamId: 'ct1' })] });
    const first = await openFixtureAsGame(s.store, fixture(), CLUB_TEAM, 'Club');
    expect(first).toEqual({ gameId: 'game_1', created: true });
    const again = await openFixtureAsGame(s.store, fixture(), CLUB_TEAM, 'Club');
    expect(again).toEqual({ gameId: 'game_1', created: false });
    expect(s.store.createGame).toHaveBeenCalledTimes(1);
  });

  it('uses the team roster (not archived players) and selects them', async () => {
    const s = fakeStore({
      teams: [team({ clubTeamId: 'ct1' })],
      roster: [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }] as TeamPlayer[],
      players: [{ id: 'p1', name: 'A', relX: 0.3, relY: 0.4 }, { id: 'p2', name: 'B', archived: true }] as Player[],
    });
    await openFixtureAsGame(s.store, fixture(), CLUB_TEAM, 'Club');
    const arg = s.store.createGame.mock.calls[0][0] as Partial<AppState>;
    expect(arg.availablePlayers).toEqual([{ id: 'p1', name: 'A' }]);
    expect(arg.selectedPlayerIds).toEqual(['p1']);
  });

  it('a league fixture goes to the season of the same name only when there is one', async () => {
    const s = fakeStore({ teams: [team({ clubTeamId: 'ct1' })], seasons: [{ id: 's1', name: 'Esimerkkiliiga 2026' } as Season] });
    await openFixtureAsGame(s.store, fixture(), CLUB_TEAM, 'Club');
    expect(s.store.createGame.mock.calls[0][0]).toEqual(expect.objectContaining({ seasonId: 's1' }));
    const none = fakeStore({ teams: [team({ clubTeamId: 'ct1' })] });
    await openFixtureAsGame(none.store, fixture(), CLUB_TEAM, 'Club');
    expect((none.store.createGame.mock.calls[0][0] as Partial<AppState>).seasonId).toBeUndefined();
  });

  it('a tournament fixture finds its tournament, or creates it once', async () => {
    const s = fakeStore({ teams: [team({ clubTeamId: 'ct1' })] });
    const t = (id: string, time: string) => fixture({ tasoMatchId: id, time, competitionType: 'tournament', tasoCompetitionId: 'est2026', competitionName: 'Talviturnaus 2026', date: '2026-12-18' });
    const r = await createTournamentGames(s.store, [t('1', '12:00'), t('2', '14:00'), { ...t('3', '16:00'), status: 'canceled' }], CLUB_TEAM, 'Club');
    expect(r).toEqual({ created: 2, existing: 0, failed: 0 });
    expect(s.store.createTournament).toHaveBeenCalledTimes(1);
    const tid = s.tournaments[0].id;
    for (const call of s.store.createGame.mock.calls) expect(call[0]).toEqual(expect.objectContaining({ tournamentId: tid }));
    // Again: nothing new.
    expect(await createTournamentGames(s.store, [t('1', '12:00'), t('2', '14:00')], CLUB_TEAM, 'Club')).toEqual({ created: 0, existing: 2, failed: 0 });
  });

  it('counts a failing game instead of stopping the rest', async () => {
    const s = fakeStore({ teams: [team({ clubTeamId: 'ct1' })] });
    s.store.createGame.mockRejectedValueOnce(new Error('quota'));
    const r = await createTournamentGames(s.store, [fixture({ tasoMatchId: 'a' }), fixture({ tasoMatchId: 'b' })], CLUB_TEAM, 'Club');
    expect(r).toEqual({ created: 1, existing: 0, failed: 1 });
  });
});
