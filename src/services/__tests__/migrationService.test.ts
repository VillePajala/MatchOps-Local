/**
 * Migration Service Tests
 *
 * Tests for local → cloud data migration.
 * Uses mocked data stores to test migration logic without network calls.
 */

import {
  migrateLocalToCloud,
  hasLocalDataToMigrate,
  getLocalDataSummary,
  isMigrationRunning,
  MIGRATION_MESSAGES,
  cloudCopyWins,
  anonymousDataStatus,
  decidePreSignInOffer,
  type PreSignInChecks,
  markAnonymousDataMoved,
  releaseAnonymousDataMoved,
  type MigrationProgress,
} from '../migrationService';
import { LocalDataStore } from '@/datastore/LocalDataStore';
import { requestAnonymousDataImport, consumeAnonymousDataImportRequest } from '@/config/backendConfig';
import { SupabaseDataStore } from '@/datastore/SupabaseDataStore';
import type { Player, Team, TeamPlayer, Season, Tournament, Personnel } from '@/types';
import type { AppState } from '@/types';
import { allowConsoleMessagesInThisFile } from '../../../tests/utils/allowConsole';
import { TestFixtures } from '../../../tests/fixtures';

// This file drives these error paths on purpose (review 9.5: allowed here only).
allowConsoleMessagesInThisFile(['[MigrationService]']);

// Mock the data stores
jest.mock('@/datastore/LocalDataStore');

// The anonymous store, for the "already moved" record (stateful like the real one).
const mockAnonStore: Record<string, string> = {};
jest.mock('@/utils/storageFactory', () => ({
  createLegacyAdapter: jest.fn(async () => ({
    getItem: jest.fn(async (k: string) => mockAnonStore[k] ?? null),
    setItem: jest.fn(async (k: string, v: string) => { mockAnonStore[k] = v; }),
    removeItem: jest.fn(async (k: string) => { delete mockAnonStore[k]; }),
  })),
}));
jest.mock('@/datastore/SupabaseDataStore');

// Mock the Supabase client for getCloudCounts (uses direct client access)
// Each migration cycle = 12 calls (6 pre-migration + 6 post-migration)
// Pre-migration returns 0 (fresh), post-migration returns 1 (uploaded data)
let cloudCountsCallCount = 0;
const mockSupabaseClient = {
  auth: {
    getSession: jest.fn().mockResolvedValue({
      data: { session: { user: { id: 'test-user-id' } } },
      error: null,
    }),
  },
  from: jest.fn((_table: string) => ({
    select: jest.fn().mockImplementation(() => {
      cloudCountsCallCount++;
      // Each migration cycle has 12 calls: first 6 (pre) return 0, next 6 (post) return 1
      const positionInCycle = ((cloudCountsCallCount - 1) % 12);
      const count = positionInCycle < 6 ? 0 : 1;
      return Promise.resolve({ count, error: null });
    }),
  })),
};
jest.mock('@/datastore/supabase/client', () => ({
  getSupabaseClient: jest.fn(() => mockSupabaseClient),
}));


// Mock the factory to provide a mock auth service
jest.mock('@/datastore/factory', () => ({
  getAuthService: jest.fn().mockResolvedValue({
    refreshSession: jest.fn().mockResolvedValue({ user: { id: 'test-user-id' } }),
    getCurrentUser: jest.fn().mockReturnValue({ id: 'test-user-id' }),
  }),
}));

const MockedLocalDataStore = LocalDataStore as jest.MockedClass<typeof LocalDataStore>;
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

// TeamPlayer is the roster entry format (different from Player)
const mockTeamPlayer: TeamPlayer = {
  id: 'player-1',
  name: 'Test Player',
  jerseyNumber: '10',
  isGoalie: false,
};

// Note: AppState doesn't have an 'id' field - game IDs are keys in SavedGamesCollection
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
  completedIntervalDurations: [],
  gamePersonnel: [],
  seasonId: '',
  tournamentId: '',
  tournamentSeriesId: '',
  tournamentLevel: '',
  teamId: '',
  gameTime: '',
  gameLocation: '',
  ageGroup: '',
  leagueId: '',
  customLeagueName: '',
};

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

function createMockLocalStore() {
  const mockInstance = {
    initialize: jest.fn().mockResolvedValue(undefined),
    getPlayers: jest.fn().mockResolvedValue([mockPlayer]),
    getTeams: jest.fn().mockResolvedValue([mockTeam]),
    getAllTeamRosters: jest.fn().mockResolvedValue({ 'team-1': [mockTeamPlayer] }),
    getSeasons: jest.fn().mockResolvedValue([mockSeason]),
    getTournaments: jest.fn().mockResolvedValue([mockTournament]),
    getAllPersonnel: jest.fn().mockResolvedValue([mockPersonnel]),
    getGames: jest.fn().mockResolvedValue({ 'game-1': mockGame }),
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
    getActiveTimeRecords: jest.fn().mockResolvedValue([]),
    getOwnConcepts: jest.fn().mockResolvedValue([]),
    getSettings: jest.fn().mockResolvedValue({ language: 'en' }),
    close: jest.fn().mockResolvedValue(undefined),
  };
  MockedLocalDataStore.mockImplementation(() => mockInstance as unknown as LocalDataStore);
  return mockInstance;
}

function createMockCloudStore() {
  const mockInstance = {
    initialize: jest.fn().mockResolvedValue(undefined),
    // Upsert methods (used by migration - preserve original IDs)
    upsertPlayer: jest.fn().mockResolvedValue(mockPlayer),
    upsertTeam: jest.fn().mockResolvedValue(mockTeam),
    upsertSeason: jest.fn().mockResolvedValue(mockSeason),
    upsertTournament: jest.fn().mockResolvedValue(mockTournament),
    upsertPersonnelMember: jest.fn().mockResolvedValue(mockPersonnel),
    // Other methods used by migration
    setTeamRoster: jest.fn().mockResolvedValue(undefined),
    saveGame: jest.fn().mockResolvedValue(mockGame),
    upsertPlayerAdjustment: jest.fn().mockResolvedValue(undefined),
    saveWarmupPlan: jest.fn().mockResolvedValue(true),
    saveSettings: jest.fn().mockResolvedValue(undefined),
    saveDrill: jest.fn(async (d: unknown) => d),
    saveTrainingSession: jest.fn(async (t: unknown) => t),
    saveActiveTimeRecord: jest.fn(async (r: unknown) => r),
    saveOwnConcept: jest.fn(async (r: unknown) => r),
    getDrills: jest.fn().mockResolvedValue([]),
    getTrainingSessions: jest.fn().mockResolvedValue([]),
    getActiveTimeRecords: jest.fn().mockResolvedValue([]),
    getOwnConcepts: jest.fn().mockResolvedValue([]),
    // The read-back after the upload: what the cloud holds = what it had + what was saved.
    getTrainingEntityIds: jest.fn(async (): Promise<{ drills: Set<string>; trainingSessions: Set<string>; activeTimeRecords: Set<string>; ownConcepts: Set<string> }> => {
      const settledIds = async (mock: jest.Mock): Promise<string[]> => {
        const ids: string[] = [];
        for (let i = 0; i < mock.mock.calls.length; i++) {
          try {
            await mock.mock.results[i]?.value;
            ids.push((mock.mock.calls[i][0] as { id: string }).id);
          } catch {
            // a refused save: not in the cloud
          }
        }
        return ids;
      };
      const cloudDrills: string[] = ((await mockInstance.getDrills()) as Array<{ id: string }>).map((d) => d.id);
      const cloudSessions: string[] = ((await mockInstance.getTrainingSessions()) as Array<{ id: string }>).map((d) => d.id);
      const cloudActive: string[] = ((await mockInstance.getActiveTimeRecords()) as Array<{ id: string }>).map((d) => d.id);
      const cloudOwn: string[] = ((await mockInstance.getOwnConcepts()) as Array<{ id: string }>).map((d) => d.id);
      return {
        drills: new Set([...cloudDrills, ...(await settledIds(mockInstance.saveDrill))]),
        trainingSessions: new Set([...cloudSessions, ...(await settledIds(mockInstance.saveTrainingSession))]),
        activeTimeRecords: new Set([...cloudActive, ...(await settledIds(mockInstance.saveActiveTimeRecord))]),
        ownConcepts: new Set([...cloudOwn, ...(await settledIds(mockInstance.saveOwnConcept))]),
      };
    }),
    // First read = the pre-upload check of what the cloud already has (a fresh account:
    // nothing); later reads = verification after the upload.
    getPlayers: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([mockPlayer]),
    getTeams: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([mockTeam]),
    getSeasons: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([mockSeason]),
    getTournaments: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([mockTournament]),
    getGames: jest.fn().mockResolvedValueOnce({}).mockResolvedValue({ 'game-1': mockGame }),
    getAllPersonnel: jest.fn().mockResolvedValueOnce([]).mockResolvedValue([mockPersonnel]),
    getAllPlayerAdjustments: jest.fn().mockResolvedValue(new Map()),
    getAllEntityIds: jest.fn().mockResolvedValue({ players: new Set(), teams: new Set(), seasons: new Set(), tournaments: new Set(), personnel: new Set(), games: new Set(), playerAdjustments: new Set() }),
    // Replace mode methods
    clearAllUserData: jest.fn().mockResolvedValue(undefined),
    // Cleanup
    close: jest.fn().mockResolvedValue(undefined),
  };
  MockedSupabaseDataStore.mockImplementation(() => mockInstance as unknown as SupabaseDataStore);
  return mockInstance;
}

// =============================================================================
// TESTS
// =============================================================================

describe('migrationService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    cloudCountsCallCount = 0; // Reset Supabase client call counter
    // Restore default mock implementation (tests may override it)
    mockSupabaseClient.from.mockImplementation(() => ({
      select: jest.fn().mockImplementation(() => {
        cloudCountsCallCount++;
        // Each migration cycle has 12 calls: first 6 (pre) return 0, next 6 (post) return 1
        const positionInCycle = ((cloudCountsCallCount - 1) % 12);
        const count = positionInCycle < 6 ? 0 : 1;
        return Promise.resolve({ count, error: null });
      }),
    }));
  });

  /**
   * Review 3.2: the pre-sign-in data is offered once - not again after a sign-out, and
   * not to a different account on the same browser (their data must not leak into it).
   * @critical
   */
  describe('the pre-sign-in data is offered until an account takes it', () => {
    beforeEach(() => { for (const k of Object.keys(mockAnonStore)) delete mockAnonStore[k]; });

    it('a damaged record counts as taken - never offered on a guess', async () => {
      mockAnonStore.matchops_anonymous_data_moved_for = '{not json';
      expect(await anonymousDataStatus('coach-a')).toBe('taken');
      mockAnonStore.matchops_anonymous_data_moved_for = '{"an":"object"}';
      expect(await anonymousDataStatus('coach-a')).toBe('taken');
      mockAnonStore.matchops_legacy_migration_claim = '{not json';
      delete mockAnonStore.matchops_anonymous_data_moved_for;
      expect(await anonymousDataStatus('coach-a')).toBe('taken');
    });
    const claim = (userId: string, state: string) =>
      (mockAnonStore.matchops_legacy_migration_claim = JSON.stringify({ userId, state, updatedAt: 'x' }));

    it('is unclaimed until moved, then taken for every account', async () => {
      expect(await anonymousDataStatus('coach-a')).toBe('unclaimed');
      await markAnonymousDataMoved('coach-a');
      await markAnonymousDataMoved('coach-a');
      expect(await anonymousDataStatus('coach-a')).toBe('taken');
      expect(await anonymousDataStatus('coach-b')).toBe('taken');
      expect(JSON.parse(mockAnonStore.matchops_anonymous_data_moved_for)).toEqual(['coach-a']);
    });

    it('a finished automatic copy counts as taken; an unfinished one resumes only for its own account', async () => {
      claim('coach-a', 'done');
      expect(await anonymousDataStatus('coach-a')).toBe('taken');
      claim('coach-a', 'in_progress');
      expect(await anonymousDataStatus('coach-a')).toBe('resume');
      expect(await anonymousDataStatus('coach-b')).toBe('taken');
    });

    it('deleting the account that took it frees it again', async () => {
      await markAnonymousDataMoved('coach-a');
      await releaseAnonymousDataMoved('coach-b');
      expect(await anonymousDataStatus('coach-b')).toBe('taken');
      await releaseAnonymousDataMoved('coach-a');
      expect(await anonymousDataStatus('coach-b')).toBe('unclaimed');
    });

    it('an unreadable record throws instead of answering', async () => {
      // (see below for a record that is readable but damaged)
      const { createLegacyAdapter } = jest.requireMock('@/utils/storageFactory') as { createLegacyAdapter: jest.Mock };
      createLegacyAdapter.mockRejectedValueOnce(new Error('IDB unavailable'));
      await expect(anonymousDataStatus('coach-a')).rejects.toThrow('IDB unavailable');
    });

    it('a move where something non-critical failed is not recorded, so it can be retried', async () => {
      createMockLocalStore();
      const cloud = createMockCloudStore();
      cloud.saveSettings.mockRejectedValueOnce(new Error('settings write failed'));
      const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
      const result = await migrateLocalToCloud(() => {});
      expect(result.success).toBe(true); // settings are non-critical
      expect(errorLog).toHaveBeenCalled(); // the failure was logged, not hidden
      errorLog.mockRestore();
      expect(mockAnonStore.matchops_anonymous_data_moved_for).toBeUndefined();
    });

    it('a successful move records the account at once (not when Done is tapped)', async () => {
      createMockLocalStore();
      createMockCloudStore();
      const result = await migrateLocalToCloud(() => {});
      expect(result.success).toBe(true);
      expect(JSON.parse(mockAnonStore.matchops_anonymous_data_moved_for)).toEqual(['test-user-id']);
    });
  });

  /**
   * Review 3.2: whether the wizard offers the pre-sign-in data at sign-in. The wizard is
   * the only path into an account, so these rules decide what reaches it.
   * @critical
   */
  describe('decidePreSignInOffer', () => {
    const checks = (over: Partial<PreSignInChecks> = {}): PreSignInChecks & { markTaken: jest.Mock } => ({
      migratableCount: async () => 5,
      importRequested: () => false,
      status: async () => 'unclaimed',
      ownStoreHasData: async () => ({ hasData: false, checkFailed: false }),
      cloudHasData: async () => ({ hasData: false, checkFailed: false }),
      markTaken: jest.fn(async () => {}),
      ...over,
    } as PreSignInChecks & { markTaken: jest.Mock });

    it('offers unclaimed data to an empty account', async () => {
      expect(await decidePreSignInOffer('u', checks())).toBe('offer');
    });
    it('offers nothing when there is nothing', async () => {
      expect(await decidePreSignInOffer('u', checks({ migratableCount: async () => 0 }))).toBe('none');
    });
    it('does not offer data an account has taken', async () => {
      expect(await decidePreSignInOffer('u', checks({ status: async () => 'taken' }))).toBe('none');
    });
    it('offers an interrupted automatic copy to its own account', async () => {
      expect(await decidePreSignInOffer('u', checks({ status: async () => 'resume' }))).toBe('offer');
    });
    it('an explicit Settings import is offered even when the data is taken', async () => {
      expect(await decidePreSignInOffer('u', checks({ status: async () => 'taken', importRequested: () => true }))).toBe('offer');
    });
    it('an account with data locally or in the cloud records it as taken instead of being offered', async () => {
      const local = checks({ ownStoreHasData: async () => ({ hasData: true, checkFailed: false }) });
      expect(await decidePreSignInOffer('u', local)).toBe('none');
      expect(local.markTaken).toHaveBeenCalledWith('u');
      const cloud = checks({ cloudHasData: async () => ({ hasData: true, checkFailed: false }) });
      expect(await decidePreSignInOffer('u', cloud)).toBe('none');
      expect(cloud.markTaken).toHaveBeenCalledWith('u');
    });
    it('retries quietly while the session is not ready; throws on other failures', async () => {
      expect(await decidePreSignInOffer('u', checks({ cloudHasData: async () => ({ hasData: false, checkFailed: true, error: 'Not authenticated' }) }))).toBe('retry-quietly');
      expect(await decidePreSignInOffer('u', checks({ cloudHasData: async () => ({ hasData: false, checkFailed: true, error: 'AbortError: x' }) }))).toBe('retry-quietly');
      await expect(decidePreSignInOffer('u', checks({ cloudHasData: async () => ({ hasData: false, checkFailed: true, error: 'Network down' }) }))).rejects.toThrow('Network down');
      await expect(decidePreSignInOffer('u', checks({ ownStoreHasData: async () => ({ hasData: false, checkFailed: true, error: 'IDB' }) }))).rejects.toThrow('IDB');
    });
    it('the Settings import request is one-shot and per account', () => {
      requestAnonymousDataImport('coach-a');
      expect(consumeAnonymousDataImportRequest('coach-b')).toBe(false); // another account: not theirs
      expect(consumeAnonymousDataImportRequest('coach-a')).toBe(false); // and it was used up
      requestAnonymousDataImport('coach-a');
      expect(consumeAnonymousDataImportRequest('coach-a')).toBe(true);
      expect(consumeAnonymousDataImportRequest('coach-a')).toBe(false);
    });
    it('an import request that was never used expires', () => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      requestAnonymousDataImport('coach-a');
      now.mockReturnValue(1_000_000 + 11 * 60 * 1000);
      expect(consumeAnonymousDataImportRequest('coach-a')).toBe(false);
      now.mockRestore();
    });
    it('a failed count keeps the Settings import request for the retry', async () => {
      const importRequested = jest.fn(() => true);
      await expect(decidePreSignInOffer('u', checks({ migratableCount: async () => { throw new Error('IDB'); }, importRequested }))).rejects.toThrow('IDB');
      expect(importRequested).not.toHaveBeenCalled();
    });
  });

  /**
   * Review 3.2: the wizard uploads the anonymous store, which can be months old. A newer
   * cloud copy must never be replaced by it (the next hydration then spread the old
   * version to every device).
   * @critical
   */
  describe('never overwrites a newer cloud copy', () => {
    it('if the cloud cannot be read first, nothing is uploaded', async () => {
      createMockLocalStore();
      const cloud = createMockCloudStore();
      cloud.getAllPlayerAdjustments.mockRejectedValue(new Error('cloud read failed'));
      const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
      const result = await migrateLocalToCloud(() => {});
      expect(errorLog).toHaveBeenCalled(); // logged, not hidden
      errorLog.mockRestore();
      expect(result.success).toBe(false);
      expect(cloud.upsertPlayer).not.toHaveBeenCalled();
      expect(cloud.saveGame).not.toHaveBeenCalled();
    });

    it('cloudCopyWins: upload only when absent from the cloud or strictly newer locally', () => {
      expect(cloudCopyWins(false)).toBe(false);
      expect(cloudCopyWins(true, '2026-11-10T00:00:00Z', '2026-05-01T00:00:00Z')).toBe(true);
      expect(cloudCopyWins(true, '2026-05-01T00:00:00Z', '2026-11-10T00:00:00Z')).toBe(false);
      expect(cloudCopyWins(true, '2026-05-01T00:00:00Z', '2026-05-01T00:00:00Z')).toBe(true);
      expect(cloudCopyWins(true, undefined, '2026-05-01T00:00:00Z')).toBe(true);
      expect(cloudCopyWins(true, '2026-05-01T00:00:00Z', undefined)).toBe(true);
    });

    it('keeps a game the cloud has newer, uploads one the cloud has older; links to a kept team survive', async () => {
      const oldLocal = { ...mockGame, teamId: 'team-1', updatedAt: '2026-05-01T00:00:00Z' };
      const local = createMockLocalStore();
      local.getGames.mockResolvedValue({ 'game-1': oldLocal, 'game-2': { ...oldLocal } });
      local.getTeams.mockResolvedValue([{ ...mockTeam, updatedAt: '2026-05-01T00:00:00Z' }]);
      const cloud = createMockCloudStore();
      cloud.getGames.mockReset().mockResolvedValueOnce({
        'game-1': { ...mockGame, updatedAt: '2026-11-10T00:00:00Z' }, // edited since: keep
        'game-2': { ...mockGame, updatedAt: '2026-01-01T00:00:00Z' }, // older: replace
      }).mockResolvedValue({ 'game-1': mockGame, 'game-2': mockGame });
      cloud.getTeams.mockReset().mockResolvedValueOnce([{ ...mockTeam, updatedAt: '2026-11-10T00:00:00Z' }])
        .mockResolvedValue([mockTeam]);

      // The cloud already holds 2 games and 1 team before the move, and still does after.
      const pre: Record<string, number> = { players: 0, teams: 1, seasons: 0, tournaments: 0, games: 2, personnel: 0 };
      const post: Record<string, number> = { players: 1, teams: 1, seasons: 1, tournaments: 1, games: 2, personnel: 1 };
      let calls = 0;
      mockSupabaseClient.from.mockImplementation((table: string) => ({
        select: jest.fn().mockImplementation(() => {
          calls++;
          return Promise.resolve({ count: (calls <= 6 ? pre : post)[table], error: null });
        }),
      }));
      const result = await migrateLocalToCloud(() => {});

      expect(result.errors).toEqual([]);
      expect(result.success).toBe(true);
      expect(result.migrated.games).toBe(1);
      expect(result.warnings).toContain('2 item(s) already newer in the cloud were kept');
      const uploadedGameIds = cloud.saveGame.mock.calls.map((c: unknown[]) => c[0]);
      expect(uploadedGameIds).toEqual(['game-2']);
      // The kept cloud team is still a valid reference: the uploaded game keeps it.
      expect((cloud.saveGame.mock.calls[0][1] as AppState).teamId).toBe('team-1');
      expect(cloud.upsertTeam).not.toHaveBeenCalled();
      expect(cloud.setTeamRoster).not.toHaveBeenCalled();
    });

    /**
     * Review 3.17: a cloud game that failed to load is still in the cloud - this
     * device's (possibly older) copy must not overwrite it.
     * @critical
     */
    it('never overwrites a cloud game that failed to load', async () => {
      const local = createMockLocalStore();
      local.getGames.mockResolvedValue({ 'game-1': { ...mockGame, updatedAt: '2026-05-01T00:00:00Z' } });
      const cloud = createMockCloudStore();
      cloud.getGames.mockReset().mockResolvedValue({}); // game-1 failed to load
      cloud.getAllEntityIds.mockResolvedValue({
        players: new Set(), teams: new Set(), seasons: new Set(), tournaments: new Set(),
        personnel: new Set(), games: new Set(['game-1']), playerAdjustments: new Set(),
      });
      mockSupabaseClient.from.mockImplementation(() => ({
        select: jest.fn().mockResolvedValue({ count: 1, error: null }),
      }));
      await migrateLocalToCloud(() => {});
      expect(cloud.saveGame.mock.calls.map((c: unknown[]) => c[0])).not.toContain('game-1');
    });
  });

  /**
   * Training planner (plan T11): the move to the cloud carries the drills - own
   * copies of starter drills included - and the sessions.
   * @critical
   */
  describe('training planner', () => {
    it('uploads the drills and sessions; a newer cloud copy is kept', async () => {
      const local = createMockLocalStore();
      const drill = TestFixtures.training.drill({ id: 'd1', updatedAt: '2026-05-01T00:00:00Z' });
      const keptDrill = TestFixtures.training.drill({ id: 'd_cloud_newer', updatedAt: '2026-05-01T00:00:00Z' });
      const session = TestFixtures.training.session();
      local.getDrills.mockResolvedValue([drill, keptDrill]);
      local.getTrainingSessions.mockResolvedValue([session]);
      const cloud = createMockCloudStore();
      cloud.getDrills.mockResolvedValue([{ ...keptDrill, updatedAt: '2026-11-10T00:00:00Z' }]);

      const result = await migrateLocalToCloud(() => {});

      expect(result.errors).toEqual([]);
      expect(cloud.saveDrill.mock.calls.map((c: unknown[]) => (c[0] as { id: string }).id)).toEqual(['d1']);
      expect(cloud.saveTrainingSession).toHaveBeenCalledWith(session);
      expect(result.warnings).toContain('1 item(s) already newer in the cloud were kept');
    });

    it('makes no training request when there is no training data', async () => {
      createMockLocalStore();
      const cloud = createMockCloudStore();
      await migrateLocalToCloud(() => {});
      expect(cloud.getDrills).not.toHaveBeenCalled();
      expect(cloud.saveDrill).not.toHaveBeenCalled();
    });

    // r31: a practice is the coach's data like a game - a failed upload fails the move
    // (it was a warning, and the move reported success).
    it('a failed session upload fails the move, not lost silently', async () => {
      const local = createMockLocalStore();
      local.getTrainingSessions.mockResolvedValue([TestFixtures.training.session()]);
      const cloud = createMockCloudStore();
      cloud.saveTrainingSession.mockRejectedValue(new Error('rejected'));
      const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});

      const result = await migrateLocalToCloud(() => {});
      errorLog.mockRestore();

      expect(result.success).toBe(false);
      expect(result.errors.join(' ')).toMatch(/Failed to upload trainingSession/);
    });
  });

  describe('migrateLocalToCloud', () => {
    it('should migrate all data successfully', async () => {
      const mockLocal = createMockLocalStore();
      const mockCloud = createMockCloudStore();

      const progressUpdates: MigrationProgress[] = [];
      const onProgress = (progress: MigrationProgress) => {
        progressUpdates.push(progress);
      };

      const result = await migrateLocalToCloud(onProgress);

      expect(result.success).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.migrated.players).toBe(1);
      expect(result.migrated.teams).toBe(1);
      expect(result.migrated.seasons).toBe(1);
      expect(result.migrated.tournaments).toBe(1);
      expect(result.migrated.games).toBe(1);
      expect(result.migrated.personnel).toBe(1);
      expect(result.migrated.settings).toBe(true);

      // Verify data stores were initialized
      expect(mockLocal.initialize).toHaveBeenCalled();
      expect(mockCloud.initialize).toHaveBeenCalled();

      // Verify progress updates
      expect(progressUpdates.some((p) => p.stage === 'preparing')).toBe(true);
      expect(progressUpdates.some((p) => p.stage === 'exporting')).toBe(true);
      expect(progressUpdates.some((p) => p.stage === 'uploading')).toBe(true);
      expect(progressUpdates.some((p) => p.stage === 'verifying')).toBe(true);
      expect(progressUpdates.some((p) => p.stage === 'complete')).toBe(true);
    });

    it('should use upsert methods that preserve original IDs', async () => {
      createMockLocalStore();
      const mockCloud = createMockCloudStore();

      const result = await migrateLocalToCloud(() => {});

      expect(result.success).toBe(true);
      expect(result.migrated.players).toBe(1);
      // Verify upsert methods are called (these preserve original IDs)
      expect(mockCloud.upsertPlayer).toHaveBeenCalledWith(mockPlayer);
      expect(mockCloud.upsertTeam).toHaveBeenCalled();
      expect(mockCloud.upsertSeason).toHaveBeenCalled();
      expect(mockCloud.upsertTournament).toHaveBeenCalled();
      expect(mockCloud.upsertPersonnelMember).toHaveBeenCalled();
    });

    it('should report validation warnings for orphan references', async () => {
      const mockLocal = createMockLocalStore();
      const mockCloud = createMockCloudStore();

      // Team references non-existent season
      const teamWithOrphan = {
        ...mockTeam,
        boundSeasonId: 'non-existent-season',
      };
      mockLocal.getTeams.mockResolvedValue([teamWithOrphan]);

      // Ensure verification passes by returning matching data
      mockCloud.getTeams.mockResolvedValue([teamWithOrphan]);

      // Expect the validation warning to be logged
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

      const result = await migrateLocalToCloud(() => {});

      expect(result.success).toBe(true); // Validation warnings don't block migration
      expect(result.warnings.length).toBeGreaterThan(0);
      expect(result.warnings[0]).toContain('non-existent season');

      warnSpy.mockRestore();
    });

    it('should handle upload errors gracefully', async () => {
      createMockLocalStore();
      const mockCloud = createMockCloudStore();

      // Simulate network error during upload
      mockCloud.upsertPlayer.mockRejectedValue(new Error('Network error'));

      const result = await migrateLocalToCloud(() => {});

      expect(result.success).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors[0]).toContain('Network error');
    });

    it('should fail early when navigator.onLine is false', async () => {
      // Mock navigator.onLine to return false
      const originalNavigator = global.navigator;
      Object.defineProperty(global, 'navigator', {
        value: { onLine: false },
        writable: true,
        configurable: true,
      });

      try {
        const result = await migrateLocalToCloud(() => {});

        expect(result.success).toBe(false);
        expect(result.errors).toContain(MIGRATION_MESSAGES.NETWORK_ERROR);
        // Should not have attempted any uploads
        expect(MockedLocalDataStore.mock.instances.length).toBe(0);
      } finally {
        // Restore navigator
        Object.defineProperty(global, 'navigator', {
          value: originalNavigator,
          writable: true,
          configurable: true,
        });
      }
    });

    it('should fail verification when counts do not match', async () => {
      createMockLocalStore();
      createMockCloudStore();

      // Make post-migration counts return 0 (simulating failed uploads)
      // by making the Supabase client always return count: 0
      mockSupabaseClient.from.mockImplementation(() => ({
        select: jest.fn().mockResolvedValue({ count: 0, error: null }),
      }));

      const result = await migrateLocalToCloud(() => {});

      expect(result.success).toBe(false);
      expect(result.errors.some((e) => e.includes('Players'))).toBe(true);
    });

    it('should handle empty local data', async () => {
      const mockLocal = createMockLocalStore();
      const mockCloud = createMockCloudStore();

      // No local data - reset all mocks to return empty
      mockLocal.getPlayers.mockResolvedValue([]);
      mockLocal.getTeams.mockResolvedValue([]);
      mockLocal.getAllTeamRosters.mockResolvedValue({});
      mockLocal.getSeasons.mockResolvedValue([]);
      mockLocal.getTournaments.mockResolvedValue([]);
      mockLocal.getAllPersonnel.mockResolvedValue([]);
      mockLocal.getGames.mockResolvedValue({});
      mockLocal.getWarmupPlan.mockResolvedValue(null);
      mockLocal.getSettings.mockResolvedValue(null);

      // Verification should also return empty data
      mockCloud.getPlayers.mockResolvedValue([]);
      mockCloud.getTeams.mockResolvedValue([]);
      mockCloud.getSeasons.mockResolvedValue([]);
      mockCloud.getTournaments.mockResolvedValue([]);
      mockCloud.getGames.mockResolvedValue({});
      mockCloud.getAllPersonnel.mockResolvedValue([]);

      const result = await migrateLocalToCloud(() => {});

      expect(result.success).toBe(true);
      expect(result.migrated.players).toBe(0);
      expect(result.migrated.games).toBe(0);
    });

    it('should track progress through all stages', async () => {
      createMockLocalStore();
      createMockCloudStore();

      const stages: string[] = [];
      const onProgress = (progress: MigrationProgress) => {
        if (!stages.includes(progress.stage)) {
          stages.push(progress.stage);
        }
      };

      await migrateLocalToCloud(onProgress);

      expect(stages).toContain('preparing');
      expect(stages).toContain('exporting');
      expect(stages).toContain('validating');
      expect(stages).toContain('uploading');
      expect(stages).toContain('verifying');
      expect(stages).toContain('complete');
    });
  });

  describe('hasLocalDataToMigrate', () => {
    it('should return hasData: true when there are players', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getPlayers.mockResolvedValue([mockPlayer]);
      mockLocal.getGames.mockResolvedValue({});

      const result = await hasLocalDataToMigrate();

      expect(result.hasData).toBe(true);
      expect(result.checkFailed).toBe(false);
    });

    it('should return hasData: true when there are games', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getPlayers.mockResolvedValue([]);
      mockLocal.getGames.mockResolvedValue({ 'game-1': mockGame });

      const result = await hasLocalDataToMigrate();

      expect(result.hasData).toBe(true);
      expect(result.checkFailed).toBe(false);
    });

    it('should return hasData: false when there is no data', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getPlayers.mockResolvedValue([]);
      mockLocal.getGames.mockResolvedValue({});
      mockLocal.getTeams.mockResolvedValue([]);
      mockLocal.getSeasons.mockResolvedValue([]);
      mockLocal.getTournaments.mockResolvedValue([]);
      mockLocal.getAllPersonnel.mockResolvedValue([]);

      const result = await hasLocalDataToMigrate();

      expect(result.hasData).toBe(false);
      expect(result.checkFailed).toBe(false);
    });

    /** @critical r30: a coach who uses only Treenit still has data to move */
    it('counts the training planner: only drills, or only practices, is data', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getPlayers.mockResolvedValue([]);
      mockLocal.getGames.mockResolvedValue({});
      mockLocal.getTeams.mockResolvedValue([]);
      mockLocal.getSeasons.mockResolvedValue([]);
      mockLocal.getTournaments.mockResolvedValue([]);
      mockLocal.getAllPersonnel.mockResolvedValue([]);
      expect((await hasLocalDataToMigrate()).hasData).toBe(false);
      mockLocal.getDrills.mockResolvedValue([{ id: 'drill_1' } as never]);
      expect((await hasLocalDataToMigrate()).hasData).toBe(true);

      mockLocal.getDrills.mockResolvedValue([]);
      mockLocal.getTrainingSessions.mockResolvedValue([{ id: 'session_1' } as never]);
      expect((await hasLocalDataToMigrate()).hasData).toBe(true);
    });

    it('should return checkFailed: true on error', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.initialize.mockRejectedValue(new Error('Init failed'));

      const result = await hasLocalDataToMigrate();

      expect(result.checkFailed).toBe(true);
      expect(result.error).toBe('Init failed');
    });
  });

  describe('getLocalDataSummary', () => {
    it('should return correct counts', async () => {
      createMockLocalStore();

      const summary = await getLocalDataSummary();

      expect(summary.players).toBe(1);
      expect(summary.teams).toBe(1);
      expect(summary.seasons).toBe(1);
      expect(summary.tournaments).toBe(1);
      expect(summary.games).toBe(1);
      expect(summary.personnel).toBe(1);
      expect(summary.teamRosters).toBe(1);
      expect(summary.settings).toBe(true);
    });

    /** r30: the pre-sign-in offer counts these; only drills must still be offered */
    it('counts drills and practices', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getDrills.mockResolvedValue([{ id: 'drill_1' }, { id: 'drill_2' }] as never);
      mockLocal.getTrainingSessions.mockResolvedValue([{ id: 'session_1' }] as never);

      const summary = await getLocalDataSummary();

      expect(summary.drills).toBe(2);
      expect(summary.trainingSessions).toBe(1);
    });

    it('should count team roster entries correctly', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getAllTeamRosters.mockResolvedValue({
        'team-1': [
          { id: 'player-1', name: 'P1' },
          { id: 'player-2', name: 'P2' },
          { id: 'player-3', name: 'P3' },
        ] as TeamPlayer[],
        'team-2': [
          { id: 'player-4', name: 'P4' },
          { id: 'player-5', name: 'P5' },
        ] as TeamPlayer[],
      });

      const summary = await getLocalDataSummary();

      expect(summary.teamRosters).toBe(5);
    });

    it('should count player adjustments across all players', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getPlayers.mockResolvedValue([
        { id: 'player-1', name: 'P1' },
        { id: 'player-2', name: 'P2' },
      ] as Player[]);
      // Use getAllPlayerAdjustments mock (batch method used since N+1 fix)
      const adjustmentMap = new Map();
      adjustmentMap.set('player-1', [{ id: 'adj-1' }, { id: 'adj-2' }]);
      adjustmentMap.set('player-2', [{ id: 'adj-3' }]);
      mockLocal.getAllPlayerAdjustments.mockResolvedValue(adjustmentMap);

      const summary = await getLocalDataSummary();

      expect(summary.playerAdjustments).toBe(3);
    });
  });

  describe('MIGRATION_MESSAGES', () => {
    it('should have all required message keys', () => {
      expect(MIGRATION_MESSAGES.PREPARING).toBeDefined();
      expect(MIGRATION_MESSAGES.EXPORTING).toBeDefined();
      expect(MIGRATION_MESSAGES.VALIDATING).toBeDefined();
      expect(MIGRATION_MESSAGES.UPLOADING).toBeDefined();
      expect(MIGRATION_MESSAGES.VERIFYING).toBeDefined();
      expect(MIGRATION_MESSAGES.SUCCESS).toBeDefined();
      expect(MIGRATION_MESSAGES.PARTIAL_FAILURE).toBeDefined();
      expect(MIGRATION_MESSAGES.VERIFICATION_FAILED).toBeDefined();
      expect(MIGRATION_MESSAGES.NETWORK_ERROR).toBeDefined();
    });
  });

  describe('isMigrationRunning', () => {
    it('should return false when no migration is in progress', () => {
      // After jest.clearAllMocks() and any completed migration, should be false
      expect(isMigrationRunning()).toBe(false);
    });
  });

  describe('concurrent migration prevention (Promise deduplication)', () => {
    it('should return same promise for concurrent calls (deduplication)', async () => {
      createMockLocalStore();
      const mockCloud = createMockCloudStore();

      // Delay the upsertPlayer to simulate long-running migration
      let resolveUpsertPlayer: () => void;
      const upsertPlayerPromise = new Promise<typeof mockPlayer>((resolve) => {
        resolveUpsertPlayer = () => resolve(mockPlayer);
      });
      mockCloud.upsertPlayer.mockReturnValue(upsertPlayerPromise);

      // Start first migration (it will hang on upsertPlayer)
      const migration1Promise = migrateLocalToCloud(() => {});

      // Start second migration immediately - should wait for first
      const migration2Promise = migrateLocalToCloud(() => {});

      // Complete the migration
      resolveUpsertPlayer!();

      // Both promises should resolve to the same successful result
      const [result1, result2] = await Promise.all([migration1Promise, migration2Promise]);

      expect(result1.success).toBe(true);
      expect(result2.success).toBe(true);
      // Both should have same counts (same migration)
      expect(result1.migrated.players).toBe(result2.migrated.players);
    });

    it('should reset promise after migration completes (allows new migration)', async () => {
      createMockLocalStore();
      const mockCloud = createMockCloudStore();

      // Suppress expected console.error for this test
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      // First migration will fail
      mockCloud.upsertPlayer.mockRejectedValueOnce(new Error('Test error'));

      const result1 = await migrateLocalToCloud(() => {});
      expect(result1.success).toBe(false);

      // Promise should be reset - second migration should start fresh. The failed run
      // uploaded nothing, so the cloud is still empty when the retry checks it.
      mockCloud.upsertPlayer.mockResolvedValue(mockPlayer);
      createMockCloudStore();
      const result2 = await migrateLocalToCloud(() => {});

      // Second migration should succeed (new migration, not waiting for old one)
      expect(result2.success).toBe(true);
      // Should have migrated players (proves it ran a new migration)
      expect(result2.migrated.players).toBe(1);

      errorSpy.mockRestore();
    });
  });

  describe('verification with pre-existing cloud data', () => {
    it('should add warning when cloud has pre-existing data', async () => {
      createMockLocalStore();
      createMockCloudStore();

      // Pre-migration counts return 1 (simulating pre-existing cloud data)
      // Post-migration counts return 2 (1 pre-existing + 1 uploaded)
      let callCount = 0;
      mockSupabaseClient.from.mockImplementation(() => ({
        select: jest.fn().mockImplementation(() => {
          callCount++;
          // First 6 calls (pre-migration) return 1, next 6 (post-migration) return 2
          const count = callCount <= 6 ? 1 : 2;
          return Promise.resolve({ count, error: null });
        }),
      }));

      const result = await migrateLocalToCloud(() => {});

      // Migration should succeed
      expect(result.success).toBe(true);
      // Should have warning about pre-existing data
      expect(result.warnings.some((w) => w.includes('pre-existing'))).toBe(true);
    });
  });

  describe('replace mode', () => {
    it('does not read the cloud versions: the cloud was just cleared', async () => {
      createMockLocalStore();
      const mockCloud = createMockCloudStore();
      await migrateLocalToCloud(() => {}, 'replace');
      expect(mockCloud.getAllPlayerAdjustments).not.toHaveBeenCalled();
    });

    it('should clear cloud data before upload in replace mode', async () => {
      createMockLocalStore();
      const mockCloud = createMockCloudStore();

      const result = await migrateLocalToCloud(() => {}, 'replace');

      // clearAllUserData should be called before upload
      expect(mockCloud.clearAllUserData).toHaveBeenCalled();

      // Migration should succeed
      expect(result.success).toBe(true);

      // Should have CLOUD_CLEARED warning indicating clear happened
      expect(result.warnings).toContain('CLOUD_CLEARED');

      // Verify upload methods were called after clear
      expect(mockCloud.upsertPlayer).toHaveBeenCalled();
    });

    it('should not clear cloud data in merge mode (default)', async () => {
      createMockLocalStore();
      const mockCloud = createMockCloudStore();

      const result = await migrateLocalToCloud(() => {}, 'merge');

      // clearAllUserData should NOT be called in merge mode
      expect(mockCloud.clearAllUserData).not.toHaveBeenCalled();

      // Migration should succeed
      expect(result.success).toBe(true);

      // Should NOT have CLOUD_CLEARED warning
      expect(result.warnings).not.toContain('CLOUD_CLEARED');
    });

    it('should abort migration if clear fails in replace mode', async () => {
      createMockLocalStore();
      const mockCloud = createMockCloudStore();

      // Suppress expected console.error for this test
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      // Mock clearAllUserData to throw network error
      mockCloud.clearAllUserData.mockRejectedValue(new Error('Network error during clear'));

      const result = await migrateLocalToCloud(() => {}, 'replace');

      // Migration should fail
      expect(result.success).toBe(false);
      expect(result.errors[0]).toContain('Failed to clear existing cloud data');
      expect(result.errors[0]).toContain('Network error during clear');

      // Verify no data was uploaded (migration aborted early)
      expect(mockCloud.upsertPlayer).not.toHaveBeenCalled();
      expect(mockCloud.saveGame).not.toHaveBeenCalled();

      errorSpy.mockRestore();
    });

    it('should include clearing stage in progress updates for replace mode', async () => {
      createMockLocalStore();
      createMockCloudStore();

      const stages: string[] = [];
      const onProgress = (progress: MigrationProgress) => {
        if (!stages.includes(progress.stage)) {
          stages.push(progress.stage);
        }
      };

      await migrateLocalToCloud(onProgress, 'replace');

      // Should include clearing stage
      expect(stages).toContain('clearing');
    });
  });

  /**
   * @critical - regression guard for the same defect fixed in
   * reverseMigrationService. LocalDataStore.close() closes the process-wide
   * cached adapter for the user, or clears the global cache when built without
   * a userId. A transient store closing it mid-session leaves the app's own
   * DataStore reading through a closed connection until the page reloads -
   * which showed up as an app with none of the coach's data in it.
   */
  describe('the shared IndexedDB adapter', () => {
    /**
     * The worst of the three: a READ-ONLY check that runs on every sign-in
     * (page.tsx), from CloudSyncSection and from clearLocalData. It was never
     * even writing.
     */
    it('is not closed by hasLocalDataToMigrate', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getPlayers.mockResolvedValue([mockPlayer]);
      mockLocal.getGames.mockResolvedValue({});

      await hasLocalDataToMigrate();

      expect(mockLocal.close).not.toHaveBeenCalled();
    });

    it('is not closed when that check finds nothing', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getPlayers.mockResolvedValue([]);
      mockLocal.getGames.mockResolvedValue({});

      await hasLocalDataToMigrate();

      expect(mockLocal.close).not.toHaveBeenCalled();
    });

    /** Nor when it fails - the finally block was the whole problem. */
    it('is not closed when that check throws', async () => {
      const mockLocal = createMockLocalStore();
      mockLocal.getPlayers.mockRejectedValue(new Error('storage unavailable'));

      await hasLocalDataToMigrate();

      expect(mockLocal.close).not.toHaveBeenCalled();
    });

    /**
     * Built without a userId, so close() took the other branch entirely:
     * clearAdapterCacheWithCleanup(), which closes and clears the GLOBAL
     * adapter cache that local-mode users run on.
     */
    it('is not closed by getLocalDataSummary', async () => {
      const mockLocal = createMockLocalStore();

      await getLocalDataSummary();

      expect(mockLocal.close).not.toHaveBeenCalled();
    });

    /**
     * The third fixed site, reached through the exported entry point. Covered
     * because two of three would leave the one call site that actually writes
     * free to reintroduce the bug.
     */
    it('is not closed by migrateLocalToCloud', async () => {
      const mockLocal = createMockLocalStore();
      createMockCloudStore();

      await migrateLocalToCloud(() => {});

      expect(mockLocal.close).not.toHaveBeenCalled();
    });

    /** The cloud store is still closed: its client is a singleton it leaves alone. */
    it('does not stop the cloud store being closed', async () => {
      createMockLocalStore();
      const mockCloud = createMockCloudStore();

      await migrateLocalToCloud(() => {});

      expect(mockCloud.close).toHaveBeenCalled();
    });
  });
});
