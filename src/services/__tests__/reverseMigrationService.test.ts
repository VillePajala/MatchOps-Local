/**
 * Reverse Migration Service Tests
 *
 * Tests for cloud → local data migration (reverse migration).
 * Uses mocked data stores to test migration logic without network calls.
 *
 * @integration
 */

import {
  getCloudDataSummary,
  migrateCloudToLocal,
  hasCloudData,
  hasCloudDataWithRetry,
  CLOUD_DATA_PRIMARY_TABLES,
  CLOUD_DATA_OTHER_TABLES,
  isReverseMigrationRunning,
  hydrateLocalFromCloud,
  hydrateLocalFromCloudWithRetry,
  hydrationChangedAnything,
  isAuthNotReadyError,
  type ReverseMigrationProgress,
} from '../reverseMigrationService';
import { LocalDataStore } from '@/datastore/LocalDataStore';
import { TransientStorageError } from '@/utils/storageFactory';
import { StorageError, StorageErrorType } from '@/utils/storageAdapter';
import logger from '@/utils/logger';
import { SupabaseDataStore } from '@/datastore/SupabaseDataStore';
import type { Player, Team, Season, Tournament, Personnel } from '@/types';
import type { AppState } from '@/types';
import { TestFixtures } from '../../../tests/fixtures';

// Mock the data stores
import * as Sentry from '@sentry/nextjs';
import { copyAsOwnConcept, type OwnConcept } from '@/playbook/ownConcepts';
import { DEMO_CONCEPT } from '@/playbook/__tests__/demoConcept.fixture';
jest.mock('@/datastore/LocalDataStore');
// Playbook game themes are pulled only for accounts flagged on this device.
let mockPlaybookCached = false;
// Training planner drills / sessions are NOT flag-gated (Treenit released to everyone,
// release review T1): this mock never reports the training flag, so every training test
// below runs as an account without it.
jest.mock('@/hooks/useAccountFeatures', () => ({
  hasCachedAccountFeature: (_userId: string, feature: string) =>
    feature === jest.requireActual<typeof import('@/playbook/feature')>('@/playbook/feature').PLAYBOOK_FEATURE && mockPlaybookCached,
}));
jest.mock('@/datastore/SupabaseDataStore');

// Mock the Supabase client for hasCloudData (uses direct client access)
const mockSupabaseClient = {
  auth: {
    getSession: jest.fn().mockResolvedValue({
      data: { session: { user: { id: 'test-user-id' } } },
      error: null,
    }),
  },
  from: jest.fn((_table: string) => ({
    select: jest.fn().mockResolvedValue({ count: 0, error: null }),
  })),
};
jest.mock('@/datastore/supabase', () => ({
  getSupabaseClient: jest.fn(() => mockSupabaseClient),
}));

// Mock the factory to provide a mock auth service
jest.mock('@/datastore/factory', () => ({
  getAuthService: jest.fn().mockResolvedValue({
    refreshSession: jest.fn().mockResolvedValue({ user: { id: 'test-user-id' } }),
    getCurrentUser: jest.fn().mockReturnValue({ id: 'test-user-id' }),
  }),
}));

// The sync queue (read by hydration: queued changes are never overwritten or removed)
const mockQueuedOps: Array<{ entityType: string; entityId: string }> = [];
// Per-read snapshots, used first (read 1 = before the pull, read 2 = after the listing).
const mockQueueReads: Array<Array<{ entityType: string; entityId: string }>> = [];
let mockQueueUnreadable = false;
jest.mock('@/sync/SyncQueue', () => ({
  SyncQueue: jest.fn().mockImplementation(() => ({
    initialize: jest.fn(async () => { if (mockQueueUnreadable) throw new Error('queue unavailable'); }),
    getAllOperations: jest.fn(async () => mockQueueReads.shift() ?? [...mockQueuedOps]),
    close: jest.fn(async () => {}),
  })),
}));

// The record of which cloud version each local game copy is based on (review 3.7).
jest.mock('@/datastore/gameBaseVersions', () => ({
  getGameBaseVersion: jest.fn().mockResolvedValue(undefined),
  setGameBaseVersion: jest.fn().mockResolvedValue(undefined),
}));
import { getGameBaseVersion, setGameBaseVersion } from '@/datastore/gameBaseVersions';

// The account's own storage, where hydration records the cloud ids it has seen.
const mockUserStore: Record<string, string> = {};
jest.mock('@/utils/storage', () => ({
  collectStorageDiagnostics: jest.fn(async () => ({ indexedDBExists: true, quotaBytes: 1000 })),
  getUserStorageAdapter: jest.fn(async () => ({
    getItem: jest.fn(async (k: string) => mockUserStore[k] ?? null),
    setItem: jest.fn(async (k: string, v: string) => { mockUserStore[k] = v; }),
  })),
}));

// Mock backendConfig
jest.mock('@/config/backendConfig', () => ({
  disableCloudMode: jest.fn(() => ({ success: true })),
  clearCloudAccountInfo: jest.fn(),
  updateCloudAccountInfo: jest.fn(),
}));

// Import the mocked functions to control them in tests
import { disableCloudMode, clearCloudAccountInfo, updateCloudAccountInfo } from '@/config/backendConfig';
const mockDisableCloudMode = disableCloudMode as jest.Mock;
const mockClearCloudAccountInfo = clearCloudAccountInfo as jest.Mock;
const mockUpdateCloudAccountInfo = updateCloudAccountInfo as jest.Mock;

const MockedLocalDataStore = LocalDataStore as jest.MockedClass<typeof LocalDataStore>;

/** Lets pending microtasks run until the mock has been called (no timers involved). */
async function waitForCall(mock: jest.Mock): Promise<void> {
  for (let i = 0; i < 100 && mock.mock.calls.length === 0; i++) {
    await Promise.resolve();
  }
  expect(mock).toHaveBeenCalled();
}
const MockedSupabaseDataStore = SupabaseDataStore as jest.MockedClass<typeof SupabaseDataStore>;

// =============================================================================
// TEST FIXTURES
// =============================================================================

const mockPlayer: Player = {
  id: 'player-1',
  name: 'Test Player',
  jerseyNumber: '10',
  isGoalie: false,
};

const mockTeam: Team = {
  id: 'team-1',
  name: 'Test Team',
  gameType: 'soccer',
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

const mockSeason: Season = {
  id: 'season-1',
  name: 'Spring 2025',
  startDate: '2025-01-01',
  endDate: '2025-06-30',
  gameType: 'soccer',
};

const mockTournament: Tournament = {
  id: 'tournament-1',
  name: 'Summer Cup',
  startDate: '2025-07-01',
  endDate: '2025-07-31',
  gameType: 'soccer',
};

const mockPersonnel: Personnel = {
  id: 'personnel-1',
  name: 'Coach Smith',
  role: 'head_coach',
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

const mockGame: AppState = {
  teamName: 'Home Team',
  opponentName: 'Test Opponent',
  gameDate: '2025-01-15',
  homeScore: 2,
  awayScore: 1,
  homeOrAway: 'home',
  numberOfPeriods: 2,
  periodDurationMinutes: 20,
  currentPeriod: 2,
  gameStatus: 'gameEnd',
  isPlayed: true,
  showPlayerNames: true,
  gameNotes: '',
  availablePlayers: [mockPlayer],
  selectedPlayerIds: ['player-1'],
  playersOnField: [],
  gameEvents: [],
  opponents: [],
  drawings: [],
  tacticalDiscs: [],
  tacticalDrawings: [],
  tacticalBallPosition: null,
  demandFactor: 0.8,
  timeElapsedInSeconds: 2400,
  gameType: 'soccer',
  seasonId: '',
  tournamentId: '',
};

// =============================================================================
// TEST SETUP
// =============================================================================

/** A deterministic Pelikirja own concept (089). */
const ownConceptFixture = (id: string): OwnConcept => {
  const copy = copyAsOwnConcept(DEMO_CONCEPT, { playbookId: 'matchops-8v8' });
  return { ...copy, id, concept: { ...copy.concept, id }, createdAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-21T10:00:00.000Z' };
};

const measurement = (id: string, extra: Record<string, unknown> = {}) => ({
  id, source: 'clock' as const, startedAt: 1_766_000_000_000, endedAt: 1_766_003_600_000,
  pauses: [{ from: 1_766_000_600_000, to: 1_766_000_900_000 }], createdAt: '2026-12-17T16:00:00.000Z',
  updatedAt: '2026-12-17T17:00:00.000Z', ...extra,
});

describe('reverseMigrationService', () => {
  let mockSupabaseDataStore: jest.Mocked<SupabaseDataStore>;
  let mockLocalDataStore: jest.Mocked<LocalDataStore>;
  let consoleErrorSpy: jest.SpyInstance;
  let consoleWarnSpy: jest.SpyInstance;
  let consoleInfoSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockDisableCloudMode.mockReturnValue({ success: true });
    mockClearCloudAccountInfo.mockClear();
    mockUpdateCloudAccountInfo.mockClear();

    // Suppress expected console logs to prevent test failures
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    consoleInfoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});

    // Mock navigator.onLine
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      writable: true,
      configurable: true,
    });

    mockSupabaseDataStore = {
      initialize: jest.fn().mockResolvedValue(undefined),
      getBackendName: jest.fn().mockReturnValue('supabase'),
      getPlayers: jest.fn().mockResolvedValue([mockPlayer]),
      getTeams: jest.fn().mockResolvedValue([mockTeam]),
      getSeasons: jest.fn().mockResolvedValue([mockSeason]),
      getTournaments: jest.fn().mockResolvedValue([mockTournament]),
      getAllPersonnel: jest.fn().mockResolvedValue([mockPersonnel]),
      getGames: jest.fn().mockResolvedValue({ 'game-1': mockGame }),
      getTeamRoster: jest.fn().mockResolvedValue([mockPlayer]),
      getPlayerAdjustments: jest.fn().mockResolvedValue([]),
      getAllPlayerAdjustments: jest.fn().mockResolvedValue(new Map()),
      getWarmupPlan: jest.fn().mockResolvedValue(null),
      getPlaytimePlans: jest.fn().mockResolvedValue({}),
      getPlaytimePlanLinks: jest.fn().mockResolvedValue({}),
      getPlaytimeGameSubs: jest.fn().mockResolvedValue([]),
      getAllPlaytimeGameSubs: jest.fn().mockResolvedValue({}),
      getAllGameThemes: jest.fn().mockResolvedValue({}),
      getDrills: jest.fn().mockResolvedValue([]),
      getTrainingSessions: jest.fn().mockResolvedValue([]),
      getTrainingEntityIds: jest.fn().mockResolvedValue({ drills: new Set(), trainingSessions: new Set(), activeTimeRecords: new Set(), ownConcepts: new Set() }),
      getActiveTimeRecords: jest.fn().mockResolvedValue([]),
      getOwnConcepts: jest.fn().mockResolvedValue([]),
      // No deletion record unless a test says so: 'apply' = keep.
      checkSyncWrite: jest.fn().mockResolvedValue({ verdict: 'apply', editedAt: '2026-12-18T10:00:00.000Z' }),
      getSettings: jest.fn().mockResolvedValue(null),
      getCachedGameVersion: jest.fn().mockReturnValue(undefined),
      clearAllUserData: jest.fn().mockResolvedValue(undefined),
      // The cloud's complete id lists (matches the single game/player/... above).
      getAllEntityIds: jest.fn().mockResolvedValue({
        players: new Set([mockPlayer.id]), teams: new Set([mockTeam.id]), seasons: new Set([mockSeason.id]),
        tournaments: new Set([mockTournament.id]), personnel: new Set([mockPersonnel.id]),
        games: new Set(['game-1']), playerAdjustments: new Set(),
      }),
      close: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<SupabaseDataStore>;
    // The per-table listing (final review S5) answers what the combined one is set to, unless a test says otherwise.
    (mockSupabaseDataStore as unknown as { getTrainingEntityIdsPerTable: jest.Mock }).getTrainingEntityIdsPerTable = jest.fn(
      () => mockSupabaseDataStore.getTrainingEntityIds(),
    );

    mockLocalDataStore = {
      initialize: jest.fn().mockResolvedValue(undefined),
      getBackendName: jest.fn().mockReturnValue('local'),
      getPlayers: jest.fn().mockResolvedValue([mockPlayer]),
      getTeams: jest.fn().mockResolvedValue([mockTeam]),
      getSeasons: jest.fn().mockResolvedValue([mockSeason]),
      getTournaments: jest.fn().mockResolvedValue([mockTournament]),
      getAllPersonnel: jest.fn().mockResolvedValue([mockPersonnel]),
      getGames: jest.fn().mockResolvedValue({ 'game-1': mockGame }),
      getAllPlayerAdjustments: jest.fn().mockResolvedValue(new Map()),
      upsertPlayer: jest.fn().mockResolvedValue(mockPlayer),
      upsertTeam: jest.fn().mockResolvedValue(mockTeam),
      upsertSeason: jest.fn().mockResolvedValue(mockSeason),
      upsertTournament: jest.fn().mockResolvedValue(mockTournament),
      upsertPersonnelMember: jest.fn().mockResolvedValue(mockPersonnel),
      upsertPlayerAdjustment: jest.fn().mockResolvedValue({}),
      setTeamRoster: jest.fn().mockResolvedValue(undefined),
      // Must return TeamPlayer objects with id property for verification
      getTeamRoster: jest.fn().mockResolvedValue([{ id: mockPlayer.id, playerId: mockPlayer.id, jerseyNumber: mockPlayer.jerseyNumber }]),
      getPlayerAdjustments: jest.fn().mockResolvedValue([]),
      saveGame: jest.fn().mockResolvedValue(mockGame),
      saveWarmupPlan: jest.fn().mockResolvedValue(undefined),
      saveSettings: jest.fn().mockResolvedValue(undefined),
      // Restores are LocalDataStore-only - they had been declared on the cloud
      // double, which does not have them, so hydration blew up on the first
      // call and every attempt "failed" for a reason nothing in the app shares.
      restorePlaytimePlans: jest.fn().mockResolvedValue(0),
      restorePlaytimePlanLinks: jest.fn().mockResolvedValue(0),
      restorePlaytimeGameSubs: jest.fn().mockResolvedValue(0),
      restoreGameThemes: jest.fn().mockResolvedValue(0),
      takeCloudGameThemes: jest.fn().mockResolvedValue(0),
      deleteGameThemes: jest.fn().mockResolvedValue(true),
      restoreDrills: jest.fn().mockResolvedValue(0),
      restoreTrainingSessions: jest.fn().mockResolvedValue(0),
      restoreActiveTimeRecords: jest.fn().mockResolvedValue(0),
      restoreOwnConcepts: jest.fn().mockResolvedValue(0),
      deleteOwnConcept: jest.fn().mockResolvedValue(true),
      getActiveTimeRecords: jest.fn().mockResolvedValue([]),
      getOwnConcepts: jest.fn().mockResolvedValue([]),
      deleteActiveTimeRecord: jest.fn().mockResolvedValue(true),
      getDrills: jest.fn().mockResolvedValue([]),
      getTrainingSessions: jest.fn().mockResolvedValue([]),
      deleteDrill: jest.fn().mockResolvedValue(true),
      deleteTrainingSession: jest.fn().mockResolvedValue(true),
      close: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<LocalDataStore>;

    // Setup constructor mocks
    MockedSupabaseDataStore.mockImplementation(() => mockSupabaseDataStore);
    MockedLocalDataStore.mockImplementation(() => mockLocalDataStore);
  });

  afterEach(() => {
    // Restore console spies
    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
    consoleInfoSpy.mockRestore();
  });

  // =============================================================================
  // getCloudDataSummary tests
  // =============================================================================

  describe('getCloudDataSummary', () => {
    it('should return counts of cloud data', async () => {
      const summary = await getCloudDataSummary();

      expect(summary).toEqual({
        players: 1,
        teams: 1,
        teamRosters: 1,
        seasons: 1,
        tournaments: 1,
        games: 1,
        personnel: 1,
        playerAdjustments: 0,
        warmupPlan: false,
        settings: false,
        drills: 0,
        trainingSessions: 0,
        activeTimeRecords: 0,
        ownConcepts: 0,
      });
    });

    /** @critical r31: the download / delete-cloud summary shows a Treenit-only account's data */
    it('counts the training planner drills and practices', async () => {
      mockSupabaseDataStore.getDrills.mockResolvedValueOnce([TestFixtures.training.drill({ id: 'd1' }), TestFixtures.training.drill({ id: 'd2' })]);
      mockSupabaseDataStore.getTrainingSessions.mockResolvedValueOnce([TestFixtures.training.session({ id: 's1' })]);
      const summary = await getCloudDataSummary();
      expect(summary.drills).toBe(2);
      expect(summary.trainingSessions).toBe(1);
    });

    /** @critical 086: an account with only Aktiivinen aika measurements is not "empty" */
    it('counts the active-time measurements', async () => {
      (mockSupabaseDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValueOnce([measurement('a1'), measurement('a2')]);
      const summary = await getCloudDataSummary();
      expect(summary.activeTimeRecords).toBe(2);
    });

    /** @critical Final review S5: a failed active-time read (086 late, a blip) no longer fails the sign-in's check. */
    it('an active-time read failure counts none; the drills and practices are still counted', async () => {
      (mockSupabaseDataStore.getActiveTimeRecords as jest.Mock).mockRejectedValueOnce(new Error('relation "active_time_records" does not exist'));
      mockSupabaseDataStore.getDrills.mockResolvedValueOnce([TestFixtures.training.drill({ id: 'd1' })]);
      const summary = await getCloudDataSummary();
      expect(summary.activeTimeRecords).toBe(0);
      expect(summary.drills).toBe(1);
      expect(summary.players).toBe(1);
    });

    it('should initialize SupabaseDataStore', async () => {
      await getCloudDataSummary();

      expect(mockSupabaseDataStore.initialize).toHaveBeenCalled();
    });

    it('should handle empty cloud data', async () => {
      mockSupabaseDataStore.getPlayers.mockResolvedValue([]);
      mockSupabaseDataStore.getTeams.mockResolvedValue([]);
      mockSupabaseDataStore.getSeasons.mockResolvedValue([]);
      mockSupabaseDataStore.getTournaments.mockResolvedValue([]);
      mockSupabaseDataStore.getAllPersonnel.mockResolvedValue([]);
      mockSupabaseDataStore.getGames.mockResolvedValue({});
      mockSupabaseDataStore.getTeamRoster.mockResolvedValue([]);

      const summary = await getCloudDataSummary();

      expect(summary.players).toBe(0);
      expect(summary.teams).toBe(0);
      expect(summary.games).toBe(0);
    });
  });

  // =============================================================================
  // hasCloudData tests
  // Note: hasCloudData uses Supabase client directly, not SupabaseDataStore
  // =============================================================================

  describe('hasCloudData', () => {
    it('should return hasData: true when cloud has data', async () => {
      // Mock the client's from().select() to return count > 0 for games
      mockSupabaseClient.from.mockReturnValue({
        select: jest.fn().mockResolvedValue({ count: 5, error: null }),
      });

      const result = await hasCloudData();

      expect(result.hasData).toBe(true);
      expect(result.checkFailed).toBe(false);
      expect(result.error).toBeUndefined();
    });

    it('should return hasData: false when cloud is empty', async () => {
      // Mock the client's from().select() to return count = 0 for all tables
      mockSupabaseClient.from.mockReturnValue({
        select: jest.fn().mockResolvedValue({ count: 0, error: null }),
      });

      const result = await hasCloudData();

      expect(result.hasData).toBe(false);
      expect(result.checkFailed).toBe(false);
    });

    /**
     * r30: a coach who uses only Treenit has drills and practices and nothing else;
     * a new device downloaded nothing.
     * @critical
     */
    it.each(['tournaments', 'personnel', 'drills', 'training_sessions', 'playtime_plans', 'warmup_plans'])(
      'an account with rows only in %s has data',
      async (only) => {
        mockSupabaseClient.from.mockImplementation((table: string) => ({
          select: jest.fn().mockResolvedValue({ count: table === only ? 2 : 0, error: null }),
        }));

        const result = await hasCloudData();

        expect(result).toEqual({ hasData: true, checkFailed: false });
      },
    );

    it('checks every table a coach creates records in, and stops at the first that has rows', async () => {
      const asked: string[] = [];
      mockSupabaseClient.from.mockImplementation((table: string) => {
        asked.push(table);
        return { select: jest.fn().mockResolvedValue({ count: 0, error: null }) };
      });
      expect((await hasCloudData()).hasData).toBe(false);
      expect(asked).toEqual([...CLOUD_DATA_PRIMARY_TABLES, ...CLOUD_DATA_OTHER_TABLES]);

      asked.length = 0;
      mockSupabaseClient.from.mockImplementation((table: string) => {
        asked.push(table);
        return { select: jest.fn().mockResolvedValue({ count: table === 'games' ? 1 : 0, error: null }) };
      });
      expect((await hasCloudData()).hasData).toBe(true);
      expect(asked).toEqual(['games']);
    });

    it('a failed count on a training table is a failed check, not "no data"', async () => {
      mockSupabaseClient.from.mockImplementation((table: string) => ({
        select: jest.fn().mockResolvedValue(
          table === 'drills' ? { count: null, error: { message: 'Network error' } } : { count: 0, error: null },
        ),
      }));

      const result = await hasCloudData();

      expect(result.checkFailed).toBe(true);
      expect(result.error).toBe('Failed to check drills: Network error');
    });

    it('should return checkFailed: true on error', async () => {
      // Mock the client's from().select() to return an error
      mockSupabaseClient.from.mockReturnValue({
        select: jest.fn().mockResolvedValue({ count: null, error: { message: 'Network error' } }),
      });

      const result = await hasCloudData();

      expect(result.checkFailed).toBe(true);
      // Error message includes the table name
      expect(result.error).toBe('Failed to check games: Network error');
    });
  });

  /**
   * Review 7.3: one failed count on a flaky network ended the first sign-in check
   * and let a returning coach in as a new one.
   */
  describe('hasCloudDataWithRetry', () => {
    const noDelay = () => 0;

    it('retries a network failure and returns the answer that follows', async () => {
      const select = jest.fn()
        .mockResolvedValueOnce({ count: null, error: { message: 'Failed to fetch' } })
        .mockResolvedValue({ count: 3, error: null });
      mockSupabaseClient.from.mockReturnValue({ select });

      const result = await hasCloudDataWithRetry(3, noDelay);
      expect(result).toEqual({ hasData: true, checkFailed: false });
      expect(select).toHaveBeenCalledTimes(2);
    });

    it('gives up after the given attempts', async () => {
      const select = jest.fn().mockResolvedValue({ count: null, error: { message: 'Failed to fetch' } });
      mockSupabaseClient.from.mockReturnValue({ select });

      const result = await hasCloudDataWithRetry(3, noDelay);
      expect(result.checkFailed).toBe(true);
      expect(select).toHaveBeenCalledTimes(3);
    });

    it('does not retry an aborted request (account switch)', async () => {
      const select = jest.fn().mockResolvedValue({ count: null, error: { message: 'AbortError: signal is aborted without reason' } });
      mockSupabaseClient.from.mockReturnValue({ select });
      const result = await hasCloudDataWithRetry(3, noDelay);
      expect(result.checkFailed).toBe(true);
      expect(select).toHaveBeenCalledTimes(1);
    });

    it('does not retry an auth failure (the caller waits for auth instead)', async () => {
      mockSupabaseClient.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
      const result = await hasCloudDataWithRetry(3, noDelay);
      expect(result.checkFailed).toBe(true);
      expect(mockSupabaseClient.auth.getSession).toHaveBeenCalledTimes(1);
    });
  });

  // =============================================================================
  // migrateCloudToLocal tests
  // =============================================================================

  describe('migrateCloudToLocal', () => {
    let progressUpdates: ReverseMigrationProgress[];
    const mockOnProgress = (progress: ReverseMigrationProgress) => {
      progressUpdates.push(progress);
    };

    beforeEach(() => {
      progressUpdates = [];
    });

    /**
     * @critical Happy path - full migration flow
     */
    it('should successfully migrate all data from cloud to local (keep-cloud mode)', async () => {
      const result = await migrateCloudToLocal(mockOnProgress, 'keep-cloud');

      // Should succeed
      expect(result.success).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.cloudDeleted).toBe(false);

      // Should have correct counts
      expect(result.downloaded.players).toBe(1);
      expect(result.downloaded.teams).toBe(1);
      expect(result.downloaded.seasons).toBe(1);
      expect(result.downloaded.tournaments).toBe(1);
      expect(result.downloaded.personnel).toBe(1);
      expect(result.downloaded.games).toBe(1);

      // Should call local upsert methods
      expect(mockLocalDataStore.upsertPlayer).toHaveBeenCalledWith(mockPlayer);
      expect(mockLocalDataStore.upsertTeam).toHaveBeenCalledWith(mockTeam);
      expect(mockLocalDataStore.upsertSeason).toHaveBeenCalledWith(mockSeason);
      expect(mockLocalDataStore.upsertTournament).toHaveBeenCalledWith(mockTournament);
      expect(mockLocalDataStore.upsertPersonnelMember).toHaveBeenCalledWith(mockPersonnel);
      expect(mockLocalDataStore.saveGame).toHaveBeenCalledWith('game-1', mockGame);

      // Should NOT delete cloud data in keep-cloud mode
      expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();

      // Should switch to local mode
      expect(mockDisableCloudMode).toHaveBeenCalled();

      // Should update cloud account info
      expect(mockUpdateCloudAccountInfo).toHaveBeenCalledWith(
        expect.objectContaining({ hasCloudData: true })
      );
    });

    /**
     * Review 3.17: a partial game download must stop the switch with nothing changed;
     * it used to pass verification against itself and the cloud was then deleted.
     * @critical
     */
    it('a partial game download stops the switch: nothing saved, no mode switch, cloud kept', async () => {
      mockSupabaseDataStore.getGames.mockRejectedValue(new Error('Not all games could be downloaded (2 of 30 failed)'));
      const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud');
      expect(result.success).toBe(false);
      expect(mockSupabaseDataStore.getGames).toHaveBeenCalledWith({ requireAll: true });
      expect(mockLocalDataStore.saveGame).not.toHaveBeenCalled();
      expect(mockDisableCloudMode).not.toHaveBeenCalled();
      expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
    });

    it('keep-cloud mode loads games tolerantly (a broken cloud game does not block a switch that deletes nothing)', async () => {
      await migrateCloudToLocal(mockOnProgress, 'keep-cloud');
      expect(mockSupabaseDataStore.getGames).toHaveBeenCalledWith({ requireAll: false });
    });

    it('does not delete the cloud when a cloud game is not on the device, even if the counts match', async () => {
      // The device holds a stale local-only game Y; the cloud has X that never arrived.
      (mockSupabaseDataStore as unknown as { getAllEntityIds: jest.Mock }).getAllEntityIds.mockResolvedValue({
        players: new Set([mockPlayer.id]), teams: new Set([mockTeam.id]), seasons: new Set([mockSeason.id]),
        tournaments: new Set([mockTournament.id]), personnel: new Set([mockPersonnel.id]),
        games: new Set(['game-X']), playerAdjustments: new Set(),
      });
      mockLocalDataStore.getGames.mockResolvedValue({ 'game-1': mockGame, 'game-Y': mockGame });
      const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud');
      expect(result.cloudDeleted).toBe(false);
      expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
      expect(result.warnings.join(' ')).toMatch(/still exists in the cloud/);
    });

    it('does not delete the cloud when a non-critical item (a team roster) failed to save locally', async () => {
      mockLocalDataStore.setTeamRoster.mockRejectedValue(new Error('IndexedDB write failed'));
      const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud');
      expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
      expect(result.cloudDeleted).toBe(false);
    });

    it('does not delete the cloud when a cloud player adjustment is not on the device', async () => {
      (mockSupabaseDataStore as unknown as { getAllEntityIds: jest.Mock }).getAllEntityIds.mockResolvedValue({
        players: new Set([mockPlayer.id]), teams: new Set([mockTeam.id]), seasons: new Set([mockSeason.id]),
        tournaments: new Set([mockTournament.id]), personnel: new Set([mockPersonnel.id]),
        games: new Set(['game-1']), playerAdjustments: new Set(['adj-cloud-only']),
      });
      const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud');
      expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
      expect(result.cloudDeleted).toBe(false);
    });

    it('does not delete the cloud when the cloud id lists cannot be read completely', async () => {
      (mockSupabaseDataStore as unknown as { getAllEntityIds: jest.Mock }).getAllEntityIds.mockRejectedValue(new Error('Failed to fetch'));
      const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud');
      expect(result.cloudDeleted).toBe(false);
      expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
    });

    /**
     * Training planner (plan T11): a switch to local brings the drills and sessions
     * along, and "delete cloud" never removes ones that did not arrive.
     * @critical
     */
    describe('training planner (any account - no training flag)', () => {
      const drill = TestFixtures.training.drill();
      const session = TestFixtures.training.session();

      beforeEach(() => {
        (mockSupabaseDataStore.getDrills as jest.Mock).mockResolvedValue([drill]);
        (mockSupabaseDataStore.getTrainingSessions as jest.Mock).mockResolvedValue([session]);
        (mockSupabaseDataStore.getTrainingEntityIds as jest.Mock).mockResolvedValue({
          drills: new Set([drill.id]), trainingSessions: new Set([session.id]), activeTimeRecords: new Set(), ownConcepts: new Set(),
        });
        (mockLocalDataStore.restoreDrills as jest.Mock).mockResolvedValue(1);
        (mockLocalDataStore.restoreTrainingSessions as jest.Mock).mockResolvedValue(1);
        (mockLocalDataStore.getDrills as jest.Mock).mockResolvedValue([drill]);
        (mockLocalDataStore.getTrainingSessions as jest.Mock).mockResolvedValue([session]);
      });

      it('saves the drills and sessions locally (cloud timestamps kept) and then deletes the cloud', async () => {
        const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud', 'test-user-id');
        expect(mockLocalDataStore.restoreDrills).toHaveBeenCalledWith([drill]);
        expect(mockLocalDataStore.restoreTrainingSessions).toHaveBeenCalledWith([session]);
        expect(result.downloaded.trainingSessions).toBe(1);
        expect(result.cloudDeleted).toBe(true);
      });

      /** r32: "Vaihto valmis!" showed 0 drills / 0 practices for a device that held them. @critical */
      it('counts the drills and practices the device holds, even when none needed writing', async () => {
        (mockLocalDataStore.restoreDrills as jest.Mock).mockResolvedValue(0);
        (mockLocalDataStore.restoreTrainingSessions as jest.Mock).mockResolvedValue(0);
        const extraLocal = TestFixtures.training.drill({ id: 'local-only' });
        (mockLocalDataStore.getDrills as jest.Mock).mockResolvedValue([drill, extraLocal]);
        const result = await migrateCloudToLocal(mockOnProgress, 'keep-cloud', 'test-user-id');
        expect(result.success).toBe(true);
        // The cloud's records now on the device - not the device-only one.
        expect(result.downloaded.drills).toBe(1);
        expect(result.downloaded.trainingSessions).toBe(1);
      });

      /** 086: the measurements come along, and the cloud is deleted only after they arrived. @critical */
      it('saves the active-time measurements locally and counts what the device holds', async () => {
        const m = measurement('a1');
        (mockSupabaseDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue([m]);
        (mockSupabaseDataStore.getTrainingEntityIds as jest.Mock).mockResolvedValue({
          drills: new Set([drill.id]), trainingSessions: new Set([session.id]), activeTimeRecords: new Set(['a1']), ownConcepts: new Set(),
        });
        (mockLocalDataStore.restoreActiveTimeRecords as jest.Mock).mockResolvedValue(1);
        (mockLocalDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue([m]);
        const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud', 'test-user-id');
        expect(mockLocalDataStore.restoreActiveTimeRecords).toHaveBeenCalledWith([m]);
        expect(result.downloaded.activeTimeRecords).toBe(1);
        expect(result.cloudDeleted).toBe(true);
      });

      it('does not delete the cloud when a measurement did not arrive on the device', async () => {
        (mockSupabaseDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue([measurement('a1')]);
        (mockSupabaseDataStore.getTrainingEntityIds as jest.Mock).mockResolvedValue({
          drills: new Set([drill.id]), trainingSessions: new Set([session.id]), activeTimeRecords: new Set(['a1']), ownConcepts: new Set(),
        });
        (mockLocalDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue([]);
        const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud', 'test-user-id');
        expect(result.cloudDeleted).not.toBe(true);
      });

      it('names drills and practices in the progress (r32)', async () => {
        const seen: ReverseMigrationProgress[] = [];
        await migrateCloudToLocal((p) => seen.push(p), 'keep-cloud', 'test-user-id');
        const entities = seen.map((p) => p.currentEntity);
        expect(entities).toEqual(expect.arrayContaining(['drills', 'training sessions']));
        const percents = seen.map((p) => p.progress);
        expect(Math.max(...percents)).toBeLessThanOrEqual(100);
      });

      it('keeps the cloud when a cloud session is not on the device', async () => {
        (mockLocalDataStore.getTrainingSessions as jest.Mock).mockResolvedValue([]);
        const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud', 'test-user-id');
        expect(result.cloudDeleted).toBe(false);
        expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
      });

      it('keeps the cloud when the sessions could not be saved locally', async () => {
        (mockLocalDataStore.restoreTrainingSessions as jest.Mock).mockRejectedValue(new Error('IDB write failed'));
        const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud', 'test-user-id');
        expect(result.cloudDeleted).toBe(false);
        expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
      });

      it('stops with nothing changed when the training data cannot be read', async () => {
        (mockSupabaseDataStore.getTrainingSessions as jest.Mock).mockRejectedValue(new Error('Failed to fetch'));
        const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud', 'test-user-id');
        expect(result.success).toBe(false);
        expect(mockDisableCloudMode).not.toHaveBeenCalled();
        expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
      });
    });

    /**
     * Release review T1: the training data paths never depend on the account flag, so
     * a "delete cloud" can never clear practices this device did not download.
     * @critical
     */
    it('an account without the training flag: cloud sessions are downloaded and checked before the cloud is deleted', async () => {
      const session = TestFixtures.training.session();
      (mockSupabaseDataStore.getTrainingSessions as jest.Mock).mockResolvedValue([session]);
      (mockSupabaseDataStore.getTrainingEntityIds as jest.Mock).mockResolvedValue({
        drills: new Set(), trainingSessions: new Set([session.id]), activeTimeRecords: new Set(), ownConcepts: new Set(),
      });
      (mockLocalDataStore.getTrainingSessions as jest.Mock).mockResolvedValue([]);
      const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud', 'test-user-id');
      expect(mockLocalDataStore.restoreTrainingSessions).toHaveBeenCalledWith([session]);
      expect(mockSupabaseDataStore.getTrainingEntityIds).toHaveBeenCalled();
      // The session did not reach the device (mock): the cloud is kept.
      expect(result.cloudDeleted).toBe(false);
      expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
    });

    it('reads the training tables for every account (keep-cloud too), with no training data at all', async () => {
      const result = await migrateCloudToLocal(mockOnProgress, 'keep-cloud', 'test-user-id');
      expect(result.success).toBe(true);
      expect(mockSupabaseDataStore.getDrills).toHaveBeenCalled();
      expect(mockSupabaseDataStore.getTrainingSessions).toHaveBeenCalled();
    });

    /**
     * @critical Delete cloud mode
     */
    it('should delete cloud data after migration in delete-cloud mode', async () => {
      const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud');

      expect(result.success).toBe(true);
      expect(result.cloudDeleted).toBe(true);

      // Should delete cloud data
      expect(mockSupabaseDataStore.clearAllUserData).toHaveBeenCalled();

      // Should clear cloud account info
      expect(mockClearCloudAccountInfo).toHaveBeenCalled();
    });

    /**
     * @edge-case Offline check
     */
    it('should fail when offline', async () => {
      Object.defineProperty(navigator, 'onLine', {
        value: false,
        writable: true,
        configurable: true,
      });

      const result = await migrateCloudToLocal(mockOnProgress);

      expect(result.success).toBe(false);
      expect(result.errors).toContain('Cannot download while offline. Please check your connection.');
    });

    /**
     * @edge-case Mode switch failure
     */
    it('should report error when mode switch fails', async () => {
      mockDisableCloudMode.mockReturnValue({ success: false, reason: 'storage_write_failed', message: 'Storage write failed' });

      const result = await migrateCloudToLocal(mockOnProgress);

      expect(result.success).toBe(false);
      expect(result.errors).toContainEqual(
        expect.stringContaining('Failed to switch to local mode')
      );
    });

    /**
     * @edge-case Verification failure
     */
    it('should report error when verification fails', async () => {
      // Local returns fewer items than downloaded
      mockLocalDataStore.getPlayers.mockResolvedValue([]);

      const result = await migrateCloudToLocal(mockOnProgress);

      expect(result.success).toBe(false);
      expect(result.errors).toContainEqual(
        expect.stringContaining('Verification failed')
      );
    });

    /**
     * @edge-case Partial save failure - critical entities
     */
    it('should fail when critical entity save fails', async () => {
      mockLocalDataStore.upsertPlayer.mockRejectedValue(new Error('Save failed'));

      const result = await migrateCloudToLocal(mockOnProgress);

      expect(result.success).toBe(false);
      expect(result.errors.some(e => e.includes('player') && e.includes('Save failed'))).toBe(true);
    });

    /**
     * @edge-case Partial save failure - non-critical entities
     */
    it('should report warning for non-critical entity save failures', async () => {
      mockLocalDataStore.upsertPlayerAdjustment.mockRejectedValue(new Error('Adjustment save failed'));
      // Add an adjustment to trigger the error (use getAllPlayerAdjustments since batch method is now used)
      const adjustmentMap = new Map();
      adjustmentMap.set('player-1', [{
        id: 'adj-1',
        playerId: 'player-1',
        gamesPlayedDelta: 1,
        goalsDelta: 2,
        assistsDelta: 0,
        appliedAt: '2025-01-01T00:00:00.000Z',
      }]);
      mockSupabaseDataStore.getAllPlayerAdjustments.mockResolvedValue(adjustmentMap);

      const result = await migrateCloudToLocal(mockOnProgress);

      // Should still succeed because adjustment is non-critical
      expect(result.warnings.some(w => w.includes('adjustment'))).toBe(true);
    });

    /**
     * @edge-case Delete cloud data failure after successful download
     * When deletion fails in delete-cloud mode, the migration still succeeds because
     * mode switch happened first. User is safely in local mode; cloud data can be
     * deleted later from Settings. This is intentional - don't force user to redo
     * the entire migration just because the cleanup step failed.
     */
    it('should succeed migration but warn if cloud deletion fails after mode switch', async () => {
      mockSupabaseDataStore.clearAllUserData.mockRejectedValue(new Error('Delete failed'));

      const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud');

      // Migration succeeds because mode switch happened before deletion attempt
      expect(result.success).toBe(true);
      expect(result.cloudDeleted).toBe(false);
      expect(result.warnings.some(w => w.includes('Failed to delete cloud data'))).toBe(true);
      expect(result.warnings.some(w => w.includes('delete it later from Settings'))).toBe(true);
      // Mode switch should have been called (happens before deletion)
      expect(mockDisableCloudMode).toHaveBeenCalled();
    });

    /**
     * @edge-case Cloud NOT deleted when critical save failures occur
     */
    it('should not delete cloud data when critical save failures occur', async () => {
      mockLocalDataStore.upsertPlayer.mockRejectedValue(new Error('Save failed'));

      const result = await migrateCloudToLocal(mockOnProgress, 'delete-cloud');

      // Cloud should NOT be deleted
      expect(mockSupabaseDataStore.clearAllUserData).not.toHaveBeenCalled();
      expect(result.cloudDeleted).toBe(false);
      expect(result.warnings).toContainEqual(
        expect.stringContaining('Cloud data was NOT deleted because some entities failed')
      );
    });

    /**
     * Progress callback tests
     */
    it('should call progress callback through all stages', async () => {
      await migrateCloudToLocal(mockOnProgress);

      const stages = progressUpdates.map(p => p.stage);

      expect(stages).toContain('preparing');
      expect(stages).toContain('downloading');
      expect(stages).toContain('saving');
      expect(stages).toContain('verifying');
      expect(stages).toContain('complete');
    });

    it('should handle progress callback errors gracefully', async () => {
      const throwingCallback = () => {
        throw new Error('Callback error');
      };

      // Should not throw even if callback throws
      const result = await migrateCloudToLocal(throwingCallback);

      expect(result.success).toBe(true);
    });

    /**
     * @critical User-scoped storage: LocalDataStore receives userId
     */
    it('should create LocalDataStore with userId when provided', async () => {
      const result = await migrateCloudToLocal(mockOnProgress, 'keep-cloud', 'test-user-123');

      expect(result.success).toBe(true);
      expect(MockedLocalDataStore).toHaveBeenCalledWith('test-user-123');
    });

    it('should create LocalDataStore without userId when not provided', async () => {
      const result = await migrateCloudToLocal(mockOnProgress, 'keep-cloud');

      expect(result.success).toBe(true);
      expect(MockedLocalDataStore).toHaveBeenCalledWith(undefined);
    });

    /**
     * @edge-case Empty cloud data
     */
    it('should handle empty cloud data gracefully', async () => {
      mockSupabaseDataStore.getPlayers.mockResolvedValue([]);
      mockSupabaseDataStore.getTeams.mockResolvedValue([]);
      mockSupabaseDataStore.getSeasons.mockResolvedValue([]);
      mockSupabaseDataStore.getTournaments.mockResolvedValue([]);
      mockSupabaseDataStore.getAllPersonnel.mockResolvedValue([]);
      mockSupabaseDataStore.getGames.mockResolvedValue({});
      mockLocalDataStore.getPlayers.mockResolvedValue([]);
      mockLocalDataStore.getTeams.mockResolvedValue([]);
      mockLocalDataStore.getSeasons.mockResolvedValue([]);
      mockLocalDataStore.getTournaments.mockResolvedValue([]);
      mockLocalDataStore.getAllPersonnel.mockResolvedValue([]);
      mockLocalDataStore.getGames.mockResolvedValue({});

      const result = await migrateCloudToLocal(mockOnProgress);

      expect(result.success).toBe(true);
      expect(result.downloaded.players).toBe(0);
      expect(result.downloaded.games).toBe(0);
    });

    /**
     * Warmup plan and settings migration
     */
    it('should migrate warmup plan and settings when present', async () => {
      const mockWarmupPlan = {
        id: 'user_warmup_plan',
        version: 1,
        lastModified: '2025-01-01T00:00:00.000Z',
        isDefault: false,
        sections: [],
      };
      const mockSettings = { currentGameId: null, language: 'en' };
      mockSupabaseDataStore.getWarmupPlan.mockResolvedValue(mockWarmupPlan);
      mockSupabaseDataStore.getSettings.mockResolvedValue(mockSettings);

      const result = await migrateCloudToLocal(mockOnProgress);

      expect(result.success).toBe(true);
      expect(result.downloaded.warmupPlan).toBe(true);
      expect(result.downloaded.settings).toBe(true);
      expect(mockLocalDataStore.saveWarmupPlan).toHaveBeenCalledWith(mockWarmupPlan);
      expect(mockLocalDataStore.saveSettings).toHaveBeenCalledWith(mockSettings);
    });
  });

  // =============================================================================
  // isReverseMigrationRunning tests
  // =============================================================================

  describe('isReverseMigrationRunning', () => {
    it('should return false when no migration is running', () => {
      expect(isReverseMigrationRunning()).toBe(false);
    });

    it('should deduplicate concurrent migrations (Promise deduplication pattern)', async () => {
      // The actual behavior is Promise deduplication - concurrent calls wait
      // for the first one and receive the SAME result, not an error.
      // This is intentional per the code comment in migrateCloudToLocal.

      // Track how many times performReverseMigration actually runs
      let migrationExecutions = 0;
      const originalGetPlayers = mockSupabaseDataStore.getPlayers;
      mockSupabaseDataStore.getPlayers = jest.fn().mockImplementation(() => {
        migrationExecutions++;
        return originalGetPlayers();
      });

      // Start both migrations concurrently
      const [result1, result2] = await Promise.all([
        migrateCloudToLocal(() => {}),
        migrateCloudToLocal(() => {}),
      ]);

      // Both should succeed (Promise deduplication returns same result)
      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);

      // But only ONE migration actually executed (deduplication)
      // Note: getPlayers is called once per migration execution
      expect(migrationExecutions).toBe(1);

      // After completion, should allow new migration
      expect(isReverseMigrationRunning()).toBe(false);
    });
  });

  /**
   * Review 3.3: deletions made on another device reach this one - and only when the
   * picture is certain. Anything uncertain keeps the local item.
   * @critical
   */
  describe('hydration removes what was deleted on another device', () => {
    const OLD = '2025-01-01T00:00:00.000Z';
    const gameA = { ...mockGame, updatedAt: OLD };
    const ids = (over: Partial<Record<string, string[]>> = {}) => {
      const base: Record<string, string[]> = {
        players: ['player-1'], teams: ['team-1'], seasons: ['season-1'], tournaments: ['tournament-1'],
        personnel: ['personnel-1'], games: ['game-1'], playerAdjustments: [],
      };
      const merged = { ...base, ...over } as Record<string, string[]>;
      return Object.fromEntries(Object.entries(merged).map(([k, v]) => [k, new Set(v)]));
    };
    let getAllEntityIds: jest.Mock;

    const seenBefore = (over: Partial<Record<string, string[]>> = {}) => {
      // What this device saw in the cloud last time: everything it has, incl. game-2.
      mockUserStore.matchops_cloud_ids_seen = JSON.stringify({
        players: ['player-1', 'player-2'], teams: ['team-1'], seasons: ['season-1'], tournaments: ['tournament-1'],
        personnel: ['personnel-1'], games: ['game-1', 'game-2'], playerAdjustments: ['adj-1'], ...over,
      });
    };

    beforeEach(() => {
      mockQueuedOps.length = 0;
      mockQueueReads.length = 0;
      mockQueueUnreadable = false;
      for (const k of Object.keys(mockUserStore)) delete mockUserStore[k];
      seenBefore();
      // This device has game-1 (also in the cloud) and game-2 (deleted elsewhere).
      mockLocalDataStore.getGames.mockResolvedValue({ 'game-1': gameA, 'game-2': { ...gameA } });
      Object.assign(mockLocalDataStore, {
        getSettings: jest.fn().mockResolvedValue({ language: 'fi', currentGameId: null }),
        getAllPlayerAdjustments: jest.fn().mockResolvedValue(new Map()),
        deleteGame: jest.fn().mockResolvedValue(true),
        deletePlayer: jest.fn().mockResolvedValue(true),
        deleteTeam: jest.fn().mockResolvedValue(true),
        deleteSeason: jest.fn().mockResolvedValue(true),
        deleteTournament: jest.fn().mockResolvedValue(true),
        removePersonnelMember: jest.fn().mockResolvedValue(true),
        deletePlayerAdjustment: jest.fn().mockResolvedValue(true),
      });
      getAllEntityIds = jest.fn().mockResolvedValue(ids());
      Object.assign(mockSupabaseDataStore, { getAllEntityIds });
    });

    it('removes a game the cloud no longer has, and reports it', async () => {
      const result = await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(result.success).toBe(true);
      expect(mockLocalDataStore.deleteGame).toHaveBeenCalledWith('game-2');
      expect(mockLocalDataStore.deleteGame).toHaveBeenCalledTimes(1);
      expect(result.removed).toBe(1);
    });

    it('keeps a game with a change still waiting to be sent (e.g. created offline)', async () => {
      mockQueuedOps.push({ entityType: 'game', entityId: 'game-2' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
    });

    it('keeps a game changed on this device since the pull started', async () => {
      mockLocalDataStore.getGames.mockResolvedValue({
        'game-1': gameA, 'game-2': { ...gameA, updatedAt: new Date().toISOString() },
      });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
    });

    it('removes nothing when the cloud list cannot be read completely', async () => {
      getAllEntityIds.mockRejectedValue(new Error('Incomplete id list for games: 999 of 1200'));
      const result = await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(result.success).toBe(true); // the pull itself worked
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
    });

    it('removes nothing of a type the cloud has none of while this device has some', async () => {
      getAllEntityIds.mockResolvedValue(ids({ games: [] }));
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
    });

    it('removes nothing when the sync queue cannot be read', async () => {
      mockQueueUnreadable = true;
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
    });

    it('removes nothing after a pull with errors', async () => {
      mockLocalDataStore.upsertPlayer.mockRejectedValue(new Error('IDB write failed'));
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(getAllEntityIds).not.toHaveBeenCalled();
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
    });

    it('a game deleted offline is not written back before the delete is sent', async () => {
      // Deleted here while offline: gone locally, still in the cloud, delete queued.
      mockLocalDataStore.getGames.mockResolvedValue({});
      mockQueuedOps.push({ entityType: 'game', entityId: 'game-1' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.saveGame).not.toHaveBeenCalled();
    });

    it('does nothing when the signed-in account is not this one (account switch)', async () => {
      mockSupabaseClient.auth.getSession.mockResolvedValue({
        data: { session: { user: { id: 'someone-else' } } }, error: null,
      });
      try {
        const result = await hydrateLocalFromCloudWithRetry('test-user-id');
        expect(result.success).toBe(false);
        expect(mockLocalDataStore.saveGame).not.toHaveBeenCalled();
        expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
      } finally {
        mockSupabaseClient.auth.getSession.mockResolvedValue({
          data: { session: { user: { id: 'test-user-id' } } }, error: null,
        });
      }
    });

    it('never removes an item it has not seen in the cloud (created offline, queue cleared by sign-out)', async () => {
      seenBefore({ games: ['game-1'] }); // game-2 never reached the cloud
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
    });

    it('a damaged record is replaced, not a permanent stop', async () => {
      mockUserStore.matchops_cloud_ids_seen = '{not json';
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
      expect(JSON.parse(mockUserStore.matchops_cloud_ids_seen).games).toEqual(['game-1']);
    });

    it('settings edited while the pull runs are not overwritten by the cloud copy', async () => {
      (mockSupabaseDataStore.getSettings as jest.Mock).mockResolvedValue({ language: 'en', updatedAt: '2030-01-01T00:00:00Z' });
      // Read 1 (before the pull): nothing queued. Later reads: an edit made during the pull.
      mockQueueReads.push([]);
      mockQueuedOps.push({ entityType: 'settings', entityId: 'app' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.getSettings).toHaveBeenCalledTimes(0); // skipped before reading
      expect(mockLocalDataStore.saveSettings).not.toHaveBeenCalled();
    });

    it('a roster or adjustment edited while the pull runs is not overwritten', async () => {
      mockSupabaseDataStore.getAllPlayerAdjustments.mockResolvedValue(new Map([['player-1', [
        { id: 'adj-1', playerId: 'player-1', appliedAt: OLD, gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0 },
      ]]]));
      mockQueueReads.push([]);
      mockQueuedOps.push({ entityType: 'teamRoster', entityId: 'team-1' }, { entityType: 'playerAdjustment', entityId: 'adj-1' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.setTeamRoster).not.toHaveBeenCalled();
      expect(mockLocalDataStore.upsertPlayerAdjustment).not.toHaveBeenCalled();
    });

    it('settings: the cloud copy only when newer, and this device keeps its own open game', async () => {
      const local = { language: 'fi', currentGameId: 'game-on-this-device', updatedAt: '2026-06-01T00:00:00Z' };
      mockLocalDataStore.getSettings.mockResolvedValue(local as never);
      // Older cloud copy: not applied.
      (mockSupabaseDataStore.getSettings as jest.Mock).mockResolvedValue({ language: 'en', currentGameId: 'other-device-game', updatedAt: '2026-05-01T00:00:00Z' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.saveSettings).not.toHaveBeenCalled();
      // Newer cloud copy: applied, but the open game stays this device's.
      (mockSupabaseDataStore.getSettings as jest.Mock).mockResolvedValue({ language: 'en', currentGameId: 'other-device-game', updatedAt: '2026-07-01T00:00:00Z' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ language: 'en', currentGameId: 'game-on-this-device' }));
    });

    /**
     * Final review S4 (verifier): the pull keeps the practice results of both devices, whichever
     * settings copy is newer.
     * @critical
     */
    it('settings: practice runs from both devices survive the pull, either way round', async () => {
      const T = 1_765_000_000_000;
      const here = { startedAt: T, endedAt: T + 3_600_000, done: [0] };
      const there = { startedAt: T + 86_400_000, endedAt: T + 90_000_000, done: [0, 1] };
      mockLocalDataStore.getSettings.mockResolvedValue({ language: 'fi', currentGameId: null, updatedAt: '2026-06-01T00:00:00Z', training: { runs: { s_here: here } } } as never);
      // Newer cloud copy: adopted, with this device's run kept.
      (mockSupabaseDataStore.getSettings as jest.Mock).mockResolvedValue({ language: 'en', currentGameId: null, updatedAt: '2026-07-01T00:00:00Z', training: { runs: { s_there: there } } });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'en', training: { runs: { s_there: there, s_here: here } } }));
      // Older cloud copy: this device's settings stay, the other device's run comes in.
      (mockSupabaseDataStore.getSettings as jest.Mock).mockResolvedValue({ language: 'en', currentGameId: null, updatedAt: '2026-05-01T00:00:00Z', training: { runs: { s_there: there } } });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'fi', training: { runs: { s_here: here, s_there: there } } }));
    });

    it('a cloud settings copy without a date does not replace a dated device copy', async () => {
      mockLocalDataStore.getSettings.mockResolvedValue({ language: 'fi', currentGameId: null, updatedAt: '2026-06-01T00:00:00Z' } as never);
      (mockSupabaseDataStore.getSettings as jest.Mock).mockResolvedValue({ language: 'en', currentGameId: 'game-1' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.saveSettings).not.toHaveBeenCalled();
    });

    it('a device whose older settings have no date keeps its open game', async () => {
      mockLocalDataStore.getSettings.mockResolvedValue({ language: 'fi', currentGameId: 'game-on-this-device' } as never);
      (mockSupabaseDataStore.getSettings as jest.Mock).mockResolvedValue({ language: 'en', currentGameId: 'other-device-game', updatedAt: '2026-07-01T00:00:00Z' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ language: 'en', currentGameId: 'game-on-this-device' }));
    });

    it('a device without settings of its own starts from the cloud copy, open game included', async () => {
      mockLocalDataStore.getSettings.mockResolvedValue({ language: 'fi', currentGameId: null } as never);
      (mockSupabaseDataStore.getSettings as jest.Mock).mockResolvedValue({ language: 'en', currentGameId: 'game-1', updatedAt: '2026-07-01T00:00:00Z' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ currentGameId: 'game-1' }));
    });

    it('the first run only records what the cloud has', async () => {
      delete mockUserStore.matchops_cloud_ids_seen;
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
      expect(JSON.parse(mockUserStore.matchops_cloud_ids_seen).games).toEqual(['game-1']);
    });

    it('keeps an item whose queued change was pushed between the listing and the queue read', async () => {
      // Read 1 (before the pull): game-2 queued. Read 2 (after the listing): already pushed.
      mockQueueReads.push([{ entityType: 'game', entityId: 'game-2' }], []);
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
    });

    it('an item kept by a guard is decided again next launch', async () => {
      mockQueuedOps.push({ entityType: 'game', entityId: 'game-2' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(JSON.parse(mockUserStore.matchops_cloud_ids_seen).games).toEqual(['game-1', 'game-2']);
      mockQueuedOps.length = 0;
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deleteGame).toHaveBeenCalledWith('game-2');
    });

    it('a team roster with a waiting change is not overwritten by the cloud copy', async () => {
      mockQueuedOps.push({ entityType: 'teamRoster', entityId: 'team-1' });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.setTeamRoster).not.toHaveBeenCalled();
    });

    it('a removed personnel member is removed through the cascading delete', async () => {
      mockLocalDataStore.getAllPersonnel.mockResolvedValue([mockPersonnel, { ...mockPersonnel, id: 'personnel-2', updatedAt: OLD }]);
      seenBefore({ personnel: ['personnel-1', 'personnel-2'] });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect((mockLocalDataStore as unknown as { removePersonnelMember: jest.Mock }).removePersonnelMember).toHaveBeenCalledWith('personnel-2');
    });

    it('removes other types too: a player and an adjustment deleted elsewhere', async () => {
      mockLocalDataStore.getPlayers.mockResolvedValue([mockPlayer, { ...mockPlayer, id: 'player-2', updatedAt: OLD }]);
      (mockLocalDataStore as unknown as { getAllPlayerAdjustments: jest.Mock }).getAllPlayerAdjustments
        .mockResolvedValue(new Map([['player-1', [{ id: 'adj-1', playerId: 'player-1', appliedAt: OLD, gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0 }]]]));
      getAllEntityIds.mockResolvedValue(ids({ playerAdjustments: ['adj-other'] }));
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(mockLocalDataStore.deletePlayer).toHaveBeenCalledWith('player-2');
      expect(mockLocalDataStore.deletePlayerAdjustment).toHaveBeenCalledWith('player-1', 'adj-1');
    });

    /**
     * Plan A7 / T10: a drill or session deleted on another device is removed here
     * too (the same seen-in-cloud rule as every other type).
     * @critical
     */
    describe('training planner', () => {
      const oldSession = (id: string) => TestFixtures.training.session({ id, updatedAt: OLD });
      const oldDrill = (id: string) => TestFixtures.training.drill({ id, updatedAt: OLD });

      beforeEach(() => {
        seenBefore({ drills: ['d1', 'd2'], trainingSessions: ['ts_1', 'ts_2'] });
        (mockLocalDataStore.getDrills as jest.Mock).mockResolvedValue([oldDrill('d1'), oldDrill('d2')]);
        (mockLocalDataStore.getTrainingSessions as jest.Mock).mockResolvedValue([oldSession('ts_1'), oldSession('ts_2')]);
        (mockSupabaseDataStore.getTrainingEntityIds as jest.Mock).mockResolvedValue({
          drills: new Set(['d1']), trainingSessions: new Set(['ts_1']), activeTimeRecords: new Set(), ownConcepts: new Set(),
        });
      });

      it('removes a drill and a session deleted on another device (no training flag needed)', async () => {
        const result = await hydrateLocalFromCloudWithRetry('test-user-id');
        expect(mockLocalDataStore.deleteDrill).toHaveBeenCalledWith('d2');
        expect(mockLocalDataStore.deleteTrainingSession).toHaveBeenCalledWith('ts_2');
        expect(mockLocalDataStore.deleteTrainingSession).toHaveBeenCalledTimes(1);
        expect(result.removed).toBe(3); // game-2 + d2 + ts_2
        expect(JSON.parse(mockUserStore.matchops_cloud_ids_seen).trainingSessions).toEqual(['ts_1']);
      });

      /** 086: a measurement deleted on another device goes here too. @critical */
      it('removes an active-time measurement deleted on another device', async () => {
        seenBefore({ drills: ['d1', 'd2'], trainingSessions: ['ts_1', 'ts_2'], activeTimeRecords: ['a1', 'a2'] });
        (mockLocalDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue([
          measurement('a1', { updatedAt: OLD }), measurement('a2', { updatedAt: OLD }),
        ]);
        (mockSupabaseDataStore.getTrainingEntityIds as jest.Mock).mockResolvedValue({
          drills: new Set(['d1']), trainingSessions: new Set(['ts_1']), activeTimeRecords: new Set(['a1']),
        });
        await hydrateLocalFromCloudWithRetry('test-user-id');
        expect(mockLocalDataStore.deleteActiveTimeRecord).toHaveBeenCalledWith('a2');
        expect(mockLocalDataStore.deleteActiveTimeRecord).toHaveBeenCalledTimes(1);
        expect(JSON.parse(mockUserStore.matchops_cloud_ids_seen).activeTimeRecords).toEqual(['a1']);
      });

      /** 089: an own concept deleted on another device goes here too; a queued edit keeps it. @critical */
      it('removes an own concept deleted on another device, unless it has a queued change', async () => {
        seenBefore({ drills: ['d1', 'd2'], trainingSessions: ['ts_1', 'ts_2'], ownConcepts: ['own_1', 'own_2', 'own_3'] });
        (mockLocalDataStore.getOwnConcepts as jest.Mock).mockResolvedValue([
          { ...ownConceptFixture('own_1'), updatedAt: OLD }, { ...ownConceptFixture('own_2'), updatedAt: OLD },
          { ...ownConceptFixture('own_3'), updatedAt: OLD },
        ]);
        (mockSupabaseDataStore.getTrainingEntityIds as jest.Mock).mockResolvedValue({
          drills: new Set(['d1']), trainingSessions: new Set(['ts_1']), activeTimeRecords: new Set(), ownConcepts: new Set(['own_1']),
        });
        mockQueuedOps.push({ entityType: 'ownConcept', entityId: 'own_3' });
        await hydrateLocalFromCloudWithRetry('test-user-id');
        expect(mockLocalDataStore.deleteOwnConcept).toHaveBeenCalledWith('own_2');
        expect(mockLocalDataStore.deleteOwnConcept).toHaveBeenCalledTimes(1);
      });

      it('keeps a session with a change still waiting to be sent', async () => {
        mockQueuedOps.push({ entityType: 'trainingSession', entityId: 'ts_2' });
        await hydrateLocalFromCloudWithRetry('test-user-id');
        expect(mockLocalDataStore.deleteTrainingSession).not.toHaveBeenCalled();
      });


      /**
       * r33 T15 (Sentry MATCHOPS-D): the cloud has no drills at all. An empty listing proves
       * nothing, so each local drill is checked with sync_write_check: only one the server has a
       * deletion record for goes; the rest stay. Reported once per account, type and device.
       * @critical
       */
      describe('the cloud has none of a type', () => {
        beforeEach(() => {
          (mockSupabaseDataStore.getTrainingEntityIds as jest.Mock).mockResolvedValue({
            drills: new Set(), trainingSessions: new Set(['ts_1', 'ts_2']), activeTimeRecords: new Set(), ownConcepts: new Set(),
          });
        });

        it('removes only the drills the server confirms deleted; keeps the rest for next time', async () => {
          (mockSupabaseDataStore.checkSyncWrite as jest.Mock).mockImplementation(async (_t: string, id: string) => ({
            verdict: id === 'd1' ? 'deleted' : 'apply',
            editedAt: '2026-12-18T10:00:00.000Z',
          }));
          await hydrateLocalFromCloudWithRetry('test-user-id');
          expect(mockSupabaseDataStore.checkSyncWrite).toHaveBeenCalledWith('drills', 'd1', expect.any(Number));
          expect(mockSupabaseDataStore.checkSyncWrite).toHaveBeenCalledWith('drills', 'd2', expect.any(Number));
          // The edit age is the drill's own (an old drill: a large age, not 0).
          expect((mockSupabaseDataStore.checkSyncWrite as jest.Mock).mock.calls[0][2]).toBeGreaterThan(60_000);
          expect(mockLocalDataStore.deleteDrill).toHaveBeenCalledTimes(1);
          expect(mockLocalDataStore.deleteDrill).toHaveBeenCalledWith('d1');
          expect(JSON.parse(mockUserStore.matchops_cloud_ids_seen).drills).toEqual(['d2']);
        });

        it('a failed or missing check keeps every drill (an empty answer never wipes local data)', async () => {
          (mockSupabaseDataStore.checkSyncWrite as jest.Mock)
            .mockRejectedValueOnce(new Error('Failed to fetch'))
            .mockResolvedValueOnce(null);
          await hydrateLocalFromCloudWithRetry('test-user-id');
          expect(mockLocalDataStore.deleteDrill).not.toHaveBeenCalled();
          expect(JSON.parse(mockUserStore.matchops_cloud_ids_seen).drills).toEqual(['d1', 'd2']);
        });

        it('a confirmed drill with a change waiting to be sent still stays', async () => {
          (mockSupabaseDataStore.checkSyncWrite as jest.Mock).mockResolvedValue({ verdict: 'deleted', editedAt: '2026-12-18T10:00:00.000Z' });
          mockQueuedOps.push({ entityType: 'drill', entityId: 'd2' });
          await hydrateLocalFromCloudWithRetry('test-user-id');
          expect(mockLocalDataStore.deleteDrill).toHaveBeenCalledTimes(1);
          expect(mockLocalDataStore.deleteDrill).toHaveBeenCalledWith('d1');
        });

        it('reports the kept drills once per account, type and device, not every launch', async () => {
          const capture = Sentry.captureMessage as jest.Mock;
          capture.mockClear();
          await hydrateLocalFromCloudWithRetry('test-user-id');
          seenBefore({ drills: ['d1', 'd2'], trainingSessions: ['ts_1', 'ts_2'] });
          await hydrateLocalFromCloudWithRetry('test-user-id');
          const reports = capture.mock.calls.filter(([m]) => m === 'Hydration deletion pass skipped: cloud type empty');
          expect(reports).toHaveLength(1);
          expect(reports[0][1].extra).toMatchObject({ type: 'drills', keptCount: 2, confirmedDeleted: 0 });
          expect(JSON.parse(mockUserStore.matchops_cloud_empty_reported)).toEqual(['drills']);
        });

        it('games have no server check: an empty games listing still keeps every game', async () => {
          (mockSupabaseDataStore.getAllEntityIds as jest.Mock).mockResolvedValue({
            players: new Set(['player-1', 'player-2']), teams: new Set(['team-1']), seasons: new Set(['season-1']),
            tournaments: new Set(['tournament-1']), personnel: new Set(['personnel-1']), games: new Set(), playerAdjustments: new Set(['adj-1']),
          });
          await hydrateLocalFromCloudWithRetry('test-user-id');
          expect(mockLocalDataStore.deleteGame).not.toHaveBeenCalled();
          expect(mockSupabaseDataStore.checkSyncWrite).not.toHaveBeenCalledWith('games', expect.anything(), expect.anything());
        });
      });

      /** @critical Final review S5: a table that cannot be listed skips only its own pass. */
      it('an unlisted active-time table skips only its pass: drills and practices deleted elsewhere still go', async () => {
        seenBefore({ drills: ['d1', 'd2'], trainingSessions: ['ts_1', 'ts_2'], activeTimeRecords: ['a1', 'a2'] });
        (mockLocalDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue([measurement('a1', { updatedAt: OLD })]);
        (mockSupabaseDataStore as unknown as { getTrainingEntityIdsPerTable: jest.Mock }).getTrainingEntityIdsPerTable.mockResolvedValue({
          drills: new Set(['d1']), trainingSessions: new Set(['ts_1']),
        });
        await hydrateLocalFromCloudWithRetry('test-user-id');
        expect(mockLocalDataStore.deleteDrill).toHaveBeenCalledWith('d2');
        expect(mockLocalDataStore.deleteTrainingSession).toHaveBeenCalledWith('ts_2');
        expect(mockLocalDataStore.deleteActiveTimeRecord).not.toHaveBeenCalled();
        const seen = JSON.parse(mockUserStore.matchops_cloud_ids_seen);
        expect(seen.drills).toEqual(['d1']);
        // The unlisted type keeps its earlier record for the next launch.
        expect(seen.activeTimeRecords).toEqual(['a1', 'a2']);
      });

      it('a failed training listing skips only training; the other types still run', async () => {
        (mockSupabaseDataStore.getTrainingEntityIds as jest.Mock).mockRejectedValue(new Error('Failed to fetch'));
        await hydrateLocalFromCloudWithRetry('test-user-id');
        expect(mockLocalDataStore.deleteGame).toHaveBeenCalledWith('game-2');
        expect(mockLocalDataStore.deleteTrainingSession).not.toHaveBeenCalled();
        expect(JSON.parse(mockUserStore.matchops_cloud_ids_seen).drills).toEqual(['d1', 'd2']);
      });
    });
  });

  /** Review 3.5: Home refreshes after a pull that changed any entity type. */
  describe('hydrationChangedAnything', () => {
    const zero = {
      players: 0, teams: 0, teamRosters: 0, seasons: 0, tournaments: 0, games: 0,
      personnel: 0, playerAdjustments: 0, warmupPlan: false, settings: false,
    };
    const result = (counts: Partial<typeof zero>, removed = 0) =>
      ({ success: true, counts: { ...zero, ...counts }, skipped: zero, removed, errors: [] });
    it('is false when nothing changed', () => {
      expect(hydrationChangedAnything(result({}))).toBe(false);
    });
    it('counts types beyond games, players and teams', () => {
      expect(hydrationChangedAnything(result({ seasons: 1 }))).toBe(true);
      expect(hydrationChangedAnything(result({ personnel: 2 }))).toBe(true);
      expect(hydrationChangedAnything(result({ playerAdjustments: 1 }))).toBe(true);
      expect(hydrationChangedAnything(result({ settings: true }))).toBe(true);
    });
    it('counts removals', () => {
      expect(hydrationChangedAnything(result({}, 1))).toBe(true);
    });
  });

  /** Review 3.7: a game the pull writes locally is now based on the cloud's version. */
  describe('records the cloud version a pulled game is based on', () => {
    it('records it exactly for a game written; seeds it for an unchanged skipped one', async () => {
      (mockSupabaseDataStore.getCachedGameVersion as jest.Mock).mockImplementation((id: string) => (id === 'game-1' ? 6 : 2));
      mockSupabaseDataStore.getGames.mockResolvedValue({
        'game-1': { ...mockGame, updatedAt: '2026-07-01T00:00:00Z' },
        'game-2': { ...mockGame, updatedAt: '2026-01-01T00:00:00Z' },
      });
      mockLocalDataStore.getGames.mockResolvedValue({
        'game-1': { ...mockGame, updatedAt: '2026-06-01T00:00:00Z' }, // older locally: written
        'game-2': { ...mockGame, updatedAt: '2026-06-01T00:00:00Z' }, // newer locally: skipped
      });
      await hydrateLocalFromCloudWithRetry('test-user-id');
      expect(setGameBaseVersion).toHaveBeenCalledWith('test-user-id', 'game-1', 6, { exact: true });
      // Skipped (local looks newer) with nothing queued and no record yet: seeded, never-lower.
      expect(setGameBaseVersion).toHaveBeenCalledWith('test-user-id', 'game-2', 2);
    });

    it('does not seed a skipped game that already has a record, or one with a queued change', async () => {
      (mockSupabaseDataStore.getCachedGameVersion as jest.Mock).mockReturnValue(2);
      mockSupabaseDataStore.getGames.mockResolvedValue({
        'game-2': { ...mockGame, updatedAt: '2026-01-01T00:00:00Z' },
        'game-3': { ...mockGame, updatedAt: '2026-01-01T00:00:00Z' },
      });
      mockLocalDataStore.getGames.mockResolvedValue({
        'game-2': { ...mockGame, updatedAt: '2026-06-01T00:00:00Z' },
        'game-3': { ...mockGame, updatedAt: '2026-06-01T00:00:00Z' },
      });
      (getGameBaseVersion as jest.Mock).mockImplementation(async (_u: string, id: string) => (id === 'game-2' ? 9 : undefined));
      mockQueuedOps.push({ entityType: 'game', entityId: 'game-3' });
      try {
        await hydrateLocalFromCloudWithRetry('test-user-id');
      } finally {
        (getGameBaseVersion as jest.Mock).mockResolvedValue(undefined);
        mockQueuedOps.length = 0;
      }
      expect(setGameBaseVersion).not.toHaveBeenCalled();
    });
  });

  /**
   * Hydration retries.
   *
   * @critical - this is the new-device path. Local is empty and everything the
   * coach owns has to come down from the cloud, so a single transient failure
   * here shows them an app with none of their games in it.
   *
   * Real timers on purpose: the delays are short, and faking them buys a second
   * of runtime at the cost of a subtler test.
   */
  /**
   * The launch pull reads the cloud tables in parallel (loading-speed stage 1). The
   * result and the failure behaviour must be exactly what the one-by-one reads gave.
   * @critical
   */
  describe('hydration reads the cloud tables in parallel', () => {
    const MAIN_READS = [
      'getPlayers', 'getTeams', 'getSeasons', 'getTournaments',
      'getAllPersonnel', 'getGames', 'getWarmupPlan', 'getSettings',
    ] as const;

    /** A promise the test settles by hand. */
    const deferred = <T,>() => {
      let resolve!: (value: T) => void;
      let reject!: (reason: unknown) => void;
      const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };

    it('starts every table read before any of them has answered', async () => {
      const gates = MAIN_READS.map(() => deferred<void>());
      MAIN_READS.forEach((name, i) => {
        const original = (mockSupabaseDataStore[name] as jest.Mock).getMockImplementation();
        (mockSupabaseDataStore[name] as jest.Mock).mockImplementation(async (...args: unknown[]) => {
          await gates[i].promise;
          return original ? original(...args) : undefined;
        });
      });

      const run = hydrateLocalFromCloud('test-user-id');
      // Every read has been called while none has resolved yet.
      for (const name of MAIN_READS) {
        await waitForCall(mockSupabaseDataStore[name] as jest.Mock);
      }
      gates.forEach((gate) => gate.resolve());
      const result = await run;

      expect(result.success).toBe(true);
      expect(mockSupabaseDataStore.getTeams).toHaveBeenCalledWith(true);
      expect(mockSupabaseDataStore.getSeasons).toHaveBeenCalledWith(true);
      expect(mockSupabaseDataStore.getTournaments).toHaveBeenCalledWith(true);
    });

    it('imports the same data as before', async () => {
      // An empty device, so every cloud item is written.
      for (const name of ['getPlayers', 'getTeams', 'getSeasons', 'getTournaments', 'getAllPersonnel'] as const) {
        (mockLocalDataStore[name] as jest.Mock).mockResolvedValue([]);
      }
      (mockLocalDataStore.getGames as jest.Mock).mockResolvedValue({});

      const result = await hydrateLocalFromCloud('test-user-id');

      expect(result.success).toBe(true);
      expect(mockLocalDataStore.upsertPlayer).toHaveBeenCalledWith(mockPlayer);
      expect(mockLocalDataStore.upsertTeam).toHaveBeenCalledWith(expect.objectContaining({ id: mockTeam.id }));
      expect(mockLocalDataStore.upsertSeason).toHaveBeenCalledWith(expect.objectContaining({ id: mockSeason.id }));
      expect(mockLocalDataStore.upsertTournament).toHaveBeenCalledWith(expect.objectContaining({ id: mockTournament.id }));
      expect(mockLocalDataStore.upsertPersonnelMember).toHaveBeenCalledWith(expect.objectContaining({ id: mockPersonnel.id }));
      expect(mockLocalDataStore.saveGame).toHaveBeenCalledWith('game-1', expect.objectContaining({ teamName: mockGame.teamName }));
      // The team roster still comes from the team list.
      expect(mockSupabaseDataStore.getTeamRoster).toHaveBeenCalledWith(mockTeam.id);
      expect(mockLocalDataStore.setTeamRoster).toHaveBeenCalledWith(mockTeam.id, [mockPlayer]);
    });

    it.each(MAIN_READS)('a failed %s fails the whole pull, writing nothing', async (name) => {
      (mockSupabaseDataStore[name] as jest.Mock).mockRejectedValue(new Error(`${name} broke`));

      const result = await hydrateLocalFromCloud('test-user-id');

      expect(result.success).toBe(false);
      expect(result.errors).toEqual([`Hydration failed: ${name} broke`]);
      expect(mockLocalDataStore.upsertPlayer).not.toHaveBeenCalled();
      expect(mockLocalDataStore.saveGame).not.toHaveBeenCalled();
      expect(mockSupabaseDataStore.getTeamRoster).not.toHaveBeenCalled();
    });

    it('reports the earliest failing read in the old order, not the first to fail in time', async () => {
      const games = deferred<never>();
      (mockSupabaseDataStore.getPlayers as jest.Mock).mockImplementation(async () => {
        // Players fails LAST in time...
        await games.promise.catch(() => undefined);
        throw new Error('players broke');
      });
      (mockSupabaseDataStore.getGames as jest.Mock).mockImplementation(() => games.promise);
      games.reject(new Error('games broke')); // ...games fails first.

      const result = await hydrateLocalFromCloud('test-user-id');

      // One-by-one, players was read (and failed) first - that stays the reported error.
      expect(result.errors).toEqual(['Hydration failed: players broke']);
    });

    it('a failed team roster is skipped, the other teams and the pull carry on', async () => {
      const teamB = { ...mockTeam, id: 'team-2', name: 'Second' };
      (mockSupabaseDataStore.getTeams as jest.Mock).mockResolvedValue([mockTeam, teamB]);
      (mockSupabaseDataStore.getTeamRoster as jest.Mock).mockImplementation(async (teamId: string) => {
        if (teamId === mockTeam.id) throw new Error('roster broke');
        return [mockPlayer];
      });

      const result = await hydrateLocalFromCloud('test-user-id');

      expect(result.success).toBe(true);
      expect(mockLocalDataStore.setTeamRoster).toHaveBeenCalledWith('team-2', [mockPlayer]);
      expect(mockLocalDataStore.setTeamRoster).not.toHaveBeenCalledWith(mockTeam.id, expect.anything());
    });

    describe('Playbook game themes', () => {
      afterEach(() => {
        mockPlaybookCached = false;
      });

      it('are not requested for an account without the playbook flag', async () => {
        const result = await hydrateLocalFromCloud('test-user-id');
        expect(result.success).toBe(true);
        expect(mockSupabaseDataStore.getAllGameThemes).not.toHaveBeenCalled();
        expect(mockLocalDataStore.restoreGameThemes).not.toHaveBeenCalled();
      });

      /**
       * Final review D3: the cloud's list wins for a game with nothing on its way from this device.
       * @critical
       */
      it('are pulled for a flagged account; the cloud list wins except where this device has a change on its way', async () => {
        mockPlaybookCached = true;
        mockQueuedOps.push(
          { entityType: 'gameThemes', entityId: 'game-queued' },
          { entityType: 'ownConcept', entityId: 'own_edited' },
        );
        const themes = { 'game-1': [{ playbookId: 'pb', conceptId: 'c1' }] };
        (mockSupabaseDataStore.getAllGameThemes as jest.Mock).mockResolvedValue(themes);
        (mockLocalDataStore.takeCloudGameThemes as jest.Mock).mockResolvedValue(1);
        const before = Date.now();
        try {
          const result = await hydrateLocalFromCloud('test-user-id');
          expect(result.success).toBe(true);
          expect(result.counts.gameThemes).toBe(1);
        } finally {
          mockQueuedOps.length = 0;
        }
        expect(mockLocalDataStore.restoreGameThemes).not.toHaveBeenCalled();
        const [cloud, options] = (mockLocalDataStore.takeCloudGameThemes as jest.Mock).mock.calls[0];
        expect(cloud).toBe(themes);
        // Changes made since shortly before the pull started stay.
        expect(options.since).toBeLessThan(before);
        expect(options.since).toBeGreaterThan(before - 60_000);
        // A queued theme change stays; so does a list with a queued own concept (D4 may move it).
        expect(options.keep('game-queued', [{ playbookId: 'pb', conceptId: 'c1' }])).toBe(true);
        expect(options.keep('game-1', [{ playbookId: 'own', conceptId: 'own_edited' }])).toBe(true);
        expect(options.keep('game-1', [{ playbookId: 'pb', conceptId: 'own_edited' }])).toBe(false);
        expect(options.keep('game-1', undefined)).toBe(false);
        // A list the cloud no longer has is removed only for a game the cloud listing has.
        expect(options.canRemove('game-1')).toBe(true);
        expect(options.canRemove('game-not-in-cloud')).toBe(false);
      });

      /** @edge-case an unreadable queue: uncertain, so only the old fill-in (local lists never replaced) */
      it('fall back to the fill-in when the sync queue cannot be read', async () => {
        mockPlaybookCached = true;
        mockQueueUnreadable = true;
        const themes = { 'game-1': [{ playbookId: 'pb', conceptId: 'c1' }] };
        (mockSupabaseDataStore.getAllGameThemes as jest.Mock).mockResolvedValue(themes);
        (mockLocalDataStore.restoreGameThemes as jest.Mock).mockResolvedValue(1);
        try {
          const result = await hydrateLocalFromCloud('test-user-id');
          expect(result.counts.gameThemes).toBe(1);
        } finally {
          mockQueueUnreadable = false;
        }
        expect(mockLocalDataStore.restoreGameThemes).toHaveBeenCalledWith(themes);
        expect(mockLocalDataStore.takeCloudGameThemes).not.toHaveBeenCalled();
      });

      it('a failed theme read does not fail the pull', async () => {
        mockPlaybookCached = true;
        (mockSupabaseDataStore.getAllGameThemes as jest.Mock).mockRejectedValue(new Error('no table'));
        const result = await hydrateLocalFromCloud('test-user-id');
        expect(result.success).toBe(true);
        expect(result.errors).toEqual([]);
      });
    });

    describe('Training planner drills and sessions', () => {
      afterEach(() => {
            mockQueuedOps.length = 0;
      });

      it('are pulled for every account (no training flag); a session with a queued local change is left to the queue', async () => {
        mockQueuedOps.push({ entityType: 'trainingSession', entityId: 'ts_queued' });
        const drills = [TestFixtures.training.drill()];
        const sessions = [TestFixtures.training.session(), TestFixtures.training.session({ id: 'ts_queued' })];
        (mockSupabaseDataStore.getDrills as jest.Mock).mockResolvedValue(drills);
        (mockSupabaseDataStore.getTrainingSessions as jest.Mock).mockResolvedValue(sessions);
        (mockLocalDataStore.restoreDrills as jest.Mock).mockResolvedValue(1);
        (mockLocalDataStore.restoreTrainingSessions as jest.Mock).mockResolvedValue(1);

        const result = await hydrateLocalFromCloud('test-user-id');

        expect(result.success).toBe(true);
        expect(mockLocalDataStore.restoreDrills).toHaveBeenCalledWith(drills);
        expect(mockLocalDataStore.restoreTrainingSessions).toHaveBeenCalledWith([sessions[0]]);
        expect(result.counts.drills).toBe(1);
        expect(result.counts.trainingSessions).toBe(1);
      });

      /** 086 */
      it('pulls the active-time measurements; one with a queued local change is left to the queue', async () => {
        mockQueuedOps.push({ entityType: 'activeTimeRecord', entityId: 'a_queued' });
        const list = [measurement('a1'), measurement('a_queued')];
        (mockSupabaseDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue(list);
        (mockLocalDataStore.restoreActiveTimeRecords as jest.Mock).mockResolvedValue(1);
        const result = await hydrateLocalFromCloud('test-user-id');
        expect(result.success).toBe(true);
        expect(mockLocalDataStore.restoreActiveTimeRecords).toHaveBeenCalledWith([list[0]]);
        expect(result.counts.activeTimeRecords).toBe(1);
      });

      /**
       * 089 (Issue #1270): the coach's own Pelikirja concepts come down too; one with a
       * queued local change is left to the queue (never overwritten by the cloud copy).
       * @critical
       */
      it('pulls the own concepts; one with a queued local change is not overwritten', async () => {
        mockQueuedOps.push({ entityType: 'ownConcept', entityId: 'own_queued' });
        const list = [ownConceptFixture('own_1'), ownConceptFixture('own_queued')];
        (mockSupabaseDataStore.getOwnConcepts as jest.Mock).mockResolvedValue(list);
        (mockLocalDataStore.restoreOwnConcepts as jest.Mock).mockResolvedValue(1);
        const result = await hydrateLocalFromCloud('test-user-id');
        expect(result.success).toBe(true);
        expect(mockLocalDataStore.restoreOwnConcepts).toHaveBeenCalledTimes(1);
        expect(mockLocalDataStore.restoreOwnConcepts).toHaveBeenCalledWith([list[0]]);
        expect(result.counts.ownConcepts).toBe(1);
      });

      /** @edge-case a failed own-concept read (e.g. before migration 089) blocks nothing else */
      it('a failed own-concept read still stores the drills and does not fail the pull', async () => {
        const drills = [TestFixtures.training.drill()];
        (mockSupabaseDataStore.getDrills as jest.Mock).mockResolvedValue(drills);
        (mockSupabaseDataStore.getOwnConcepts as jest.Mock).mockRejectedValue(new Error('no table'));
        const result = await hydrateLocalFromCloud('test-user-id');
        expect(result.success).toBe(true);
        expect(result.errors).toEqual([]);
        expect(mockLocalDataStore.restoreDrills).toHaveBeenCalledWith(drills);
        expect(mockLocalDataStore.restoreOwnConcepts).not.toHaveBeenCalled();
      });

      /** @critical Final review S5: each training type is read on its own - one failure never blocks the others. */
      it('a failed active-time read still stores the drills and practices from the other device', async () => {
        const drills = [TestFixtures.training.drill()];
        const sessions = [TestFixtures.training.session()];
        (mockSupabaseDataStore.getDrills as jest.Mock).mockResolvedValue(drills);
        (mockSupabaseDataStore.getTrainingSessions as jest.Mock).mockResolvedValue(sessions);
        (mockSupabaseDataStore.getActiveTimeRecords as jest.Mock).mockRejectedValue(new Error('no table'));
        (mockLocalDataStore.restoreDrills as jest.Mock).mockResolvedValue(1);
        (mockLocalDataStore.restoreTrainingSessions as jest.Mock).mockResolvedValue(1);
        const result = await hydrateLocalFromCloud('test-user-id');
        expect(result.success).toBe(true);
        expect(mockLocalDataStore.restoreDrills).toHaveBeenCalledWith(drills);
        expect(mockLocalDataStore.restoreTrainingSessions).toHaveBeenCalledWith(sessions);
        expect(mockLocalDataStore.restoreActiveTimeRecords).not.toHaveBeenCalled();
      });

      it('a failed drills read still stores the practices and measurements', async () => {
        const sessions = [TestFixtures.training.session()];
        const list = [measurement('a1')];
        (mockSupabaseDataStore.getDrills as jest.Mock).mockRejectedValue(new Error('Failed to fetch'));
        (mockSupabaseDataStore.getTrainingSessions as jest.Mock).mockResolvedValue(sessions);
        (mockSupabaseDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue(list);
        const result = await hydrateLocalFromCloud('test-user-id');
        expect(result.success).toBe(true);
        expect(mockLocalDataStore.restoreDrills).not.toHaveBeenCalled();
        expect(mockLocalDataStore.restoreTrainingSessions).toHaveBeenCalledWith(sessions);
        expect(mockLocalDataStore.restoreActiveTimeRecords).toHaveBeenCalledWith(list);
      });

      it('a failed training read does not fail the pull', async () => {
        (mockSupabaseDataStore.getTrainingSessions as jest.Mock).mockRejectedValue(new Error('no table'));
        const result = await hydrateLocalFromCloud('test-user-id');
        expect(result.success).toBe(true);
        expect(result.errors).toEqual([]);
      });
    });

    it('a failed player-adjustment read is skipped and the pull carries on', async () => {
      (mockSupabaseDataStore.getAllPlayerAdjustments as jest.Mock).mockRejectedValue(new Error('adjustments broke'));

      const result = await hydrateLocalFromCloud('test-user-id');

      expect(result.success).toBe(true);
      expect(mockLocalDataStore.upsertPlayer).toHaveBeenCalledWith(mockPlayer);
    });
  });

  describe('hydrateLocalFromCloudWithRetry', () => {
    it('recovers when the first attempt fails and the next succeeds', async () => {
      const players = mockSupabaseDataStore.getPlayers as jest.Mock;
      players
        .mockRejectedValueOnce(new Error('network blip'))
        .mockResolvedValue([mockPlayer]);

      const result = await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(result.success).toBe(true);
      expect(players).toHaveBeenCalledTimes(2);
    });

    /** Without this the retry would be pointless - it would report the failure anyway. */
    it('reports success, not the failure it recovered from', async () => {
      (mockSupabaseDataStore.getPlayers as jest.Mock)
        .mockRejectedValueOnce(new Error('network blip'))
        .mockResolvedValue([mockPlayer]);

      const result = await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(result.errors).toEqual([]);
    });

    it('gives up after a fixed number of attempts rather than looping', async () => {
      const players = mockSupabaseDataStore.getPlayers as jest.Mock;
      players.mockRejectedValue(new Error('still broken'));

      const result = await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(result.success).toBe(false);
      expect(players).toHaveBeenCalledTimes(3);
    });

    /**
     * Auth-not-ready is the Supabase session still loading, not a fault. The
     * caller stands down and tries again once auth settles, so spending the
     * retries here would only delay that.
     */
    it('does not retry while auth is simply not ready yet', async () => {
      mockSupabaseClient.auth.getSession.mockResolvedValueOnce({
        data: { session: null },
        error: null,
      });

      const result = await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(result.success).toBe(false);
      expect(isAuthNotReadyError(result.errors)).toBe(true);
      expect(mockSupabaseClient.auth.getSession).toHaveBeenCalledTimes(1);
    });

    /**
     * Sentry triage 2026-12: local storage that does not open in time (Android
     * cold start / resume) is retried; each attempt only warns, and one error
     * with storage diagnostics goes out if every attempt fails.
     * @critical
     */
    describe('when local storage does not open in time', () => {
      const transient = () => new StorageError(
        StorageErrorType.ACCESS_DENIED,
        'Failed to create user-scoped storage: IndexedDB temporarily unavailable (probe failed with AbortError)',
        new TransientStorageError('probe failed with AbortError'),
      );

      it('only warns when a retry recovers', async () => {
        const errorSpy = jest.spyOn(logger, 'error');
        mockLocalDataStore.initialize.mockRejectedValueOnce(transient());

        const result = await hydrateLocalFromCloudWithRetry('test-user-id');

        expect(result.success).toBe(true);
        expect(errorSpy).not.toHaveBeenCalled();
        errorSpy.mockRestore();
      });

      it('sends one error with diagnostics after the last attempt fails', async () => {
        const errorSpy = jest.spyOn(logger, 'error');
        mockLocalDataStore.initialize.mockRejectedValue(transient());

        const result = await hydrateLocalFromCloudWithRetry('test-user-id');

        expect(result.success).toBe(false);
        expect(mockLocalDataStore.initialize).toHaveBeenCalledTimes(3);
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(errorSpy).toHaveBeenCalledWith(
          expect.stringContaining('after retries'),
          expect.any(Error),
          expect.objectContaining({ attempts: 3, storageDiagnostics: expect.objectContaining({ quotaBytes: 1000 }) }),
        );
        errorSpy.mockRestore();
      });

      it('still reports a non-transient local failure at once', async () => {
        const errorSpy = jest.spyOn(logger, 'error');
        mockLocalDataStore.initialize.mockRejectedValue(new Error('IndexedDB not supported (SecurityError).'));

        await hydrateLocalFromCloudWithRetry('test-user-id');

        expect(errorSpy).toHaveBeenCalledWith('[ReverseMigrationService] Hydration failed:', expect.any(Error));
        expect(errorSpy).not.toHaveBeenCalledWith(expect.stringContaining('after retries'), expect.anything(), expect.anything());
        errorSpy.mockRestore();
      });
    });
  });

  /**
   * @critical - regression guard for the bug that made a first sign-in show
   * first-run onboarding over the coach's own account until the app was
   * reopened.
   */
  describe('the shared IndexedDB adapter', () => {
    /**
     * LocalDataStore.close() closes the process-wide cached adapter for the
     * user, not just this instance's handle. A transient store closing it
     * mid-session leaves the app's own DataStore holding a closed connection
     * for the rest of the page's life.
     */
    it('survives hydration - a transient store must not close it', async () => {
      await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(mockLocalDataStore.close).not.toHaveBeenCalled();
    });

    it('survives a hydration that fails, too', async () => {
      (mockSupabaseDataStore.getPlayers as jest.Mock).mockRejectedValue(new Error('still broken'));

      await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(mockLocalDataStore.close).not.toHaveBeenCalled();
    });

    /** The cloud store is safe to close - its client is a singleton it leaves alone. */
    it('is unrelated to the cloud store, which is still closed', async () => {
      await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(mockSupabaseDataStore.close).toHaveBeenCalled();
    });
  });

  /**
   * @critical - restoring is not the same as creating. Reproduces the failure
   * the owner hit: "Failed to save season Kevatsarja P10: Invalid age group"
   * repeated for every affected game, with those records simply absent
   * afterwards.
   */
  describe('an age group the app no longer recognises', () => {
    const BAD = 'P10'; // Finnish style; AGE_GROUPS is U7-U21

    it('keeps the season and drops only the label', async () => {
      (mockSupabaseDataStore.getSeasons as jest.Mock).mockResolvedValue([
        { ...mockSeason, name: 'Kevatsarja P10', ageGroup: BAD },
      ]);

      await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(mockLocalDataStore.upsertSeason).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Kevatsarja P10', ageGroup: undefined }),
      );
    });

    it('keeps the game, which is the part the coach cannot get back', async () => {
      (mockSupabaseDataStore.getGames as jest.Mock).mockResolvedValue({
        game_mock_1: { ...mockGame, ageGroup: BAD },
      });

      await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(mockLocalDataStore.saveGame).toHaveBeenCalledWith(
        'game_mock_1',
        expect.objectContaining({ ageGroup: undefined }),
      );
    });

    /**
     * The whole point, and the only test here that reproduces the real
     * failure: the doubles are made to reject a bad age group the way
     * LocalDataStore's validation actually does, so without the sanitiser this
     * fails exactly as the owner's phone did.
     */
    it('does not fail the hydration', async () => {
      const rejectBadAgeGroup = (entity: { ageGroup?: string }) => {
        if (entity.ageGroup && !/^U(?:[7-9]|1\d|2[01])$/.test(entity.ageGroup)) {
          return Promise.reject(new Error('Invalid age group'));
        }
        return Promise.resolve(entity);
      };
      (mockLocalDataStore.upsertSeason as jest.Mock).mockImplementation(rejectBadAgeGroup);
      (mockLocalDataStore.saveGame as jest.Mock).mockImplementation((_id, game) =>
        rejectBadAgeGroup(game),
      );

      (mockSupabaseDataStore.getSeasons as jest.Mock).mockResolvedValue([
        { ...mockSeason, name: 'Kevatsarja P10', ageGroup: BAD },
      ]);
      (mockSupabaseDataStore.getGames as jest.Mock).mockResolvedValue({
        game_mock_1: { ...mockGame, ageGroup: BAD },
      });

      const result = await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(result.errors).toEqual([]);
      expect(result.success).toBe(true);
      expect(result.counts.seasons).toBeGreaterThan(0);
    });

    it('leaves a recognised age group exactly as it was', async () => {
      (mockSupabaseDataStore.getSeasons as jest.Mock).mockResolvedValue([
        { ...mockSeason, ageGroup: 'U11' },
      ]);

      await hydrateLocalFromCloudWithRetry('test-user-id');

      expect(mockLocalDataStore.upsertSeason).toHaveBeenCalledWith(
        expect.objectContaining({ ageGroup: 'U11' }),
      );
    });
  });

  describe('isAuthNotReadyError', () => {
    it.each([
      ['No active session. Please sign in again.'],
      ['Session error: Not authenticated'],
      ['auth token expired'],
    ])('treats %s as auth not being ready', (message) => {
      expect(isAuthNotReadyError([message])).toBe(true);
    });

    it.each([
      ['Failed to hydrate players: network blip'],
      ['Hydration failed: Unknown error'],
    ])('treats %s as a real failure worth retrying', (message) => {
      expect(isAuthNotReadyError([message])).toBe(false);
    });

    it('is false when there is nothing wrong at all', () => {
      expect(isAuthNotReadyError([])).toBe(false);
      expect(isAuthNotReadyError(undefined)).toBe(false);
    });

    /** hasCloudData reports a single string; hydration reports an array. */
    it('accepts either shape its two callers hand it', () => {
      expect(isAuthNotReadyError('Not authenticated')).toBe(true);
      expect(isAuthNotReadyError(['Not authenticated'])).toBe(true);
    });
  });

});

