/**
 * Taso read trial: the import plan (pure) and the import itself against an
 * in-memory DataStore. Payloads are built from the synthetic fixtures through
 * the real function normalisers, so the plan sees exactly what the app would.
 */

import { normalizeMatches, normalizeTeam } from '../../../supabase/functions/taso-sync/taso';
import getTeamFixture from '../../../tests/fixtures/taso/getTeam.json';
import getMatchesFixture from '../../../tests/fixtures/taso/getMatches.json';
import { nameKey, planFixtures, planPlayers, planTasoImport } from '../importPlan';
// Uses the in-memory DataStore below (jest.mock is hoisted above the imports).
import { applyTasoImport } from '../applyImport';
import type { TasoPreviewPayload } from '../types';
import type { Player, Team, TeamPlayer } from '@/types';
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
    periodDurationMinutes: 10,
    currentPeriod: 1,
    gameStatus: 'notStarted',
    isPlayed: false,
    selectedPlayerIds: [],
    seasonId: '',
    tournamentId: '',
    gameLocation: 'Halli 2',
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

  it('never touches a game the coach has started or recorded', () => {
    for (const used of [{ gameStatus: 'inProgress' as const }, { isPlayed: true }, { timeElapsedInSeconds: 30 }]) {
      const games: SavedGamesCollection = { g1: game({ tasoMatchId: '3000103', gameTime: '09:00', ...used }) };
      expect(planFixtures(payload().fixtures, games, TODAY)[2]).toMatchObject({ action: 'skip', reason: 'started', gameId: 'g1' });
    }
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
};

jest.mock('@/datastore/factory', () => ({ getDataStore: async () => fakeStore }));
jest.mock('@/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), debug: jest.fn(), error: jest.fn(), info: jest.fn(), log: jest.fn() } }));

const TEAM: Team = { id: 'team_1', name: 'Sininen', ageGroup: 'U12', gameType: 'soccer', createdAt: '', updatedAt: '' };

describe('applyTasoImport', () => {
  beforeEach(() => {
    mem.players = [player('p_old', 'Aatu Esimerkki', '7'), player('p_other', 'Someone Else', '3')];
    mem.rosters = { team_1: [{ id: 'p_other', name: 'Someone Else' }] };
    mem.games = {};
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
    expect(g.selectedPlayerIds).toHaveLength(4);
    const away = created.find((x) => x.tasoMatchId === '3000104')!;
    expect(away).toMatchObject({ homeOrAway: 'away', gameTime: '', gameLocation: '' });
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
