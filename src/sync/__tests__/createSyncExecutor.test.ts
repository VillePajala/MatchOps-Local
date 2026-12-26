/**
 * Tests for createSyncExecutor
 */

import { createSyncExecutor, isConnectionFailure } from '../createSyncExecutor';
import logger from '@/utils/logger';
import * as Sentry from '@sentry/nextjs';
import { CLOUD_COPY_ADOPTED_EVENT, GAME_REPLACED_BY_CLOUD_EVENT, OWN_CONCEPT_KEPT_AS_NEW_EVENT, gameReplacementCount } from '../syncEvents';
import type { AppState } from '@/types';
import { AlreadyExistsError, ConflictError, NetworkError } from '@/interfaces/DataStoreErrors';
import type { SyncOperation } from '../types';
import type { DataStore } from '@/interfaces/DataStore';
import { TestFixtures } from '../../../tests/fixtures';
import { mergeRunsAfterRefusedWrite } from '@/training/types';
import { copyAsOwnConcept, type OwnConcept } from '@/playbook/ownConcepts';
import { DEMO_CONCEPT } from '@/playbook/__tests__/demoConcept.fixture';

// Mock logger to prevent console.error in tests
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('@sentry/nextjs', () => ({
  captureException: jest.fn(),
  addBreadcrumb: jest.fn(),
}));

describe('createSyncExecutor', () => {
  let mockStore: jest.Mocked<DataStore>;
  let executor: ReturnType<typeof createSyncExecutor>;

  beforeEach(() => {
    // Create mock DataStore with all methods
    mockStore = {
      // Lifecycle
      initialize: jest.fn().mockResolvedValue(undefined),
      close: jest.fn().mockResolvedValue(undefined),
      getBackendName: jest.fn().mockReturnValue('mock'),
      isAvailable: jest.fn().mockResolvedValue(true),
      isInitialized: jest.fn().mockReturnValue(true),
      clearUserCaches: jest.fn(),

      // Players
      getPlayers: jest.fn().mockResolvedValue([]),
      createPlayer: jest.fn().mockResolvedValue({ id: 'player-1', name: 'Test' }),
      updatePlayer: jest.fn().mockResolvedValue({ id: 'player-1', name: 'Test' }),
      deletePlayer: jest.fn().mockResolvedValue(true),
      upsertPlayer: jest.fn().mockResolvedValue({ id: 'player-1', name: 'Test' }),

      // Teams
      getTeams: jest.fn().mockResolvedValue([]),
      getTeamById: jest.fn().mockResolvedValue(null),
      createTeam: jest.fn().mockResolvedValue({ id: 'team-1', name: 'Test' }),
      updateTeam: jest.fn().mockResolvedValue({ id: 'team-1', name: 'Test' }),
      deleteTeam: jest.fn().mockResolvedValue(true),
      upsertTeam: jest.fn().mockResolvedValue({ id: 'team-1', name: 'Test' }),

      // Team Rosters
      getTeamRoster: jest.fn().mockResolvedValue([]),
      setTeamRoster: jest.fn().mockResolvedValue(undefined),
      getAllTeamRosters: jest.fn().mockResolvedValue({}),

      // Seasons
      getSeasons: jest.fn().mockResolvedValue([]),
      createSeason: jest.fn().mockResolvedValue({ id: 'season-1', name: 'Test' }),
      updateSeason: jest.fn().mockResolvedValue({ id: 'season-1', name: 'Test' }),
      deleteSeason: jest.fn().mockResolvedValue(true),
      upsertSeason: jest.fn().mockResolvedValue({ id: 'season-1', name: 'Test' }),

      // Tournaments
      getTournaments: jest.fn().mockResolvedValue([]),
      createTournament: jest.fn().mockResolvedValue({ id: 'tournament-1', name: 'Test' }),
      updateTournament: jest.fn().mockResolvedValue({ id: 'tournament-1', name: 'Test' }),
      deleteTournament: jest.fn().mockResolvedValue(true),
      upsertTournament: jest.fn().mockResolvedValue({ id: 'tournament-1', name: 'Test' }),

      // Personnel
      getAllPersonnel: jest.fn().mockResolvedValue([]),
      getPersonnelById: jest.fn().mockResolvedValue(null),
      addPersonnelMember: jest.fn().mockResolvedValue({ id: 'personnel-1', name: 'Test' }),
      updatePersonnelMember: jest.fn().mockResolvedValue({ id: 'personnel-1', name: 'Test' }),
      removePersonnelMember: jest.fn().mockResolvedValue(true),
      upsertPersonnelMember: jest.fn().mockResolvedValue({ id: 'personnel-1', name: 'Test' }),

      // Games
      getGames: jest.fn().mockResolvedValue({}),
      getGameById: jest.fn().mockResolvedValue(null),
      createGame: jest.fn().mockResolvedValue({ gameId: 'game-1', gameData: {} }),
      saveGame: jest.fn().mockResolvedValue({}),
      saveAllGames: jest.fn().mockResolvedValue(undefined),
      deleteGame: jest.fn().mockResolvedValue(true),

      // Game Events
      addGameEvent: jest.fn().mockResolvedValue(null),
      updateGameEvent: jest.fn().mockResolvedValue(null),
      removeGameEvent: jest.fn().mockResolvedValue(null),

      // Settings
      getSettings: jest.fn().mockResolvedValue({}),
      saveSettings: jest.fn().mockResolvedValue(undefined),
      updateSettings: jest.fn().mockResolvedValue({}),

      // Player Adjustments
      getPlayerAdjustments: jest.fn().mockResolvedValue([]),
      getAllPlayerAdjustments: jest.fn().mockResolvedValue(new Map()),
      addPlayerAdjustment: jest.fn().mockResolvedValue({ id: 'adj-1' }),
      upsertPlayerAdjustment: jest.fn().mockResolvedValue({ id: 'adj-1' }),
      updatePlayerAdjustment: jest.fn().mockResolvedValue({ id: 'adj-1' }),
      deletePlayerAdjustment: jest.fn().mockResolvedValue(true),

      // Warmup Plan
      getWarmupPlan: jest.fn().mockResolvedValue(null),
      saveWarmupPlan: jest.fn().mockResolvedValue(true),
      deleteWarmupPlan: jest.fn().mockResolvedValue(true),

      // Timer State
      getTimerState: jest.fn().mockResolvedValue(null),
      saveTimerState: jest.fn().mockResolvedValue(undefined),
      clearTimerState: jest.fn().mockResolvedValue(undefined),

      // Data Management
      clearAllUserData: jest.fn().mockResolvedValue(undefined),

      // Entity Reference Checks
      getSeasonReferences: jest.fn().mockResolvedValue({ canDelete: true, counts: {}, summary: 'Not used' }),
      getTournamentReferences: jest.fn().mockResolvedValue({ canDelete: true, counts: {}, summary: 'Not used' }),
      getTeamReferences: jest.fn().mockResolvedValue({ canDelete: true, counts: {}, summary: 'Not used' }),
    getPlaytimePlans: jest.fn().mockResolvedValue({}),
    savePlaytimePlan: jest.fn(async (p: never) => p),
    deletePlaytimePlan: jest.fn().mockResolvedValue(true),
    getPlaytimePlanLinks: jest.fn().mockResolvedValue({}),
    setPlaytimePlanLink: jest.fn().mockResolvedValue(true),
    deletePlaytimePlanLink: jest.fn().mockResolvedValue(true),
    deletePlaytimePlanLinksForPlan: jest.fn().mockResolvedValue(true),
    getPlaytimeGameSubs: jest.fn().mockResolvedValue([]),
    getAllPlaytimeGameSubs: jest.fn().mockResolvedValue({}),
    setPlaytimeGameSubs: jest.fn().mockResolvedValue(true),
    deletePlaytimeGameSubs: jest.fn().mockResolvedValue(true),
    getGameThemes: jest.fn().mockResolvedValue([]),
    getAllGameThemes: jest.fn().mockResolvedValue({}),
    setGameThemes: jest.fn().mockResolvedValue(true),
    deleteGameThemes: jest.fn().mockResolvedValue(true),
    getClubAccess: jest.fn().mockResolvedValue({ clubs: [], clubTeams: [], clubMembers: [], teamAccess: [] }),
    getClubCoaches: jest.fn().mockResolvedValue([]),
    getDrills: jest.fn().mockResolvedValue([]),
    saveDrill: jest.fn(async (d: never) => d),
    deleteDrill: jest.fn().mockResolvedValue(true),
    getTrainingSessions: jest.fn().mockResolvedValue([]),
    saveTrainingSession: jest.fn(async (t: never) => t),
    deleteTrainingSession: jest.fn().mockResolvedValue(true),
    getActiveTimeRecords: jest.fn().mockResolvedValue([]),
    saveActiveTimeRecord: jest.fn(async (r: never) => r),
    deleteActiveTimeRecord: jest.fn().mockResolvedValue(true),
    getOwnConcepts: jest.fn().mockResolvedValue([]),
    saveOwnConcept: jest.fn(async (r: never) => r),
    deleteOwnConcept: jest.fn().mockResolvedValue(true),
    getDeletedOwnConceptTitles: jest.fn().mockResolvedValue({}),
    } as jest.Mocked<DataStore>;

    executor = createSyncExecutor(mockStore);
  });

  // Helper to create a sync operation
  const createOperation = (
    overrides: Partial<SyncOperation> = {}
  ): SyncOperation => ({
    id: 'op-1',
    entityType: 'player',
    entityId: 'entity-1',
    operation: 'update',
    data: { id: 'entity-1', name: 'Test' },
    timestamp: Date.now(),
    status: 'syncing',
    retryCount: 0,
    maxRetries: 10,
    createdAt: Date.now(),
    ...overrides,
  });

  describe('Player operations', () => {
    it('should upsert player on create', async () => {
      const op = createOperation({
        entityType: 'player',
        entityId: 'player-1',
        operation: 'create',
        data: { id: 'player-1', name: 'Test Player' },
      });

      await executor(op);

      expect(mockStore.upsertPlayer).toHaveBeenCalledWith({
        id: 'player-1',
        name: 'Test Player',
      });
    });

    it('should upsert player on update', async () => {
      const op = createOperation({
        entityType: 'player',
        entityId: 'player-1',
        operation: 'update',
        data: { id: 'player-1', name: 'Updated Player' },
      });

      await executor(op);

      expect(mockStore.upsertPlayer).toHaveBeenCalledWith({
        id: 'player-1',
        name: 'Updated Player',
      });
    });

    it('should delete player on delete', async () => {
      const op = createOperation({
        entityType: 'player',
        entityId: 'player-1',
        operation: 'delete',
        data: null,
      });

      await executor(op);

      expect(mockStore.deletePlayer).toHaveBeenCalledWith('player-1');
    });
  });

  describe('Team operations', () => {
    it('should upsert team on create/update', async () => {
      const op = createOperation({
        entityType: 'team',
        entityId: 'team-1',
        operation: 'update',
        data: { id: 'team-1', name: 'Test Team' },
      });

      await executor(op);

      expect(mockStore.upsertTeam).toHaveBeenCalledWith({
        id: 'team-1',
        name: 'Test Team',
      });
    });

    it('should delete team on delete', async () => {
      const op = createOperation({
        entityType: 'team',
        entityId: 'team-1',
        operation: 'delete',
      });

      await executor(op);

      expect(mockStore.deleteTeam).toHaveBeenCalledWith('team-1');
    });
  });

  describe('Team roster operations', () => {
    it('should set team roster on update', async () => {
      const roster = [{ id: 'player-1', name: 'Player 1' }];
      const op = createOperation({
        entityType: 'teamRoster',
        entityId: 'team-1',
        operation: 'update',
        data: roster,
      });

      await executor(op);

      expect(mockStore.setTeamRoster).toHaveBeenCalledWith('team-1', roster);
    });

    it('should set empty roster on delete', async () => {
      const op = createOperation({
        entityType: 'teamRoster',
        entityId: 'team-1',
        operation: 'delete',
      });

      await executor(op);

      expect(mockStore.setTeamRoster).toHaveBeenCalledWith('team-1', []);
    });
  });

  describe('Season operations', () => {
    it('should upsert season on create/update', async () => {
      const op = createOperation({
        entityType: 'season',
        entityId: 'season-1',
        operation: 'update',
        data: { id: 'season-1', name: 'Test Season' },
      });

      await executor(op);

      expect(mockStore.upsertSeason).toHaveBeenCalledWith({
        id: 'season-1',
        name: 'Test Season',
      });
    });

    it('should delete season on delete', async () => {
      const op = createOperation({
        entityType: 'season',
        entityId: 'season-1',
        operation: 'delete',
      });

      await executor(op);

      expect(mockStore.deleteSeason).toHaveBeenCalledWith('season-1');
    });
  });

  describe('Tournament operations', () => {
    it('should upsert tournament on create/update', async () => {
      const op = createOperation({
        entityType: 'tournament',
        entityId: 'tournament-1',
        operation: 'update',
        data: { id: 'tournament-1', name: 'Test Tournament' },
      });

      await executor(op);

      expect(mockStore.upsertTournament).toHaveBeenCalledWith({
        id: 'tournament-1',
        name: 'Test Tournament',
      });
    });

    it('should delete tournament on delete', async () => {
      const op = createOperation({
        entityType: 'tournament',
        entityId: 'tournament-1',
        operation: 'delete',
      });

      await executor(op);

      expect(mockStore.deleteTournament).toHaveBeenCalledWith('tournament-1');
    });
  });

  describe('Personnel operations', () => {
    it('should upsert personnel on create/update', async () => {
      const op = createOperation({
        entityType: 'personnel',
        entityId: 'personnel-1',
        operation: 'update',
        data: { id: 'personnel-1', name: 'Test Personnel' },
      });

      await executor(op);

      expect(mockStore.upsertPersonnelMember).toHaveBeenCalledWith({
        id: 'personnel-1',
        name: 'Test Personnel',
      });
    });

    it('should remove personnel on delete', async () => {
      const op = createOperation({
        entityType: 'personnel',
        entityId: 'personnel-1',
        operation: 'delete',
      });

      await executor(op);

      expect(mockStore.removePersonnelMember).toHaveBeenCalledWith('personnel-1');
    });
  });

  describe('Game operations', () => {
    it('should save game on create/update', async () => {
      const gameData = { teamName: 'Test Team' };
      const op = createOperation({
        entityType: 'game',
        entityId: 'game-1',
        operation: 'update',
        data: gameData,
      });

      await executor(op);

      expect(mockStore.saveGame).toHaveBeenCalledWith('game-1', gameData);
    });

    it('should delete game on delete', async () => {
      const op = createOperation({
        entityType: 'game',
        entityId: 'game-1',
        operation: 'delete',
      });

      await executor(op);

      expect(mockStore.deleteGame).toHaveBeenCalledWith('game-1');
    });
  });

  /**
   * Review 3.6b: the conflict resolver asks the queue (live) whether the op was
   * superseded before writing the winning cloud copy locally.
   */
  it('a superseded op that loses a conflict leaves the newer local edit alone', async () => {
    mockStore.upsertPlayer.mockRejectedValueOnce(new AlreadyExistsError('player', 'entity-1'));
    mockStore.getPlayers.mockResolvedValueOnce([
      { id: 'entity-1', name: 'Cloud', updatedAt: new Date(Date.now() + 3_600_000).toISOString() },
    ] as unknown as Awaited<ReturnType<DataStore['getPlayers']>>);
    const upsertPlayer = jest.fn();
    const localStore = { upsertPlayer } as unknown as DataStore;
    const isOperationSuperseded = jest.fn().mockResolvedValue(true);

    const exec = createSyncExecutor(mockStore, localStore, { isOperationSuperseded });
    const op = createOperation({ timestamp: Date.now() - 3_600_000 });
    await exec(op);

    expect(isOperationSuperseded).toHaveBeenCalledWith(op.id);
    expect(upsertPlayer).not.toHaveBeenCalled();
  });

  /**
   * Review 3.13b: queued non-game writes ask the cloud first; the newer edit wins and
   * a record deleted on another device stays deleted.
   * @critical
   */
  describe('checked sync writes (newer edit wins)', () => {
    const NOW = 1_800_000_000_000;
    let checkSyncWrite: jest.Mock;
    let local: Record<string, jest.Mock>;
    let exec: ReturnType<typeof createSyncExecutor>;

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
      checkSyncWrite = jest.fn().mockResolvedValue({ verdict: 'apply', editedAt: '2027-01-15T08:00:00.000Z' });
      (mockStore as unknown as { checkSyncWrite: jest.Mock }).checkSyncWrite = checkSyncWrite;
      local = {
        upsertPlayer: jest.fn().mockResolvedValue(undefined),
        deletePlayer: jest.fn().mockResolvedValue(true),
        saveSettings: jest.fn().mockResolvedValue(undefined),
        updateSettings: jest.fn().mockResolvedValue(undefined),
        getSettings: jest.fn().mockResolvedValue({ currentGameId: 'game_here', language: 'fi' }),
        getSeasonReferences: jest.fn(),
        deleteSeason: jest.fn().mockResolvedValue(true),
      };
      exec = createSyncExecutor(mockStore, local as unknown as DataStore, {
        isOperationSuperseded: jest.fn().mockResolvedValue(false),
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it('apply: writes with the server edit time; the age is measured on this clock', async () => {
      const op = createOperation({ entityType: 'player', entityId: 'p1', timestamp: NOW - 90_000, data: { id: 'p1', name: 'A' } });
      await exec(op);
      expect(checkSyncWrite).toHaveBeenCalledWith('players', 'p1', 90_000);
      expect(mockStore.upsertPlayer).toHaveBeenCalledWith({ id: 'p1', name: 'A' }, { editedAt: '2027-01-15T08:00:00.000Z' });
    });

    it('stale: nothing is written to the cloud; the cloud copy is stored here', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'stale', editedAt: 'x' });
      mockStore.getPlayers.mockResolvedValue([{ id: 'p1', name: 'Newer' }] as unknown as Awaited<ReturnType<DataStore['getPlayers']>>);
      await exec(createOperation({ entityType: 'player', entityId: 'p1', data: { id: 'p1', name: 'Older' } }));
      expect(mockStore.upsertPlayer).not.toHaveBeenCalled();
      expect(local.upsertPlayer).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1', name: 'Newer' }));
    });

    it('stale settings keep the game this device has open', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'stale', editedAt: 'x' });
      mockStore.getSettings = jest.fn().mockResolvedValue({ currentGameId: 'game_there', language: 'en' });
      await exec(createOperation({ entityType: 'settings', entityId: 'settings', data: { currentGameId: 'game_here' } }));
      expect(local.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ language: 'en', currentGameId: 'game_here' }));
    });

    /**
     * Final review S4: a practice finished offline on this device (its run record in the settings
     * row) survives a newer cloud settings copy from another device, and the cloud's own newer runs
     * are kept too. The merged row is written back so the next pull does not drop the run again.
     * @critical
     */
    it('stale settings keep both devices\' practice runs and push the merged row back', async () => {
      checkSyncWrite.mockResolvedValueOnce({ verdict: 'stale', editedAt: 'x' });
      const T = 1_765_000_000_000;
      const phoneRun = { startedAt: T, endedAt: T + 3_600_000, done: [0, 1], rating: 'good' };
      const tabletRun = { startedAt: T + 86_400_000, endedAt: T + 90_000_000, done: [0] };
      mockStore.getSettings = jest.fn().mockResolvedValue({
        currentGameId: 'game_there',
        language: 'fi',
        training: { attendanceEnabled: true, favoriteStarters: ['starter_a'], runs: { s_tablet: tabletRun } },
      });
      local.getSettings.mockResolvedValue({
        currentGameId: 'game_here',
        language: 'fi',
        training: { attendanceEnabled: false, runs: { s_phone: phoneRun } },
      });
      await exec(createOperation({ entityType: 'settings', entityId: 'settings', data: { currentGameId: 'game_here' } }));

      const stored = local.saveSettings.mock.calls[0][0];
      expect(stored.currentGameId).toBe('game_here');
      // The cloud's other training settings win (newer edit); both runs are kept.
      expect(stored.training).toEqual({
        attendanceEnabled: true,
        favoriteStarters: ['starter_a'],
        runs: { s_tablet: tabletRun, s_phone: phoneRun },
      });
      // Written back: built on the cloud copy (its currentGameId), with the merged runs.
      expect(mockStore.saveSettings).toHaveBeenCalledTimes(1);
      const pushed = (mockStore.saveSettings as jest.Mock).mock.calls[0][0];
      expect(pushed.currentGameId).toBe('game_there');
      expect(pushed.training.runs).toEqual({ s_tablet: tabletRun, s_phone: phoneRun });
    });

    /**
     * Final review S4 (second verifier pass): the push-back never overwrites a settings write another
     * device makes between the read and the write - the merge is redone on the newer copy.
     * @critical
     */
    it('the push-back redoes the merge when another device writes the settings in between', async () => {
      checkSyncWrite.mockResolvedValueOnce({ verdict: 'stale', editedAt: 'x' });
      const T = 1_765_000_000_000;
      const phoneRun = { startedAt: T, endedAt: T + 3_600_000, done: [0] };
      const before = { language: 'en', training: { favoriteStarters: ['a'], runs: {} } };
      const after = { language: 'sv', training: { favoriteStarters: ['a', 'b'], runs: {} } };
      // The adopt read, then the push-back's read, a re-read that differs (another device), and two stable reads.
      mockStore.getSettings = jest.fn()
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce(before)
        .mockResolvedValueOnce(after)
        .mockResolvedValue(after);
      local.getSettings.mockResolvedValue({ currentGameId: 'g', language: 'fi', training: { runs: { s_phone: phoneRun } } });
      await exec(createOperation({ entityType: 'settings', entityId: 'settings', data: {} }));

      expect(mockStore.saveSettings).toHaveBeenCalledTimes(1);
      const pushed = (mockStore.saveSettings as jest.Mock).mock.calls[0][0];
      // The push-back is checked too, and stamped with its read time (not "now").
      expect(checkSyncWrite).toHaveBeenLastCalledWith('user_settings', 'app', expect.any(Number));
      expect(pushed.language).toBe('sv');
      expect(pushed.training).toEqual({ favoriteStarters: ['a', 'b'], runs: { s_phone: phoneRun } });
    });

    it('a push-back the check finds stale is merged again on the newer copy', async () => {
      // The op's own check is stale; the push-back's first check is stale too (another device wrote), the second applies.
      checkSyncWrite
        .mockResolvedValueOnce({ verdict: 'stale', editedAt: 'x' })
        .mockResolvedValueOnce({ verdict: 'stale', editedAt: 'x' })
        .mockResolvedValueOnce({ verdict: 'apply', editedAt: '2027-01-15T07:59:59.000Z' });
      const T = 1_765_000_000_000;
      const phoneRun = { startedAt: T, endedAt: T + 3_600_000, done: [0] };
      const older = { language: 'en', training: { runs: {} } };
      const newer = { language: 'sv', training: { runs: {} } };
      mockStore.getSettings = jest.fn()
        .mockResolvedValueOnce(older) // adopt
        .mockResolvedValueOnce(older) // push-back read
        .mockResolvedValueOnce(older) // re-read (same) -> check says stale
        .mockResolvedValue(newer);
      local.getSettings.mockResolvedValue({ currentGameId: 'g', training: { runs: { s_phone: phoneRun } } });
      await exec(createOperation({ entityType: 'settings', entityId: 'app', data: {} }));
      expect(mockStore.saveSettings).toHaveBeenCalledTimes(1);
      const [pushed, options] = (mockStore.saveSettings as jest.Mock).mock.calls[0];
      expect(pushed.language).toBe('sv');
      expect(pushed.training.runs).toEqual({ s_phone: phoneRun });
      expect(options).toEqual({ editedAt: '2027-01-15T07:59:59.000Z' });
    });

    it('the push-back gives up without writing while the cloud row keeps changing', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'stale', editedAt: 'x' });
      let n = 0;
      (mockStore as unknown as { getSettings: jest.Mock }).getSettings = jest.fn(async () => ({ language: 'en', n: (n += 1), training: { runs: {} } }));
      const T = 1_765_000_000_000;
      local.getSettings.mockResolvedValue({ currentGameId: 'g', training: { runs: { s: { startedAt: T, endedAt: T + 1000, done: [] } } } });
      await exec(createOperation({ entityType: 'settings', entityId: 'settings', data: {} }));
      expect(mockStore.saveSettings).not.toHaveBeenCalled();
      // This device still holds the run (written locally with the adopted copy).
      expect(local.saveSettings.mock.calls[0][0].training.runs.s).toBeDefined();
    });

    /**
     * Final review S4 (third pass, migration 088): the push-back is one server transaction
     * (merge_settings_runs) - no read-then-write window, and not stamped as a settings edit.
     * @critical
     */
    describe('server-side runs merge (merge_settings_runs)', () => {
      const T = 1_765_000_000_000;
      const phoneRun = { startedAt: T, endedAt: T + 3_600_000, done: [0, 1], rating: 'good' as const, savedAt: T + 3_700_000 };
      let mergeSettingsRuns: jest.Mock;
      beforeEach(() => {
        mergeSettingsRuns = jest.fn().mockResolvedValue({ status: 'merged', runs: {} });
        (mockStore as unknown as { mergeSettingsRuns: jest.Mock }).mergeSettingsRuns = mergeSettingsRuns;
        checkSyncWrite.mockResolvedValueOnce({ verdict: 'stale', editedAt: 'x' });
        mockStore.getSettings = jest.fn().mockResolvedValue({ language: 'en', training: { runs: {} } });
        local.getSettings.mockResolvedValue({ currentGameId: 'g', language: 'fi', training: { runs: { s_phone: phoneRun } } });
      });

      it('the push-back uses the RPC with this device\'s runs; no full-row write, no second check', async () => {
        await exec(createOperation({ entityType: 'settings', entityId: 'app', data: {} }));
        expect(mergeSettingsRuns).toHaveBeenCalledWith({ s_phone: phoneRun });
        expect(mockStore.saveSettings).not.toHaveBeenCalled();
        expect(checkSyncWrite).toHaveBeenCalledTimes(1); // the op's own check only
        // This device still adopted the cloud copy with its run merged in.
        expect(local.saveSettings.mock.calls[0][0].training.runs).toEqual({ s_phone: phoneRun });
      });

      it('falls back to the client merge when the database has no merge_settings_runs (null)', async () => {
        mergeSettingsRuns.mockResolvedValue(null);
        await exec(createOperation({ entityType: 'settings', entityId: 'app', data: {} }));
        expect(mergeSettingsRuns).toHaveBeenCalledTimes(1);
        expect(mockStore.saveSettings).toHaveBeenCalledTimes(1);
        expect((mockStore.saveSettings as jest.Mock).mock.calls[0][0].training.runs).toEqual({ s_phone: phoneRun });
      });

      it('falls back to the client merge when the account has no settings row (no_row)', async () => {
        mergeSettingsRuns.mockResolvedValue({ status: 'no_row', runs: null });
        await exec(createOperation({ entityType: 'settings', entityId: 'app', data: {} }));
        expect(mockStore.saveSettings).toHaveBeenCalledTimes(1);
      });

      it('an RPC failure is not swallowed: the op fails and is retried like any write', async () => {
        mergeSettingsRuns.mockRejectedValue(new NetworkError('offline'));
        await expect(exec(createOperation({ entityType: 'settings', entityId: 'app', data: {} }))).rejects.toThrow();
        expect(mockStore.saveSettings).not.toHaveBeenCalled();
      });
    });

    /**
     * The independent verifier's scenario: tablet B edits the settings at t1 (synced), makes an
     * offline change at t2, phone A's push-back runs at t3, then B comes online. The push-back
     * must not count as a newer edit of the other settings: B's t2 change survives.
     * The fake cloud mirrors migration 059's check (30 s tolerance) and 088's merge.
     * @critical
     */
    describe('a push-back does not outrank an older queued edit of other settings', () => {
      const T0 = 1_800_000_000_000;
      const MIN = 60_000;
      const run = { startedAt: 1_765_000_000_000, endedAt: 1_765_003_600_000, done: [0], rating: 'ok' as const };
      let clock: number;
      let row: { settings: Record<string, unknown>; editedAt: number };

      const setUpCloud = (withRpc: boolean) => {
        clock = T0;
        jest.spyOn(Date, 'now').mockImplementation(() => clock);
        row = { settings: { language: 'fi', training: { runs: {} } }, editedAt: T0 };
        const cloud = mockStore as unknown as Record<string, jest.Mock | undefined>;
        cloud.checkSyncWrite = jest.fn(async (_table: string, _id: string, age: number) => {
          const editAt = clock - age;
          return { verdict: editAt < row.editedAt - 30_000 ? 'stale' : 'apply', editedAt: new Date(editAt).toISOString() };
        });
        cloud.getSettings = jest.fn(async () => JSON.parse(JSON.stringify(row.settings)));
        cloud.saveSettings = jest.fn(async (settings: Record<string, unknown>, options?: { editedAt?: string }) => {
          row = { settings: JSON.parse(JSON.stringify(settings)), editedAt: options?.editedAt ? Date.parse(options.editedAt) : clock };
        });
        cloud.mergeSettingsRuns = withRpc
          ? jest.fn(async (runs: Record<string, unknown>) => {
              // 088: only training.runs changes; edited_at is not moved (+1 us in SQL).
              const merged = mergeRunsAfterRefusedWrite(row.settings.training, { runs });
              if (merged.changed) row.settings = { ...row.settings, training: merged.training };
              return { status: merged.changed ? 'merged' : 'unchanged', runs: null };
            })
          : undefined;
      };
      const device = (settings: Record<string, unknown>) => {
        let stored = settings;
        const store = {
          getSettings: jest.fn(async () => stored),
          saveSettings: jest.fn(async (s: Record<string, unknown>) => { stored = s; }),
          updateSettings: jest.fn(async (u: Record<string, unknown>) => { stored = { ...stored, ...u }; return stored; }),
        };
        return createSyncExecutor(mockStore, store as unknown as DataStore, { isOperationSuperseded: jest.fn().mockResolvedValue(false) });
      };
      const settingsOp = (timestamp: number, data: Record<string, unknown>) =>
        createOperation({ entityType: 'settings', entityId: 'app', timestamp, data });

      const runScenario = async () => {
        const tablet = device({ language: 'fi', training: { runs: {} } });
        const phone = device({ language: 'fi', training: { runs: { s_phone: run } } });
        // t1: the tablet's edit syncs.
        clock = T0 + 1 * MIN;
        await tablet(settingsOp(clock, { language: 'en', training: { runs: {} } }));
        // t2: the tablet makes another change while offline (queued, not synced yet).
        const offlineEdit = settingsOp(T0 + 2 * MIN, { language: 'sv', training: { runs: {} } });
        // t3: the phone's old queued settings write (made before t1) is refused -> it adopts the
        // cloud copy and pushes its practice result back.
        clock = T0 + 5 * MIN;
        await phone(settingsOp(T0 - 10 * MIN, { language: 'de', training: { runs: { s_phone: run } } }));
        // t4: the tablet is back online; its t2 change is checked against the row.
        clock = T0 + 6 * MIN;
        await tablet(offlineEdit);
      };

      it('with merge_settings_runs: the tablet\'s t2 edit survives and the phone\'s run is kept', async () => {
        setUpCloud(true);
        await runScenario();
        expect(row.settings.language).toBe('sv');
        expect((row.settings.training as { runs: Record<string, unknown> }).runs).toEqual({ s_phone: run });
      });

      it('the fallback (no RPC) stamps the push-back as an edit, so the t2 edit is lost - the gap 088 closes', async () => {
        setUpCloud(false);
        await runScenario();
        expect(row.settings.language).toBe('en');
      });
    });

    /**
     * Final review S4 (verifier): an ACCEPTED settings write replaces the whole cloud row, so the
     * runs another device put there are merged in first; this device gets them too.
     * @critical
     */
    it('an accepted settings write keeps the practice runs another device put in the cloud', async () => {
      const T = 1_765_000_000_000;
      const phoneRun = { startedAt: T, endedAt: T + 3_600_000, done: [0, 1] };
      const tabletRun = { startedAt: T + 86_400_000, endedAt: T + 90_000_000, done: [0], rating: 'good' };
      mockStore.getSettings = jest.fn().mockResolvedValue({
        currentGameId: 'game_there',
        language: 'en',
        training: { attendanceEnabled: true, runs: { s_tablet: tabletRun } },
      });
      local.getSettings.mockResolvedValue({ currentGameId: 'game_here', language: 'fi', training: { runs: { s_phone: phoneRun } } });
      await exec(createOperation({
        entityType: 'settings',
        entityId: 'settings',
        data: { currentGameId: 'game_here', language: 'fi', training: { attendanceEnabled: false, runs: { s_phone: phoneRun } } },
      }));

      // This device's settings win (the newer edit); the tablet's run is kept.
      const written = (mockStore.saveSettings as jest.Mock).mock.calls[0][0];
      expect(written.language).toBe('fi');
      expect(written.training).toEqual({ attendanceEnabled: false, runs: { s_phone: phoneRun, s_tablet: tabletRun } });
      // ... and shows on this device too (only its training key is updated).
      expect(local.updateSettings).toHaveBeenCalledWith({ training: { runs: { s_phone: phoneRun, s_tablet: tabletRun } } });
    });

    it('an accepted settings write is sent as it is when the cloud has no other runs', async () => {
      mockStore.getSettings = jest.fn().mockResolvedValue({ language: 'en', training: { runs: {} } });
      const data = { language: 'fi', training: { runs: {} } };
      await exec(createOperation({ entityType: 'settings', entityId: 'settings', data }));
      expect((mockStore.saveSettings as jest.Mock).mock.calls[0][0]).toEqual(data);
      expect(local.updateSettings).not.toHaveBeenCalled();
    });

    it('stale settings: a run the cloud holds newer wins, and nothing is pushed back when the cloud has it all', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'stale', editedAt: 'x' });
      const T = 1_765_000_000_000;
      const older = { startedAt: T, endedAt: T + 1_000, done: [0] };
      const newer = { startedAt: T, endedAt: T + 2_000, done: [0, 1], rating: 'ok' };
      mockStore.getSettings = jest.fn().mockResolvedValue({ currentGameId: 'g', training: { runs: { s1: newer } } });
      local.getSettings.mockResolvedValue({ currentGameId: 'game_here', training: { runs: { s1: older } } });
      await exec(createOperation({ entityType: 'settings', entityId: 'settings', data: { currentGameId: 'game_here' } }));
      expect(local.saveSettings.mock.calls[0][0].training).toEqual({ runs: { s1: newer } });
      expect(mockStore.saveSettings).not.toHaveBeenCalled();
    });

    it('deleted: the record is removed here too', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      await exec(createOperation({ entityType: 'player', entityId: 'p1', data: { id: 'p1', name: 'A' } }));
      expect(mockStore.upsertPlayer).not.toHaveBeenCalled();
      expect(local.deletePlayer).toHaveBeenCalledWith('p1');
    });

    it('deleted, but this device still uses it: pushed back as an ordinary write', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      local.getSeasonReferences.mockResolvedValue({ canDelete: false, counts: { games: 2 }, summary: '' });
      await exec(createOperation({ entityType: 'season', entityId: 's1', data: { id: 's1', name: 'Kevät' } }));
      expect(local.deleteSeason).not.toHaveBeenCalled();
      expect(mockStore.upsertSeason).toHaveBeenCalledWith({ id: 's1', name: 'Kevät' });
    });

    it('a superseded op leaves the newer local change alone', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      exec = createSyncExecutor(mockStore, local as unknown as DataStore, {
        isOperationSuperseded: jest.fn().mockResolvedValue(true),
      });
      await exec(createOperation({ entityType: 'player', entityId: 'p1', data: { id: 'p1' } }));
      expect(local.deletePlayer).not.toHaveBeenCalled();
    });

    it('passes the edit time to adjustment and settings writes too', async () => {
      const adj = { id: 'a1', playerId: 'p1', gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0 };
      await exec(createOperation({ entityType: 'playerAdjustment', entityId: 'a1', data: adj }));
      expect(mockStore.upsertPlayerAdjustment).toHaveBeenCalledWith(adj, { editedAt: '2027-01-15T08:00:00.000Z' });
      mockStore.saveSettings = jest.fn().mockResolvedValue(undefined);
      await exec(createOperation({ entityType: 'settings', entityId: 'settings', data: { language: 'fi' } }));
      expect(mockStore.saveSettings).toHaveBeenCalledWith({ language: 'fi' }, { editedAt: '2027-01-15T08:00:00.000Z' });
    });

    it('deleted adjustment: removed here using the op\'s playerId; screens are told to re-read', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      local.deletePlayerAdjustment = jest.fn().mockResolvedValue(true);
      const events: string[] = [];
      const listener = (e: Event) => events.push(e.type);
      window.addEventListener(CLOUD_COPY_ADOPTED_EVENT, listener);
      await exec(createOperation({ entityType: 'playerAdjustment', entityId: 'a1', data: { id: 'a1', playerId: 'p1' } }));
      window.removeEventListener(CLOUD_COPY_ADOPTED_EVENT, listener);
      expect(local.deletePlayerAdjustment).toHaveBeenCalledWith('p1', 'a1');
      expect(events).toEqual([CLOUD_COPY_ADOPTED_EVENT]);
    });

    it('a team deleted elsewhere but used here is pushed back with its roster', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      local.getTeamReferences = jest.fn().mockResolvedValue({ canDelete: false, counts: { games: 1 }, summary: '' });
      const roster = [{ id: 'p1', name: 'A' }];
      local.getTeamRoster = jest.fn().mockResolvedValue(roster);
      const team = { id: 't1', name: 'PK', createdAt: 'x', updatedAt: 'x' };
      await exec(createOperation({ entityType: 'team', entityId: 't1', data: team }));
      expect(mockStore.upsertTeam).toHaveBeenCalledWith(team);
      expect(mockStore.setTeamRoster).toHaveBeenCalledWith('t1', roster);
    });

    it('no check in the database yet (null): the write goes through unchecked', async () => {
      checkSyncWrite.mockResolvedValue(null);
      await exec(createOperation({ entityType: 'player', entityId: 'p1', data: { id: 'p1', name: 'A' } }));
      expect(mockStore.upsertPlayer).toHaveBeenCalledWith({ id: 'p1', name: 'A' });
    });

    it('deletes and unchecked entities are not checked', async () => {
      await exec(createOperation({ entityType: 'player', entityId: 'p1', operation: 'delete', data: null }));
      await exec(createOperation({ entityType: 'teamRoster', entityId: 't1', data: [] }));
      expect(checkSyncWrite).not.toHaveBeenCalled();
    });
  });

  /**
   * Review 3.7 (decision: the cloud version wins). A game save refused because this
   * device's copy is outdated must never be retried over the cloud copy.
   * @critical
   */
  describe('game save refused as outdated (conflict)', () => {
    const cloudGame = { teamName: 'Match played', opponentName: 'X', homeScore: 3 } as unknown as AppState;
    const setup = () => {
      const localStore = { saveGame: jest.fn().mockResolvedValue(undefined) } as unknown as jest.Mocked<DataStore>;
      const fetchCloudGameWithVersion = jest.fn().mockResolvedValue({ game: cloudGame, version: 6 });
      const recordGameBaseVersion = jest.fn().mockResolvedValue(undefined);
      Object.assign(mockStore, { fetchCloudGameWithVersion, recordGameBaseVersion });
      mockStore.saveGame.mockRejectedValue(new ConflictError('game', 'game-1', 'modified elsewhere'));
      const discardQueuedChanges = jest.fn().mockResolvedValue({ deleteQueued: false });
      const exec = createSyncExecutor(mockStore, localStore, { discardQueuedChanges });
      return { exec, localStore, fetchCloudGameWithVersion, recordGameBaseVersion, discardQueuedChanges };
    };
    const staleOp = () => createOperation({ entityType: 'game', entityId: 'game-1', data: { teamName: 'stale', opponentName: 'X', homeScore: 0 } });

    it('sync pushes check the version the local copy is based on', async () => {
      setup();
      mockStore.saveGame.mockResolvedValue({} as AppState);
      const exec = createSyncExecutor(mockStore);
      await exec(createOperation({ entityType: 'game', entityId: 'game-1', data: { teamName: 'a' } }));
      expect(mockStore.saveGame).toHaveBeenCalledWith('game-1', { teamName: 'a' }, { useRecordedBase: true });
    });

    it('keeps the cloud version: stores it locally, drops queued changes, records the version last, completes', async () => {
      const { exec, localStore, recordGameBaseVersion, discardQueuedChanges } = setup();
      const order: string[] = [];
      localStore.saveGame.mockImplementation(async () => { order.push('local'); return cloudGame; });
      discardQueuedChanges.mockImplementation(async () => { order.push('discard'); return { deleteQueued: false }; });
      recordGameBaseVersion.mockImplementation(async () => { order.push('record'); });
      const before = gameReplacementCount('game-1');
      const events: unknown[] = [];
      const listener = (e: Event) => events.push((e as CustomEvent).detail);
      window.addEventListener(GAME_REPLACED_BY_CLOUD_EVENT, listener);
      try {
        await expect(exec(staleOp())).resolves.toBeUndefined();
      } finally {
        window.removeEventListener(GAME_REPLACED_BY_CLOUD_EVENT, listener);
      }
      expect(localStore.saveGame).toHaveBeenCalledWith('game-1', cloudGame);
      expect(order).toEqual(['discard', 'local', 'record']);
      expect(recordGameBaseVersion).toHaveBeenCalledWith('game-1', 6);
      expect(gameReplacementCount('game-1')).toBe(before + 1); // the open match's copy is blocked
      expect(mockStore.saveGame).toHaveBeenCalledTimes(1); // never retried over the cloud copy
      expect(events).toEqual([{ gameId: 'game-1' }]);
    });

    it('a failure while replacing does not record the version, and reloads the open match', async () => {
      const { exec, localStore, recordGameBaseVersion } = setup();
      localStore.saveGame.mockRejectedValue(new Error('IDB write failed'));
      const events: unknown[] = [];
      const listener = (e: Event) => events.push((e as CustomEvent).detail);
      window.addEventListener(GAME_REPLACED_BY_CLOUD_EVENT, listener);
      try {
        await expect(exec(staleOp())).rejects.toThrow();
      } finally {
        window.removeEventListener(GAME_REPLACED_BY_CLOUD_EVENT, listener);
      }
      expect(recordGameBaseVersion).not.toHaveBeenCalled(); // the retry is refused again
      expect(events).toEqual([{ gameId: 'game-1' }]); // the match reloads instead of staying blocked
    });

    it('a queued delete survives: the cloud copy is not stored locally, no notice', async () => {
      const { exec, localStore, discardQueuedChanges, recordGameBaseVersion } = setup();
      discardQueuedChanges.mockResolvedValue({ deleteQueued: true });
      const events: unknown[] = [];
      const listener = (e: Event) => events.push((e as CustomEvent).detail);
      window.addEventListener(GAME_REPLACED_BY_CLOUD_EVENT, listener);
      try {
        await expect(exec(staleOp())).resolves.toBeUndefined();
      } finally {
        window.removeEventListener(GAME_REPLACED_BY_CLOUD_EVENT, listener);
      }
      expect(localStore.saveGame).not.toHaveBeenCalled(); // the deleted game does not come back
      expect(recordGameBaseVersion).toHaveBeenCalledWith('game-1', 6);
      expect(events).toEqual([]);
    });

    it('fails as before when the cloud no longer has the game', async () => {
      const { exec, fetchCloudGameWithVersion, localStore } = setup();
      fetchCloudGameWithVersion.mockResolvedValue(null);
      await expect(exec(staleOp())).rejects.toBeInstanceOf(ConflictError);
      expect(localStore.saveGame).not.toHaveBeenCalled();
    });
  });

  describe('Settings operations', () => {
    it('should save settings on update', async () => {
      const settings = { language: 'en' };
      const op = createOperation({
        entityType: 'settings',
        entityId: 'app',
        operation: 'update',
        data: settings,
      });

      await executor(op);

      expect(mockStore.saveSettings).toHaveBeenCalledWith(settings);
    });

    it('should throw on delete operation for settings', async () => {
      const op = createOperation({
        entityType: 'settings',
        entityId: 'app',
        operation: 'delete',
      });

      await expect(executor(op)).rejects.toThrow(
        'Cannot delete settings: delete operation is not supported'
      );
      expect(mockStore.saveSettings).not.toHaveBeenCalled();
    });
  });

  describe('Player adjustment operations', () => {
    it('should upsert player adjustment on create/update', async () => {
      const adjustment = { id: 'adj-1', playerId: 'player-1', goalsDelta: 1 };
      const op = createOperation({
        entityType: 'playerAdjustment',
        entityId: 'adj-1',
        operation: 'update',
        data: adjustment,
      });

      await executor(op);

      expect(mockStore.upsertPlayerAdjustment).toHaveBeenCalledWith(adjustment);
    });

    it('should delete player adjustment with playerId in data', async () => {
      const op = createOperation({
        entityType: 'playerAdjustment',
        entityId: 'adj-1',
        operation: 'delete',
        data: { playerId: 'player-1' },
      });

      await executor(op);

      expect(mockStore.deletePlayerAdjustment).toHaveBeenCalledWith(
        'player-1',
        'adj-1'
      );
    });

    it('should throw when deleting adjustment without playerId', async () => {
      const op = createOperation({
        entityType: 'playerAdjustment',
        entityId: 'adj-1',
        operation: 'delete',
        data: null,
      });

      await expect(executor(op)).rejects.toThrow('playerId not provided');
    });
  });

  describe('Warmup plan operations', () => {
    it('should save warmup plan on update', async () => {
      const plan = { id: 'plan-1', sections: [] };
      const op = createOperation({
        entityType: 'warmupPlan',
        entityId: 'default',
        operation: 'update',
        data: plan,
      });

      await executor(op);

      expect(mockStore.saveWarmupPlan).toHaveBeenCalledWith(plan);
    });

    it('should delete warmup plan on delete', async () => {
      const op = createOperation({
        entityType: 'warmupPlan',
        entityId: 'default',
        operation: 'delete',
      });

      await executor(op);

      expect(mockStore.deleteWarmupPlan).toHaveBeenCalled();
    });
  });

  describe('Playtime planner operations', () => {
    it('saves a plan blob on update and deletes by id on delete', async () => {
      const plan = { id: 'ptp_1', name: 'Cup', games: [] };
      await executor(createOperation({
        entityType: 'playtimePlan',
        entityId: 'ptp_1',
        operation: 'update',
        data: plan,
      }));
      expect(mockStore.savePlaytimePlan).toHaveBeenCalledWith(plan);

      await executor(createOperation({
        entityType: 'playtimePlan',
        entityId: 'ptp_1',
        operation: 'delete',
      }));
      expect(mockStore.deletePlaytimePlan).toHaveBeenCalledWith('ptp_1');
    });

    it('pulls the newer cloud copy down when the LWW RPC refuses the write', async () => {
      // savePlaytimePlan returning null = migration 038's conditional upsert
      // refused a stale push. The op must still succeed (conflict resolved,
      // cloud won) AND the local store must converge to the winning copy via
      // the stamp-preserving restore helper.
      const stalePlan = { id: 'ptp_1', name: 'Stale', games: [] };
      const cloudPlan = { id: 'ptp_1', name: 'Newer', games: [] };
      mockStore.savePlaytimePlan.mockResolvedValueOnce(null);
      mockStore.getPlaytimePlans.mockResolvedValueOnce(
        { ptp_1: cloudPlan } as unknown as Awaited<ReturnType<DataStore['getPlaytimePlans']>>,
      );
      const restorePlaytimePlans = jest.fn().mockResolvedValue(1);
      const localStore = { restorePlaytimePlans } as unknown as DataStore;

      const executorWithLocal = createSyncExecutor(mockStore, localStore);
      await executorWithLocal(createOperation({
        entityType: 'playtimePlan',
        entityId: 'ptp_1',
        operation: 'update',
        data: stalePlan,
      }));

      expect(restorePlaytimePlans).toHaveBeenCalledWith({ ptp_1: cloudPlan });
    });

    /** Review 3.6b: a newer local edit of the plan is queued - keep it, don't pull. */
    it('keeps a newer queued local edit instead of pulling the cloud plan down', async () => {
      mockStore.savePlaytimePlan.mockResolvedValueOnce(null);
      const restorePlaytimePlans = jest.fn().mockResolvedValue(1);
      const localStore = { restorePlaytimePlans } as unknown as DataStore;
      const isOperationSuperseded = jest.fn().mockResolvedValue(true);

      const exec = createSyncExecutor(mockStore, localStore, { isOperationSuperseded });
      const op = createOperation({
        entityType: 'playtimePlan',
        entityId: 'ptp_1',
        operation: 'update',
        data: { id: 'ptp_1', name: 'Older', games: [] },
      });
      await exec(op);

      expect(isOperationSuperseded).toHaveBeenCalledWith(op.id);
      expect(restorePlaytimePlans).not.toHaveBeenCalled();
      expect(mockStore.getPlaytimePlans).not.toHaveBeenCalled();
    });

    it('pulls the cloud plan down as before when the supersede check fails', async () => {
      mockStore.savePlaytimePlan.mockResolvedValueOnce(null);
      const cloudPlan = { id: 'ptp_1', name: 'Newer', games: [] };
      mockStore.getPlaytimePlans.mockResolvedValueOnce(
        { ptp_1: cloudPlan } as unknown as Awaited<ReturnType<DataStore['getPlaytimePlans']>>,
      );
      const restorePlaytimePlans = jest.fn().mockResolvedValue(1);
      const exec = createSyncExecutor(mockStore, { restorePlaytimePlans } as unknown as DataStore, {
        isOperationSuperseded: jest.fn().mockRejectedValue(new Error('queue closed')),
      });
      await exec(createOperation({
        entityType: 'playtimePlan',
        entityId: 'ptp_1',
        operation: 'update',
        data: { id: 'ptp_1', name: 'Older', games: [] },
      }));
      expect(restorePlaytimePlans).toHaveBeenCalledWith({ ptp_1: cloudPlan });
    });

    it('treats an LWW refusal as success even without a local store wired', async () => {
      mockStore.savePlaytimePlan.mockResolvedValueOnce(null);
      await expect(executor(createOperation({
        entityType: 'playtimePlan',
        entityId: 'ptp_1',
        operation: 'update',
        data: { id: 'ptp_1', name: 'Stale', games: [] },
      }))).resolves.toBeUndefined();
    });

    it('routes a plan-link delete WITH data.planId to delete-for-plan', async () => {
      await executor(createOperation({
        entityType: 'playtimePlanLink',
        entityId: 'plan:ptp_1',
        operation: 'delete',
        data: { planId: 'ptp_1' },
      }));
      expect(mockStore.deletePlaytimePlanLinksForPlan).toHaveBeenCalledWith('ptp_1');
      expect(mockStore.deletePlaytimePlanLink).not.toHaveBeenCalled();

      await executor(createOperation({
        entityType: 'playtimePlanLink',
        entityId: 'game_1',
        operation: 'delete',
        data: null,
      }));
      expect(mockStore.deletePlaytimePlanLink).toHaveBeenCalledWith('game_1');
    });

    it('upserts a plan link and planned game subs per real game', async () => {
      const link = { planId: 'ptp_1', planGameId: 'ptg_1' };
      await executor(createOperation({
        entityType: 'playtimePlanLink',
        entityId: 'game_1',
        operation: 'update',
        data: link,
      }));
      expect(mockStore.setPlaytimePlanLink).toHaveBeenCalledWith('game_1', link);

      const subs = [{ id: 'x1', slotId: 'gk', inPlayerId: 'p2', outPlayerId: null, timeSeconds: 720 }];
      await executor(createOperation({
        entityType: 'playtimeGameSubs',
        entityId: 'game_1',
        operation: 'update',
        data: subs,
      }));
      expect(mockStore.setPlaytimeGameSubs).toHaveBeenCalledWith('game_1', subs);

      await executor(createOperation({
        entityType: 'playtimeGameSubs',
        entityId: 'game_1',
        operation: 'delete',
      }));
      expect(mockStore.deletePlaytimeGameSubs).toHaveBeenCalledWith('game_1');
    });
  });

  describe('Playbook game themes', () => {
    it('pushes a game\'s themes cleaned (repeats and malformed entries dropped), in order', async () => {
      await executor(createOperation({
        entityType: 'gameThemes',
        entityId: 'game_1',
        operation: 'update',
        data: [
          { playbookId: 'pepo', conceptId: 'laita' },
          { playbookId: 'pepo' },
          { playbookId: 'pepo', conceptId: 'avaus', extra: 1 },
          { playbookId: 'pepo', conceptId: 'laita' },
        ],
      }));
      expect(mockStore.setGameThemes).toHaveBeenCalledWith('game_1', [
        { playbookId: 'pepo', conceptId: 'laita' },
        { playbookId: 'pepo', conceptId: 'avaus' },
      ]);
    });

    it('deletes a game\'s themes', async () => {
      await executor(createOperation({ entityType: 'gameThemes', entityId: 'game_1', operation: 'delete' }));
      expect(mockStore.deleteGameThemes).toHaveBeenCalledWith('game_1');
    });

    it('rejects a non-array payload as invalid data', async () => {
      await expect(
        executor(createOperation({ entityType: 'gameThemes', entityId: 'game_1', operation: 'update', data: { x: 1 } })),
      ).rejects.toThrow(/must be an array/);
      expect(mockStore.setGameThemes).not.toHaveBeenCalled();
    });
  });

  describe('Training planner (drills, sessions)', () => {
    const NOW = 1_800_000_000_000;
    let checkSyncWrite: jest.Mock;
    let local: Record<string, jest.Mock>;
    let exec: ReturnType<typeof createSyncExecutor>;

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
      checkSyncWrite = jest.fn().mockResolvedValue({ verdict: 'apply', editedAt: '2027-01-15T08:00:00.000Z' });
      (mockStore as unknown as { checkSyncWrite: jest.Mock }).checkSyncWrite = checkSyncWrite;
      local = {
        saveDrill: jest.fn(async (d: unknown) => d),
        deleteDrill: jest.fn().mockResolvedValue(true),
        saveTrainingSession: jest.fn(async (t: unknown) => t),
        deleteTrainingSession: jest.fn().mockResolvedValue(true),
        saveActiveTimeRecord: jest.fn(async (r: unknown) => r),
        deleteActiveTimeRecord: jest.fn().mockResolvedValue(true),
      };
      exec = createSyncExecutor(mockStore, local as unknown as DataStore, {
        isOperationSuperseded: jest.fn().mockResolvedValue(false),
      });
    });
    afterEach(() => jest.restoreAllMocks());

    it('a drill save is checked on the drills table and written with the server edit time', async () => {
      const drill = TestFixtures.training.drill();
      await exec(createOperation({ entityType: 'drill', entityId: drill.id, timestamp: NOW - 5_000, data: drill }));
      expect(checkSyncWrite).toHaveBeenCalledWith('drills', 'drill_1', 5_000);
      expect(mockStore.saveDrill).toHaveBeenCalledWith(drill, { editedAt: '2027-01-15T08:00:00.000Z' });
    });

    it('a session save is checked on the training_sessions table', async () => {
      const session = TestFixtures.training.session();
      await exec(createOperation({ entityType: 'trainingSession', entityId: session.id, data: session }));
      expect(checkSyncWrite).toHaveBeenCalledWith('training_sessions', 'ts_1', 0);
      expect(mockStore.saveTrainingSession).toHaveBeenCalledWith(session, { editedAt: '2027-01-15T08:00:00.000Z' });
    });

    it('stale: the newer cloud session is stored here and nothing is pushed', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'stale', editedAt: 'x' });
      const older = TestFixtures.training.session({ theme: 'older' });
      const newer = TestFixtures.training.session({ theme: 'newer' });
      mockStore.getTrainingSessions.mockResolvedValue([newer]);
      await exec(createOperation({ entityType: 'trainingSession', entityId: 'ts_1', data: older }));
      expect(mockStore.saveTrainingSession).not.toHaveBeenCalled();
      expect(mockStore.getTrainingSessions).toHaveBeenCalledWith({ from: '2026-12-08', to: '2026-12-08' });
      expect(local.saveTrainingSession).toHaveBeenCalledWith(expect.objectContaining({ id: 'ts_1', theme: 'newer' }));
    });

    it('deleted elsewhere: the drill / session is removed here too', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      await exec(createOperation({ entityType: 'drill', entityId: 'drill_1', data: TestFixtures.training.drill() }));
      await exec(createOperation({ entityType: 'trainingSession', entityId: 'ts_1', data: TestFixtures.training.session() }));
      expect(local.deleteDrill).toHaveBeenCalledWith('drill_1');
      expect(local.deleteTrainingSession).toHaveBeenCalledWith('ts_1');
      expect(mockStore.saveDrill).not.toHaveBeenCalled();
      expect(mockStore.saveTrainingSession).not.toHaveBeenCalled();
    });

    it('an active time measurement save is checked on active_time_records (086)', async () => {
      const record = { id: 'active_1', source: 'clock', startedAt: NOW - 3_600_000, endedAt: NOW, pauses: [], createdAt: 'x', updatedAt: 'x' };
      await exec(createOperation({ entityType: 'activeTimeRecord', entityId: record.id, timestamp: NOW - 2_000, data: record }));
      expect(checkSyncWrite).toHaveBeenCalledWith('active_time_records', 'active_1', 2_000);
      expect(mockStore.saveActiveTimeRecord).toHaveBeenCalledWith(record, { editedAt: '2027-01-15T08:00:00.000Z' });
    });

    it('a measurement deleted elsewhere is removed here; a delete is sent without a check', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      const record = { id: 'active_1', source: 'clock', startedAt: NOW - 60_000, endedAt: NOW, pauses: [], createdAt: 'x', updatedAt: 'x' };
      await exec(createOperation({ entityType: 'activeTimeRecord', entityId: 'active_1', data: record }));
      expect(local.deleteActiveTimeRecord).toHaveBeenCalledWith('active_1');
      expect(mockStore.saveActiveTimeRecord).not.toHaveBeenCalled();
      checkSyncWrite.mockClear();
      await exec(createOperation({ entityType: 'activeTimeRecord', entityId: 'active_1', operation: 'delete', data: null }));
      expect(checkSyncWrite).not.toHaveBeenCalled();
      expect(mockStore.deleteActiveTimeRecord).toHaveBeenCalledWith('active_1');
    });

    it('deletes are sent without a check', async () => {
      await exec(createOperation({ entityType: 'drill', entityId: 'drill_1', operation: 'delete', data: null }));
      await exec(createOperation({ entityType: 'trainingSession', entityId: 'ts_1', operation: 'delete', data: null }));
      expect(checkSyncWrite).not.toHaveBeenCalled();
      expect(mockStore.deleteDrill).toHaveBeenCalledWith('drill_1');
      expect(mockStore.deleteTrainingSession).toHaveBeenCalledWith('ts_1');
    });

    it('rejects a non-object payload as invalid data', async () => {
      await expect(
        exec(createOperation({ entityType: 'trainingSession', entityId: 'ts_1', operation: 'update', data: [1] })),
      ).rejects.toThrow();
      expect(mockStore.saveTrainingSession).not.toHaveBeenCalled();
    });
  });

  /**
   * Pelikirja own concepts (089, Issue #1270): the non-game sync rule (newer edit wins, a
   * deletion elsewhere stays) - except that this device's edit of a concept deleted on another
   * device is kept as a NEW concept (criterion 3).
   */
  describe('Pelikirja own concepts', () => {
    const NOW = 1_800_000_000_000;
    const OP_TIME = NOW - 7_000;
    const KEPT_ID = `own_1_k${OP_TIME.toString(36)}`;
    let checkSyncWrite: jest.Mock;
    let cloudRows: Map<string, OwnConcept>;
    let localRows: Map<string, OwnConcept>;
    let localThemes: Record<string, Array<{ playbookId: string; conceptId: string }>>;
    let localGames: Record<string, AppState>;
    let local: Record<string, jest.Mock>;
    let exec: ReturnType<typeof createSyncExecutor>;

    const ownConcept = (id = 'own_1', title = 'Oma kolmio'): OwnConcept => {
      const copy = copyAsOwnConcept(DEMO_CONCEPT, { playbookId: 'matchops-8v8' });
      return {
        ...copy, id, concept: { ...copy.concept, id, title },
        createdAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-21T10:00:00.000Z',
      };
    };
    const editOp = (data: unknown = ownConcept()) =>
      createOperation({ entityType: 'ownConcept', entityId: 'own_1', operation: 'update', timestamp: OP_TIME, data });

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
      checkSyncWrite = jest.fn().mockResolvedValue({ verdict: 'apply', editedAt: '2027-01-15T08:00:00.000Z' });
      (mockStore as unknown as { checkSyncWrite: jest.Mock }).checkSyncWrite = checkSyncWrite;
      // Stateful stores, so a retry can be seen to make no second copy.
      cloudRows = new Map();
      localRows = new Map([['own_1', ownConcept()]]);
      localThemes = {};
      localGames = {};
      mockStore.getOwnConcepts.mockImplementation(async () => [...cloudRows.values()]);
      mockStore.saveOwnConcept.mockImplementation(async (r: OwnConcept) => {
        cloudRows.set(r.id, r);
        return r;
      });
      local = {
        saveOwnConcept: jest.fn(async (r: OwnConcept) => {
          localRows.set(r.id, r);
          return r;
        }),
        deleteOwnConcept: jest.fn(async (id: string) => localRows.delete(id)),
        getAllGameThemes: jest.fn(async () => ({ ...localThemes })),
        getGameThemes: jest.fn(async (gameId: string) => localThemes[gameId] ?? []),
        getGames: jest.fn(async () => localGames),
        setGameThemes: jest.fn(async (gameId: string, themes: Array<{ playbookId: string; conceptId: string }>) => {
          localThemes[gameId] = themes;
          return true;
        }),
      };
      exec = createSyncExecutor(mockStore, local as unknown as DataStore, {
        isOperationSuperseded: jest.fn().mockResolvedValue(false),
      });
    });
    afterEach(() => jest.restoreAllMocks());

    /** @critical */
    it('apply: a save is checked on own_concepts and written with the server edit time', async () => {
      const record = ownConcept();
      await exec(editOp(record));
      expect(checkSyncWrite).toHaveBeenCalledWith('own_concepts', 'own_1', 7_000);
      expect(mockStore.saveOwnConcept).toHaveBeenCalledWith(record, { editedAt: '2027-01-15T08:00:00.000Z' });
      expect(local.saveOwnConcept).not.toHaveBeenCalled();
    });

    it('a delete is sent without a check', async () => {
      await exec(createOperation({ entityType: 'ownConcept', entityId: 'own_1', operation: 'delete', data: null }));
      expect(checkSyncWrite).not.toHaveBeenCalled();
      expect(mockStore.deleteOwnConcept).toHaveBeenCalledWith('own_1');
    });

    it('rejects a non-object payload as invalid data', async () => {
      await expect(exec(editOp([1]))).rejects.toThrow();
      expect(mockStore.saveOwnConcept).not.toHaveBeenCalled();
    });

    it('stale: the newer cloud copy is stored here and nothing is pushed', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'stale', editedAt: 'x' });
      cloudRows.set('own_1', ownConcept('own_1', 'Pilven uudempi'));
      await exec(editOp(ownConcept('own_1', 'Vanhempi muokkaus')));
      expect(mockStore.saveOwnConcept).not.toHaveBeenCalled();
      expect(local.saveOwnConcept).toHaveBeenCalledWith(expect.objectContaining({ id: 'own_1' }));
      expect(localRows.get('own_1')?.concept.title).toBe('Pilven uudempi');
      expect(local.deleteOwnConcept).not.toHaveBeenCalled();
    });

    /**
     * Criterion 3: an edit made here to a concept another device deleted is kept as a new
     * concept with an id derived from the op; the deletion stays and the app is told.
     * @critical
     */
    it('deleted elsewhere: the edit is kept as a new concept (cloud first), the old local copy goes, the app is told', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      const kept: Array<{ id: string; title: string }> = [];
      const adopted: unknown[] = [];
      const onKept = (e: Event) => kept.push((e as CustomEvent<{ id: string; title: string }>).detail);
      const onAdopted = (e: Event) => adopted.push((e as CustomEvent).detail);
      window.addEventListener(OWN_CONCEPT_KEPT_AS_NEW_EVENT, onKept);
      window.addEventListener(CLOUD_COPY_ADOPTED_EVENT, onAdopted);
      try {
        await exec(editOp());
      } finally {
        window.removeEventListener(OWN_CONCEPT_KEPT_AS_NEW_EVENT, onKept);
        window.removeEventListener(CLOUD_COPY_ADOPTED_EVENT, onAdopted);
      }

      expect([...cloudRows.keys()]).toEqual([KEPT_ID]);
      const cloudCopy = cloudRows.get(KEPT_ID)!;
      expect(cloudCopy.concept.id).toBe(KEPT_ID);
      expect(cloudCopy.concept.title).toBe('Oma kolmio');
      expect(cloudCopy.concept.steps).toEqual(DEMO_CONCEPT.steps);
      expect([...localRows.keys()]).toEqual([KEPT_ID]);
      // Cloud save first, then the local save, then the local delete of the old copy.
      const cloudOrder = mockStore.saveOwnConcept.mock.invocationCallOrder[0];
      const localSaveOrder = local.saveOwnConcept.mock.invocationCallOrder[0];
      const localDeleteOrder = local.deleteOwnConcept.mock.invocationCallOrder[0];
      expect(cloudOrder).toBeLessThan(localSaveOrder);
      expect(localSaveOrder).toBeLessThan(localDeleteOrder);
      expect(local.deleteOwnConcept).toHaveBeenCalledWith('own_1');
      // The deleted id is never written back to the cloud.
      expect(mockStore.saveOwnConcept).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'own_1' }), expect.anything());
      expect(kept).toEqual([{ id: KEPT_ID, title: 'Oma kolmio' }]);
      expect(adopted).toEqual([{ entityType: 'ownConcept', entityId: 'own_1' }]);
    });

    /** @edge-case a retry after a failed step makes no second copy (the id comes from the op) */
    it('retrying the same op after a failed local write makes no duplicate', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      local.saveOwnConcept.mockRejectedValueOnce(new Error('IDB write failed'));
      await expect(exec(editOp())).rejects.toThrow();
      expect([...cloudRows.keys()]).toEqual([KEPT_ID]);
      expect(localRows.has('own_1')).toBe(true); // the old copy is kept until the new one is stored

      await exec(editOp());
      expect([...cloudRows.keys()]).toEqual([KEPT_ID]);
      expect([...localRows.keys()]).toEqual([KEPT_ID]);
      expect(mockStore.saveOwnConcept.mock.calls.map(([r]) => r.id)).toEqual([KEPT_ID, KEPT_ID]);
    });

    it('a failed cloud save leaves this device untouched', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      mockStore.saveOwnConcept.mockRejectedValueOnce(new Error('Failed to fetch'));
      await expect(exec(editOp())).rejects.toThrow();
      expect(local.saveOwnConcept).not.toHaveBeenCalled();
      expect(local.deleteOwnConcept).not.toHaveBeenCalled();
      expect(localRows.has('own_1')).toBe(true);
    });

    /** @edge-case stale, but the cloud row has gone since the check: the same as deleted */
    it('stale with the cloud row gone since the check keeps the edit as new too', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'stale', editedAt: 'x' });
      await exec(editOp());
      expect([...localRows.keys()]).toEqual([KEPT_ID]);
      expect([...cloudRows.keys()]).toEqual([KEPT_ID]);
    });

    /** @edge-case a long id is cut so the new id fits both the own concept (200) and a match theme's concept_id (128) */
    it('cuts a long entity id to 100 characters in the new id', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      const longId = 'o'.repeat(200);
      const record = ownConcept(longId);
      localRows.set(longId, record);
      await exec(createOperation({ entityType: 'ownConcept', entityId: longId, operation: 'update', timestamp: OP_TIME, data: record }));
      const newId = `${'o'.repeat(100)}_k${OP_TIME.toString(36)}`;
      expect(newId.length).toBeLessThanOrEqual(128);
      expect(cloudRows.has(newId)).toBe(true);
      expect(localRows.has(newId)).toBe(true);
      expect(localRows.has(longId)).toBe(false);
    });

    /**
     * Final review D4: the upcoming matches' themes that pointed to the old id move onto the new
     * copy (same place), in the cloud and here; a played match keeps its history (the old id).
     * @critical
     */
    it('deleted elsewhere: upcoming matches\' themes move onto the new copy, played matches keep the old id', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      const own = (conceptId: string) => ({ playbookId: 'own', conceptId });
      const club = (conceptId: string) => ({ playbookId: 'matchops-8v8', conceptId });
      localGames = {
        upcoming: TestFixtures.games.newGame({ gameDate: '2099-05-01' }),
        played: TestFixtures.games.completed({ gameDate: '2020-05-01' }),
        other: TestFixtures.games.newGame({ gameDate: '2099-05-02' }),
      };
      localThemes = {
        upcoming: [club('a'), own('own_1'), club('b')],
        played: [own('own_1')],
        other: [club('a')],
      };
      await exec(editOp());

      const moved = [club('a'), own(KEPT_ID), club('b')];
      expect(mockStore.setGameThemes).toHaveBeenCalledTimes(1);
      expect(mockStore.setGameThemes).toHaveBeenCalledWith('upcoming', moved);
      expect(localThemes.upcoming).toEqual(moved);
      expect(localThemes.played).toEqual([own('own_1')]);
      expect(localThemes.other).toEqual([club('a')]);
      // The cloud first; the old local copy goes only after the themes have moved.
      expect(mockStore.setGameThemes.mock.invocationCallOrder[0]).toBeLessThan(local.setGameThemes.mock.invocationCallOrder[0]);
      expect(local.setGameThemes.mock.invocationCallOrder[0]).toBeLessThan(local.deleteOwnConcept.mock.invocationCallOrder[0]);
    });

    /** @edge-case a failed theme write fails the op (it is retried); the retry finishes the move, no second copy */
    it('a failed cloud theme write keeps the old copy here; the retry moves the themes', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      localGames = { upcoming: TestFixtures.games.newGame({ gameDate: '2099-05-01' }) };
      localThemes = { upcoming: [{ playbookId: 'own', conceptId: 'own_1' }] };
      mockStore.setGameThemes.mockRejectedValueOnce(new Error('Failed to fetch'));
      await expect(exec(editOp())).rejects.toThrow();
      expect(localThemes.upcoming).toEqual([{ playbookId: 'own', conceptId: 'own_1' }]);
      expect(localRows.has('own_1')).toBe(true);

      await exec(editOp());
      expect(localThemes.upcoming).toEqual([{ playbookId: 'own', conceptId: KEPT_ID }]);
      expect([...localRows.keys()]).toEqual([KEPT_ID]);
      expect([...cloudRows.keys()]).toEqual([KEPT_ID]);
    });

    /**
     * D4 with a theme change of the same match still queued here (made offline before the move):
     * its push sends the match's list as it is on this device now, so the moved theme is not
     * overwritten by the queued (older) list with the deleted id.
     * @critical
     */
    it('a queued theme push sends the match\'s current local list, not the list it was queued with', async () => {
      localThemes = { upcoming: [{ playbookId: 'own', conceptId: KEPT_ID }] };
      await exec(createOperation({
        entityType: 'gameThemes', entityId: 'upcoming', operation: 'update',
        data: [{ playbookId: 'own', conceptId: 'own_1' }],
      }));
      expect(mockStore.setGameThemes).toHaveBeenCalledWith('upcoming', [{ playbookId: 'own', conceptId: KEPT_ID }]);
      // Cleared here since it was queued: the push clears the cloud too.
      localThemes = {};
      await exec(createOperation({
        entityType: 'gameThemes', entityId: 'upcoming', operation: 'update',
        data: [{ playbookId: 'own', conceptId: 'own_1' }],
      }));
      expect(mockStore.deleteGameThemes).toHaveBeenCalledWith('upcoming');
    });

    /** @edge-case data that is not a valid concept cannot be kept: the local copy is deleted */
    it('deleted elsewhere with unparsable data: the local copy is deleted, nothing is written', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      const kept = jest.fn();
      window.addEventListener(OWN_CONCEPT_KEPT_AS_NEW_EVENT, kept);
      try {
        await exec(editOp({ id: 'own_1', concept: { title: 'rikki' } }));
      } finally {
        window.removeEventListener(OWN_CONCEPT_KEPT_AS_NEW_EVENT, kept);
      }
      expect(local.deleteOwnConcept).toHaveBeenCalledWith('own_1');
      expect(local.saveOwnConcept).not.toHaveBeenCalled();
      expect(mockStore.saveOwnConcept).not.toHaveBeenCalled();
      expect(localRows.size).toBe(0);
      expect(kept).not.toHaveBeenCalled();
    });

    it('a newer local change (superseded op) is left alone', async () => {
      checkSyncWrite.mockResolvedValue({ verdict: 'deleted', editedAt: 'x' });
      const superseded = createSyncExecutor(mockStore, local as unknown as DataStore, {
        isOperationSuperseded: jest.fn().mockResolvedValue(true),
      });
      await superseded(editOp());
      expect(mockStore.saveOwnConcept).not.toHaveBeenCalled();
      expect(local.saveOwnConcept).not.toHaveBeenCalled();
      expect(local.deleteOwnConcept).not.toHaveBeenCalled();
    });
  });

  describe('Error handling', () => {
    it('should propagate errors from store methods', async () => {
      mockStore.upsertPlayer.mockRejectedValue(new Error('Database error'));

      const op = createOperation({
        entityType: 'player',
        entityId: 'player-1',
        operation: 'update',
        data: { id: 'player-1', name: 'Test' },
      });

      await expect(executor(op)).rejects.toThrow('Database error');
    });

    /**
     * Sentry triage 2026-12: no signal at the field made each queued save a
     * Sentry event. The operation stays queued and retries, so it is a warning;
     * real failures still report.
     */
    const playerUpdate = () => createOperation({
      entityType: 'player',
      entityId: 'player-1',
      operation: 'update',
      data: { id: 'player-1', name: 'Test' },
    });

    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('logs a connection failure as a warning, without a Sentry event, and rethrows it', async () => {
      const offline = new NetworkError('Network error', undefined, new TypeError('Failed to fetch'));
      mockStore.upsertPlayer.mockRejectedValue(offline);

      await expect(executor(playerUpdate())).rejects.toBe(offline);

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no connection'), expect.objectContaining({ entityId: 'player-1' }));
      expect(logger.error).not.toHaveBeenCalledWith(expect.stringContaining('FULL DETAILS'), expect.anything());
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('still reports a real failure to Sentry', async () => {
      mockStore.upsertPlayer.mockRejectedValue(new Error('violates check constraint'));

      await expect(executor(playerUpdate())).rejects.toThrow('violates check constraint');

      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('FULL DETAILS'), expect.anything());
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    });
  });

  describe('isConnectionFailure', () => {
    it.each([
      ['app NetworkError', new NetworkError('Network error')],
      ['browser fetch failure', new TypeError('Failed to fetch')],
      ['iOS fetch failure', new TypeError('Load failed')],
      ['cancelled fetch', Object.assign(new Error('signal is aborted without reason'), { name: 'AbortError' })],
      ['NETWORK_ERROR code', Object.assign(new Error('offline'), { code: 'NETWORK_ERROR' })],
    ])('%s is a connection failure', (_label, error) => {
      expect(isConnectionFailure(error)).toBe(true);
    });

    it.each([
      ['statement timeout', new Error('canceling statement due to statement timeout')],
      ['constraint violation', new Error('violates check constraint')],
      ['not an Error', 'Failed to fetch'],
    ])('%s is not', (_label, error) => {
      expect(isConnectionFailure(error)).toBe(false);
    });
  });

  describe('Data validation', () => {
    it('should throw when data is null for create operation', async () => {
      const op = createOperation({
        entityType: 'player',
        operation: 'create',
        data: null,
      });

      await expect(executor(op)).rejects.toThrow('data is null');
    });

    it('should throw when data is undefined for update operation', async () => {
      const op = createOperation({
        entityType: 'team',
        operation: 'update',
        data: undefined,
      });

      await expect(executor(op)).rejects.toThrow('data is undefined');
    });

    it('should throw when data is not an object', async () => {
      const op = createOperation({
        entityType: 'season',
        operation: 'update',
        data: 'invalid string data',
      });

      await expect(executor(op)).rejects.toThrow('data must be an object');
    });

    it('should throw when data is an array for non-teamRoster entity', async () => {
      const op = createOperation({
        entityType: 'player',
        entityId: 'player-1',
        operation: 'update',
        data: [{ id: 'player-1', name: 'Test' }], // Array not valid for player
      });

      await expect(executor(op)).rejects.toThrow('data must be an object, not an array');
    });

    it('should throw when teamRoster data is not an array', async () => {
      const op = createOperation({
        entityType: 'teamRoster',
        entityId: 'team-1',
        operation: 'update',
        data: { notAnArray: true },
      });

      await expect(executor(op)).rejects.toThrow('data must be an array');
    });

    it('should throw when data.id does not match entityId', async () => {
      const op = createOperation({
        entityType: 'player',
        entityId: 'player-1',
        operation: 'update',
        data: { id: 'different-player', name: 'Test' },
      });

      await expect(executor(op)).rejects.toThrow(
        'data.id "different-player" does not match entityId "player-1"'
      );
    });

    it('should allow data without id field (id validation is optional)', async () => {
      const op = createOperation({
        entityType: 'player',
        entityId: 'player-1',
        operation: 'update',
        data: { name: 'Test Player' }, // No id field - should still work
      });

      await executor(op);

      expect(mockStore.upsertPlayer).toHaveBeenCalledWith({ name: 'Test Player' });
    });

    it('should allow delete operations without data validation', async () => {
      const op = createOperation({
        entityType: 'player',
        entityId: 'player-1',
        operation: 'delete',
        data: null,
      });

      await executor(op);

      expect(mockStore.deletePlayer).toHaveBeenCalledWith('player-1');
    });
  });
});
