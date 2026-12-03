/**
 * Taso read trial: the import plan (pure) and the import itself against an
 * in-memory DataStore. Payloads are built from the synthetic fixtures (and,
 * end to end, from the mock-mode fixtures) through the real function
 * normalisers, so the plan sees exactly what the app would.
 */

import {
  createResponseCache,
  createTasoClient,
  fetchPreview,
  fetchTournamentPreview,
  normalizeMatches,
  normalizeTeam,
} from '../../../supabase/functions/taso-sync/taso';
import { createMockTasoFetch, MOCK_TEAM_ID, MOCK_TOURNAMENT_ID } from '../../../supabase/functions/taso-sync/mock';
import getTeamFixture from '../../../tests/fixtures/taso/getTeam.json';
import getMatchesFixture from '../../../tests/fixtures/taso/getMatches.json';
import { fixtureFields, nameKey, planFixtures, planPlayers, planTasoImport } from '../importPlan';
// Uses the in-memory DataStore below (jest.mock is hoisted above the imports).
import { applyTasoImport, applyTasoTournamentImport, findMatchingTournament } from '../applyImport';
import type { TasoPreviewPayload, TasoTournamentPayload } from '../types';
import type { Player, Team, TeamPlayer, Tournament } from '@/types';
import type { AppState, SavedGamesCollection } from '@/types/game';

const TODAY = '2026-12-01';

function payload(): TasoPreviewPayload {
  const team = normalizeTeam(getTeamFixture)!;
  return {
    team: team.team,
    players: team.players,
    fixtures: normalizeMatches(getMatchesFixture, '50011'),
    range: { start: '2026-10-02', end: '2027-07-29' },
  };
}

const player = (id: string, name: string, jerseyNumber?: string, extra: Partial<Player> = {}): Player => ({
  id,
  name,
  jerseyNumber,
  ...extra,
});

function game(extra: Partial<AppState>): AppState {
  return {
    playersOnField: [],
    opponents: [],
    drawings: [],
    availablePlayers: [],
    showPlayerNames: true,
    teamName: 'Sininen',
    gameEvents: [],
    opponentName: 'Kolmas Seura',
    gameDate: '2026-12-12',
    homeScore: 0,
    awayScore: 0,
    gameNotes: '',
    homeOrAway: 'home',
    numberOfPeriods: 2,
    periodDurationMinutes: 25,
    currentPeriod: 1,
    gameStatus: 'notStarted',
    isPlayed: false,
    selectedPlayerIds: [],
    seasonId: '',
    tournamentId: '',
    gameLocation: 'Halli 2',
    locationLat: 61.01,
    locationLng: 28.1,
    gameTime: '10:00',
    tacticalDiscs: [],
    tacticalDrawings: [],
    tacticalBallPosition: null,
    ...extra,
  } as AppState;
}

describe('planPlayers', () => {
  it('creates players that are not in the roster, with name and shirt number only', () => {
    const planned = planPlayers(payload().players, [], []);
    expect(planned.map((p) => [p.name, p.jerseyNumber, p.action])).toEqual([
      ['Aatu Esimerkki', '7', 'create'],
      ['Bertta Kokeilu', '10', 'create'],
      ['Cecilia Malli', undefined, 'create'],
    ]);
  });

  it('links by name + number first, ignoring case and spacing', () => {
    const roster = [player('p1', 'aatu  ESIMERKKI', '7'), player('p2', 'Aatu Esimerkki', '99')];
    const [aatu] = planPlayers(payload().players, roster, []);
    expect(aatu).toMatchObject({ action: 'link', playerId: 'p1', inTeam: false });
  });

  it('falls back to a unique name match when the number changed; two same-name players without a number match create', () => {
    expect(planPlayers(payload().players, [player('p9', 'Bertta Kokeilu', '4')], [])[1]).toMatchObject({ action: 'link', playerId: 'p9' });
    const twins = [player('a', 'Bertta Kokeilu', '1'), player('b', 'Bertta Kokeilu', '2')];
    expect(planPlayers(payload().players, twins, [])[1]).toMatchObject({ action: 'create' });
  });

  it('leaves an archived match alone and knows who is already in the team', () => {
    const roster = [player('p1', 'Aatu Esimerkki', '7', { archived: true }), player('p2', 'Bertta Kokeilu', '10')];
    const teamRoster: TeamPlayer[] = [{ id: 'p2', name: 'Bertta Kokeilu' }];
    const planned = planPlayers(payload().players, roster, teamRoster);
    expect(planned[0]).toMatchObject({ action: 'archived', playerId: 'p1' });
    expect(planned[1]).toMatchObject({ action: 'link', playerId: 'p2', inTeam: true });
  });

  it('never links two Taso players to the same roster player', () => {
    const doubled = [...payload().players, { taso_player_id: '800099', first_name: 'Aatu', last_name: 'Esimerkki', shirt_number: '8' }];
    const planned = planPlayers(doubled, [player('p1', 'Aatu Esimerkki', '7')], []);
    expect(planned.filter((p) => p.playerId === 'p1')).toHaveLength(1);
    expect(planned[3]).toMatchObject({ action: 'create' });
  });

  it('name keys compare Finnish names case-insensitively', () => {
    expect(nameKey('  ÄLLI  Öhman ')).toBe(nameKey('älli öhman'));
  });
});

describe('planFixtures', () => {
  it('creates only games still to be played; past, played and cancelled are skipped', () => {
    const planned = planFixtures(payload().fixtures, {}, TODAY);
    expect(planned.map((f) => [f.fixture.taso_match_id, f.action, f.reason])).toEqual([
      ['3000101', 'skip', 'played'],
      ['3000102', 'skip', 'played'],
      ['3000103', 'create', undefined],
      ['3000105', 'skip', 'canceled'],
      ['3000104', 'create', undefined],
    ]);
  });

  it('a re-import finds the game by Taso match id: unchanged, or updated when Taso moved it', () => {
    const same: SavedGamesCollection = { g1: game({ tasoMatchId: '3000103' }) };
    expect(planFixtures(payload().fixtures, same, TODAY)[2]).toMatchObject({ action: 'unchanged', gameId: 'g1' });
    const moved: SavedGamesCollection = { g1: game({ tasoMatchId: '3000103', gameTime: '09:00' }) };
    expect(planFixtures(payload().fixtures, moved, TODAY)[2]).toMatchObject({ action: 'update', gameId: 'g1' });
  });

  it('a moved venue without coordinates drops the old pin', () => {
    const games: SavedGamesCollection = { g1: game({ tasoMatchId: '3000103' }) };
    const moved = payload().fixtures.map((f) => (f.taso_match_id === '3000103' ? { ...f, venue: 'Halli 9', venue_lat: null, venue_lon: null } : f));
    expect(planFixtures(moved, games, TODAY)[2]).toMatchObject({ action: 'update' });
    expect(fixtureFields(moved[2])).toMatchObject({ gameLocation: 'Halli 9', locationLat: undefined, locationLng: undefined });
  });

  it('never touches a game the coach has started or recorded', () => {
    for (const used of [{ gameStatus: 'inProgress' as const }, { isPlayed: true }, { timeElapsedInSeconds: 30 }]) {
      const games: SavedGamesCollection = { g1: game({ tasoMatchId: '3000103', gameTime: '09:00', ...used }) };
      expect(planFixtures(payload().fixtures, games, TODAY)[2]).toMatchObject({ action: 'skip', reason: 'started', gameId: 'g1' });
    }
  });

  it('fixture fields: venue pin, and the format only when it is 1 or 2 periods', () => {
    const [, , upcoming, , noTime] = payload().fixtures;
    expect(fixtureFields(upcoming)).toEqual({
      opponentName: 'Kolmas Seura',
      gameDate: '2026-12-12',
      gameTime: '10:00',
      gameLocation: 'Halli 2',
      homeOrAway: 'home',
      locationLat: 61.01,
      locationLng: 28.1,
      numberOfPeriods: 2,
      periodDurationMinutes: 25,
    });
    // 3 x 15 min: not a format the app has, so the game keeps its own.
    const f = fixtureFields(noTime);
    expect(f).not.toHaveProperty('numberOfPeriods');
    expect(f).not.toHaveProperty('periodDurationMinutes');
  });

  it('counts what an import would do', () => {
    const plan = planTasoImport({ payload: payload(), roster: [], teamRoster: [], games: {}, today: TODAY });
    expect(plan.counts).toEqual({ playersToCreate: 3, playersToLink: 0, playersToAddToTeam: 3, gamesToCreate: 2, gamesToUpdate: 0 });
  });
});

// ---------------------------------------------------------------------------
// applyTasoImport against an in-memory store
// ---------------------------------------------------------------------------

const mem = {
  players: [] as Player[],
  rosters: {} as Record<string, TeamPlayer[]>,
  games: {} as SavedGamesCollection,
  tournaments: [] as Tournament[],
  seq: 0,
  failCreatePlayer: false,
};

const fakeStore = {
  getPlayers: async () => mem.players.map((p) => ({ ...p })),
  createPlayer: async (p: Omit<Player, 'id'>) => {
    if (mem.failCreatePlayer) throw new Error('quota');
    const created = { ...p, id: `player_${++mem.seq}` } as Player;
    mem.players.push(created);
    return created;
  },
  getTeamRoster: async (teamId: string) => [...(mem.rosters[teamId] ?? [])],
  setTeamRoster: async (teamId: string, roster: TeamPlayer[]) => {
    mem.rosters[teamId] = roster;
  },
  getGames: async () => ({ ...mem.games }),
  createGame: async (g: Partial<AppState>) => {
    const gameId = `game_${++mem.seq}_x`;
    // The real createGame fills defaults the same way (LocalDataStore.createGame).
    const full = { gameStatus: 'notStarted', gameEvents: [], ...g } as AppState;
    mem.games[gameId] = full;
    return { gameId, gameData: full };
  },
  saveGame: async (id: string, g: AppState) => {
    mem.games[id] = g;
    return g;
  },
  getTournaments: async () => [...mem.tournaments],
  createTournament: async (name: string, extra: Partial<Tournament> = {}) => {
    const t = { ...extra, id: `tournament_${++mem.seq}`, name } as Tournament;
    mem.tournaments.push(t);
    return t;
  },
};

jest.mock('@/datastore/factory', () => ({ getDataStore: async () => fakeStore }));
jest.mock('@/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), debug: jest.fn(), error: jest.fn(), info: jest.fn(), log: jest.fn() } }));

const TEAM: Team = { id: 'team_1', name: 'Sininen', ageGroup: 'U12', gameType: 'soccer', createdAt: '', updatedAt: '' };

describe('applyTasoImport', () => {
  beforeEach(() => {
    mem.players = [player('p_old', 'Aatu Esimerkki', '7'), player('p_other', 'Someone Else', '3')];
    mem.rosters = { team_1: [{ id: 'p_other', name: 'Someone Else' }] };
    mem.games = {};
    mem.tournaments = [];
    mem.seq = 0;
    mem.failCreatePlayer = false;
  });

  it('creates missing players, adds them to the team without removing anyone, and creates upcoming games', async () => {
    const result = await applyTasoImport('u1', TEAM, payload(), TODAY);
    expect(result).toEqual({ playersCreated: 2, playersAddedToTeam: 3, gamesCreated: 2, gamesUpdated: 0, failed: 0 });
    expect(mem.players).toHaveLength(4);
    expect(mem.players.find((p) => p.name === 'Bertta Kokeilu')).toMatchObject({ jerseyNumber: '10', nickname: 'Bertta' });
    expect(mem.rosters.team_1.map((p) => p.id)).toEqual(['p_other', 'p_old', 'player_1', 'player_2']);

    const created = Object.values(mem.games);
    expect(created.map((g) => g.tasoMatchId).sort()).toEqual(['3000103', '3000104']);
    const g = created.find((x) => x.tasoMatchId === '3000103')!;
    expect(g).toMatchObject({
      teamName: 'Sininen',
      teamId: 'team_1',
      opponentName: 'Kolmas Seura',
      gameDate: '2026-12-12',
      gameTime: '10:00',
      gameLocation: 'Halli 2',
      homeOrAway: 'home',
      isPlayed: false,
      ageGroup: 'U12',
    });
    expect(g).toMatchObject({ locationLat: 61.01, locationLng: 28.1, numberOfPeriods: 2, periodDurationMinutes: 25 });
    expect(g.selectedPlayerIds).toHaveLength(4);
    const away = created.find((x) => x.tasoMatchId === '3000104')!;
    expect(away).toMatchObject({ homeOrAway: 'away', gameTime: '', gameLocation: '' });
    expect(away.locationLat).toBeUndefined();
    expect(away).not.toHaveProperty('periodDurationMinutes');
  });

  it('a second import adds nothing; a moved fixture updates its untouched game only', async () => {
    await applyTasoImport('u1', TEAM, payload(), TODAY);
    const again = await applyTasoImport('u1', TEAM, payload(), TODAY);
    expect(again).toEqual({ playersCreated: 0, playersAddedToTeam: 0, gamesCreated: 0, gamesUpdated: 0, failed: 0 });
    expect(Object.keys(mem.games)).toHaveLength(2);

    const moved = payload();
    moved.fixtures = moved.fixtures.map((f) => (f.taso_match_id === '3000103' ? { ...f, time: '11:30', venue: 'Halli 1' } : f));
    const r = await applyTasoImport('u1', TEAM, moved, TODAY);
    expect(r.gamesUpdated).toBe(1);
    expect(Object.values(mem.games).find((x) => x.tasoMatchId === '3000103')).toMatchObject({ gameTime: '11:30', gameLocation: 'Halli 1' });
  });

  it('counts a failed row and carries on', async () => {
    mem.failCreatePlayer = true;
    const r = await applyTasoImport('u1', TEAM, payload(), TODAY);
    expect(r.failed).toBe(2);
    expect(r.gamesCreated).toBe(2);
    expect(mem.rosters.team_1.map((p) => p.id)).toEqual(['p_other', 'p_old']);
  });
});

// ---------------------------------------------------------------------------
// End to end against the mock-mode fixtures (what the trial account sees)
// ---------------------------------------------------------------------------

describe('import from the mock (Esimerkkiseura FC T2016)', () => {
  // 2026-12-01 12:00 UTC: the mock's dates are relative to this.
  const NOW = Date.UTC(2026, 11, 1, 12);
  const call = () =>
    createTasoClient({ fetch: createMockTasoFetch(() => NOW), apiKey: 'unused-in-mock', cacheScope: 'u', cache: createResponseCache(() => NOW) });
  const T2016: Team = { id: 'team_t', name: 'T2016', ageGroup: 'U10', gameType: 'soccer', createdAt: '', updatedAt: '' };

  beforeEach(() => {
    mem.players = [];
    mem.rosters = {};
    mem.games = {};
    mem.tournaments = [];
    mem.seq = 0;
    mem.failCreatePlayer = false;
  });

  it('league: 12 players with numbers and the 5 games still to come (not the cancelled one); a re-import adds nothing', async () => {
    const preview = await fetchPreview(call(), MOCK_TEAM_ID, NOW);
    const first = await applyTasoImport('u1', T2016, preview, TODAY);
    expect(first).toEqual({ playersCreated: 12, playersAddedToTeam: 12, gamesCreated: 5, gamesUpdated: 0, failed: 0 });
    expect(mem.players.every((p) => p.jerseyNumber)).toBe(true);
    const games = Object.values(mem.games);
    expect(games.every((g) => g.gameDate >= TODAY && !g.isPlayed)).toBe(true);
    const home = games.find((g) => g.homeOrAway === 'home')!;
    expect(home).toMatchObject({ gameLocation: 'Esimerkkikenttä TN', locationLat: 61.2041, locationLng: 25.1182, numberOfPeriods: 2, periodDurationMinutes: 25 });

    const again = await applyTasoImport('u1', T2016, await fetchPreview(call(), MOCK_TEAM_ID, NOW), TODAY);
    expect(again).toEqual({ playersCreated: 0, playersAddedToTeam: 0, gamesCreated: 0, gamesUpdated: 0, failed: 0 });
    expect(Object.keys(mem.games)).toHaveLength(5);
  });

  it('tournament: the team\'s 3 group games, linked to one MatchOps tournament; a re-import reuses both', async () => {
    mem.players = [player('p1', 'Aino Esimerkki', '1')];
    mem.rosters = { team_t: [{ id: 'p1', name: 'Aino Esimerkki' }] };
    const payload = (await fetchTournamentPreview(call(), MOCK_TEAM_ID, MOCK_TOURNAMENT_ID, NOW)) as TasoTournamentPayload;
    const r = await applyTasoTournamentImport('u1', T2016, payload, TODAY);
    expect(r).toMatchObject({ tournamentCreated: true, gamesCreated: 3, gamesUpdated: 0, failed: 0 });
    expect(mem.tournaments).toHaveLength(1);
    expect(mem.tournaments[0]).toMatchObject({ name: 'Esimerkkiturnaus Talvi 2026', startDate: '2026-12-15', endDate: '2026-12-16', location: 'Esimerkkihalli' });
    const games = Object.values(mem.games);
    expect(games.every((g) => g.tournamentId === r.tournamentId && g.numberOfPeriods === 1 && g.periodDurationMinutes === 20)).toBe(true);
    expect(games[0].selectedPlayerIds).toEqual(['p1']);

    const again = await applyTasoTournamentImport('u1', T2016, payload, TODAY);
    expect(again).toMatchObject({ tournamentId: r.tournamentId, tournamentCreated: false, gamesCreated: 0 });
    expect(Object.keys(mem.games)).toHaveLength(3);
  });

  it('a tournament game already imported with the league fixtures is linked, not duplicated', async () => {
    const payload = (await fetchTournamentPreview(call(), MOCK_TEAM_ID, MOCK_TOURNAMENT_ID, NOW)) as TasoTournamentPayload;
    const first = payload.fixtures[0];
    mem.games = { g1: game({ ...fixtureFields(first), tasoMatchId: first.taso_match_id, tournamentId: '' }) };
    const r = await applyTasoTournamentImport('u1', T2016, payload, TODAY);
    expect(r).toMatchObject({ gamesCreated: 2, gamesUpdated: 1 });
    expect(mem.games.g1.tournamentId).toBe(r.tournamentId);
  });

  it('matches a MatchOps tournament by name (and start date when both have one), never an archived one', () => {
    const taso = { competition_id: 'x', name: 'Cup 2026', start_date: '2026-12-15', end_date: null };
    const t = (extra: Partial<Tournament>) => ({ id: 't', name: 'cup  2026', ...extra }) as Tournament;
    expect(findMatchingTournament([t({})], taso)).toBeDefined();
    expect(findMatchingTournament([t({ startDate: '2026-12-15' })], taso)).toBeDefined();
    expect(findMatchingTournament([t({ startDate: '2025-12-15' })], taso)).toBeUndefined();
    expect(findMatchingTournament([t({ archived: true })], taso)).toBeUndefined();
  });
});
