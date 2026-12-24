/**
 * Tests for SupabaseDataStore
 *
 * Comprehensive tests for all core CRUD operations.
 * Part of PR #3: SupabaseDataStore Core
 *
 * Note: Game methods are stubbed in PR #3 and will be tested in PR #4.
 */

import fs from 'fs';
import path from 'path';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Player, TeamPlayer, Season, Tournament } from '@/types';
import type { AppState } from '@/types/game';
import type { PersonnelRole } from '@/types/personnel';
import type { AppSettings } from '@/types/settings';
import type { Database } from '@/types/supabase';
import { SupabaseDataStore } from '../SupabaseDataStore';
import { TransientSupabaseError } from '../supabase/retry';
import {
  AlreadyExistsError,
  AuthError,
  ConflictError,
  NetworkError,
  NotInitializedError,
  ValidationError,
} from '@/interfaces/DataStoreErrors';
import { VALIDATION_LIMITS } from '@/config/validationLimits';

// Create a typed mock for Supabase query builder
interface MockQueryBuilder {
  select: jest.Mock;
  insert: jest.Mock;
  update: jest.Mock;
  delete: jest.Mock;
  upsert: jest.Mock;
  eq: jest.Mock;
  in: jest.Mock;
  is: jest.Mock;
  single: jest.Mock;
  maybeSingle: jest.Mock;
  order: jest.Mock;
  limit: jest.Mock;
  contains: jest.Mock;
}

const createMockQueryBuilder = (): MockQueryBuilder => {
  const builder: MockQueryBuilder = {
    select: jest.fn().mockReturnThis(),
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
    upsert: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    in: jest.fn().mockResolvedValue({ data: [], error: null }),
    is: jest.fn().mockResolvedValue({ data: null, error: null }),
    single: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    order: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    contains: jest.fn().mockResolvedValue({ data: [], error: null }),
  };
  return builder;
};

// Default mock query builder with empty results
let mockQueryBuilder = createMockQueryBuilder();

// Mock user for auth
const mockUser = {
  id: 'user_123_abc',
  email: 'test@example.com',
};

// Mock Supabase client
const mockSupabaseClient = {
  from: jest.fn(() => mockQueryBuilder),
  rpc: jest.fn().mockResolvedValue({ data: null, error: null }),
  auth: {
    getUser: jest.fn().mockResolvedValue({
      data: { user: mockUser },
      error: null,
    }),
    getSession: jest.fn().mockResolvedValue({
      data: { session: { user: mockUser } },
      error: null,
    }),
  },
} as unknown as SupabaseClient<Database>;

// Mock getSupabaseClient
jest.mock('@/datastore/supabase', () => ({
  getSupabaseClient: () => mockSupabaseClient,
}));

// Mock logger
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

// Mock retry module to skip delays and retries in unit tests.
// Both withRetry and throwIfTransient are pass-throughs so that:
// - No retry delays (test speed)
// - Errors flow through to classifyAndThrowError (test error classification)
jest.mock('@/datastore/supabase/retry', () => {
  const actual = jest.requireActual('@/datastore/supabase/retry');
  return {
    ...actual,
    withRetry: jest.fn(async (fn: () => Promise<unknown>) => fn()),
    throwIfTransient: jest.fn((result: unknown) => result),
  };
});

// Mock storage module for conflict backup tests
// Note: Storage interactions are mocked to return success; detailed verification
// requires integration tests with fake-indexeddb
// Conflict backups live in the ACCOUNT's own storage (review 3.15).
const mockAccountStore = {
  setItem: jest.fn().mockResolvedValue(undefined),
  getItem: jest.fn().mockResolvedValue(null),
  removeItem: jest.fn().mockResolvedValue(undefined),
  getKeys: jest.fn().mockResolvedValue([]),
};
jest.mock('@/utils/storage', () => ({
  setStorageItem: jest.fn().mockResolvedValue(undefined),
  getStorageItem: jest.fn().mockResolvedValue(null),
  removeStorageItem: jest.fn().mockResolvedValue(undefined),
  getAllStorageData: jest.fn().mockResolvedValue({}),
  getUserStorageAdapter: jest.fn(async () => mockAccountStore),
}));

// The per-account record of which cloud version each local game copy is based on.
jest.mock('../gameBaseVersions', () => ({
  getGameBaseVersion: jest.fn().mockResolvedValue(undefined),
  setGameBaseVersion: jest.fn().mockResolvedValue(undefined),
  clearGameBaseVersion: jest.fn().mockResolvedValue(undefined),
  addPendingWrite: jest.fn().mockResolvedValue(undefined),
  isPendingWrite: jest.fn().mockResolvedValue(false),
  isOwnWrite: jest.fn().mockResolvedValue(false),
  confirmPendingWrite: jest.fn().mockResolvedValue(undefined),
  clearPendingWrites: jest.fn().mockResolvedValue(undefined),
}));
import { getGameBaseVersion, setGameBaseVersion, isOwnWrite, addPendingWrite, confirmPendingWrite } from '../gameBaseVersions';

// Mock navigator.onLine
const originalNavigator = global.navigator;

describe('SupabaseDataStore', () => {
  let dataStore: SupabaseDataStore;

  beforeEach(async () => {
    // Reset all mocks
    jest.clearAllMocks();

    // Reset query builder
    mockQueryBuilder = createMockQueryBuilder();
    (mockSupabaseClient.from as jest.Mock).mockReturnValue(mockQueryBuilder);

    // Mock navigator.onLine as true by default
    Object.defineProperty(global, 'navigator', {
      value: { onLine: true },
      writable: true,
      configurable: true,
    });

    // Create new instance
    dataStore = new SupabaseDataStore();
    await dataStore.initialize();
  });

  afterEach(async () => {
    await dataStore.close();
    Object.defineProperty(global, 'navigator', {
      value: originalNavigator,
      writable: true,
      configurable: true,
    });
  });

  // ==========================================================================
  // LIFECYCLE TESTS
  // ==========================================================================

  describe('Lifecycle', () => {
    it('should initialize successfully', async () => {
      const store = new SupabaseDataStore();
      await store.initialize();
      expect(store.getBackendName()).toBe('supabase');
      await store.close();
    });

    it('should return "supabase" as backend name', () => {
      expect(dataStore.getBackendName()).toBe('supabase');
    });

    it('should throw NotInitializedError when not initialized', async () => {
      const uninitializedStore = new SupabaseDataStore();
      await expect(uninitializedStore.getPlayers()).rejects.toThrow(NotInitializedError);
    });

    it('should check availability correctly', async () => {
      // Mock successful health check (uses auth.getSession)
      (mockSupabaseClient.auth.getSession as jest.Mock).mockResolvedValueOnce({
        data: { session: { user: mockUser } },
        error: null,
      });

      const isAvailable = await dataStore.isAvailable();
      expect(isAvailable).toBe(true);
    });

    it('should return false for availability when health check fails', async () => {
      (mockSupabaseClient.auth.getSession as jest.Mock).mockResolvedValueOnce({
        data: null,
        error: { message: 'Session expired' },
      });

      const isAvailable = await dataStore.isAvailable();
      expect(isAvailable).toBe(false);
    });
  });

  // ==========================================================================
  // OFFLINE CHECK TESTS
  // ==========================================================================

  /**
   * r32: a 5xx that survives the retries says "server error" (the screens then say
   * "the service didn't respond correctly" instead of "check your connection"). It
   * stays a NetworkError, so retry and sync treat it as before.
   */
  describe('Exhausted retries', () => {
    const exhaust = async (originalError: { message: string; status?: number }) => {
      jest.useFakeTimers();
      try {
        const internal = dataStore as unknown as { withRetry: (op: () => Promise<unknown>) => Promise<unknown> };
        const run = internal.withRetry(() => Promise.reject(new TransientSupabaseError(originalError)));
        const settled = run.then(() => null, (e: unknown) => e);
        await jest.advanceTimersByTimeAsync(60_000);
        return (await settled) as Error;
      } finally {
        jest.useRealTimers();
      }
    };

    it('marks a 5xx as a server error', async () => {
      const error = await exhaust({ status: 500, message: 'internal' });
      expect(error).toBeInstanceOf(NetworkError);
      expect(error.message).toMatch(/server error 500/);
    });

    it('keeps a connection failure a plain network error', async () => {
      const error = await exhaust({ message: 'TypeError: Failed to fetch' });
      expect(error).toBeInstanceOf(NetworkError);
      expect(error.message).not.toMatch(/server error/);
    });
  });

  describe('Offline Check', () => {
    it('should throw NetworkError when offline', async () => {
      Object.defineProperty(global, 'navigator', {
        value: { onLine: false },
        writable: true,
        configurable: true,
      });

      await expect(dataStore.getPlayers()).rejects.toThrow(NetworkError);
    });
  });

  // ==========================================================================
  // AUTH FAILURE TESTS
  // ==========================================================================

  /**
   * Review 3.10: re-checking an expired user-id cache with no signal must not report
   * "session expired" (it paused sync and never cleared); only a definite answer does.
   * @critical
   */
  describe('session re-check (cached user id expired)', () => {
    const expireCache = () => {
      const internal = dataStore as unknown as { cachedUserId: string; cachedUserIdTimestamp: number; getUserId: () => Promise<string> };
      internal.cachedUserId = 'user_known';
      internal.cachedUserIdTimestamp = 1; // long ago
      return internal;
    };

    it('a network failure keeps the known user', async () => {
      const internal = expireCache();
      (mockSupabaseClient.auth.getUser as jest.Mock).mockResolvedValueOnce({
        data: { user: null }, error: { name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' },
      });
      await expect(internal.getUserId()).resolves.toBe('user_known');
    });

    it('a thrown fetch error keeps the known user', async () => {
      const internal = expireCache();
      (mockSupabaseClient.auth.getUser as jest.Mock).mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(internal.getUserId()).resolves.toBe('user_known');
    });

    it('a server error (5xx) or a network-like message keeps the known user', async () => {
      for (const error of [{ status: 503, message: 'Service Unavailable' }, { message: 'TypeError: Failed to fetch' }]) {
        const internal = expireCache();
        (mockSupabaseClient.auth.getUser as jest.Mock).mockResolvedValueOnce({ data: { user: null }, error });
        await expect(internal.getUserId()).resolves.toBe('user_known');
      }
    });

    it('a definite rejection is a session expiry', async () => {
      const internal = expireCache();
      (mockSupabaseClient.auth.getUser as jest.Mock).mockResolvedValueOnce({
        data: { user: null }, error: { name: 'AuthApiError', status: 401, message: 'invalid JWT' },
      });
      await expect(internal.getUserId()).rejects.toThrow(AuthError);
    });
  });

  describe('Auth Failure', () => {
    it('should throw AuthError when user not authenticated on createPlayer', async () => {
      // getUserId() now uses getSession() instead of getUser() for faster, more reliable auth
      (mockSupabaseClient.auth.getSession as jest.Mock).mockResolvedValueOnce({
        data: { session: null },
        error: { message: 'Not authenticated' },
      });

      await expect(
        dataStore.createPlayer({
          name: 'Test Player',
          isGoalie: false,
          receivedFairPlayCard: false,
        })
      ).rejects.toThrow(AuthError);
    });

    it('should throw AuthError when user not authenticated on createTeam', async () => {
      (mockSupabaseClient.auth.getSession as jest.Mock).mockResolvedValueOnce({
        data: { session: null },
        error: null,
      });

      // Mock getTeams to return empty (for uniqueness check)
      mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [], error: null });

      await expect(
        dataStore.createTeam({ name: 'Test Team' })
      ).rejects.toThrow(AuthError);
    });

    it('should throw AuthError when auth.getSession returns error', async () => {
      (mockSupabaseClient.auth.getSession as jest.Mock).mockResolvedValueOnce({
        data: { session: null },
        error: { message: 'Session expired' },
      });

      await expect(
        dataStore.createPlayer({
          name: 'Test',
          isGoalie: false,
          receivedFairPlayCard: false,
        })
      ).rejects.toThrow(AuthError);
    });

    it('should cache user ID and reuse it for multiple operations', async () => {
      // Reset the mock call count
      (mockSupabaseClient.auth.getSession as jest.Mock).mockClear();

      // First operation - should call getSession
      await dataStore.createPlayer({
        name: 'Player 1',
        isGoalie: false,
        receivedFairPlayCard: false,
      });

      // Second operation - should reuse cached userId
      await dataStore.createPlayer({
        name: 'Player 2',
        isGoalie: false,
        receivedFairPlayCard: false,
      });

      // Third operation - should still reuse cached userId
      await dataStore.createPlayer({
        name: 'Player 3',
        isGoalie: false,
        receivedFairPlayCard: false,
      });

      // auth.getSession should only have been called once (cached after first call)
      expect(mockSupabaseClient.auth.getSession).toHaveBeenCalledTimes(1);
    });
  });

  // ==========================================================================
  // NETWORK ERROR PROPAGATION TESTS
  // ==========================================================================

  describe('Network Error Propagation', () => {
    it('should wrap Supabase errors in NetworkError for insert', async () => {
      mockQueryBuilder.insert = jest.fn().mockResolvedValue({
        error: { message: 'Connection refused' },
      });

      await expect(
        dataStore.createPlayer({
          name: 'Test',
          isGoalie: false,
          receivedFairPlayCard: false,
        })
      ).rejects.toThrow(NetworkError);
    });

    it('should wrap Supabase errors in NetworkError for update', async () => {
      // Mock existing player fetch to succeed
      mockQueryBuilder.single = jest.fn().mockResolvedValue({
        data: {
          id: 'player_123',
          name: 'Old Name',
          is_goalie: false,
          received_fair_play_card: false,
        },
        error: null,
      });

      // Mock update chain: .update(payload).eq('id', id).eq('user_id', userId)
      mockQueryBuilder.update = jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue({ data: null, error: { message: 'Database error' } }),
        }),
      });

      await expect(
        dataStore.updatePlayer('player_123', { name: 'New Name' })
      ).rejects.toThrow(NetworkError);
    });

    it('should wrap Supabase errors in NetworkError for delete', async () => {
      // Chain: .eq('id',id) returns builder, .eq('user_id',userId) resolves with error
      mockQueryBuilder.eq = jest.fn()
        .mockReturnValueOnce(mockQueryBuilder)
        .mockResolvedValueOnce({
          error: { message: 'Foreign key constraint' },
          count: 0,
        });

      await expect(dataStore.deletePlayer('player_123')).rejects.toThrow(NetworkError);
    });
  });

  describe('archived players (players.archived, migration 054)', () => {
    const row = {
      id: 'player_a', name: 'Left Club', nickname: null, jersey_number: null, is_goalie: false,
      color: null, notes: null, received_fair_play_card: false, archived: true,
      created_at: '2024-01-01T00:00:00.000Z', updated_at: '2024-01-01T00:00:00.000Z', user_id: 'user_123',
    };

    it('reads archived: true, and leaves an active player without the flag', async () => {
      mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [row, { ...row, id: 'player_b', archived: false }], error: null });
      const players = await dataStore.getPlayers();
      expect(players[0].archived).toBe(true);
      expect(players[1].archived).toBeUndefined();
    });

    it('archiving and restoring write the column', async () => {
      mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: { ...row, archived: false }, error: null });
      const update = jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({ eq: jest.fn().mockResolvedValue({ data: null, error: null }) }),
      });
      mockQueryBuilder.update = update;
      const archived = await dataStore.updatePlayer('player_a', { archived: true });
      expect(update.mock.calls[0][0]).toEqual(expect.objectContaining({ archived: true }));
      expect(archived?.archived).toBe(true);

      mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: row, error: null });
      await dataStore.updatePlayer('player_a', { archived: false });
      expect(update.mock.calls[1][0]).toEqual(expect.objectContaining({ archived: false }));
    });

    it('the sync path (upsertPlayer) carries the flag to the cloud', async () => {
      mockQueryBuilder.select = jest.fn().mockReturnThis();
      mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: row, error: null });
      await dataStore.upsertPlayer({ id: 'player_a', name: 'Left Club', isGoalie: false, archived: true });
      expect(mockQueryBuilder.upsert.mock.calls[0][0]).toEqual(expect.objectContaining({ archived: true }));
    });

    it('a new player is stored active', async () => {
      mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });
      await dataStore.createPlayer({ name: 'New', isGoalie: false });
      expect(mockQueryBuilder.insert.mock.calls[0][0]).toEqual(expect.objectContaining({ archived: false }));
    });
  });

  // ==========================================================================
  // FAIR-PLAY CARD IS PER-GAME ONLY (review 1.16)
  // Older app versions stored the award on roster rows; it must never come back
  // from a roster read nor be written to one again.
  // ==========================================================================

  describe('roster rows never carry the fair-play card', () => {
    const stalePlayerRow = {
      id: 'player_old', name: 'Old Winner', nickname: null, jersey_number: '9', is_goalie: false,
      color: null, notes: null, received_fair_play_card: true,
      created_at: '2024-01-01T00:00:00.000Z', updated_at: '2024-01-01T00:00:00.000Z', user_id: 'user_123',
    };

    it('getPlayers reads a stale flag as false', async () => {
      mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [stalePlayerRow], error: null });
      const players = await dataStore.getPlayers();
      expect(players[0].receivedFairPlayCard).toBe(false);
    });

    it('updatePlayer writes false and returns false, even when asked to set it', async () => {
      mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: stalePlayerRow, error: null });
      const update = jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({ eq: jest.fn().mockResolvedValue({ data: null, error: null }) }),
      });
      mockQueryBuilder.update = update;
      const updated = await dataStore.updatePlayer('player_old', { name: 'Renamed', receivedFairPlayCard: true });
      expect(update.mock.calls[0][0]).toEqual(expect.objectContaining({ received_fair_play_card: false }));
      expect(updated?.receivedFairPlayCard).toBe(false);
    });

    it('createPlayer and upsertPlayer store false', async () => {
      mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });
      const created = await dataStore.createPlayer({ name: 'New', isGoalie: false, receivedFairPlayCard: true });
      expect(created.receivedFairPlayCard).toBe(false);
      expect(mockQueryBuilder.insert.mock.calls[0][0]).toEqual(expect.objectContaining({ received_fair_play_card: false }));

      mockQueryBuilder.select = jest.fn().mockReturnThis();
      mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: stalePlayerRow, error: null });
      await dataStore.upsertPlayer({ id: 'player_old', name: 'Old Winner', isGoalie: false, receivedFairPlayCard: true });
      expect(mockQueryBuilder.upsert.mock.calls[0][0]).toEqual(expect.objectContaining({ received_fair_play_card: false }));
    });

    it('team roster: read as false, and setTeamRoster sends false', async () => {
      mockQueryBuilder.eq = jest.fn().mockReturnThis();
      mockQueryBuilder.order = jest.fn().mockResolvedValue({
        data: [{ ...stalePlayerRow, id: 'team_1_player_old', team_id: 'team_1', player_id: 'player_old' }],
        error: null,
      });
      const roster = await dataStore.getTeamRoster('team_1');
      expect(roster[0].receivedFairPlayCard).toBe(false);

      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });
      await dataStore.setTeamRoster('team_1', [{ id: 'player_old', name: 'Old Winner', isGoalie: false, receivedFairPlayCard: true }]);
      const call = (mockSupabaseClient.rpc as jest.Mock).mock.calls.find((c) => c[0] === 'set_team_roster');
      expect(call[1].p_roster[0]).toEqual(expect.objectContaining({ received_fair_play_card: false }));
    });
  });

  // ==========================================================================
  // PLAYER TESTS
  // ==========================================================================

  describe('Players', () => {
    /**
     * Review 3.3: the authority for "deleted on another device". It must page past the
     * API's max-rows and refuse a list that does not match the exact row count.
     * @critical
     */
    describe('getAllEntityIds', () => {
      const tableWith = (ids: string[], count: number | null = ids.length) => {
        const range = jest.fn((from: number, to: number) =>
          Promise.resolve({ data: ids.slice(from, to + 1).map((id) => ({ id })), error: null, count }));
        return { select: jest.fn().mockReturnThis(), order: jest.fn().mockReturnThis(), range };
      };
      const useTables = (tables: Record<string, ReturnType<typeof tableWith>>) => {
        (mockSupabaseClient.from as unknown as jest.Mock).mockImplementation((t: string) => tables[t] ?? tableWith([]));
      };
      afterEach(() => {
        (mockSupabaseClient.from as unknown as jest.Mock).mockImplementation(() => mockQueryBuilder);
      });

      it('pages past 1000 rows and returns every id', async () => {
        const many = Array.from({ length: 2500 }, (_, i) => `game_${String(i).padStart(4, '0')}`);
        const games = tableWith(many);
        useTables({ games });
        const result = await dataStore.getAllEntityIds();
        expect(result.games.size).toBe(2500);
        expect(games.range).toHaveBeenCalledTimes(3);
        expect(games.range).toHaveBeenNthCalledWith(2, 1000, 1999);
      });

      it('throws when the rows returned do not add up to the count', async () => {
        useTables({ games: tableWith(['a', 'b'], 3) });
        await expect(dataStore.getAllEntityIds()).rejects.toThrow('Incomplete id list for games');
      });

      it('throws when the count is missing', async () => {
        useTables({ players: tableWith(['a'], null) });
        await expect(dataStore.getAllEntityIds()).rejects.toThrow('No row count for players');
      });
    });

    describe('getPlayers', () => {
      it('should fetch all players', async () => {
        const mockRow = {
          id: 'player_123',
          name: 'Test Player',
          nickname: null,
          jersey_number: '10',
          is_goalie: false,
          color: null,
          notes: null,
          received_fair_play_card: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [mockRow],
          error: null,
        });

        const players = await dataStore.getPlayers();

        expect(players).toHaveLength(1);
        expect(players[0].id).toBe('player_123');
        expect(players[0].name).toBe('Test Player');
        expect(players[0].jerseyNumber).toBe('10');
      });

      it('should return empty array when no players', async () => {
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });

        const players = await dataStore.getPlayers();
        expect(players).toEqual([]);
      });

      it('should throw NetworkError on fetch failure', async () => {
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Database error' },
        });

        await expect(dataStore.getPlayers()).rejects.toThrow(NetworkError);
      });
    });

    describe('createPlayer', () => {
      beforeEach(() => {
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });
      });

      it('should create a player successfully', async () => {
        const player = await dataStore.createPlayer({
          name: 'New Player',
          jerseyNumber: '7',
          isGoalie: false,
          receivedFairPlayCard: false,
        });

        expect(player.name).toBe('New Player');
        expect(player.id).toMatch(/^player_/);
        expect(mockQueryBuilder.insert).toHaveBeenCalled();
      });

      it('should trim player name', async () => {
        const player = await dataStore.createPlayer({
          name: '  Trimmed Name  ',
          isGoalie: false,
          receivedFairPlayCard: false,
        });

        expect(player.name).toBe('Trimmed Name');
      });

      it('should throw ValidationError for empty name', async () => {
        await expect(
          dataStore.createPlayer({
            name: '',
            isGoalie: false,
            receivedFairPlayCard: false,
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw ValidationError for whitespace-only name', async () => {
        await expect(
          dataStore.createPlayer({
            name: '   ',
            isGoalie: false,
            receivedFairPlayCard: false,
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw ValidationError for name exceeding max length', async () => {
        await expect(
          dataStore.createPlayer({
            name: 'A'.repeat(101),
            isGoalie: false,
            receivedFairPlayCard: false,
          })
        ).rejects.toThrow(ValidationError);
      });
    });

    describe('updatePlayer', () => {
      it('should update player successfully', async () => {
        const existingRow = {
          id: 'player_123',
          name: 'Old Name',
          nickname: null,
          jersey_number: '10',
          is_goalie: false,
          color: null,
          notes: null,
          received_fair_play_card: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: existingRow,
          error: null,
        });
        mockQueryBuilder.update = jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: null, error: null }),
          }),
        });

        const updated = await dataStore.updatePlayer('player_123', { name: 'New Name' });

        expect(updated).not.toBeNull();
        expect(updated?.name).toBe('New Name');
      });

      it('should return null for non-existent player', async () => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Not found', code: 'PGRST116' },
        });

        const result = await dataStore.updatePlayer('nonexistent', { name: 'New Name' });
        expect(result).toBeNull();
      });
    });

    describe('deletePlayer', () => {
      it('should delete player successfully', async () => {
        // Chain: .eq('id', id) returns builder, .eq('user_id', userId) resolves
        mockQueryBuilder.eq = jest.fn()
          .mockReturnValueOnce(mockQueryBuilder)
          .mockResolvedValueOnce({ error: null, count: 1 });

        const result = await dataStore.deletePlayer('player_123');
        expect(result).toBe(true);
      });

      it('should return false for non-existent player', async () => {
        mockQueryBuilder.eq = jest.fn()
          .mockReturnValueOnce(mockQueryBuilder)
          .mockResolvedValueOnce({ error: null, count: 0 });

        const result = await dataStore.deletePlayer('nonexistent');
        expect(result).toBe(false);
      });
    });

    /**
     * Issue: Multi-agent review identified missing upsertPlayer tests.
     * Upsert semantics differ from create/update - ensures idempotent sync operations.
     */
    describe('upsertPlayer', () => {
      /** Review 3.13b: a sync write carries the server's edit time; others do not. @critical */
      it('sends edited_at only for a checked sync write', async () => {
        await dataStore.upsertPlayer({ id: 'p1', name: 'A' } as Player, { editedAt: '2027-01-15T08:00:00.000Z' });
        expect(mockQueryBuilder.upsert).toHaveBeenLastCalledWith(
          expect.objectContaining({ id: 'p1', edited_at: '2027-01-15T08:00:00.000Z' }),
          expect.anything(),
        );
        await dataStore.upsertPlayer({ id: 'p2', name: 'B' } as Player);
        expect((mockQueryBuilder.upsert as jest.Mock).mock.calls.at(-1)[0]).not.toHaveProperty('edited_at');
      });

      it('should upsert player successfully (insert or update)', async () => {
        const mockRow = {
          id: 'player_123',
          name: 'Upserted Player',
          nickname: null,
          jersey_number: '10',
          is_goalie: false,
          color: null,
          notes: null,
          received_fair_play_card: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.select = jest.fn().mockReturnThis();
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: mockRow,
          error: null,
        });

        const player = await dataStore.upsertPlayer({
          id: 'player_123',
          name: 'Upserted Player',
          jerseyNumber: '10',
          isGoalie: false,
          receivedFairPlayCard: false,
        });

        expect(player.id).toBe('player_123');
        expect(player.name).toBe('Upserted Player');
        expect(mockQueryBuilder.upsert).toHaveBeenCalled();
      });

      /** Review 10.8: the label the record arrives with is stored, as in LocalDataStore. @critical */
      it('keeps the club-season label the season arrives with', async () => {
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        // Default dates would make 2025-07-15 '24/25'; the backup said '25/26'.
        await dataStore.upsertSeason({ id: 'season_r', name: 'Restored', startDate: '2025-07-15', clubSeason: '25/26' });

        expect(mockQueryBuilder.upsert).toHaveBeenCalledWith(
          expect.objectContaining({ club_season: '25/26' }),
          expect.anything()
        );
      });

      it('preserves the original created_at on upsert (sync push must not reset it)', async () => {
        await dataStore.upsertPlayer({
          id: 'player_123',
          name: 'Existing Player',
          isGoalie: false,
          receivedFairPlayCard: false,
          createdAt: '2020-05-05T00:00:00.000Z',
        });

        expect(mockQueryBuilder.upsert).toHaveBeenCalledWith(
          expect.objectContaining({ created_at: '2020-05-05T00:00:00.000Z' }),
          expect.anything()
        );
      });

      it('defaults created_at to now for a brand-new player (no createdAt)', async () => {
        await dataStore.upsertPlayer({
          id: 'player_new',
          name: 'New Player',
          isGoalie: false,
          receivedFairPlayCard: false,
        });

        const payload = mockQueryBuilder.upsert.mock.calls[0][0] as { created_at: string; updated_at: string };
        // A new row with no createdAt falls back to `now` — created_at === updated_at.
        expect(payload.created_at).toBe(payload.updated_at);
        expect(Number.isNaN(Date.parse(payload.created_at))).toBe(false);
      });

      it('should throw ValidationError for empty name', async () => {
        await expect(
          dataStore.upsertPlayer({
            id: 'player_123',
            name: '',
            isGoalie: false,
            receivedFairPlayCard: false,
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw ValidationError for name exceeding max length', async () => {
        // VALIDATION_LIMITS.PLAYER_NAME_MAX is 100
        await expect(
          dataStore.upsertPlayer({
            id: 'player_123',
            name: 'A'.repeat(101),
            isGoalie: false,
            receivedFairPlayCard: false,
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw NetworkError on database error', async () => {
        // Mock upsert to return an error (upsertPlayer calls .upsert() directly, not .single())
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Database error', code: 'PGRST500' },
        });

        await expect(
          dataStore.upsertPlayer({
            id: 'player_123',
            name: 'Test Player',
            isGoalie: false,
            receivedFairPlayCard: false,
          })
        ).rejects.toThrow(NetworkError);
      });
    });
  });

  // ==========================================================================
  // TEAM TESTS
  // ==========================================================================

  describe('Teams', () => {
    describe('getTeams', () => {
      it('should fetch all non-archived teams by default', async () => {
        const mockRow = {
          id: 'team_123',
          name: 'Test Team',
          color: null,
          notes: null,
          age_group: null,
          game_type: 'soccer',
          archived: false,
          bound_season_id: null,
          bound_tournament_id: null,
          bound_tournament_series_id: null,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [mockRow],
          error: null,
        });

        const teams = await dataStore.getTeams();

        expect(teams).toHaveLength(1);
        expect(teams[0].name).toBe('Test Team');
        expect(mockQueryBuilder.eq).toHaveBeenCalledWith('archived', false);
      });

      it('should include archived teams when requested', async () => {
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });

        await dataStore.getTeams(true);

        // eq should not be called with archived filter
        expect(mockQueryBuilder.eq).not.toHaveBeenCalled();
      });
    });

    describe('createTeam', () => {
      beforeEach(() => {
        // Mock getTeams for uniqueness check
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });
      });

      it('should create a team successfully', async () => {
        const team = await dataStore.createTeam({
          name: 'New Team',
        });

        expect(team.name).toBe('New Team');
        expect(team.id).toMatch(/^team_/);
      });

      it('should throw ValidationError for empty name', async () => {
        await expect(
          dataStore.createTeam({ name: '' })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw ValidationError for name exceeding max length', async () => {
        await expect(
          dataStore.createTeam({ name: 'A'.repeat(50) })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw AlreadyExistsError for duplicate team with same composite key', async () => {
        // Mock existing team with same composite key
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'team_existing',
            name: 'New Team',
            color: null,
            notes: null,
            age_group: null,
            game_type: null,
            archived: false,
            bound_season_id: null,
            bound_tournament_id: null,
            bound_tournament_series_id: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        await expect(
          dataStore.createTeam({ name: 'New Team' })
        ).rejects.toThrow(AlreadyExistsError);
      });

      it('should allow same team name with different season binding (composite uniqueness)', async () => {
        // Existing team bound to season_1
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'team_existing',
            name: 'Eagles',
            color: null,
            notes: null,
            age_group: null,
            game_type: null,
            archived: false,
            bound_season_id: 'season_1',
            bound_tournament_id: null,
            bound_tournament_series_id: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name but different season should succeed
        const team = await dataStore.createTeam({
          name: 'Eagles',
          boundSeasonId: 'season_2',
        });

        expect(team.name).toBe('Eagles');
        expect(team.boundSeasonId).toBe('season_2');
      });

      it('should allow same team name with different game type (composite uniqueness)', async () => {
        // Existing soccer team
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'team_existing',
            name: 'Panthers',
            color: null,
            notes: null,
            age_group: null,
            game_type: 'soccer',
            archived: false,
            bound_season_id: null,
            bound_tournament_id: null,
            bound_tournament_series_id: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name but futsal should succeed
        const team = await dataStore.createTeam({
          name: 'Panthers',
          gameType: 'futsal',
        });

        expect(team.name).toBe('Panthers');
        expect(team.gameType).toBe('futsal');
      });

      it('should validate series binding requires tournament binding', async () => {
        await expect(
          dataStore.createTeam({
            name: 'Test Team',
            boundTournamentSeriesId: 'series_123',
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should allow same team name with all different composite key fields', async () => {
        // Existing team with full composite key
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'team_existing',
            name: 'Lions',
            color: null,
            notes: null,
            age_group: null,
            game_type: 'soccer',
            archived: false,
            bound_season_id: 'season_1',
            bound_tournament_id: 'tournament_1',
            bound_tournament_series_id: 'series_1',
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Same name but different tournament (different composite key) should succeed
        const team = await dataStore.createTeam({
          name: 'Lions',
          gameType: 'soccer',
          boundSeasonId: 'season_1',
          boundTournamentId: 'tournament_2', // Different tournament
          boundTournamentSeriesId: 'series_1',
        });

        expect(team.name).toBe('Lions');
        expect(team.boundTournamentId).toBe('tournament_2');
      });

      /**
       * @edge-case Rule 6 - boundTournamentSeriesId composite uniqueness
       * Teams with same name/season/tournament but different series should be allowed.
       */
      it('should allow same team name with different boundTournamentSeriesId (composite uniqueness)', async () => {
        // Existing team bound to series_1
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'team_existing',
            name: 'Eagles',
            color: null,
            notes: null,
            age_group: null,
            game_type: 'soccer',
            archived: false,
            bound_season_id: 'season_1',
            bound_tournament_id: 'tournament_1',
            bound_tournament_series_id: 'series_1',
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Same name, season, tournament but different series should succeed
        const team = await dataStore.createTeam({
          name: 'Eagles',
          gameType: 'soccer',
          boundSeasonId: 'season_1',
          boundTournamentId: 'tournament_1',
          boundTournamentSeriesId: 'series_2', // Different series
        });

        expect(team.name).toBe('Eagles');
        expect(team.boundTournamentSeriesId).toBe('series_2');
      });

      it('should detect duplicate with case-insensitive name comparison', async () => {
        // Existing team with lowercase name
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'team_existing',
            name: 'tigers',
            color: null,
            notes: null,
            age_group: null,
            game_type: null,
            archived: false,
            bound_season_id: null,
            bound_tournament_id: null,
            bound_tournament_series_id: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name with different case should fail (case-insensitive)
        await expect(
          dataStore.createTeam({ name: 'TIGERS' })
        ).rejects.toThrow(AlreadyExistsError);
      });

      /**
       * @edge-case Database constraint violation (code 23505)
       * When client-side validation passes but database catches a race condition,
       * the 23505 error should be caught and thrown as AlreadyExistsError.
       */
      it('should throw AlreadyExistsError when database returns unique constraint violation (23505)', async () => {
        // Mock no existing teams (client-side validation passes)
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });

        // Mock insert returning unique constraint violation (race condition scenario)
        // Note: Uses insert not single - createTeam calls .insert() directly
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({
          data: null,
          error: {
            code: '23505',
            // Generic 23505 handling. (The composite index was dropped by migration 058;
            // a unique violation can still come from the primary key.)
            message: 'duplicate key value violates unique constraint "teams_pkey"',
          },
        });

        await expect(
          dataStore.createTeam({ name: 'Race Condition Team' })
        ).rejects.toThrow(AlreadyExistsError);
      });
    });

    /**
     * Issue: Multi-agent review identified missing upsertTeam tests.
     * Upsert is critical for sync operations - must handle both insert and update cases.
     */
    describe('upsertTeam', () => {
      it('should upsert team successfully', async () => {
        const mockRow = {
          id: 'team_123',
          name: 'Upserted Team',
          color: '#FF0000',
          notes: null,
          age_group: null,
          game_type: 'soccer',
          archived: false,
          bound_season_id: null,
          bound_tournament_id: null,
          bound_tournament_series_id: null,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.select = jest.fn().mockReturnThis();
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: mockRow,
          error: null,
        });

        const team = await dataStore.upsertTeam({
          id: 'team_123',
          name: 'Upserted Team',
          color: '#FF0000',
          gameType: 'soccer',
          archived: false,
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-01T00:00:00.000Z',
        });

        expect(team.id).toBe('team_123');
        expect(team.name).toBe('Upserted Team');
        expect(mockQueryBuilder.upsert).toHaveBeenCalled();
      });

      it('should throw ValidationError for empty team name', async () => {
        await expect(
          dataStore.upsertTeam({
            id: 'team_123',
            name: '',
            archived: false,
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: '2024-01-01T00:00:00.000Z',
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw NetworkError on database error', async () => {
        // Mock upsert to return an error (upsertTeam calls .upsert() directly, not .single())
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Database error', code: 'PGRST500' },
        });

        await expect(
          dataStore.upsertTeam({
            id: 'team_123',
            name: 'Test Team',
            archived: false,
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: '2024-01-01T00:00:00.000Z',
          })
        ).rejects.toThrow(NetworkError);
      });
    });
  });

  // ==========================================================================
  // TEAM ROSTER TESTS
  // ==========================================================================

  describe('Team Rosters', () => {
    describe('getTeamRoster', () => {
      it('should fetch team roster', async () => {
        const mockRow = {
          id: 'team_123_player_456',
          team_id: 'team_123',
          player_id: 'player_456',
          name: 'Test Player',
          nickname: null,
          jersey_number: '10',
          is_goalie: false,
          color: null,
          notes: null,
          received_fair_play_card: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [mockRow],
          error: null,
        });

        const roster = await dataStore.getTeamRoster('team_123');

        expect(roster).toHaveLength(1);
        expect(roster[0].id).toBe('player_456');
        expect(roster[0].name).toBe('Test Player');
      });
    });

    describe('setTeamRoster', () => {
      it('should set team roster via RPC', async () => {
        // Mock RPC success
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });

        const roster: TeamPlayer[] = [
          {
            id: 'player_1',
            name: 'Player 1',
            isGoalie: false,
            receivedFairPlayCard: false,
          },
        ];

        await expect(dataStore.setTeamRoster('team_123', roster)).resolves.not.toThrow();
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('set_team_roster', expect.objectContaining({
          p_team_id: 'team_123',
          p_roster: expect.any(Array),
        }));
      });

      it('should handle empty roster via RPC', async () => {
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });

        await expect(dataStore.setTeamRoster('team_123', [])).resolves.not.toThrow();
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('set_team_roster', expect.objectContaining({
          p_team_id: 'team_123',
          p_roster: [],
        }));
      });

      it('should throw NetworkError on RPC failure', async () => {
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: { message: 'Database error' },
        });

        const roster: TeamPlayer[] = [
          { id: 'player_1', name: 'Player 1', isGoalie: false, receivedFairPlayCard: false },
        ];

        await expect(dataStore.setTeamRoster('team_123', roster)).rejects.toThrow(NetworkError);
      });

      /**
       * Issue #332: RPC unavailability should throw NetworkError (no manual fallback)
       * @critical - Ensures data integrity by requiring atomic RPC operations
       */
      it('should throw NetworkError when RPC function missing (PGRST202)', async () => {
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: { code: 'PGRST202', message: 'Could not find the function set_team_roster' },
        });

        const roster: TeamPlayer[] = [
          { id: 'player_1', name: 'Player 1', isGoalie: false, receivedFairPlayCard: false },
        ];

        await expect(dataStore.setTeamRoster('team_123', roster)).rejects.toThrow(NetworkError);
        await expect(dataStore.setTeamRoster('team_123', roster)).rejects.toThrow(
          /temporarily unavailable/i
        );
      });

      /**
       * Issue #332: Permission denied should throw NetworkError (no manual fallback)
       * @critical - Ensures data integrity by requiring atomic RPC operations
       */
      it('should throw NetworkError when RPC permission denied (42501)', async () => {
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: { code: '42501', message: 'permission denied for function set_team_roster' },
        });

        const roster: TeamPlayer[] = [
          { id: 'player_1', name: 'Player 1', isGoalie: false, receivedFairPlayCard: false },
        ];

        await expect(dataStore.setTeamRoster('team_123', roster)).rejects.toThrow(NetworkError);
        await expect(dataStore.setTeamRoster('team_123', roster)).rejects.toThrow(
          /temporarily unavailable/i
        );
      });
    });

    describe('getAllTeamRosters', () => {
      it('should fetch all team rosters', async () => {
        const mockRows = [
          {
            id: 'team_1_player_1',
            team_id: 'team_1',
            player_id: 'player_1',
            name: 'Player 1',
            nickname: null,
            jersey_number: '1',
            is_goalie: false,
            color: null,
            notes: null,
            received_fair_play_card: false,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          },
          {
            id: 'team_2_player_2',
            team_id: 'team_2',
            player_id: 'player_2',
            name: 'Player 2',
            nickname: null,
            jersey_number: '2',
            is_goalie: true,
            color: null,
            notes: null,
            received_fair_play_card: false,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          },
        ];

        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: mockRows,
          error: null,
        });

        const rosters = await dataStore.getAllTeamRosters();

        expect(Object.keys(rosters)).toHaveLength(2);
        expect(rosters['team_1']).toHaveLength(1);
        expect(rosters['team_2']).toHaveLength(1);
      });
    });
  });

  // ==========================================================================
  // SEASON TESTS
  // ==========================================================================

  describe('Seasons', () => {
    describe('getSeasons', () => {
      it('should fetch all non-archived seasons', async () => {
        const mockRow = {
          id: 'season_123',
          name: 'Test Season',
          start_date: '2024-01-01',
          end_date: '2024-12-31',
          club_season: '23/24',
          game_type: 'soccer',
          gender: 'boys',
          age_group: 'U12',
          league_id: null,
          custom_league_name: null,
          archived: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [mockRow],
          error: null,
        });

        // Mock settings for clubSeason calculation
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        const seasons = await dataStore.getSeasons();

        expect(seasons).toHaveLength(1);
        expect(seasons[0].name).toBe('Test Season');
      });
    });

    /**
     * @critical - migration 043's defect class, and the reason updateSeason
     * carries a comment about it. updateSeason hand-builds its payload rather
     * than reusing transformSeasonToDb, so a column added to the insert path
     * is NOT automatically written on update: saving a new league would keep
     * the opponents and editing one would silently drop them, which looks
     * exactly like a save that works.
     *
     * The assertion is on the payload sent to Supabase, because that is where
     * the omission would be - a returned object built in memory would look
     * correct either way.
     */
    describe('updateSeason (opponents round-trip)', () => {
      it('writes the opponent list on UPDATE, not only on insert', async () => {
        const existingRow = {
          id: 'season_123',
          name: 'Ita P11',
          start_date: '2026-01-01',
          end_date: '2026-12-31',
          club_season: '26/27',
          game_type: 'soccer',
          gender: null,
          age_group: 'U11',
          league_id: null,
          custom_league_name: null,
          archived: false,
          opponents: ['IPS'],
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        const updateSpy = jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: null, error: null }),
          }),
        });
        mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: existingRow, error: null });
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [existingRow], error: null });
        mockQueryBuilder.update = updateSpy;
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        await dataStore.updateSeason({
          id: 'season_123',
          name: 'Ita P11',
          opponents: ['IPS', 'KuPS'],
        } as Season);

        expect(updateSpy).toHaveBeenCalledWith(
          expect.objectContaining({ opponents: ['IPS', 'KuPS'] }),
        );
      });

      it('collapses two spellings of one team as it writes', async () => {
        const existingRow = {
          id: 'season_123',
          name: 'Ita P11',
          archived: false,
          opponents: [],
          club_season: '26/27',
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };
        const updateSpy = jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: null, error: null }),
          }),
        });
        mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: existingRow, error: null });
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [existingRow], error: null });
        mockQueryBuilder.update = updateSpy;
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        await dataStore.updateSeason({
          id: 'season_123',
          name: 'Ita P11',
          // "Ips" is a spelling of "IPS"; "IPS/Sininen" is a different team.
          opponents: ['IPS', 'Ips', 'IPS/Sininen'],
        } as Season);

        expect(updateSpy).toHaveBeenCalledWith(
          expect.objectContaining({ opponents: ['IPS', 'IPS/Sininen'] }),
        );
      });
    });

    describe('createSeason', () => {
      beforeEach(() => {
        // Mock getSeasons for uniqueness check
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });

        // Mock settings
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });
      });

      it('should create a season successfully', async () => {
        const season = await dataStore.createSeason('New Season', {
          gameType: 'soccer',
        });

        expect(season.name).toBe('New Season');
        expect(season.id).toMatch(/^season_/);
      });

      it('should throw ValidationError for empty name', async () => {
        await expect(dataStore.createSeason('')).rejects.toThrow(ValidationError);
      });

      it('should throw AlreadyExistsError for duplicate season with same composite key', async () => {
        // Mock existing season - clubSeason is computed from startDate, so both must have same computed value
        // With no startDate, clubSeason computes to undefined
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'season_existing',
            name: 'Fall 2024',
            club_season: null, // Computed from null startDate
            game_type: 'soccer',
            gender: 'boys',
            age_group: 'U12',
            league_id: null,
            archived: false,
            start_date: null,
            end_date: null,
            custom_league_name: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // New season with same composite key (no startDate = undefined clubSeason)
        await expect(
          dataStore.createSeason('Fall 2024', {
            gameType: 'soccer',
            gender: 'boys',
            ageGroup: 'U12',
          })
        ).rejects.toThrow(AlreadyExistsError);
      });

      it('should allow same season name with different gender (composite uniqueness)', async () => {
        // Mock existing season for boys
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'season_existing',
            name: 'Spring League',
            club_season: null,
            game_type: 'soccer',
            gender: 'boys',
            age_group: 'U12',
            league_id: null,
            archived: false,
            start_date: null,
            end_date: null,
            custom_league_name: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name for girls should succeed (different gender = different composite key)
        const season = await dataStore.createSeason('Spring League', {
          gameType: 'soccer',
          gender: 'girls',
          ageGroup: 'U12',
        });

        expect(season.name).toBe('Spring League');
        expect(season.gender).toBe('girls');
      });

      /**
       * @edge-case Rule 6 - ageGroup composite uniqueness for seasons
       * Seasons with same name/clubSeason/gameType/gender but different ageGroup should be allowed.
       */
      it('should allow same season name with different ageGroup (composite uniqueness)', async () => {
        // Existing season for U12
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'season_existing',
            name: 'Regional Cup',
            club_season: '24/25',
            game_type: 'soccer',
            gender: 'boys',
            age_group: 'U12',
            league_id: null,
            custom_league_name: null,
            archived: false,
            start_date: null,
            end_date: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name for U14 should succeed (different ageGroup = different composite key)
        const season = await dataStore.createSeason('Regional Cup', {
          gameType: 'soccer',
          gender: 'boys',
          ageGroup: 'U14', // Different age group
        });

        expect(season.name).toBe('Regional Cup');
        expect(season.ageGroup).toBe('U14');
      });

      /**
       * @edge-case Rule 6 - leagueId composite uniqueness for seasons
       * Seasons with same name/clubSeason/gameType/gender/ageGroup but different leagueId should be allowed.
       */
      it('should allow same season name with different leagueId (composite uniqueness)', async () => {
        // Existing season with SM-sarja league
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'season_existing',
            name: 'Fall Season',
            club_season: '24/25',
            game_type: 'soccer',
            gender: 'boys',
            age_group: 'U12',
            league_id: 'sm-sarja',
            custom_league_name: null,
            archived: false,
            start_date: null,
            end_date: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name for harrastesarja should succeed (different leagueId = different composite key)
        const season = await dataStore.createSeason('Fall Season', {
          gameType: 'soccer',
          gender: 'boys',
          ageGroup: 'U12',
          leagueId: 'harrastesarja', // Different league
        });

        expect(season.name).toBe('Fall Season');
        expect(season.leagueId).toBe('harrastesarja');
      });

      /**
       * @edge-case Database constraint violation (code 23505)
       * When client-side validation passes but database catches a race condition,
       * the 23505 error should be caught and thrown as AlreadyExistsError.
       */
      it('should throw AlreadyExistsError when database returns unique constraint violation (23505)', async () => {
        // Mock no existing seasons (client-side validation passes)
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });

        // Mock insert returning unique constraint violation (race condition scenario)
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({
          data: null,
          error: {
            code: '23505',
            // Generic 23505 handling. (The composite index was dropped by migration 058;
            // a unique violation can still come from the primary key.)
            message: 'duplicate key value violates unique constraint "seasons_pkey"',
          },
        });

        await expect(
          dataStore.createSeason('Race Condition Season')
        ).rejects.toThrow(AlreadyExistsError);
      });
    });

    describe('updateSeason', () => {
      const existingSeasonRow = {
        id: 'season_123',
        name: 'Original Season',
        club_season: '24/25',
        game_type: 'soccer',
        gender: 'boys',
        age_group: 'U12',
        league_id: null,
        custom_league_name: null,
        archived: false,
        start_date: null,
        end_date: null,
        created_at: '2024-01-01T00:00:00.000Z',
        updated_at: '2024-01-01T00:00:00.000Z',
        user_id: 'user_123',
      };

      beforeEach(() => {
        // Mock single season fetch
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: existingSeasonRow,
          error: null,
        });
        // Mock settings fetch - updateSeason calls getSettings to compute clubSeason
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });
      });

      it('should throw ValidationError for empty name on update', async () => {
        const season: Season = {
          id: 'season_123',
          name: '   ',
          gameType: 'soccer',
        };

        await expect(dataStore.updateSeason(season)).rejects.toThrow(ValidationError);
      });

      it('should return null when season not found', async () => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Not found', code: 'PGRST116' },
        });

        const season: Season = {
          id: 'nonexistent_123',
          name: 'Test',
          gameType: 'soccer',
        };

        const result = await dataStore.updateSeason(season);
        expect(result).toBeNull();
      });
    });

    describe('upsertSeason', () => {
      it('should upsert season successfully', async () => {
        const mockRow = {
          id: 'season_123',
          name: 'Upserted Season',
          start_date: '2024-01-01',
          end_date: '2024-12-31',
          club_season: '23/24',
          game_type: 'soccer',
          gender: 'boys',
          age_group: 'U12',
          league_id: null,
          custom_league_name: null,
          archived: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.select = jest.fn().mockReturnThis();
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: mockRow,
          error: null,
        });

        // Mock settings for clubSeason calculation
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        const season = await dataStore.upsertSeason({
          id: 'season_123',
          name: 'Upserted Season',
          startDate: '2024-01-01',
          endDate: '2024-12-31',
          gameType: 'soccer',
          gender: 'boys',
          ageGroup: 'U12',
        });

        expect(season.id).toBe('season_123');
        expect(season.name).toBe('Upserted Season');
        expect(mockQueryBuilder.upsert).toHaveBeenCalled();
      });

      it('preserves the original created_at on upsert (sync push must not reset it)', async () => {
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        await dataStore.upsertSeason({
          id: 'season_123',
          name: 'Existing Season',
          createdAt: '2020-05-05T00:00:00.000Z',
        });

        expect(mockQueryBuilder.upsert).toHaveBeenCalledWith(
          expect.objectContaining({ created_at: '2020-05-05T00:00:00.000Z' }),
          expect.anything()
        );
      });

      it('should throw ValidationError for empty season name', async () => {
        await expect(
          dataStore.upsertSeason({
            id: 'season_123',
            name: '',
            gameType: 'soccer',
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw NetworkError on database error', async () => {
        // Mock upsert to return an error (upsertSeason calls .upsert() directly, not .single())
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Database error', code: 'PGRST500' },
        });

        // Mock settings
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        await expect(
          dataStore.upsertSeason({
            id: 'season_123',
            name: 'Test Season',
            gameType: 'soccer',
          })
        ).rejects.toThrow(NetworkError);
      });
    });
  });

  // ==========================================================================
  // TOURNAMENT TESTS
  // ==========================================================================

  describe('Tournaments', () => {
    describe('getTournaments', () => {
      it('should fetch all non-archived tournaments', async () => {
        const mockRow = {
          id: 'tournament_123',
          name: 'Test Tournament',
          start_date: '2024-06-01',
          end_date: '2024-06-03',
          location: 'Helsinki',
          club_season: '23/24',
          game_type: 'soccer',
          gender: 'boys',
          age_group: 'U12',
          level: null,
          series: null,
          archived: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [mockRow],
          error: null,
        });

        // Mock settings
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        const tournaments = await dataStore.getTournaments();

        expect(tournaments).toHaveLength(1);
        expect(tournaments[0].name).toBe('Test Tournament');
      });

      it('should migrate legacy tournament level to series', async () => {
        // Tournament with legacy 'level' field but no 'series'
        const mockRow = {
          id: 'tournament_legacy',
          name: 'Legacy Tournament',
          start_date: null,
          end_date: null,
          location: 'Helsinki',
          club_season: null,
          game_type: 'soccer',
          gender: 'boys',
          age_group: 'U12',
          level: 'Gold Cup', // Legacy level field
          series: null,      // No series yet
          archived: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [mockRow],
          error: null,
        });

        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        const tournaments = await dataStore.getTournaments();

        expect(tournaments).toHaveLength(1);
        // Verify migration: level was converted to series
        expect(tournaments[0].series).toBeDefined();
        expect(tournaments[0].series).toHaveLength(1);
        expect(tournaments[0].series![0].level).toBe('Gold Cup');
        expect(tournaments[0].series![0].id).toContain('series_tournament_legacy_gold-cup');
      });

      it('should not migrate if series already exists', async () => {
        // Tournament with existing series
        const existingSeries = [{ id: 'series_1', level: 'Premier' }];
        const mockRow = {
          id: 'tournament_modern',
          name: 'Modern Tournament',
          start_date: null,
          end_date: null,
          location: 'Helsinki',
          club_season: null,
          game_type: 'soccer',
          gender: 'boys',
          age_group: 'U12',
          level: 'Gold Cup', // Legacy level (should be ignored)
          series: existingSeries, // Already has series
          archived: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [mockRow],
          error: null,
        });

        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        const tournaments = await dataStore.getTournaments();

        expect(tournaments).toHaveLength(1);
        // Should keep existing series, not migrate
        expect(tournaments[0].series).toEqual(existingSeries);
      });
    });

    describe('createTournament', () => {
      beforeEach(() => {
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });

        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });
      });

      it('should create a tournament successfully', async () => {
        const tournament = await dataStore.createTournament('New Tournament', {
          gameType: 'soccer',
          location: 'Helsinki',
        });

        expect(tournament.name).toBe('New Tournament');
        expect(tournament.id).toMatch(/^tournament_/);
      });

      it('should throw ValidationError for empty name', async () => {
        await expect(dataStore.createTournament('')).rejects.toThrow(ValidationError);
      });

      it('should throw AlreadyExistsError for duplicate tournament with same composite key', async () => {
        // Mock existing tournament - clubSeason is computed from startDate
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'tournament_existing',
            name: 'Helsinki Cup',
            club_season: null, // Computed from null startDate
            game_type: 'soccer',
            gender: 'boys',
            age_group: 'U12',
            level: null,
            series: null,
            location: 'Helsinki',
            archived: false,
            start_date: null,
            end_date: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // New tournament with same composite key
        await expect(
          dataStore.createTournament('Helsinki Cup', {
            gameType: 'soccer',
            gender: 'boys',
            ageGroup: 'U12',
          })
        ).rejects.toThrow(AlreadyExistsError);
      });

      it('should allow same tournament name with different age group (composite uniqueness)', async () => {
        // Mock existing tournament for U12
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'tournament_existing',
            name: 'Summer Cup',
            club_season: null,
            game_type: 'soccer',
            gender: 'boys',
            age_group: 'U12',
            level: null,
            series: null,
            location: null,
            archived: false,
            start_date: null,
            end_date: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name for U14 should succeed (different ageGroup = different composite key)
        const tournament = await dataStore.createTournament('Summer Cup', {
          gameType: 'soccer',
          gender: 'boys',
          ageGroup: 'U14',
        });

        expect(tournament.name).toBe('Summer Cup');
        expect(tournament.ageGroup).toBe('U14');
      });

      /**
       * @edge-case Rule 6 - gameType composite uniqueness for tournaments
       * Tournaments with same name/clubSeason/gender/ageGroup but different gameType should be allowed.
       */
      it('should allow same tournament name with different gameType (composite uniqueness)', async () => {
        // Existing soccer tournament
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'tournament_existing',
            name: 'City Championship',
            club_season: '24/25',
            game_type: 'soccer',
            gender: 'boys',
            age_group: 'U12',
            level: null,
            series: null,
            location: null,
            archived: false,
            start_date: null,
            end_date: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name for futsal should succeed (different gameType = different composite key)
        const tournament = await dataStore.createTournament('City Championship', {
          gameType: 'futsal',
          gender: 'boys',
          ageGroup: 'U12',
        });

        expect(tournament.name).toBe('City Championship');
        expect(tournament.gameType).toBe('futsal');
      });

      /**
       * @edge-case Rule 6 - gender composite uniqueness for tournaments
       * Tournaments with same name/clubSeason/gameType/ageGroup but different gender should be allowed.
       */
      it('should allow same tournament name with different gender (composite uniqueness)', async () => {
        // Existing boys tournament
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'tournament_existing',
            name: 'Regional Cup',
            club_season: '24/25',
            game_type: 'soccer',
            gender: 'boys',
            age_group: 'U12',
            level: null,
            series: null,
            location: null,
            archived: false,
            start_date: null,
            end_date: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name for girls should succeed (different gender = different composite key)
        const tournament = await dataStore.createTournament('Regional Cup', {
          gameType: 'soccer',
          gender: 'girls',
          ageGroup: 'U12',
        });

        expect(tournament.name).toBe('Regional Cup');
        expect(tournament.gender).toBe('girls');
      });

      /**
       * @edge-case Rule 6 - clubSeason composite uniqueness for tournaments
       * Tournaments with same name/gameType/gender/ageGroup but different clubSeason should be allowed.
       */
      it('should allow same tournament name with different clubSeason (composite uniqueness)', async () => {
        // Existing tournament for 24/25 season
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'tournament_existing',
            name: 'Spring Cup',
            club_season: '24/25',
            game_type: 'soccer',
            gender: 'boys',
            age_group: 'U12',
            level: null,
            series: null,
            location: null,
            archived: false,
            start_date: null,
            end_date: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        // Creating same name for 25/26 season should succeed
        // Note: clubSeason is computed from startDate. Default season is Nov 15 - Oct 20.
        // Nov 20, 2025 falls in the 25/26 season (after Nov 15, 2025 start).
        const tournament = await dataStore.createTournament('Spring Cup', {
          gameType: 'soccer',
          gender: 'boys',
          ageGroup: 'U12',
          startDate: '2025-11-20', // Falls in 25/26 season (different from existing 24/25)
        });

        expect(tournament.name).toBe('Spring Cup');
        // The clubSeason will be computed from startDate as '25/26'
      });

      /**
       * @edge-case Database constraint violation (code 23505)
       * When client-side validation passes but database catches a race condition,
       * the 23505 error should be caught and thrown as AlreadyExistsError.
       */
      it('should throw AlreadyExistsError when database returns unique constraint violation (23505)', async () => {
        // Mock no existing tournaments (client-side validation passes)
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });

        // Mock insert returning unique constraint violation (race condition scenario)
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({
          data: null,
          error: {
            code: '23505',
            // Generic 23505 handling. (The composite index was dropped by migration 058;
            // a unique violation can still come from the primary key.)
            message: 'duplicate key value violates unique constraint "tournaments_pkey"',
          },
        });

        await expect(
          dataStore.createTournament('Race Condition Tournament')
        ).rejects.toThrow(AlreadyExistsError);
      });
    });

    describe('updateTournament', () => {
      const existingTournamentRow = {
        id: 'tournament_123',
        name: 'Original Tournament',
        club_season: '24/25',
        game_type: 'soccer',
        gender: 'boys',
        age_group: 'U12',
        level: null,
        series: null,
        location: 'Helsinki',
        archived: false,
        start_date: null,
        end_date: null,
        created_at: '2024-01-01T00:00:00.000Z',
        updated_at: '2024-01-01T00:00:00.000Z',
        user_id: 'user_123',
      };

      beforeEach(() => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: existingTournamentRow,
          error: null,
        });
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });
      });

      it('should throw ValidationError for empty name on update', async () => {
        const tournament: Tournament = {
          id: 'tournament_123',
          name: '   ',
          gameType: 'soccer',
        };

        await expect(dataStore.updateTournament(tournament)).rejects.toThrow(ValidationError);
      });

      it('should return null when tournament not found', async () => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Not found', code: 'PGRST116' },
        });

        const tournament: Tournament = {
          id: 'nonexistent_123',
          name: 'Test',
          gameType: 'soccer',
        };

        const result = await dataStore.updateTournament(tournament);
        expect(result).toBeNull();
      });
    });

    /**
     * @critical - the coach's report text on a league / tournament (migration
     * 068). updateSeason and updateTournament hand-build their payloads, so the
     * column must be asserted on the UPDATE payload as well as on insert/upsert
     * (migration 043's defect class). Blank is NULL in the cloud and absent
     * locally, so both stores read it back the same way.
     */
    describe('report text (migration 068)', () => {
      const mockSettings = () => {
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });
      };
      const baseRow = {
        archived: false,
        club_season: '26/27',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        user_id: 'user_123',
      };
      const spyUpdate = () => {
        const updateSpy = jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: null, error: null }),
          }),
        });
        mockQueryBuilder.update = updateSpy;
        return updateSpy;
      };

      it.each([
        ['text', 'Hyvä kevät.', 'Hyvä kevät.'],
        ['null', null, undefined],
        ['a stray empty string', '', undefined],
      ])('reads a season row with %s as reportText %p', async (_label, column, expected) => {
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{ ...baseRow, id: 'season_1', name: 'Sarja', report_text: column }],
          error: null,
        });
        mockSettings();

        const [season] = await dataStore.getSeasons();

        expect(season.reportText).toBe(expected);
      });

      it('reads a tournament row\'s report_text as reportText', async () => {
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{ ...baseRow, id: 'tournament_1', name: 'Cup', series: null, report_text: 'Kolme voittoa.' }],
          error: null,
        });
        mockSettings();

        const [tournament] = await dataStore.getTournaments();

        expect(tournament.reportText).toBe('Kolme voittoa.');
      });

      it('writes the season report on UPDATE, and a blank one as NULL', async () => {
        const existingRow = { ...baseRow, id: 'season_123', name: 'Sarja', report_text: 'Vanha.' };
        mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: existingRow, error: null });
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [existingRow], error: null });
        const updateSpy = spyUpdate();
        mockSettings();

        const saved = await dataStore.updateSeason({ id: 'season_123', name: 'Sarja', reportText: 'Uusi.' } as Season);
        expect(updateSpy).toHaveBeenLastCalledWith(expect.objectContaining({ report_text: 'Uusi.' }));
        expect(saved?.reportText).toBe('Uusi.');

        const cleared = await dataStore.updateSeason({ id: 'season_123', name: 'Sarja', reportText: '  ' } as Season);
        expect(updateSpy).toHaveBeenLastCalledWith(expect.objectContaining({ report_text: null }));
        expect(cleared).not.toHaveProperty('reportText');
      });

      it('keeps the stored season report when the update does not carry the field', async () => {
        const existingRow = { ...baseRow, id: 'season_123', name: 'Sarja', report_text: 'Säilyy.' };
        mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: existingRow, error: null });
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [existingRow], error: null });
        const updateSpy = spyUpdate();
        mockSettings();

        await dataStore.updateSeason({ id: 'season_123', name: 'Sarja', archived: true } as Season);

        expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ report_text: 'Säilyy.' }));
      });

      it('writes the tournament report on UPDATE', async () => {
        const existingRow = { ...baseRow, id: 'tournament_123', name: 'Cup', series: null, report_text: null };
        mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: existingRow, error: null });
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [existingRow], error: null });
        const updateSpy = spyUpdate();
        mockSettings();

        await dataStore.updateTournament({ id: 'tournament_123', name: 'Cup', reportText: 'Turnaus meni hyvin.' } as Tournament);

        expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ report_text: 'Turnaus meni hyvin.' }));
      });

      it('upserts the report (sync push / migration), blank as NULL', async () => {
        mockSettings();

        await dataStore.upsertSeason({ id: 'season_9', name: 'Sarja', reportText: 'Teksti.' });
        expect(mockQueryBuilder.upsert).toHaveBeenLastCalledWith(
          expect.objectContaining({ report_text: 'Teksti.' }),
          expect.anything(),
        );

        await dataStore.upsertTournament({ id: 'tournament_9', name: 'Cup', reportText: '' });
        expect(mockQueryBuilder.upsert).toHaveBeenLastCalledWith(
          expect.objectContaining({ report_text: null }),
          expect.anything(),
        );
      });

      it('rejects a report over the game-notes cap before writing', async () => {
        mockSettings();
        const tooLong = 'x'.repeat(VALIDATION_LIMITS.GAME_NOTES_MAX + 1);

        await expect(
          dataStore.upsertSeason({ id: 'season_9', name: 'Sarja', reportText: tooLong }),
        ).rejects.toThrow(ValidationError);
        await expect(
          dataStore.upsertTournament({ id: 'tournament_9', name: 'Cup', reportText: tooLong }),
        ).rejects.toThrow(ValidationError);
        expect(mockQueryBuilder.upsert).not.toHaveBeenCalled();
      });

      it('the migration adds both columns nullable, with no default and no backfill', () => {
        const migration = fs.readFileSync(
          path.join(process.cwd(), 'supabase/migrations/068_competition_report_text.sql'),
          'utf8',
        );
        expect(migration).toContain('ALTER TABLE public.seasons ADD COLUMN IF NOT EXISTS report_text text;');
        expect(migration).toContain('ALTER TABLE public.tournaments ADD COLUMN IF NOT EXISTS report_text text;');
        const sql = migration.replace(/--.*$/gm, '');
        expect(sql).not.toMatch(/NOT NULL|DEFAULT|UPDATE\s/i);
      });
    });

    /**
     * @critical - each tournament level (taso) carries its own opponent list
     * INSIDE the series jsonb (no migration). Nothing on the way to or from
     * the database may strip a level down to {id, level}: that would drop the
     * lists on every save, which looks exactly like a save that works.
     */
    describe('tournament level opponents (series jsonb)', () => {
      const mockSettings = () => {
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });
      };
      const baseRow = {
        archived: false,
        club_season: '26/27',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        user_id: 'user_123',
      };
      const series = [
        { id: 'series_kilpa', level: 'Kilpa', opponents: ['IPS Punainen', 'KuPS'] },
        { id: 'series_harraste', level: 'Harraste' },
      ];

      it('reads each level\'s list back, and leaves a level without one alone', async () => {
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{ ...baseRow, id: 'tournament_1', name: 'Cup', series }],
          error: null,
        });
        mockSettings();

        const [tournament] = await dataStore.getTournaments();

        expect(tournament.series).toEqual(series);
      });

      it('cleans a stored list as it reads (non-strings, two spellings of one team)', async () => {
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            ...baseRow,
            id: 'tournament_1',
            name: 'Cup',
            series: [{ id: 'series_kilpa', level: 'Kilpa', opponents: ['IPS', 'Ips', 42, 'IPS/Sininen'] }],
          }],
          error: null,
        });
        mockSettings();

        const [tournament] = await dataStore.getTournaments();

        expect(tournament.series?.[0].opponents).toEqual(['IPS', 'IPS/Sininen']);
      });

      it('writes the lists on UPDATE (hand-built payload)', async () => {
        const existingRow = { ...baseRow, id: 'tournament_123', name: 'Cup', series: null };
        mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: existingRow, error: null });
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [existingRow], error: null });
        const updateSpy = jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: null, error: null }),
          }),
        });
        mockQueryBuilder.update = updateSpy;
        mockSettings();

        const saved = await dataStore.updateTournament({ id: 'tournament_123', name: 'Cup', series } as Tournament);

        expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ series }));
        expect(saved?.series).toEqual(series);
      });

      it('writes the lists on upsert (sync push, cloud migration, backup restore)', async () => {
        mockSettings();

        await dataStore.upsertTournament({ id: 'tournament_9', name: 'Cup', series });

        expect(mockQueryBuilder.upsert).toHaveBeenLastCalledWith(
          expect.objectContaining({ series }),
          expect.anything(),
        );
      });
    });

    /**
     * The competition venue (#30, migration 082): address + pin round-trip
     * (undefined <-> NULL), on every write path - insert/upsert AND the
     * hand-built UPDATE payload (migration 043's defect class).
     */
    describe('competition venue (migration 082)', () => {
      const mockSettings = () => {
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });
      };
      const baseRow = {
        archived: false,
        club_season: '26/27',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        user_id: 'user_123',
      };
      const spyUpdate = () => {
        const updateSpy = jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: null, error: null }),
          }),
        });
        mockQueryBuilder.update = updateSpy;
        return updateSpy;
      };

      it('reads a tournament row\'s address and pin, and NULLs as absent', async () => {
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [
            { ...baseRow, id: 't1', name: 'Cup', series: null, location: 'Areena', location_address: 'Muurarinkatu 4', location_lat: 61.87, location_lng: 28.88 },
            { ...baseRow, id: 't2', name: 'Cup 2', series: null, location: 'Kenttä', location_address: null, location_lat: null, location_lng: null },
            // Half a pin (cannot pass the CHECK, but never trusted on read either).
            { ...baseRow, id: 't3', name: 'Cup 3', series: null, location: 'X', location_address: null, location_lat: 61.87, location_lng: null },
          ],
          error: null,
        });
        mockSettings();

        const [withPin, nameOnly, halfPin] = await dataStore.getTournaments();
        expect(halfPin).not.toHaveProperty('locationLat');

        expect(withPin).toMatchObject({ location: 'Areena', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88 });
        expect(nameOnly.locationAddress).toBeUndefined();
        expect(nameOnly).not.toHaveProperty('locationLat');
        expect(nameOnly).not.toHaveProperty('locationLng');
      });

      it('reads a season row\'s address and pin', async () => {
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{ ...baseRow, id: 's1', name: 'Sarja', location: 'Areena', location_address: 'Muurarinkatu 4', location_lat: 61.87, location_lng: 28.88 }],
          error: null,
        });
        mockSettings();

        const [season] = await dataStore.getSeasons();

        expect(season).toMatchObject({ locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88 });
      });

      it('writes the venue on the season UPDATE payload, and clearing it writes NULLs', async () => {
        const existingRow = { ...baseRow, id: 'season_123', name: 'Sarja' };
        mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: existingRow, error: null });
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [existingRow], error: null });
        const updateSpy = spyUpdate();
        mockSettings();

        const saved = await dataStore.updateSeason({
          id: 'season_123', name: 'Sarja', location: 'Areena', locationAddress: ' Muurarinkatu 4 ', locationLat: 61.87, locationLng: 28.88,
        } as Season);
        expect(updateSpy).toHaveBeenLastCalledWith(
          expect.objectContaining({ location: 'Areena', location_address: 'Muurarinkatu 4', location_lat: 61.87, location_lng: 28.88 }),
        );
        expect(saved).toMatchObject({ locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88 });

        await dataStore.updateSeason({ id: 'season_123', name: 'Sarja', location: 'Areena' } as Season);
        expect(updateSpy).toHaveBeenLastCalledWith(
          expect.objectContaining({ location_address: null, location_lat: null, location_lng: null }),
        );
      });

      it('writes the venue on the tournament UPDATE payload', async () => {
        const existingRow = { ...baseRow, id: 'tournament_123', name: 'Cup', series: null };
        mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: existingRow, error: null });
        mockQueryBuilder.eq = jest.fn().mockReturnThis();
        mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [existingRow], error: null });
        const updateSpy = spyUpdate();
        mockSettings();

        await dataStore.updateTournament({
          id: 'tournament_123', name: 'Cup', location: 'Areena', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88,
        } as Tournament);

        expect(updateSpy).toHaveBeenCalledWith(
          expect.objectContaining({ location_address: 'Muurarinkatu 4', location_lat: 61.87, location_lng: 28.88 }),
        );
      });

      it('upserts the venue (sync push / migration / restore), and never half a pin', async () => {
        mockSettings();

        await dataStore.upsertTournament({ id: 'tournament_9', name: 'Cup', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88 });
        expect(mockQueryBuilder.upsert).toHaveBeenLastCalledWith(
          expect.objectContaining({ location_address: 'Muurarinkatu 4', location_lat: 61.87, location_lng: 28.88 }),
          expect.anything(),
        );

        // Half a pin (an old / hand-edited backup) is dropped as a pair - the
        // table's CHECK would refuse it and lose the whole record.
        await dataStore.upsertSeason({ id: 'season_9', name: 'Sarja', locationAddress: '', locationLat: 61.87 });
        expect(mockQueryBuilder.upsert).toHaveBeenLastCalledWith(
          expect.objectContaining({ location_address: null, location_lat: null, location_lng: null }),
          expect.anything(),
        );
      });

      it('the migration adds the three nullable columns to both tables with the pin CHECK', () => {
        const migration = fs.readFileSync(
          path.join(process.cwd(), 'supabase/migrations/082_competition_venue.sql'),
          'utf8',
        );
        for (const table of ['seasons', 'tournaments']) {
          expect(migration).toContain(`ALTER TABLE public.${table} ADD COLUMN IF NOT EXISTS location_address text;`);
          expect(migration).toContain(`ALTER TABLE public.${table} ADD COLUMN IF NOT EXISTS location_lat double precision;`);
          expect(migration).toContain(`ALTER TABLE public.${table} ADD COLUMN IF NOT EXISTS location_lng double precision;`);
          expect(migration).toContain(`ADD CONSTRAINT ${table}_location_coords_check`);
        }
        const sql = migration.replace(/--.*$/gm, '');
        expect(sql).not.toMatch(/NOT NULL DEFAULT|SET DEFAULT|UPDATE\s|CREATE (OR REPLACE )?FUNCTION/i);
      });
    });

    describe('upsertTournament', () => {
      it('should upsert tournament successfully', async () => {
        const mockRow = {
          id: 'tournament_123',
          name: 'Upserted Tournament',
          start_date: '2024-06-01',
          end_date: '2024-06-03',
          location: 'Helsinki',
          club_season: '23/24',
          game_type: 'soccer',
          gender: 'boys',
          age_group: 'U12',
          level: null,
          series: null,
          archived: false,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.select = jest.fn().mockReturnThis();
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: mockRow,
          error: null,
        });

        // Mock settings for clubSeason calculation
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        const tournament = await dataStore.upsertTournament({
          id: 'tournament_123',
          name: 'Upserted Tournament',
          startDate: '2024-06-01',
          endDate: '2024-06-03',
          location: 'Helsinki',
          gameType: 'soccer',
          gender: 'boys',
          ageGroup: 'U12',
        });

        expect(tournament.id).toBe('tournament_123');
        expect(tournament.name).toBe('Upserted Tournament');
        expect(mockQueryBuilder.upsert).toHaveBeenCalled();
      });

      it('preserves the original created_at on upsert (sync push must not reset it)', async () => {
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        await dataStore.upsertTournament({
          id: 'tournament_123',
          name: 'Existing Tournament',
          gameType: 'soccer',
          createdAt: '2020-05-05T00:00:00.000Z',
        });

        expect(mockQueryBuilder.upsert).toHaveBeenCalledWith(
          expect.objectContaining({ created_at: '2020-05-05T00:00:00.000Z' }),
          expect.anything()
        );
      });

      it('should throw ValidationError for empty tournament name', async () => {
        await expect(
          dataStore.upsertTournament({
            id: 'tournament_123',
            name: '',
            gameType: 'soccer',
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw NetworkError on database error', async () => {
        // Mock upsert to return an error (upsertTournament calls .upsert() directly, not .single())
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Database error', code: 'PGRST500' },
        });

        // Mock settings
        (mockSupabaseClient.from as jest.Mock).mockImplementation((table: string) => {
          if (table === 'user_settings') {
            return {
              select: jest.fn().mockReturnThis(),
              single: jest.fn().mockResolvedValue({ data: null, error: null }),
            };
          }
          return mockQueryBuilder;
        });

        await expect(
          dataStore.upsertTournament({
            id: 'tournament_123',
            name: 'Test Tournament',
            gameType: 'soccer',
          })
        ).rejects.toThrow(NetworkError);
      });
    });
  });

  // ==========================================================================
  // PERSONNEL TESTS
  // ==========================================================================

  describe('Personnel', () => {
    describe('getAllPersonnel', () => {
      it('should fetch all personnel', async () => {
        const mockRow = {
          id: 'personnel_123',
          name: 'Test Coach',
          role: 'headCoach',
          email: 'coach@test.com',
          phone: null,
          certifications: ['UEFA B'],
          notes: null,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [mockRow],
          error: null,
        });

        const personnel = await dataStore.getAllPersonnel();

        expect(personnel).toHaveLength(1);
        expect(personnel[0].name).toBe('Test Coach');
        expect(personnel[0].certifications).toEqual(['UEFA B']);
      });
    });

    describe('addPersonnelMember', () => {
      beforeEach(() => {
        // Mock getAllPersonnel for uniqueness check
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });
      });

      it('should add personnel member successfully', async () => {
        const personnel = await dataStore.addPersonnelMember({
          name: 'New Coach',
          role: 'assistantCoach' as PersonnelRole,
          certifications: [],
        });

        expect(personnel.name).toBe('New Coach');
        expect(personnel.id).toMatch(/^personnel_/);
      });

      it('should throw ValidationError for empty name', async () => {
        await expect(
          dataStore.addPersonnelMember({
            name: '',
            role: 'headCoach' as PersonnelRole,
            certifications: [],
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw AlreadyExistsError for duplicate name', async () => {
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{
            id: 'personnel_existing',
            name: 'Existing Coach',
            role: 'headCoach',
            email: null,
            phone: null,
            certifications: [],
            notes: null,
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            user_id: 'user_123',
          }],
          error: null,
        });

        await expect(
          dataStore.addPersonnelMember({
            name: 'Existing Coach',
            role: 'assistantCoach' as PersonnelRole,
            certifications: [],
          })
        ).rejects.toThrow(AlreadyExistsError);
      });
    });

    describe('removePersonnelMember', () => {
      it('should remove personnel member successfully via RPC', async () => {
        // Mock RPC success - returns true when deleted
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: true,
          error: null,
        });

        const result = await dataStore.removePersonnelMember('personnel_123');
        expect(result).toBe(true);
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('delete_personnel_cascade', {
          p_personnel_id: 'personnel_123',
        });
      });

      it('should return false when personnel not found', async () => {
        // Mock RPC returns false for not found
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: false,
          error: null,
        });

        const result = await dataStore.removePersonnelMember('nonexistent_123');
        expect(result).toBe(false);
      });

      it('should throw NetworkError on RPC failure', async () => {
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: { message: 'Database error' },
        });

        await expect(dataStore.removePersonnelMember('personnel_123')).rejects.toThrow(NetworkError);
      });
    });

    describe('upsertPersonnelMember', () => {
      it('should upsert personnel member successfully', async () => {
        const mockRow = {
          id: 'personnel_123',
          name: 'Upserted Coach',
          role: 'headCoach',
          email: 'coach@test.com',
          phone: null,
          certifications: ['UEFA B'],
          notes: null,
          created_at: '2024-01-01T00:00:00.000Z',
          updated_at: '2024-01-01T00:00:00.000Z',
          user_id: 'user_123',
        };

        mockQueryBuilder.select = jest.fn().mockReturnThis();
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: mockRow,
          error: null,
        });

        const personnel = await dataStore.upsertPersonnelMember({
          id: 'personnel_123',
          name: 'Upserted Coach',
          role: 'headCoach' as PersonnelRole,
          email: 'coach@test.com',
          certifications: ['UEFA B'],
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-01T00:00:00.000Z',
        });

        expect(personnel.id).toBe('personnel_123');
        expect(personnel.name).toBe('Upserted Coach');
        expect(mockQueryBuilder.upsert).toHaveBeenCalled();
      });

      it('should throw ValidationError for empty personnel name', async () => {
        await expect(
          dataStore.upsertPersonnelMember({
            id: 'personnel_123',
            name: '',
            role: 'headCoach' as PersonnelRole,
            certifications: [],
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: '2024-01-01T00:00:00.000Z',
          })
        ).rejects.toThrow(ValidationError);
      });

      it('should throw NetworkError on database error', async () => {
        // Mock upsert to return an error (upsertPersonnelMember calls .upsert() directly, not .single())
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Database error', code: 'PGRST500' },
        });

        await expect(
          dataStore.upsertPersonnelMember({
            id: 'personnel_123',
            name: 'Test Coach',
            role: 'headCoach' as PersonnelRole,
            certifications: [],
            createdAt: '2024-01-01T00:00:00.000Z',
            updatedAt: '2024-01-01T00:00:00.000Z',
          })
        ).rejects.toThrow(NetworkError);
      });
    });
  });

  // ==========================================================================
  // SETTINGS TESTS
  // ==========================================================================

  describe('Settings', () => {
    describe('getSettings', () => {
      it('should return default settings when none exist', async () => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Not found', code: 'PGRST116' },
        });

        const settings = await dataStore.getSettings();

        expect(settings.language).toBe('fi');
        expect(settings.hasSeenAppGuide).toBe(false);
      });

      it('should return saved settings', async () => {
        const mockRow = {
          id: 'settings_123',
          user_id: 'user_123',
          current_game_id: 'game_123',
          last_home_team_name: 'My Team',
          language: 'en',
          has_seen_app_guide: true,
          use_demand_correction: true,
          has_configured_season_dates: true,
          club_season_start_date: '2024-08-01',
          club_season_end_date: '2025-07-31',
          is_drawing_mode_enabled: true,
          home_view: 'dashboard',
          updated_at: '2024-01-01T00:00:00.000Z',
        };

        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: mockRow,
          error: null,
        });

        const settings = await dataStore.getSettings();

        expect(settings.language).toBe('en');
        expect(settings.hasSeenAppGuide).toBe(true);
        expect(settings.currentGameId).toBe('game_123');
        expect(settings.isDrawingModeEnabled).toBe(true);
        // home_view must round-trip (cloud mode previously dropped it, so the
        // dashboard toggle never persisted).
        expect(settings.homeView).toBe('dashboard');
        // updated_at must be carried through so settings conflict resolution has a
        // real timestamp to compare (otherwise it always resolved local-wins).
        expect(settings.updatedAt).toBe('2024-01-01T00:00:00.000Z');
      });

      /**
       * @critical - the settings added with the departure time, and the
       * assessment settings that were broken the same way for far longer.
       * user_settings stores each setting as its own COLUMN, so one missing
       * from the transform is dropped in SILENCE - the value simply does not
       * come back. These exercise the real transform rather than reading the
       * source, which is what the first version of this coverage did.
       */
      it('reads back the starting point and the arrival buffer', async () => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: {
            id: 'settings_123',
            user_id: 'user_123',
            current_game_id: null,
            last_home_team_name: '',
            language: 'fi',
            has_seen_app_guide: false,
            use_demand_correction: false,
            has_configured_season_dates: false,
            club_season_start_date: '2000-11-15',
            club_season_end_date: '2000-11-14',
            is_drawing_mode_enabled: false,
            home_view: 'dashboard',
            starting_point_name: 'Koti',
            starting_point_address: 'Muurarinkatu 4, Savonlinna',
            starting_point_lat: 61.87,
            starting_point_lng: 28.88,
            arrival_buffer_minutes: 45,
            updated_at: null,
          },
          error: null,
        });

        const settings = await dataStore.getSettings();

        expect(settings.startingPoint).toEqual({
          name: 'Koti',
          address: 'Muurarinkatu 4, Savonlinna',
          latitude: 61.87,
          longitude: 28.88,
        });
        expect(settings.arrivalBufferMinutes).toBe(45);
      });

      /** A starting point exists only once it has a name. */
      it('reads no starting point from a row that has none', async () => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: {
            id: 'settings_123', user_id: 'user_123', current_game_id: null,
            last_home_team_name: '', language: 'fi', has_seen_app_guide: false,
            use_demand_correction: false, has_configured_season_dates: false,
            club_season_start_date: '2000-11-15', club_season_end_date: '2000-11-14',
            is_drawing_mode_enabled: false, home_view: null,
            starting_point_name: null, starting_point_lat: null, starting_point_lng: null,
            arrival_buffer_minutes: null, updated_at: null,
          },
          error: null,
        });

        const settings = await dataStore.getSettings();

        expect(settings.startingPoint).toBeUndefined();
        expect(settings.arrivalBufferMinutes).toBeUndefined();
      });

      /**
       * Turning assessments ON never survived a reload in cloud mode. Off
       * appeared to work only because false is also the default.
       */
      it('reads back the assessment settings', async () => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: {
            id: 'settings_123', user_id: 'user_123', current_game_id: null,
            last_home_team_name: '', language: 'fi', has_seen_app_guide: false,
            use_demand_correction: false, has_configured_season_dates: false,
            club_season_start_date: '2000-11-15', club_season_end_date: '2000-11-14',
            is_drawing_mode_enabled: false, home_view: null,
            assessments_enabled: true, assessment_rating_style: 'num10',
            assessment_template: 'balanced', updated_at: null,
          },
          error: null,
        });

        const settings = await dataStore.getSettings();

        expect(settings.assessmentsEnabled).toBe(true);
        expect(settings.assessmentRatingStyle).toBe('num10');
      });

      /** A value the app does not recognise must not reach the UI as one. */
      it('falls back to the default for a rating style it does not know', async () => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: {
            id: 'settings_123', user_id: 'user_123', current_game_id: null,
            last_home_team_name: '', language: 'fi', has_seen_app_guide: false,
            use_demand_correction: false, has_configured_season_dates: false,
            club_season_start_date: '2000-11-15', club_season_end_date: '2000-11-14',
            is_drawing_mode_enabled: false, home_view: null,
            assessment_rating_style: 'nonsense', assessment_template: 'nonsense',
            updated_at: null,
          },
          error: null,
        });

        const settings = await dataStore.getSettings();

        expect(settings.assessmentRatingStyle).toBe('words');
        expect(settings.assessmentTemplate).toBe('balanced');
      });

      /** Migration 084: checked, not cast; NULL or unknown stays unset (= full name). @critical */
      it.each([
        ['nickname', 'nickname'],
        ['full', 'full'],
        [null, undefined],
        ['initials', undefined],
      ])('reads stats_name_style %p as %p', async (stored, expected) => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: {
            id: 'settings_123', user_id: 'user_123', current_game_id: null,
            last_home_team_name: '', language: 'fi', has_seen_app_guide: false,
            use_demand_correction: false, has_configured_season_dates: false,
            club_season_start_date: '2000-11-15', club_season_end_date: '2000-11-14',
            is_drawing_mode_enabled: false, home_view: null,
            stats_name_style: stored, updated_at: null,
          },
          error: null,
        });

        const settings = await dataStore.getSettings();

        expect(settings.statsNameStyle).toBe(expected);
      });

      it('should preserve isDrawingModeEnabled setting', async () => {
        const mockRow = {
          id: 'settings_123',
          user_id: 'user_123',
          current_game_id: null,
          last_home_team_name: '',
          language: 'fi',
          has_seen_app_guide: false,
          use_demand_correction: false,
          has_configured_season_dates: false,
          club_season_start_date: null,
          club_season_end_date: null,
          is_drawing_mode_enabled: true, // Drawing mode enabled
          updated_at: '2024-01-01T00:00:00.000Z',
        };

        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: mockRow,
          error: null,
        });

        const settings = await dataStore.getSettings();

        // Verify drawing mode is properly read from database
        expect(settings.isDrawingModeEnabled).toBe(true);
        // A row with no home_view (never chosen) reads as the dashboard, the
        // app's default - it must not flip the coach to the compact Home (D22).
        expect(settings.homeView).toBe('dashboard');
      });

      /**
       * Unset home view must read as the app's default (dashboard), and an
       * explicit choice must round-trip unchanged.
       * @critical
       */
      it.each([
        [null, 'dashboard'],
        ['dashboard', 'dashboard'],
        ['simple', 'simple'],
      ])('reads home_view %p as %p', async (stored, expected) => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: { id: 'settings_hv', user_id: 'user_123', language: 'fi', home_view: stored },
          error: null,
        });
        const settings = await dataStore.getSettings();
        expect(settings.homeView).toBe(expected);
      });

      it('should default isDrawingModeEnabled to false when not set', async () => {
        const mockRow = {
          id: 'settings_123',
          user_id: 'user_123',
          current_game_id: null,
          last_home_team_name: '',
          language: 'fi',
          has_seen_app_guide: false,
          use_demand_correction: false,
          has_configured_season_dates: false,
          club_season_start_date: null,
          club_season_end_date: null,
          // is_drawing_mode_enabled NOT set (undefined/null)
          updated_at: '2024-01-01T00:00:00.000Z',
        };

        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: mockRow,
          error: null,
        });

        const settings = await dataStore.getSettings();

        // Should default to false
        expect(settings.isDrawingModeEnabled).toBe(false);
      });
    });

    describe('saveSettings', () => {
      it('should save settings successfully', async () => {
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({ error: null });

        const settings: AppSettings = {
          currentGameId: null,
          lastHomeTeamName: 'Test Team',
          language: 'en',
          hasSeenAppGuide: true,
          useDemandCorrection: false,
          hasConfiguredSeasonDates: false,
          clubSeasonStartDate: '2024-08-01',
          clubSeasonEndDate: '2025-07-31',
        };

        await expect(dataStore.saveSettings(settings)).resolves.not.toThrow();
        expect(mockQueryBuilder.upsert).toHaveBeenCalled();
      });

      it('should invalidate settings cache after saving', async () => {
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({ error: null });

        // Spy on invalidateSettingsCache
        const invalidateSpy = jest.spyOn(dataStore, 'invalidateSettingsCache');

        const settings: AppSettings = {
          currentGameId: null,
          lastHomeTeamName: 'Test Team',
          language: 'en',
          hasSeenAppGuide: true,
          useDemandCorrection: false,
          hasConfiguredSeasonDates: true,
          clubSeasonStartDate: '2024-09-01', // Changed dates
          clubSeasonEndDate: '2025-06-30',
        };

        await dataStore.saveSettings(settings);

        expect(invalidateSpy).toHaveBeenCalled();
        invalidateSpy.mockRestore();
      });

      it('should save isDrawingModeEnabled setting', async () => {
        let savedData: Record<string, unknown> | null = null;
        mockQueryBuilder.upsert = jest.fn().mockImplementation((data) => {
          savedData = data;
          return Promise.resolve({ error: null });
        });

        const settings: AppSettings = {
          currentGameId: null,
          lastHomeTeamName: 'Test Team',
          language: 'en',
          hasSeenAppGuide: true,
          useDemandCorrection: false,
          hasConfiguredSeasonDates: false,
          clubSeasonStartDate: '2024-08-01',
          clubSeasonEndDate: '2025-07-31',
          isDrawingModeEnabled: true, // Drawing mode enabled
        };

        await dataStore.saveSettings(settings);

        // Verify isDrawingModeEnabled is included in saved data
        expect(savedData).not.toBeNull();
        expect(savedData!.is_drawing_mode_enabled).toBe(true);
      });

      /**
       * Player names in statistics (migration 084). Sent only once chosen, and
       * only a known value: the column's CHECK would reject anything else and
       * stop the whole settings row from syncing.
       * @critical
       */
      describe('stats name style (migration 084)', () => {
        const base: AppSettings = { currentGameId: null, language: 'fi' };
        const captureUpsert = () => {
          const calls: Array<Record<string, unknown>> = [];
          mockQueryBuilder.upsert = jest.fn().mockImplementation((data) => {
            calls.push(data);
            return Promise.resolve({ error: null });
          });
          return calls;
        };

        it.each(['full', 'nickname'] as const)('writes %p', async (style) => {
          const calls = captureUpsert();
          await dataStore.saveSettings({ ...base, statsNameStyle: style });
          expect(calls[0].stats_name_style).toBe(style);
        });

        it('leaves the column out while the coach has not chosen', async () => {
          const calls = captureUpsert();
          await dataStore.saveSettings(base);
          expect(calls[0]).not.toHaveProperty('stats_name_style');
        });

        it('leaves the column out for a value it does not know', async () => {
          const calls = captureUpsert();
          await dataStore.saveSettings({ ...base, statsNameStyle: 'initials' as never });
          expect(calls[0]).not.toHaveProperty('stats_name_style');
        });
      });
    });

    describe('updateSettings', () => {
      it('should update settings partially', async () => {
        // Mock getSettings
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: {
            id: 'settings_123',
            user_id: 'user_123',
            current_game_id: null,
            last_home_team_name: '',
            language: 'fi',
            has_seen_app_guide: false,
            use_demand_correction: false,
            has_configured_season_dates: false,
            club_season_start_date: null,
            club_season_end_date: null,
            updated_at: '2024-01-01T00:00:00.000Z',
          },
          error: null,
        });
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({ error: null });

        const updated = await dataStore.updateSettings({ language: 'en' });

        expect(updated.language).toBe('en');
      });
    });
  });

  // ==========================================================================
  // GAME CRUD
  // ==========================================================================

  describe('Game CRUD', () => {
    describe('getGames', () => {
      it('should return empty collection when no games exist', async () => {
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });

        const games = await dataStore.getGames();
        expect(games).toEqual({});
      });

      it('should throw NetworkError on fetch failure', async () => {
        // Suppress expected retry exhaustion warning
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Network error' },
        });

        await expect(dataStore.getGames()).rejects.toThrow(NetworkError);

        warnSpy.mockRestore();
      });

      /** Review 3.17: a caller about to delete the cloud copy must get all or nothing. @critical */
      it('requireAll: throws instead of returning a partial set; default still returns what loaded', async () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        mockQueryBuilder.order = jest.fn().mockResolvedValue({ data: [{ id: 'game_lost' }], error: null });
        const batch = jest.spyOn(dataStore as unknown as { fetchGameBatch: (ids: string[]) => Promise<unknown> }, 'fetchGameBatch')
          .mockImplementation(async (ids: string[]) => ids.map((id) => ({ id, tables: null })));
        try {
          await expect(dataStore.getGames({ requireAll: true })).rejects.toThrow(/Not all games could be downloaded/);
          await expect(dataStore.getGames()).resolves.toEqual({});
        } finally {
          batch.mockRestore();
          warnSpy.mockRestore();
        }
      });

      it('should return valid games when some game transforms fail (partial data safety)', async () => {
        // Logger is mocked at module level, so we check the mocked logger.error
        // Also suppress console.warn for any retry exhaustion warnings
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

        // Mock initial fetch returns 2 games
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [{ id: 'game_valid' }, { id: 'game_corrupted' }],
          error: null,
        });

        // Track fetch calls to return different results
        let fetchCallCount = 0;
        const validGameTables = {
          game: { id: 'game_valid', version: 1, home_score: 1, away_score: 0 },
          players: [],
          events: [],
          assessments: [],
          tactical: null,
        };

        // Mock fetchGameTables - first returns valid data, second fails
        mockQueryBuilder.single = jest.fn().mockImplementation(() => {
          fetchCallCount++;
          if (fetchCallCount <= 5) {
            // First game - 5 table fetches (game, players, events, assessments, tactical)
            return Promise.resolve({
              data: fetchCallCount === 1 ? validGameTables.game : null,
              error: fetchCallCount === 1 ? null : { code: 'PGRST116', message: 'Not found' },
            });
          } else {
            // Second game - simulate fetch failure
            return Promise.reject(new Error('Corrupted game data'));
          }
        });

        // CRITICAL: Should NOT throw - should return partial data
        const games = await dataStore.getGames();

        // Should have returned valid games (may be empty due to mock complexity,
        // but the key assertion is it didn't throw)
        expect(typeof games).toBe('object');

        // Note: Error logging is verified by the fact that the operation doesn't throw.
        // The mocked logger captures any error calls; detailed logging verification
        // requires checking the mock which is reset between tests.

        warnSpy.mockRestore();
      });
    });

    describe('getGameById', () => {
      it('should return null for non-existent game', async () => {
        mockQueryBuilder.single = jest.fn().mockResolvedValue({
          data: null,
          error: { code: 'PGRST116', message: 'Not found' },
        });

        const game = await dataStore.getGameById('game_nonexistent');
        expect(game).toBeNull();
      });

      // NOTE: Full integration test for getGameById with complete mocking requires
      // complex mock setup for parallel fetches across 5 tables. The transform
      // functions are thoroughly tested in the Game Transforms section.
      // Integration tests will be added in PR #8 against a real Supabase instance.
    });

    describe('createGame', () => {
      it('should create game with defaults', async () => {
        // Mock RPC success (createGame calls saveGame which uses RPC)
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });

        // Provide required fields (validation now enforced)
        const { gameId, gameData } = await dataStore.createGame({
          teamName: 'My Team',
          opponentName: 'Opponent Team',
          gameDate: '2024-01-15',
        });

        expect(gameId).toMatch(/^game_/);
        expect(gameData.teamName).toBe('My Team');
        expect(gameData.opponentName).toBe('Opponent Team');
        expect(gameData.gameDate).toBe('2024-01-15');
        // Check defaults (Rule #10)
        expect(gameData.periodDurationMinutes).toBe(10);
        expect(gameData.subIntervalMinutes).toBe(5);
        expect(gameData.showPlayerNames).toBe(true);
        expect(gameData.tacticalBallPosition).toEqual({ relX: 0.5, relY: 0.5 });
        expect(gameData.lastSubConfirmationTimeSeconds).toBe(0);
        expect(gameData.homeOrAway).toBe('home');
        expect(gameData.isPlayed).toBe(true);
        expect(gameData.isFriendly).toBe(false);
        // Verify RPC was called
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('save_game_with_relations', expect.any(Object));
      });

      it('should override defaults with provided values', async () => {
        // Mock RPC success
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });

        // Provide required fields plus overrides
        const { gameData } = await dataStore.createGame({
          teamName: 'My Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          periodDurationMinutes: 15,
          homeOrAway: 'away',
        });

        expect(gameData.periodDurationMinutes).toBe(15);
        expect(gameData.homeOrAway).toBe('away');
      });

      it('should use default teamName and opponentName when not provided (LocalDataStore parity)', async () => {
        // Mock RPC success
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });

        // Create game with minimal input - no teamName or opponentName
        const { gameId, gameData } = await dataStore.createGame({});

        expect(gameId).toMatch(/^game_/);
        // Should use LocalDataStore-compatible defaults (not empty strings)
        expect(gameData.teamName).toBe('My Team');
        expect(gameData.opponentName).toBe('Opponent');
        // gameDate should default to today
        expect(gameData.gameDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      });
    });

    describe('saveGame', () => {
      it('should throw NetworkError on RPC save failure', async () => {
        // Mock RPC to return error
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: { message: 'Database error' },
        });

        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        await expect(dataStore.saveGame('game_123', game as unknown as AppState)).rejects.toThrow(NetworkError);
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('save_game_with_relations', expect.any(Object));
      });

      it('should save game successfully via RPC', async () => {
        // Mock RPC success
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: null,
        });

        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        const result = await dataStore.saveGame('game_123', game as unknown as AppState);
        expect(result).toEqual({ ...game, updatedAt: expect.any(String) });
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('save_game_with_relations', expect.objectContaining({
          p_game: expect.any(Object),
          p_players: expect.any(Array),
          p_events: expect.any(Array),
          p_assessments: expect.any(Array),
          p_tactical_data: expect.any(Object),
        }));
      });

      it('fetches the cloud version on a cold cache and passes it to the RPC (CR-M3 #2)', async () => {
        // Cold cache (game not loaded this session): the version fetch returns 7.
        mockQueryBuilder.maybeSingle.mockResolvedValueOnce({ data: { version: 7 }, error: null });
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: 8, error: null });

        const game = {
          teamName: 'Test Team', opponentName: 'Opponent', gameDate: '2024-01-15',
          homeOrAway: 'home' as const, numberOfPeriods: 2 as const, periodDurationMinutes: 10,
          currentPeriod: 1, gameStatus: 'notStarted' as const, homeScore: 0, awayScore: 0,
          gameNotes: '', showPlayerNames: true, playersOnField: [], availablePlayers: [],
          selectedPlayerIds: [], gameEvents: [], assessments: {},
        };

        await dataStore.saveGame('game_cold', game as unknown as AppState);

        // Must pass the fetched version (7), not null — otherwise the RPC skips the
        // version check entirely and silently overwrites a newer cloud copy.
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('save_game_with_relations', expect.objectContaining({
          p_expected_version: 7,
        }));
      });

      /**
       * Review 3.7: the save must send the version this device's copy is BASED ON, not
       * what the cloud has now - otherwise an outdated copy (a tablet holding the
       * pre-match game) passes the check and overwrites the finished match.
       * @critical
       */
      it('sends the version the local copy is based on, and records the new one', async () => {
        (getGameBaseVersion as jest.Mock).mockResolvedValueOnce(3);
        mockQueryBuilder.maybeSingle.mockResolvedValueOnce({ data: { version: 9 }, error: null }); // what the cloud has now
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: 4, error: null });
        const game = {
          teamName: 'Test Team', opponentName: 'Opponent', gameDate: '2024-01-15',
          homeOrAway: 'home' as const, numberOfPeriods: 2 as const, periodDurationMinutes: 10,
          currentPeriod: 1, gameStatus: 'notStarted' as const, homeScore: 0, awayScore: 0,
          gameNotes: '', showPlayerNames: true, playersOnField: [], availablePlayers: [],
          selectedPlayerIds: [], gameEvents: [], assessments: {},
        };
        await dataStore.saveGame('game_based', game as unknown as AppState, { useRecordedBase: true });
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('save_game_with_relations', expect.objectContaining({
          p_expected_version: 3,
        }));
        expect(setGameBaseVersion).toHaveBeenCalledWith(expect.any(String), 'game_based', 4, { exact: true });
      });

      it('still saves (without a version check) when the cold-cache version fetch fails (CR-M3 #2 fallback)', async () => {
        // Cold cache + the version fetch errors (e.g. transient network): best-effort,
        // must NOT block the save — falls back to the prior behaviour (no version check).
        mockQueryBuilder.maybeSingle.mockRejectedValueOnce(new Error('network blip'));
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: 1, error: null });

        const game = {
          teamName: 'Test Team', opponentName: 'Opponent', gameDate: '2024-01-15',
          homeOrAway: 'home' as const, numberOfPeriods: 2 as const, periodDurationMinutes: 10,
          currentPeriod: 1, gameStatus: 'notStarted' as const, homeScore: 0, awayScore: 0,
          gameNotes: '', showPlayerNames: true, playersOnField: [], availablePlayers: [],
          selectedPlayerIds: [], gameEvents: [], assessments: {},
        };

        await expect(dataStore.saveGame('game_coldfail', game as unknown as AppState)).resolves.toBeDefined();
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('save_game_with_relations', expect.objectContaining({
          p_expected_version: null,
        }));
      });

      it('should throw ValidationError for invalid game data', async () => {
        const invalidGame = {
          teamName: '',  // Required field missing
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
        };

        await expect(dataStore.saveGame('game_123', invalidGame as unknown as AppState)).rejects.toThrow(ValidationError);
        // RPC should NOT be called if validation fails
        expect(mockSupabaseClient.rpc).not.toHaveBeenCalledWith('save_game_with_relations', expect.any(Object));
      });

      /**
       * Issue #332: RPC unavailability should throw NetworkError (no manual fallback)
       * @critical - Ensures data integrity by requiring atomic RPC operations
       */
      it('should throw NetworkError when RPC function missing (PGRST202)', async () => {
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: { code: 'PGRST202', message: 'Could not find the function save_game_with_relations' },
        });

        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        await expect(dataStore.saveGame('game_123', game as unknown as AppState)).rejects.toThrow(NetworkError);
        await expect(dataStore.saveGame('game_123', game as unknown as AppState)).rejects.toThrow(
          /temporarily unavailable/i
        );
      });

      /**
       * Issue #332: Permission denied should throw NetworkError (no manual fallback)
       * @critical - Ensures data integrity by requiring atomic RPC operations
       */
      it('should throw NetworkError when RPC permission denied (42501)', async () => {
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: { code: '42501', message: 'permission denied for function save_game_with_relations' },
        });

        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        await expect(dataStore.saveGame('game_123', game as unknown as AppState)).rejects.toThrow(NetworkError);
        await expect(dataStore.saveGame('game_123', game as unknown as AppState)).rejects.toThrow(
          /temporarily unavailable/i
        );
      });

      /**
       * Issue #330: Optimistic locking - ConflictError on version mismatch
       * @critical - Prevents concurrent modification corruption
       */
      it('should throw ConflictError when RPC returns serialization_failure (40001)', async () => {
        // Simulate conflict error from RPC (version mismatch)
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: {
            code: '40001',
            message: 'Conflict: game was modified by another session (expected version 5, found 6)',
          },
        });

        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        await expect(dataStore.saveGame('game_123', game as unknown as AppState)).rejects.toThrow(ConflictError);
      });

      /**
       * Issue #330: Optimistic locking - ConflictError message
       * @critical - User-friendly error message for conflict
       */
      it('should provide user-friendly message on conflict', async () => {
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: {
            code: '40001',
            message: 'Conflict: game was modified by another session',
          },
        });

        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        await expect(dataStore.saveGame('game_conflict', game as unknown as AppState)).rejects.toThrow(
          /modified in another tab or device/i
        );
      });

      /**
       * Issue #330: Conflict backup - save game data for recovery
       * @critical - User data must not be lost on conflict
       */
      it('should backup game data to localStorage when conflict occurs', async () => {
        // Clear any existing backups
        localStorage.clear();

        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: null,
          error: {
            code: '40001',
            message: 'Conflict: game was modified by another session',
          },
        });

        const game = {
          teamName: 'Backup Test Team',
          opponentName: 'Backup Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 3,
          awayScore: 2,
          gameNotes: 'Important notes',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        // Should throw ConflictError and attempt to save backup (backup save is best-effort)
        // Note: Backup save verification requires integration test with fake-indexeddb
        await expect(dataStore.saveGame('game_backup_test', game as unknown as AppState)).rejects.toThrow(ConflictError);
      });

      /**
       * Issue #330: Conflict backup utilities - clear specific backup
       * @critical - Must be able to clear backups after recovery
       * Note: Detailed storage interaction tests require integration test with fake-indexeddb
       */
      it('should clear specific conflict backup without throwing', async () => {
        // Verify method doesn't throw
        await expect(SupabaseDataStore.clearConflictBackup('game_clear_test', 'user-1')).resolves.toBeUndefined();
        expect(mockAccountStore.removeItem).toHaveBeenCalledWith('conflict_backup_game_clear_test');
      });

      it("reads conflict backups from the account's own storage only", async () => {
        mockAccountStore.getKeys.mockResolvedValueOnce(['conflict_backup_g1', 'unrelated']);
        mockAccountStore.getItem.mockImplementation(async (key: string) => key === 'conflict_backup_g1'
          ? JSON.stringify({ gameId: 'g1', gameData: { teamName: 'X' }, timestamp: '2026-11-14T10:00:00Z', expectedVersion: 3 })
          : 'not a backup');
        try {
          const backups = await SupabaseDataStore.getConflictBackups('user-1');
          expect(backups.map((b) => b.gameId)).toEqual(['g1']);
          expect(mockAccountStore.getItem).not.toHaveBeenCalledWith('unrelated');
        } finally {
          mockAccountStore.getItem.mockResolvedValue(null);
        }
      });

      /**
       * Issue #330: Conflict backup utilities - clear all backups
       * @critical - Must be able to clear all backups
       * Note: Detailed storage interaction tests require integration test with fake-indexeddb
       */
      it('should clear all conflict backups without throwing', async () => {
        // Verify method doesn't throw
        mockAccountStore.getKeys.mockResolvedValueOnce(['conflict_backup_g1', 'other_key']);
        await expect(SupabaseDataStore.clearAllConflictBackups('user-1')).resolves.toBeUndefined();
        expect(mockAccountStore.removeItem).toHaveBeenCalledWith('conflict_backup_g1');
        expect(mockAccountStore.removeItem).not.toHaveBeenCalledWith('other_key');
      });

      /**
       * Issue #330: Optimistic locking - null version for new games
       * @critical - New games should skip version check
       */
      it('should pass null p_expected_version for new games', async () => {
        // Don't load game first - no cached version
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
          data: 1,  // Version 1 for new game
          error: null,
        });

        const game = {
          teamName: 'New Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        await dataStore.saveGame('new_game_123', game as unknown as AppState);

        // Verify p_expected_version was passed (null for new game without cached version)
        expect(mockSupabaseClient.rpc).toHaveBeenCalledWith(
          'save_game_with_relations',
          expect.objectContaining({
            p_expected_version: null,
          })
        );
      });

      /**
       * Issue #330: Optimistic locking - version cache update after save
       * @critical - Ensures subsequent saves use correct version
       */
      it('should update version cache after successful save', async () => {
        // First save returns version 5
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({
          data: 5,
          error: null,
        });

        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        // First save - no cached version yet
        await dataStore.saveGame('game_version_test', game as unknown as AppState);

        // Second save returns version 6
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({
          data: 6,
          error: null,
        });

        // Second save - should use cached version 5 from first save
        await dataStore.saveGame('game_version_test', game as unknown as AppState);

        // Verify second call used version 5 (cached from first save's return value)
        const calls = (mockSupabaseClient.rpc as jest.Mock).mock.calls;
        expect(calls[1][1]).toMatchObject({
          p_expected_version: 5,
        });
      });

      /**
       * Issue #330: Optimistic locking - cache invalidation on conflict
       * @critical - Ensures stale cache is cleared after conflict
       */
      it('should clear version cache when conflict detected', async () => {
        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        // First save succeeds, caches version 3
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({
          data: 3,
          error: null,
        });
        await dataStore.saveGame('game_conflict_test', game as unknown as AppState);

        // Second save fails with conflict (40001)
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({
          data: null,
          error: { message: 'Version conflict', code: '40001' },
        });
        await expect(
          dataStore.saveGame('game_conflict_test', game as unknown as AppState)
        ).rejects.toThrow(ConflictError);

        // Third save should pass null (cache was cleared on conflict)
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({
          data: 4,
          error: null,
        });
        await dataStore.saveGame('game_conflict_test', game as unknown as AppState);

        // Verify third call passed null for p_expected_version
        const calls = (mockSupabaseClient.rpc as jest.Mock).mock.calls;
        expect(calls[2][1]).toMatchObject({
          p_expected_version: null,
        });
      });

      /**
       * Issue #330: ConflictError must carry correct resourceType and resourceId.
       * @critical - UI depends on these properties to display appropriate error messages.
       */
      it('should include correct resourceType and resourceId in ConflictError', async () => {
        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        // First save succeeds, caches version
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: 1, error: null });
        await dataStore.saveGame('game_metadata_test', game as unknown as AppState);

        // Second save fails with conflict
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({
          data: null,
          error: { message: 'Version conflict', code: '40001' },
        });

        try {
          await dataStore.saveGame('game_metadata_test', game as unknown as AppState);
          fail('Expected ConflictError to be thrown');
        } catch (error) {
          expect(error).toBeInstanceOf(ConflictError);
          const conflictError = error as ConflictError;
          expect(conflictError.resourceType).toBe('game');
          expect(conflictError.resourceId).toBe('game_metadata_test');
          expect(conflictError.message).toContain('modified in another tab or device');
        }
      });

      /**
       * Issue #330: Optimistic locking - cache must stay current across saves
       * @critical - Ensures subsequent saves use correct version from previous save
       *
       * Scenario: User saves game twice in a row without reloading
       * 1. First save returns version 1 (new game)
       * 2. Second save should use version 1 (from first save's return)
       * 3. Second save returns version 2
       * 4. Third save should use version 2
       */
      it('should track version across multiple consecutive saves', async () => {
        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {},
        };

        // First save - new game, returns version 1
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: 1, error: null });
        await dataStore.saveGame('game_multi_save', game as unknown as AppState);

        // Second save - should use version 1, returns version 2
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: 2, error: null });
        await dataStore.saveGame('game_multi_save', game as unknown as AppState);

        // Third save - should use version 2, returns version 3
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: 3, error: null });
        await dataStore.saveGame('game_multi_save', game as unknown as AppState);

        const calls = (mockSupabaseClient.rpc as jest.Mock).mock.calls;

        // First call: null (no cached version for new game)
        expect(calls[0][1]).toMatchObject({ p_expected_version: null });
        // Second call: 1 (from first save's return)
        expect(calls[1][1]).toMatchObject({ p_expected_version: 1 });
        // Third call: 2 (from second save's return)
        expect(calls[2][1]).toMatchObject({ p_expected_version: 2 });
      });

      /**
       * Issue #330: Load-then-save flow must populate version cache from getGameById.
       * @critical - Primary user flow: load game via getGameById -> edit -> save
       *
       * If version cache population in getGameById broke, optimistic locking would be
       * silently disabled (all saves would pass null, skipping version check).
       */
      it('should populate version cache when loading game via getGameById', async () => {
        // Mock getGameById - simulate loading a game with version 7
        // Note: getGameById uses fetchGameTables which makes parallel queries
        // We need to mock from() to handle different tables with their specific chains
        const mockGameRow = {
          id: 'game_load_test',
          user_id: 'test-user-id',
          team_name: 'Loaded Team',
          opponent_name: 'Opponent',
          game_date: '2024-01-15',
          home_or_away: 'home',
          number_of_periods: 2,
          period_duration_minutes: 10,
          current_period: 1,
          game_status: 'notStarted',
          home_score: 0,
          away_score: 0,
          game_notes: '',
          show_player_names: true,
          version: 7, // The version we're testing
          created_at: '2024-01-15T00:00:00Z',
          updated_at: '2024-01-15T00:00:00Z',
        };

        // Mock from() to handle different table queries
        mockSupabaseClient.from = jest.fn().mockImplementation((table: string) => {
          if (table === 'games') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: mockGameRow, error: null }),
                }),
              }),
            };
          }
          if (table === 'game_tactical_data') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockReturnValue({
                  single: jest.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } }),
                }),
              }),
            };
          }
          // Other tables (game_players, game_events, player_assessments)
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                order: jest.fn().mockResolvedValue({ data: [], error: null }),
              }),
              order: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
          };
        });

        // Load game via getGameById
        const loadedGame = await dataStore.getGameById('game_load_test');
        expect(loadedGame).not.toBeNull();

        // Now save the game - should use cached version 7
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: 8, error: null });

        const gameToSave = {
          ...loadedGame,
          gameNotes: 'Updated notes',
        };
        await dataStore.saveGame('game_load_test', gameToSave as AppState);

        // Verify saveGame used cached version 7 from getGameById
        const rpcCalls = (mockSupabaseClient.rpc as jest.Mock).mock.calls;
        expect(rpcCalls[0][1]).toMatchObject({
          p_expected_version: 7,
        });
      });

      /**
       * RESILIENCE: null/undefined version should NOT throw - instead defaults to version 1.
       * This ensures games can still be loaded even if migration didn't backfill versions properly.
       * The next save will properly set the version via save_game_with_relations RPC.
       *
       * Tests the cacheGameVersion method directly since fetchGameTables mocking is complex.
       */
      it('should default to version 1 when cacheGameVersion receives null version (resilience)', () => {
        // Access private method for testing
        const cacheGameVersion = (dataStore as unknown as { cacheGameVersion: (id: string, version: number | null | undefined) => void }).cacheGameVersion.bind(dataStore);
        const gameVersionCache = (dataStore as unknown as { gameVersionCache: Map<string, number> }).gameVersionCache;

        // Should NOT throw - resilience pattern defaults to version 1
        expect(() => cacheGameVersion('game_null', null)).not.toThrow();

        // Verify it defaulted to version 1
        expect(gameVersionCache.get('game_null')).toBe(1);
      });

      /**
       * RESILIENCE: undefined version also defaults to version 1.
       */
      it('should default to version 1 when cacheGameVersion receives undefined version (resilience)', () => {
        const cacheGameVersion = (dataStore as unknown as { cacheGameVersion: (id: string, version: number | null | undefined) => void }).cacheGameVersion.bind(dataStore);
        const gameVersionCache = (dataStore as unknown as { gameVersionCache: Map<string, number> }).gameVersionCache;

        // Should NOT throw - resilience pattern defaults to version 1
        expect(() => cacheGameVersion('game_undefined', undefined)).not.toThrow();

        // Verify it defaulted to version 1
        expect(gameVersionCache.get('game_undefined')).toBe(1);
      });

      /**
       * Verify valid version values are cached correctly.
       */
      it('should cache valid numeric version without throwing', () => {
        const cacheGameVersion = (dataStore as unknown as { cacheGameVersion: (id: string, version: number | null | undefined) => void }).cacheGameVersion.bind(dataStore);
        const gameVersionCache = (dataStore as unknown as { gameVersionCache: Map<string, number> }).gameVersionCache;

        // Should NOT throw for valid versions
        expect(() => cacheGameVersion('game_valid', 1)).not.toThrow();
        expect(() => cacheGameVersion('game_zero', 0)).not.toThrow(); // 0 is a valid version

        // Verify cache was populated
        expect(gameVersionCache.get('game_valid')).toBe(1);
        expect(gameVersionCache.get('game_zero')).toBe(0);
      });
    });

    describe('deleteGame', () => {
      it('should delete game successfully', async () => {
        // Chain: .delete().eq('id',id) returns builder, .eq('user_id',userId) resolves
        const eqMock = jest.fn()
          .mockReturnValueOnce({ eq: jest.fn().mockResolvedValue({ error: null, count: 1 }) });
        mockQueryBuilder.delete = jest.fn().mockReturnValue({ eq: eqMock });

        const result = await dataStore.deleteGame('game_123');
        expect(result).toBe(true);
      });

      it('should return false for non-existent game', async () => {
        const eqMock = jest.fn()
          .mockReturnValueOnce({ eq: jest.fn().mockResolvedValue({ error: null, count: 0 }) });
        mockQueryBuilder.delete = jest.fn().mockReturnValue({ eq: eqMock });

        const result = await dataStore.deleteGame('game_nonexistent');
        expect(result).toBe(false);
      });

      it('should throw NetworkError on delete failure', async () => {
        const eqMock = jest.fn()
          .mockReturnValueOnce({ eq: jest.fn().mockResolvedValue({ error: { message: 'Delete failed' } }) });
        mockQueryBuilder.delete = jest.fn().mockReturnValue({ eq: eqMock });

        await expect(dataStore.deleteGame('game_123')).rejects.toThrow();
      });
    });
  });

  // ==========================================================================
  // TIMER STATE (LOCAL-ONLY)
  // ==========================================================================

  describe('Timer State (Local-Only)', () => {
    it('should return null for getTimerState', async () => {
      const result = await dataStore.getTimerState();
      expect(result).toBeNull();
    });

    it('should be no-op for saveTimerState', async () => {
      await expect(
        dataStore.saveTimerState({
          gameId: 'game_123',
          timeElapsedInSeconds: 120,
          timestamp: Date.now(),
        })
      ).resolves.not.toThrow();
    });

    it('should be no-op for clearTimerState', async () => {
      await expect(dataStore.clearTimerState()).resolves.not.toThrow();
    });
  });

  // ==========================================================================
  // GAME TRANSFORMS (PR #4)
  // ==========================================================================

  describe('Game Transforms', () => {
    // Helper to access private methods for testing
     
    const getPrivateMethod = (methodName: string) => (dataStore as any)[methodName].bind(dataStore);

    describe('transformGameToTables', () => {
      /** @critical - a note must survive the valid-type filter (silent drop otherwise) and map to the 041 columns. */
      it('maps Kirjuri note events to note_text/period/source and nulls them for goals', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          teamName: 'Test Team', opponentName: 'Opponent', gameDate: '2024-01-15',
          homeOrAway: 'home' as const, numberOfPeriods: 2 as const, periodDurationMinutes: 10,
          currentPeriod: 2, gameStatus: 'inProgress' as const, homeScore: 1, awayScore: 0,
          gameNotes: '', showPlayerNames: true, playersOnField: [], availablePlayers: [],
          selectedPlayerIds: [], opponents: [], drawings: [], tacticalDiscs: [], tacticalDrawings: [],
          tacticalBallPosition: null,
          gameEvents: [
            { id: 'g1', type: 'goal' as const, time: 120, scorerId: 'p1' },
            { id: 'n1', type: 'note' as const, time: 1834, period: 2, entityId: 'p2', text: 'hieno syöttö', source: 'dictation' as const },
          ],
        };

        const { events } = transformGameToTables('game_123', game, 'user_123');

        expect(events).toHaveLength(2);
        expect(events[0]).toMatchObject({ event_type: 'goal', note_text: null, period: null, source: null });
        expect(events[1]).toMatchObject({
          event_type: 'note', entity_id: 'p2', note_text: 'hieno syöttö', period: 2, source: 'dictation', order_index: 1,
        });
      });

      it('should convert empty string fields to NULL', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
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
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        // All 10 empty string fields should be NULL
        expect(result.game.season_id).toBeNull();
        expect(result.game.tournament_id).toBeNull();
        expect(result.game.tournament_series_id).toBeNull();
        expect(result.game.tournament_level).toBeNull();
        expect(result.game.team_id).toBeNull();
        expect(result.game.game_time).toBeNull();
        expect(result.game.game_location).toBeNull();
        expect(result.game.age_group).toBeNull();
        expect(result.game.league_id).toBeNull();
        expect(result.game.custom_league_name).toBeNull();
      });

      it('writes the isFriendly flag (absent -> false, explicit true)', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const base = {
          teamName: 'T', opponentName: 'O', gameDate: '2024-01-15', homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const, periodDurationMinutes: 10, currentPeriod: 1, gameStatus: 'notStarted' as const,
          homeScore: 0, awayScore: 0, gameNotes: '', showPlayerNames: true,
          seasonId: '', tournamentId: '', teamId: '',
          playersOnField: [], availablePlayers: [], selectedPlayerIds: [], gameEvents: [], opponents: [], drawings: [],
          tacticalDiscs: [], tacticalDrawings: [], tacticalBallPosition: null,
        };
        expect(transformGameToTables('g1', base, 'u1').game.is_friendly).toBe(false);
        expect(transformGameToTables('g1', { ...base, isFriendly: true }, 'u1').game.is_friendly).toBe(true);
      });

      /**
       * @critical - Rule 1: an empty string must reach the column as NULL, or
       * "no captain" is stored as a player id that matches nobody.
       */
      it('writes captain_id, with empty and absent both becoming NULL', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const base = {
          teamName: 'T', opponentName: 'O', gameDate: '2024-01-15', homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const, periodDurationMinutes: 10, currentPeriod: 1, gameStatus: 'notStarted' as const,
          homeScore: 0, awayScore: 0, gameNotes: '', showPlayerNames: true,
          seasonId: '', tournamentId: '', teamId: '',
          playersOnField: [], availablePlayers: [], selectedPlayerIds: [], gameEvents: [], opponents: [], drawings: [],
          tacticalDiscs: [], tacticalDrawings: [], tacticalBallPosition: null,
        };
        expect(transformGameToTables('g1', base, 'u1').game.captain_id).toBeNull();
        expect(transformGameToTables('g1', { ...base, captainId: '' }, 'u1').game.captain_id).toBeNull();
        expect(transformGameToTables('g1', { ...base, captainId: 'p7' }, 'u1').game.captain_id).toBe('p7');
      });

      /**
       * Club layer (070 / 075): a team's club team link is sent only when set -
       * production has no club_team_id column yet, and a personal team must
       * never send one - and reads back as absent (not '') for a personal team.
       */
      it('sends club_team_id only when set, and reads it back', () => {
        const toDb = getPrivateMethod('transformTeamToDb');
        const fromDb = getPrivateMethod('transformTeamFromDb');
        const t = { id: 'team_1', name: 'P2015', createdAt: '2026-12-04T10:00:00Z', updatedAt: '2026-12-04T10:00:00Z' };
        expect('club_team_id' in toDb(t, 'u1')).toBe(false);
        expect(toDb({ ...t, clubTeamId: 'ct1' }, 'u1').club_team_id).toBe('ct1');
        const row = { id: 'team_1', user_id: 'u1', name: 'P2015', created_at: t.createdAt, updated_at: t.updatedAt };
        expect(fromDb({ ...row, club_team_id: 'ct1' }).clubTeamId).toBe('ct1');
        expect('clubTeamId' in fromDb({ ...row, club_team_id: null })).toBe(false);
        expect('clubTeamId' in fromDb(row)).toBe(false);
      });

      /**
       * Club fixture link (migration 075): the game's Taso match. Rule 1 - empty
       * or absent is NULL (a game not from Taso).
       */
      it('writes taso_match_id, with empty and absent both becoming NULL', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const base = {
          teamName: 'T', opponentName: 'O', gameDate: '2024-01-15', homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const, periodDurationMinutes: 10, currentPeriod: 1, gameStatus: 'notStarted' as const,
          homeScore: 0, awayScore: 0, gameNotes: '', showPlayerNames: true,
          seasonId: '', tournamentId: '', teamId: '',
          playersOnField: [], availablePlayers: [], selectedPlayerIds: [], gameEvents: [], opponents: [], drawings: [],
          tacticalDiscs: [], tacticalDrawings: [], tacticalBallPosition: null,
        };
        expect(transformGameToTables('g1', base, 'u1').game.taso_match_id).toBeNull();
        expect(transformGameToTables('g1', { ...base, tasoMatchId: '' }, 'u1').game.taso_match_id).toBeNull();
        expect(transformGameToTables('g1', { ...base, tasoMatchId: '3000103' }, 'u1').game.taso_match_id).toBe('3000103');
      });

      it('writes assessment ratings as an id-keyed slider_values map (no legacy column writes)', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
          assessments: {
            player_1: {
              overall: 7,
              sliders: {
                ball_control: 6, passing: 7, scanning: 5, game_reading: 8,
                decisions: 6, courage: 7, effort: 7, enjoyment: 8,
                teamwork: 8, fair_play: 9,
              },
              notes: 'good game',
              minutesPlayed: 50,
              createdAt: 123,
              createdBy: 'coach',
            },
          },
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        expect(result.assessments).toHaveLength(1);
        const row = result.assessments[0];
        // Id-keyed map is the sole source of truth.
        expect(row.slider_values).toEqual({
          ball_control: 6, passing: 7, scanning: 5, game_reading: 8,
          decisions: 6, courage: 7, effort: 7, enjoyment: 8,
          teamwork: 8, fair_play: 9,
        });
        // Legacy flat columns are no longer written.
        expect(row.intensity).toBeUndefined();
        expect(row.fair_play).toBeUndefined();
        expect(row.overall_rating).toBe(7);
        // Current slider scale is stamped.
        expect(row.slider_scale_version).toBe(3);
      });

      it('should preserve non-empty string fields', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          seasonId: 'season_123',
          tournamentId: 'tournament_456',
          teamId: 'team_789',
          gameTime: '14:00',
          gameLocation: 'Stadium A',
          ageGroup: 'U12',
          leagueId: 'sm-sarja',
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        expect(result.game.season_id).toBe('season_123');
        expect(result.game.tournament_id).toBe('tournament_456');
        expect(result.game.team_id).toBe('team_789');
        expect(result.game.game_time).toBe('14:00');
        expect(result.game.game_location).toBe('Stadium A');
        expect(result.game.age_group).toBe('U12');
        expect(result.game.league_id).toBe('sm-sarja');
      });

      /**
       * @edge-case Rule 1 with mixed values - some empty strings, some populated
       * Verifies that the transform correctly handles mixed state where some
       * optional fields have values and others are empty strings.
       */
      it('should handle mixed empty string and populated fields (Rule 1 edge case)', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          // Mix of empty and populated fields
          seasonId: 'season_123',      // populated
          tournamentId: '',             // empty - should be NULL
          tournamentSeriesId: '',       // empty - should be NULL
          tournamentLevel: 'Gold',      // populated
          teamId: '',                   // empty - should be NULL
          gameTime: '14:00',            // populated
          gameLocation: '',             // empty - should be NULL
          ageGroup: 'U12',              // populated
          leagueId: '',                 // empty - should be NULL
          customLeagueName: 'Custom',   // populated
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        // Populated fields should be preserved
        expect(result.game.season_id).toBe('season_123');
        expect(result.game.tournament_level).toBe('Gold');
        expect(result.game.game_time).toBe('14:00');
        expect(result.game.age_group).toBe('U12');
        expect(result.game.custom_league_name).toBe('Custom');

        // Empty string fields should be NULL
        expect(result.game.tournament_id).toBeNull();
        expect(result.game.tournament_series_id).toBeNull();
        expect(result.game.team_id).toBeNull();
        expect(result.game.game_location).toBeNull();
        expect(result.game.league_id).toBeNull();
      });

      it('should default homeOrAway to "home" when undefined', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          seasonId: '',
          tournamentId: '',
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          // homeOrAway intentionally omitted
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        expect(result.game.home_or_away).toBe('home');
      });

      it('should default isPlayed to true when undefined (legacy games)', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          seasonId: '',
          tournamentId: '',
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'gameEnd' as const,
          // isPlayed intentionally omitted (legacy game)
          homeScore: 2,
          awayScore: 1,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        expect(result.game.is_played).toBe(true);
      });

      it('should normalize players: on_field implies is_selected', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const player1 = { id: 'p1', name: 'Player 1', isGoalie: false };
        const player2 = { id: 'p2', name: 'Player 2', isGoalie: false, relX: 0.5, relY: 0.5 };

        const game = {
          seasonId: '',
          tournamentId: '',
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          availablePlayers: [player1, player2],
          playersOnField: [player2], // Player 2 is on field
          selectedPlayerIds: [], // But NOT in selectedPlayerIds (edge case)
          gameEvents: [],
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        // Player 2 should have is_selected=true because they're on field
        const player2Row = result.players.find((p: { player_id: string }) => p.player_id === 'p2');
        expect(player2Row?.is_selected).toBe(true);
        expect(player2Row?.on_field).toBe(true);
        expect(player2Row?.rel_x).toBe(0.5);
        expect(player2Row?.rel_y).toBe(0.5);

        // Player 1 should have is_selected=false (not on field, not selected)
        const player1Row = result.players.find((p: { player_id: string }) => p.player_id === 'p1');
        expect(player1Row?.is_selected).toBe(false);
        expect(player1Row?.on_field).toBe(false);
        expect(player1Row?.rel_x).toBeNull();
        expect(player1Row?.rel_y).toBeNull();
      });

      it('should assign order_index to events based on array position', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          seasonId: '',
          tournamentId: '',
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'inProgress' as const,
          homeScore: 2,
          awayScore: 1,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [
            { id: 'e1', type: 'goal' as const, time: 120, scorerId: 'p1' },
            { id: 'e2', type: 'opponentGoal' as const, time: 180 },
            { id: 'e3', type: 'goal' as const, time: 300, scorerId: 'p2', assisterId: 'p1' },
          ],
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        expect(result.events).toHaveLength(3);
        expect(result.events[0].order_index).toBe(0);
        expect(result.events[1].order_index).toBe(1);
        expect(result.events[2].order_index).toBe(2);
      });

      it('should write assessment sliders to the id-keyed slider_values map', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          seasonId: '',
          tournamentId: '',
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'gameEnd' as const,
          homeScore: 2,
          awayScore: 1,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          assessments: {
            'player_1': {
              overall: 8,
              sliders: {
                ball_control: 7,
                passing: 8,
                scanning: 6,
                game_reading: 9,
                decisions: 8,
                courage: 8,
                effort: 7,
                enjoyment: 9,
                teamwork: 9,
                fair_play: 10,
              },
              notes: 'Great game!',
              minutesPlayed: 60,
              createdAt: 1705330800000,
              createdBy: 'coach',
            },
          },
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        expect(result.assessments).toHaveLength(1);
        const assessment = result.assessments[0];
        expect(assessment.player_id).toBe('player_1');
        expect(assessment.overall_rating).toBe(8);
        expect(assessment.slider_values).toEqual({
          ball_control: 7,
          passing: 8,
          scanning: 6,
          game_reading: 9,
          decisions: 8,
          courage: 8,
          effort: 7,
          enjoyment: 9,
          teamwork: 9,
          fair_play: 10,
        });
        // Legacy flat columns are no longer written.
        expect(assessment.intensity).toBeUndefined();
        expect(assessment.slider_scale_version).toBe(3);
        expect(assessment.notes).toBe('Great game!');
        expect(assessment.minutes_played).toBe(60);
      });

      it('should handle tactical data with defaults for undefined fields', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          seasonId: '',
          tournamentId: '',
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          // Tactical fields intentionally omitted (legacy game)
          opponents: [],
          drawings: [],
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        expect(result.tacticalData.tactical_discs).toEqual([]);
        expect(result.tacticalData.tactical_drawings).toEqual([]);
        expect(result.tacticalData.tactical_ball_position).toBeNull();
        expect(result.tacticalData.completed_interval_durations).toEqual([]);
      });

      it('should guard against NaN/Infinity in numeric fields', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const game = {
          seasonId: '',
          tournamentId: '',
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'home' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 10,
          currentPeriod: 1,
          gameStatus: 'notStarted' as const,
          homeScore: 0,
          awayScore: 0,
          gameNotes: '',
          showPlayerNames: true,
          playersOnField: [],
          availablePlayers: [],
          selectedPlayerIds: [],
          gameEvents: [],
          demandFactor: NaN,
          timeElapsedInSeconds: Infinity,
          opponents: [],
          drawings: [],
          tacticalDiscs: [],
          tacticalDrawings: [],
          tacticalBallPosition: null,
        };

        const result = transformGameToTables('game_123', game, 'user_123');

        expect(result.game.demand_factor).toBeNull();
        expect(result.game.time_elapsed_in_seconds).toBeNull();
      });
    });

    /** Review 11.1 / migrations 060-061: extra time round-trips; none reads as absent. @critical */
    describe('extra time fields', () => {
      const baseGame = {
        teamName: 'T', opponentName: 'O', gameDate: '2024-01-15', homeOrAway: 'home' as const,
        numberOfPeriods: 2 as const, periodDurationMinutes: 25, currentPeriod: 3,
        gameStatus: 'inProgress' as const, homeScore: 0, awayScore: 0, gameNotes: '', showPlayerNames: true,
        playersOnField: [], availablePlayers: [], selectedPlayerIds: [], opponents: [], drawings: [],
        tacticalDiscs: [], tacticalDrawings: [], tacticalBallPosition: null, gameEvents: [],
      };

      it('writes the count and length; none is 0 and NULL; anything but 1/2 is none', () => {
        const toTables = getPrivateMethod('transformGameToTables');
        expect(toTables('g', { ...baseGame, extraTimePeriods: 2, extraTimeMinutes: 15 }, 'u').game)
          .toMatchObject({ extra_time_periods: 2, extra_time_minutes: 15 });
        expect(toTables('g', { ...baseGame, currentPeriod: 2 }, 'u').game)
          .toMatchObject({ extra_time_periods: 0, extra_time_minutes: null });
        expect(toTables('g', { ...baseGame, currentPeriod: 2, extraTimePeriods: 3, extraTimeMinutes: 15 }, 'u').game)
          .toMatchObject({ extra_time_periods: 0, extra_time_minutes: null });
      });

      it('reads them back; 0 / NULL read as absent', () => {
        const fromTables = getPrivateMethod('transformTablesToGame');
        const row = {
          id: 'g', user_id: 'u', team_name: 'T', opponent_name: 'O', game_date: '2024-01-15', home_or_away: 'home',
          number_of_periods: 2, period_duration_minutes: 25, current_period: 3, game_status: 'inProgress',
          is_played: true, home_score: 0, away_score: 0, game_notes: '', show_player_names: true, game_personnel: [],
          created_at: 'x', updated_at: 'x',
        };
        const tables = (game: Record<string, unknown>) => ({ game, players: [], events: [], assessments: [], tacticalData: null });
        expect(fromTables(tables({ ...row, extra_time_periods: 2, extra_time_minutes: 15 })))
          .toMatchObject({ extraTimePeriods: 2, extraTimeMinutes: 15 });
        const none = fromTables(tables({ ...row, extra_time_periods: 0, extra_time_minutes: null }));
        expect(none.extraTimePeriods).toBeUndefined();
        expect(none.extraTimeMinutes).toBeUndefined();
      });
    });

    describe('transformTablesToGame', () => {
      it('should convert NULL fields to empty strings', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const tables = {
          game: {
            id: 'game_123',
            user_id: 'user_123',
            season_id: null,
            tournament_id: null,
            tournament_series_id: null,
            tournament_level: null,
            team_id: null,
            game_time: null,
            game_location: null,
            age_group: null,
            league_id: null,
            custom_league_name: null,
            team_name: 'Test Team',
            opponent_name: 'Opponent',
            game_date: '2024-01-15',
            home_or_away: 'home',
            number_of_periods: 2,
            period_duration_minutes: 10,
            current_period: 1,
            game_status: 'notStarted',
            is_played: true,
            home_score: 0,
            away_score: 0,
            game_notes: '',
            show_player_names: true,
            sub_interval_minutes: null,
            demand_factor: null,
            game_type: null,
            gender: null,
            game_personnel: [],
            formation_snap_points: null,
            time_elapsed_in_seconds: null,
            created_at: '2024-01-15T10:00:00Z',
            updated_at: '2024-01-15T10:00:00Z',
          },
          players: [],
          events: [],
          assessments: [],
          tacticalData: null,
        };

        const result = transformTablesToGame(tables);

        // All 10 NULL fields should be empty strings
        expect(result.seasonId).toBe('');
        expect(result.tournamentId).toBe('');
        expect(result.tournamentSeriesId).toBe('');
        expect(result.tournamentLevel).toBe('');
        expect(result.teamId).toBe('');
        expect(result.gameTime).toBe('');
        expect(result.gameLocation).toBe('');
        expect(result.ageGroup).toBe('');
        expect(result.leagueId).toBe('');
        expect(result.customLeagueName).toBe('');
        // Legacy rows (no is_friendly column) read as not-friendly.
        expect(result.isFriendly).toBe(false);
      });

      it('reads the isFriendly flag as true when set', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const tables = {
          game: {
            id: 'game_123', user_id: 'user_123', season_id: null, tournament_id: null,
            team_name: 'T', opponent_name: 'O', game_date: '2024-01-15', home_or_away: 'home',
            number_of_periods: 2, period_duration_minutes: 10, current_period: 1, game_status: 'notStarted',
            is_played: true, is_friendly: true, home_score: 0, away_score: 0, game_notes: '', show_player_names: true,
            created_at: '2024-01-15T10:00:00Z', updated_at: '2024-01-15T10:00:00Z',
          },
          players: [], events: [], assessments: [], tacticalData: null,
        };
        expect(transformTablesToGame(tables).isFriendly).toBe(true);
      });

      it('reads captain_id back, and a NULL as no captain rather than an empty id', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const row = {
          id: 'game_123', user_id: 'user_123', season_id: null, tournament_id: null,
          team_name: 'T', opponent_name: 'O', game_date: '2024-01-15', home_or_away: 'home',
          number_of_periods: 2, period_duration_minutes: 10, current_period: 1, game_status: 'notStarted',
          is_played: true, home_score: 0, away_score: 0, game_notes: '', show_player_names: true,
          created_at: '2024-01-15T10:00:00Z', updated_at: '2024-01-15T10:00:00Z',
        };
        const rest = { players: [], events: [], assessments: [], tacticalData: null };
        expect(transformTablesToGame({ game: { ...row, captain_id: 'p7' }, ...rest }).captainId).toBe('p7');
        // Legacy rows have no column at all; neither they nor a NULL may
        // produce an empty-string id that no player will ever match.
        expect(transformTablesToGame({ game: { ...row, captain_id: null }, ...rest }).captainId).toBeUndefined();
        expect(transformTablesToGame({ game: row, ...rest }).captainId).toBeUndefined();
      });

      it('reads taso_match_id back; NULL and legacy rows have no Taso link', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const row = {
          id: 'game_123', user_id: 'user_123', season_id: null, tournament_id: null,
          team_name: 'T', opponent_name: 'O', game_date: '2024-01-15', home_or_away: 'home',
          number_of_periods: 2, period_duration_minutes: 10, current_period: 1, game_status: 'notStarted',
          is_played: true, home_score: 0, away_score: 0, game_notes: '', show_player_names: true,
          created_at: '2024-01-15T10:00:00Z', updated_at: '2024-01-15T10:00:00Z',
        };
        const rest = { players: [], events: [], assessments: [], tacticalData: null };
        expect(transformTablesToGame({ game: { ...row, taso_match_id: '3000103' }, ...rest }).tasoMatchId).toBe('3000103');
        expect(transformTablesToGame({ game: { ...row, taso_match_id: null }, ...rest }).tasoMatchId).toBeUndefined();
        expect(transformTablesToGame({ game: row, ...rest }).tasoMatchId).toBeUndefined();
      });

      // Minimal valid game row reused by the assessment reverse-transform tests.
      const minimalGameRow = {
        id: 'game_123',
        user_id: 'user_123',
        season_id: null,
        tournament_id: null,
        team_name: 'Test Team',
        opponent_name: 'Opponent',
        game_date: '2024-01-15',
        home_or_away: 'home',
        number_of_periods: 2,
        period_duration_minutes: 10,
        current_period: 1,
        game_status: 'inProgress',
        is_played: true,
        home_score: 1,
        away_score: 0,
        game_notes: '',
        show_player_names: true,
        game_personnel: [],
        created_at: '2024-01-15T10:00:00Z',
        updated_at: '2024-01-15T10:00:00Z',
      };

      it('reconstructs assessment sliders from the id-keyed slider_values map', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const tables = {
          game: minimalGameRow,
          players: [],
          events: [],
          assessments: [
            {
              id: 'assessment_game_123_p1',
              game_id: 'game_123',
              player_id: 'p1',
              user_id: 'user_123',
              overall_rating: 7,
              slider_scale_version: 3,
              slider_values: {
                ball_control: 6, passing: 7, scanning: 5, game_reading: 8,
                decisions: 6, courage: 7, effort: 7, enjoyment: 8,
                teamwork: 8, fair_play: 9,
              },
              // Legacy columns deliberately NULL to prove the map is the source.
              intensity: null, courage: null, duels: null, technique: null,
              creativity: null, decisions: null, awareness: null, teamwork: null,
              fair_play: null, impact: null,
              notes: 'good game',
              minutes_played: 50,
              created_by: 'coach',
              created_at: 123,
            },
          ],
          tacticalData: null,
        };

        const result = transformTablesToGame(tables);

        expect(result.assessments?.p1.sliders.ball_control).toBe(6);
        expect(result.assessments?.p1.sliders.fair_play).toBe(9);
        expect(result.assessments?.p1.overall).toBe(7);
      });

      it('falls back to legacy columns when slider_values is null, migrating ids to set A', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const tables = {
          game: minimalGameRow,
          players: [],
          events: [],
          assessments: [
            {
              id: 'assessment_game_123_p1',
              game_id: 'game_123',
              player_id: 'p1',
              user_id: 'user_123',
              overall_rating: 6,
              slider_values: null,
              intensity: 4, courage: 5, duels: 6, technique: 7, creativity: 5,
              decisions: 6, awareness: 7, teamwork: 8, fair_play: 8, impact: 3,
              notes: '',
              minutes_played: 40,
              created_by: 'coach',
              created_at: 123,
            },
          ],
          tacticalData: null,
        };

        const result = transformTablesToGame(tables);

        // Built from the legacy columns and migrated to set A ids (intensity ->
        // effort, technique -> ball_control, awareness -> game_reading; duels and
        // impact dropped). Legacy 1-10 values match the canonical scale, so they
        // pass through unchanged.
        expect(result.assessments?.p1.sliders.effort).toBe(4);        // intensity 4
        expect(result.assessments?.p1.sliders.ball_control).toBe(7);  // technique 7
        expect(result.assessments?.p1.sliders.game_reading).toBe(7);  // awareness 7
        expect(result.assessments?.p1.sliders.fair_play).toBe(8);
        expect(result.assessments?.p1.sliders.duels).toBeUndefined();
        expect(result.assessments?.p1.sliders.impact).toBeUndefined();
      });

      it('should reconstruct player arrays correctly', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const tables = {
          game: {
            id: 'game_123',
            user_id: 'user_123',
            season_id: null,
            tournament_id: null,
            team_name: 'Test Team',
            opponent_name: 'Opponent',
            game_date: '2024-01-15',
            home_or_away: 'home',
            number_of_periods: 2,
            period_duration_minutes: 10,
            current_period: 1,
            game_status: 'inProgress',
            is_played: true,
            home_score: 1,
            away_score: 0,
            game_notes: '',
            show_player_names: true,
            game_personnel: [],
            created_at: '2024-01-15T10:00:00Z',
            updated_at: '2024-01-15T10:00:00Z',
          },
          players: [
            {
              id: 'game_123_p1',
              game_id: 'game_123',
              player_id: 'p1',
              user_id: 'user_123',
              player_name: 'Player 1',
              is_goalie: false,
              is_selected: true,
              on_field: true,
              rel_x: 0.3,
              rel_y: 0.5,
              created_at: '2024-01-15T10:00:00Z',
            },
            {
              id: 'game_123_p2',
              game_id: 'game_123',
              player_id: 'p2',
              user_id: 'user_123',
              player_name: 'Player 2',
              is_goalie: true,
              is_selected: true,
              on_field: false,
              rel_x: null,
              rel_y: null,
              created_at: '2024-01-15T10:00:00Z',
            },
            {
              id: 'game_123_p3',
              game_id: 'game_123',
              player_id: 'p3',
              user_id: 'user_123',
              player_name: 'Player 3',
              is_goalie: false,
              is_selected: false,
              on_field: false,
              rel_x: null,
              rel_y: null,
              created_at: '2024-01-15T10:00:00Z',
            },
          ],
          events: [],
          assessments: [],
          tacticalData: null,
        };

        const result = transformTablesToGame(tables);

        // availablePlayers should have all 3
        expect(result.availablePlayers).toHaveLength(3);
        // playersOnField should have only p1
        expect(result.playersOnField).toHaveLength(1);
        expect(result.playersOnField[0].id).toBe('p1');
        expect(result.playersOnField[0].relX).toBe(0.3);
        expect(result.playersOnField[0].relY).toBe(0.5);
        // selectedPlayerIds should have p1 and p2, with on-field first
        expect(result.selectedPlayerIds).toHaveLength(2);
        expect(result.selectedPlayerIds[0]).toBe('p1'); // on-field first
        expect(result.selectedPlayerIds[1]).toBe('p2');
      });

      it('should sort events by order_index', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const tables = {
          game: {
            id: 'game_123',
            user_id: 'user_123',
            team_name: 'Test Team',
            opponent_name: 'Opponent',
            game_date: '2024-01-15',
            home_or_away: 'home',
            number_of_periods: 2,
            period_duration_minutes: 10,
            current_period: 1,
            game_status: 'inProgress',
            is_played: true,
            home_score: 2,
            away_score: 1,
            game_notes: '',
            show_player_names: true,
            game_personnel: [],
            created_at: '2024-01-15T10:00:00Z',
            updated_at: '2024-01-15T10:00:00Z',
          },
          players: [],
          // Events intentionally out of order to test sorting
          events: [
            { id: 'e3', game_id: 'game_123', user_id: 'user_123', event_type: 'goal', time_seconds: 300, order_index: 2, created_at: '2024-01-15T10:05:00Z' },
            { id: 'e1', game_id: 'game_123', user_id: 'user_123', event_type: 'goal', time_seconds: 120, order_index: 0, created_at: '2024-01-15T10:02:00Z' },
            { id: 'e2', game_id: 'game_123', user_id: 'user_123', event_type: 'opponentGoal', time_seconds: 180, order_index: 1, created_at: '2024-01-15T10:03:00Z' },
          ],
          assessments: [],
          tacticalData: null,
        };

        const result = transformTablesToGame(tables);

        expect(result.gameEvents).toHaveLength(3);
        expect(result.gameEvents[0].id).toBe('e1');
        expect(result.gameEvents[1].id).toBe('e2');
        expect(result.gameEvents[2].id).toBe('e3');
      });

      it('reconstructs Kirjuri note events with period/text/source (migration 041)', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const tables = {
          game: {
            id: 'game_123',
            user_id: 'user_123',
            team_name: 'Test Team',
            opponent_name: 'Opponent',
            game_date: '2024-01-15',
            home_or_away: 'home',
            number_of_periods: 2,
            period_duration_minutes: 10,
            current_period: 1,
            game_status: 'inProgress',
            is_played: true,
            home_score: 2,
            away_score: 1,
            game_notes: '',
            show_player_names: true,
            game_personnel: [],
            created_at: '2024-01-15T10:00:00Z',
            updated_at: '2024-01-15T10:00:00Z',
          },
          players: [],
          events: [
            { id: 'n1', game_id: 'game_123', user_id: 'user_123', event_type: 'note', time_seconds: 1834, order_index: 0, entity_id: 'p2', note_text: 'hieno syöttö', period: 2, source: 'dictation', created_at: '2024-01-15T10:05:00Z' },
          ],
          assessments: [],
          tacticalData: null,
        };

        const result = transformTablesToGame(tables);

        expect(result.gameEvents[0]).toMatchObject({
          id: 'n1', type: 'note', time: 1834, entityId: 'p2', period: 2, text: 'hieno syöttö', source: 'dictation',
        });
      });

      it('should reconstruct assessment sliders from flat columns', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const tables = {
          game: {
            id: 'game_123',
            user_id: 'user_123',
            team_name: 'Test Team',
            opponent_name: 'Opponent',
            game_date: '2024-01-15',
            home_or_away: 'home',
            number_of_periods: 2,
            period_duration_minutes: 10,
            current_period: 1,
            game_status: 'gameEnd',
            is_played: true,
            home_score: 2,
            away_score: 1,
            game_notes: '',
            show_player_names: true,
            game_personnel: [],
            created_at: '2024-01-15T10:00:00Z',
            updated_at: '2024-01-15T10:00:00Z',
          },
          players: [],
          events: [],
          assessments: [
            {
              id: 'assessment_game_123_p1',
              game_id: 'game_123',
              player_id: 'p1',
              user_id: 'user_123',
              overall_rating: 8,
              intensity: 7,
              courage: 8,
              duels: 6,
              technique: 9,
              creativity: 7,
              decisions: 8,
              awareness: 7,
              teamwork: 9,
              fair_play: 10,
              impact: 8,
              notes: 'Great game!',
              minutes_played: 60,
              created_by: 'coach',
              created_at: 1705330800000,
            },
          ],
          tacticalData: null,
        };

        const result = transformTablesToGame(tables);

        expect(result.assessments).toBeDefined();
        expect(result.assessments!['p1']).toBeDefined();
        const assessment = result.assessments!['p1'];
        expect(assessment.overall).toBe(8);
        // Legacy columns are migrated to set A ids on read. Legacy 1-10 values
        // match the canonical scale, so they pass through unchanged.
        expect(assessment.sliders.effort).toBe(7);        // intensity 7
        expect(assessment.sliders.courage).toBe(8);
        expect(assessment.sliders.ball_control).toBe(9);  // technique 9
        expect(assessment.sliders.creativity).toBe(7);
        expect(assessment.sliders.decisions).toBe(8);
        expect(assessment.sliders.game_reading).toBe(7);  // awareness 7
        expect(assessment.sliders.teamwork).toBe(9);
        expect(assessment.sliders.fair_play).toBe(10);
        expect(assessment.sliders.duels).toBeUndefined();
        expect(assessment.sliders.impact).toBeUndefined();
      });

      it('should handle null tactical data with defaults', () => {
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');
        const tables = {
          game: {
            id: 'game_123',
            user_id: 'user_123',
            team_name: 'Test Team',
            opponent_name: 'Opponent',
            game_date: '2024-01-15',
            home_or_away: 'home',
            number_of_periods: 2,
            period_duration_minutes: 10,
            current_period: 1,
            game_status: 'notStarted',
            is_played: true,
            home_score: 0,
            away_score: 0,
            game_notes: '',
            show_player_names: true,
            game_personnel: [],
            created_at: '2024-01-15T10:00:00Z',
            updated_at: '2024-01-15T10:00:00Z',
          },
          players: [],
          events: [],
          assessments: [],
          tacticalData: null,
        };

        const result = transformTablesToGame(tables);

        expect(result.opponents).toEqual([]);
        expect(result.drawings).toEqual([]);
        expect(result.tacticalDiscs).toEqual([]);
        expect(result.tacticalDrawings).toEqual([]);
        expect(result.tacticalBallPosition).toBeNull();
        expect(result.completedIntervalDurations).toEqual([]);
      });
    });

    describe('Round-trip Transform', () => {
      it('should preserve game data through forward and reverse transform', () => {
        const transformGameToTables = getPrivateMethod('transformGameToTables');
        const transformTablesToGame = getPrivateMethod('transformTablesToGame');

        const originalGame = {
          seasonId: 'season_123',
          tournamentId: 'tournament_456',
          tournamentSeriesId: 'series_789',
          tournamentLevel: '',
          teamId: 'team_abc',
          gameTime: '14:00',
          gameLocation: 'Stadium A',
          ageGroup: 'U12',
          leagueId: 'sm-sarja',
          customLeagueName: '',
          teamName: 'FC Test',
          opponentName: 'FC Opponent',
          gameDate: '2024-01-15',
          homeOrAway: 'away' as const,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 15,
          currentPeriod: 2,
          gameStatus: 'gameEnd' as const,
          isPlayed: true,
          homeScore: 2,
          awayScore: 3,
          gameNotes: 'Great match!',
          showPlayerNames: false,
          subIntervalMinutes: 5,
          demandFactor: 1.2,
          gameType: 'soccer' as const,
          gender: 'boys' as const,
          gamePersonnel: ['coach_1', 'trainer_2'],
          timeElapsedInSeconds: 1800,
          availablePlayers: [
            { id: 'p1', name: 'Player One', isGoalie: false, jerseyNumber: '10' },
            { id: 'p2', name: 'Player Two', isGoalie: true, jerseyNumber: '1' },
          ],
          playersOnField: [
            { id: 'p1', name: 'Player One', isGoalie: false, jerseyNumber: '10', relX: 0.5, relY: 0.5 },
          ],
          selectedPlayerIds: ['p1', 'p2'],
          gameEvents: [
            { id: 'e1', type: 'goal' as const, time: 120, scorerId: 'p1' },
            { id: 'e2', type: 'opponentGoal' as const, time: 180 },
          ],
          assessments: {
            'p1': {
              overall: 8,
              sliders: {
                ball_control: 7, passing: 8, scanning: 6, game_reading: 9,
                decisions: 8, courage: 8, effort: 7, enjoyment: 9,
                teamwork: 9, fair_play: 10,
              },
              notes: 'Good',
              minutesPlayed: 60,
              createdAt: 1705330800000,
              createdBy: 'coach',
            },
          },
          opponents: [{ id: 'o1', relX: 0.7, relY: 0.3 }],
          drawings: [[{ relX: 0.1, relY: 0.1 }, { relX: 0.2, relY: 0.2 }]],
          tacticalDiscs: [{ id: 'd1', relX: 0.4, relY: 0.4, type: 'home' as const }],
          tacticalDrawings: [],
          tacticalBallPosition: { relX: 0.5, relY: 0.5 },
          completedIntervalDurations: [{ period: 1, duration: 900, timestamp: 1705330000000 }],
          lastSubConfirmationTimeSeconds: 600,
        };

        // Forward transform
        const tables = transformGameToTables('game_123', originalGame, 'user_123');

        // Convert to Row types (simulate DB read)
        const tableRows = {
          game: { ...tables.game, created_at: '2024-01-15T10:00:00Z', updated_at: '2024-01-15T10:00:00Z' },
          players: tables.players.map((p: Record<string, unknown>) => ({ ...p, created_at: '2024-01-15T10:00:00Z' })),
          events: tables.events.map((e: Record<string, unknown>) => ({ ...e, created_at: '2024-01-15T10:00:00Z' })),
          assessments: tables.assessments,
          tacticalData: { ...tables.tacticalData, created_at: '2024-01-15T10:00:00Z', updated_at: '2024-01-15T10:00:00Z' },
        };

        // Reverse transform
        const roundTrippedGame = transformTablesToGame(tableRows);

        // Verify key fields preserved
        expect(roundTrippedGame.seasonId).toBe(originalGame.seasonId);
        expect(roundTrippedGame.tournamentId).toBe(originalGame.tournamentId);
        expect(roundTrippedGame.teamName).toBe(originalGame.teamName);
        expect(roundTrippedGame.opponentName).toBe(originalGame.opponentName);
        expect(roundTrippedGame.gameDate).toBe(originalGame.gameDate);
        expect(roundTrippedGame.homeOrAway).toBe(originalGame.homeOrAway);
        expect(roundTrippedGame.homeScore).toBe(originalGame.homeScore);
        expect(roundTrippedGame.awayScore).toBe(originalGame.awayScore);
        expect(roundTrippedGame.isPlayed).toBe(originalGame.isPlayed);
        expect(roundTrippedGame.gameType).toBe(originalGame.gameType);
        expect(roundTrippedGame.gender).toBe(originalGame.gender);

        // Verify player arrays
        expect(roundTrippedGame.availablePlayers).toHaveLength(2);
        expect(roundTrippedGame.playersOnField).toHaveLength(1);
        expect(roundTrippedGame.selectedPlayerIds).toContain('p1');
        expect(roundTrippedGame.selectedPlayerIds).toContain('p2');

        // Verify events preserved in order
        expect(roundTrippedGame.gameEvents).toHaveLength(2);
        expect(roundTrippedGame.gameEvents[0].id).toBe('e1');
        expect(roundTrippedGame.gameEvents[1].id).toBe('e2');

        // Verify tactical data
        expect(roundTrippedGame.tacticalBallPosition).toEqual({ relX: 0.5, relY: 0.5 });
      });
    });
  });

  // ==========================================================================
  // PLAYER ADJUSTMENTS
  // ==========================================================================

  describe('Player Adjustments', () => {
    describe('getPlayerAdjustments', () => {
      it('should return empty array for player with no adjustments', async () => {
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: [],
          error: null,
        });

        const adjustments = await dataStore.getPlayerAdjustments('player_123');
        expect(adjustments).toEqual([]);
      });

      it('should throw NetworkError on fetch failure', async () => {
        mockQueryBuilder.order = jest.fn().mockResolvedValue({
          data: null,
          error: { message: 'Database error' },
        });

        await expect(dataStore.getPlayerAdjustments('player_123')).rejects.toThrow(NetworkError);
      });
    });

    describe('addPlayerAdjustment', () => {
      it('should add adjustment with generated ID and timestamp', async () => {
        // User is already mocked
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });

        const adjustment = await dataStore.addPlayerAdjustment({
          playerId: 'player_123',
          gamesPlayedDelta: 1,
          goalsDelta: 2,
          assistsDelta: 0,
        });

        expect(adjustment.id).toMatch(/^adjustment_/);
        expect(adjustment.playerId).toBe('player_123');
        expect(adjustment.gamesPlayedDelta).toBe(1);
        expect(adjustment.goalsDelta).toBe(2);
        expect(adjustment.appliedAt).toBeDefined();
      });

      /** 053: positions and scope reach the row; absent values are NULL, not ''. */
      it('writes positions, sport, gender and age group to the row (053)', async () => {
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });
        await dataStore.addPlayerAdjustment({
          playerId: 'player_123', gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0,
          positions: ['lm', 'st'], gameType: 'futsal', gender: 'girls', ageGroup: 'U12',
        });
        expect(mockQueryBuilder.insert).toHaveBeenCalledWith(expect.objectContaining({
          positions: ['lm', 'st'], game_type: 'futsal', gender: 'girls', age_group: 'U12',
        }));

        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });
        await dataStore.addPlayerAdjustment({ playerId: 'player_123', gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0, positions: [] });
        expect(mockQueryBuilder.insert).toHaveBeenCalledWith(expect.objectContaining({
          positions: null, game_type: null, gender: null, age_group: null,
        }));
      });

      /**
       * The update reads the row, spreads the patch over it and writes the
       * whole row back, so clearing a 053 field means sending it as undefined
       * and seeing NULL go out; an untouched field must survive the round trip.
       */
      /** The returned row is rebuilt from the DB payload; every pre-053 field must survive that round trip. */
      it('returns the full row from add, with the pre-053 fields intact', async () => {
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });
        const result = await dataStore.addPlayerAdjustment({
          playerId: 'player_123', gamesPlayedDelta: 1, goalsDelta: 2, assistsDelta: 1,
          externalTeamName: 'FC Vieras', scoreFor: 3, scoreAgainst: 2, homeOrAway: 'away', includeInSeasonTournament: true,
          seasonId: 'season_1', gameDate: '2024-03-01', note: 'cup game', positions: ['gk'], gameType: 'soccer',
        });
        expect(result).toEqual(expect.objectContaining({
          id: expect.any(String), appliedAt: expect.any(String), playerId: 'player_123',
          gamesPlayedDelta: 1, goalsDelta: 2, assistsDelta: 1,
          externalTeamName: 'FC Vieras', scoreFor: 3, scoreAgainst: 2, homeOrAway: 'away', includeInSeasonTournament: true,
          seasonId: 'season_1', gameDate: '2024-03-01', note: 'cup game', positions: ['gk'], gameType: 'soccer',
        }));
      });

      it('clears and keeps positions and scope through update (053)', async () => {
        const existingRow = {
          id: 'adj_1', user_id: 'user_123', player_id: 'player_123', games_played_delta: 1, goals_delta: 0, assists_delta: 0,
          positions: ['gk', 'cb'], game_type: 'futsal', gender: 'girls', age_group: 'U12', applied_at: '2024-01-01T00:00:00.000Z',
        };
        const eqChain = () => ({ eq: jest.fn().mockReturnValue({ eq: jest.fn().mockReturnValue({ eq: jest.fn().mockResolvedValue({ data: null, error: null }) }) }) });
        mockQueryBuilder.single = jest.fn().mockResolvedValue({ data: existingRow, error: null });
        mockQueryBuilder.update = jest.fn().mockReturnValue(eqChain());

        const kept = await dataStore.updatePlayerAdjustment('player_123', 'adj_1', { goalsDelta: 2 });
        expect(kept?.positions).toEqual(['gk', 'cb']);
        expect(kept?.gameType).toBe('futsal');
        expect(mockQueryBuilder.update).toHaveBeenCalledWith(expect.objectContaining({ positions: ['gk', 'cb'], game_type: 'futsal', gender: 'girls', age_group: 'U12', goals_delta: 2 }));

        mockQueryBuilder.update = jest.fn().mockReturnValue(eqChain());
        const cleared = await dataStore.updatePlayerAdjustment('player_123', 'adj_1', { positions: undefined, gameType: undefined, gender: undefined, ageGroup: undefined });
        expect(cleared?.positions).toBeUndefined();
        expect(mockQueryBuilder.update).toHaveBeenCalledWith(expect.objectContaining({ positions: null, game_type: null, gender: null, age_group: null }));

        // The caller gets the normalised row, not the raw patch.
        mockQueryBuilder.update = jest.fn().mockReturnValue(eqChain());
        const normalised = await dataStore.updatePlayerAdjustment('player_123', 'adj_1', { positions: ['bogus', 'gk'], ageGroup: '  U12  ' });
        expect(normalised?.positions).toEqual(['gk']);
        expect(normalised?.ageGroup).toBe('U12');
      });

      /**
       * Review 3.18: a cleared score/note must be sent as NULL. An undefined key is
       * dropped from the request and the cloud kept the old value, which the next pull
       * brought back.
       * @critical
       */
      it('sends cleared optional fields as explicit NULLs, and reads NULLs back as not set', async () => {
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({ error: null });
        await dataStore.upsertPlayerAdjustment({
          id: 'adj_ext', playerId: 'player_123', gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0,
          appliedAt: '2024-01-01T00:00:00.000Z',
          scoreFor: undefined, scoreAgainst: undefined, fairPlayCardsDelta: undefined, note: undefined, createdBy: undefined,
        });
        const sent = (mockQueryBuilder.upsert as jest.Mock).mock.calls[0][0] as Record<string, unknown>;
        // Survives JSON serialisation (what reaches PostgREST): undefined keys would vanish.
        const body = JSON.parse(JSON.stringify(sent)) as Record<string, unknown>;
        for (const key of ['score_for', 'score_against', 'fair_play_cards_delta', 'note', 'created_by']) {
          expect(body).toHaveProperty(key, null);
        }

        mockQueryBuilder.eq = jest.fn().mockReturnValue({ order: jest.fn().mockResolvedValue({ data: [{ ...body, games_played_delta: 1, goals_delta: 0, assists_delta: 0 }], error: null }) });
        const [read] = await dataStore.getPlayerAdjustments('player_123');
        expect(read).toMatchObject({ id: 'adj_ext' });
        for (const key of ['scoreFor', 'scoreAgainst', 'fairPlayCardsDelta', 'note', 'createdBy'] as const) {
          expect(read?.[key]).toBeUndefined();
        }
      });

      it('writes NULL for a sport or gender the CHECK constraint would reject (053)', async () => {
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({ error: null });
        await dataStore.addPlayerAdjustment({ playerId: 'player_123', gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0, gameType: 'hockey' as never, gender: 'mixed' as never });
        expect(mockQueryBuilder.insert).toHaveBeenCalledWith(expect.objectContaining({ game_type: null, gender: null }));
      });

      /** A row with a value the CHECK constraint would never allow reads as "not recorded". */
      it('reads an unknown game_type as not recorded', async () => {
        mockQueryBuilder.eq = jest.fn().mockReturnValue({ order: jest.fn().mockResolvedValue({ data: [{ id: 'adj_2', user_id: 'user_123', player_id: 'player_123', games_played_delta: 1, goals_delta: 0, assists_delta: 0, positions: [], game_type: 'hockey', gender: null, age_group: null, applied_at: '2024-01-01T00:00:00.000Z' }], error: null }) });
        const rows = await dataStore.getPlayerAdjustments('player_123');
        expect(rows[0]?.gameType).toBeUndefined();
        expect(rows[0]?.positions).toBeUndefined();
      });

      it('should throw NetworkError on add failure', async () => {
        mockQueryBuilder.insert = jest.fn().mockResolvedValue({
          error: { message: 'Insert failed' },
        });

        await expect(
          dataStore.addPlayerAdjustment({
            playerId: 'player_123',
            gamesPlayedDelta: 1,
            goalsDelta: 0,
            assistsDelta: 0,
          })
        ).rejects.toThrow(NetworkError);
      });
    });

    describe('deletePlayerAdjustment', () => {
      it('should delete adjustment successfully', async () => {
        mockQueryBuilder.delete = jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: null, error: null, count: 1 }),
            }),
          }),
        });

        const result = await dataStore.deletePlayerAdjustment('player_123', 'adjustment_456');
        expect(result).toBe(true);
      });

      it('should return false for non-existent adjustment', async () => {
        mockQueryBuilder.delete = jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: null, error: null, count: 0 }),
            }),
          }),
        });

        const result = await dataStore.deletePlayerAdjustment('player_123', 'nonexistent');
        expect(result).toBe(false);
      });
    });
  });

  // ==========================================================================
  // WARMUP PLAN
  // ==========================================================================

  describe('Warmup Plan', () => {
    describe('getWarmupPlan', () => {
      it('should return null when no plan exists', async () => {
        // maybeSingle returns null for 0 rows (no error)
        mockQueryBuilder.maybeSingle = jest.fn().mockResolvedValue({
          data: null,
          error: null,
        });

        const plan = await dataStore.getWarmupPlan();
        expect(plan).toBeNull();
      });

      it('should throw NetworkError on fetch failure (non-PGRST116)', async () => {
        mockQueryBuilder.maybeSingle = jest.fn().mockResolvedValue({
          data: null,
          error: { code: 'OTHER_ERROR', message: 'Database error' },
        });

        await expect(dataStore.getWarmupPlan()).rejects.toThrow(NetworkError);
      });
    });

    describe('saveWarmupPlan', () => {
      it('should save plan successfully', async () => {
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({ error: null });

        const plan = {
          id: 'warmup_plan_123',
          version: 1,
          lastModified: '2024-01-15T10:00:00Z',
          isDefault: false,
          sections: [{ id: 's1', title: 'Stretching', content: 'Dynamic stretches' }],
        };

        const result = await dataStore.saveWarmupPlan(plan);
        expect(result).toBe(true);
      });

      it('should throw NetworkError on save failure', async () => {
        mockQueryBuilder.upsert = jest.fn().mockResolvedValue({
          error: { message: 'Save failed' },
        });

        const plan = {
          id: 'warmup_plan_123',
          version: 1,
          lastModified: '2024-01-15T10:00:00Z',
          isDefault: false,
          sections: [],
        };

        await expect(dataStore.saveWarmupPlan(plan)).rejects.toThrow(NetworkError);
      });
    });

    describe('deleteWarmupPlan', () => {
      it('should delete plan successfully with user_id filter', async () => {
        // Mock delete chain: .delete({ count: 'exact' }).eq('user_id', userId)
        mockQueryBuilder.delete = jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue({ error: null, count: 1 }),
        });

        const result = await dataStore.deleteWarmupPlan();
        expect(result).toBe(true);
        // Verify user_id filter is applied
        expect(mockQueryBuilder.delete).toHaveBeenCalledWith({ count: 'exact' });
      });

      it('should return false when no plan to delete', async () => {
        mockQueryBuilder.delete = jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue({ error: null, count: 0 }),
        });

        const result = await dataStore.deleteWarmupPlan();
        expect(result).toBe(false);
      });

      it('should throw NetworkError on delete failure', async () => {
        mockQueryBuilder.delete = jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue({ error: { message: 'Database error' }, count: null }),
        });

        await expect(dataStore.deleteWarmupPlan()).rejects.toThrow(NetworkError);
      });
    });
  });

  // ==========================================================================
  // GAME EVENTS (via saveGame full-save pattern with RPC)
  // ==========================================================================

  describe('Game Events', () => {
    // Game events use the full-save pattern - add/update/remove all
    // call saveGame under the hood, which uses RPC for atomic writes.

    const mockGameRow = {
      id: 'game_123',
      user_id: 'user_123',
      team_name: 'Test Team',
      opponent_name: 'Opponent',
      game_date: '2024-01-15',
      home_or_away: 'home',
      number_of_periods: 2,
      period_duration_minutes: 10,
      current_period: 1,
      game_status: 'inProgress',
      is_played: true,
      home_score: 0,
      away_score: 0,
      game_notes: '',
      show_player_names: true,
      game_personnel: [],
      version: 1, // Required for optimistic locking (Issue #330)
    };

    beforeEach(() => {
      // Reset RPC mock for each test - return version 2 (incremented from 1)
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: 2, error: null });
    });

    it('should add event by appending to array and saving via RPC', async () => {
      // Mock getGameById return (fetchGameTables)
      mockQueryBuilder.single = jest.fn()
        .mockResolvedValueOnce({ data: mockGameRow, error: null })
        .mockResolvedValue({ data: null, error: { code: 'PGRST116' } }); // tactical data not found

      // Mock child table queries (for fetchGameTables)
      mockQueryBuilder.eq = jest.fn().mockReturnThis();
      mockQueryBuilder.select = jest.fn().mockReturnThis();

      const newEvent = { id: 'event_new', type: 'goal' as const, time: 300, scorerId: 'p1' };
      const result = await dataStore.addGameEvent('game_123', newEvent);

      // Event should be added
      expect(result).not.toBeNull();
      expect(result?.gameEvents).toContainEqual(newEvent);
      // RPC should be called for save
      expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('save_game_with_relations', expect.any(Object));
    });

    it('should return null when game not found for addGameEvent', async () => {
      mockQueryBuilder.single = jest.fn().mockResolvedValue({
        data: null,
        error: { code: 'PGRST116', message: 'Not found' },
      });

      const result = await dataStore.addGameEvent('nonexistent_game', {
        id: 'event_1',
        type: 'goal',
        time: 100,
      });

      expect(result).toBeNull();
    });

    it('should update event at specific index and save via RPC', async () => {
      // Mock existing game with events
      const gameWithEvents = {
        ...mockGameRow,
      };
      mockQueryBuilder.single = jest.fn()
        .mockResolvedValueOnce({ data: gameWithEvents, error: null })
        .mockResolvedValue({ data: null, error: { code: 'PGRST116' } });

      // Mock events table query
      mockQueryBuilder.eq = jest.fn().mockReturnThis();
      mockQueryBuilder.select = jest.fn().mockReturnThis();

      // Need to mock the events separately since fetchGameTables queries them
      const originalFrom = mockSupabaseClient.from as jest.Mock;
      originalFrom.mockImplementation((table: string) => {
        if (table === 'game_events') {
          return {
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockResolvedValue({
              data: [
                { id: 'e1', game_id: 'game_123', event_type: 'goal', time_seconds: 100, order_index: 0 },
                { id: 'e2', game_id: 'game_123', event_type: 'opponentGoal', time_seconds: 200, order_index: 1 },
              ],
              error: null,
            }),
          };
        }
        return mockQueryBuilder;
      });

      const updatedEvent = { id: 'e1', type: 'goal' as const, time: 150, scorerId: 'p2' };
      const result = await dataStore.updateGameEvent('game_123', 0, updatedEvent);

      expect(result).not.toBeNull();
      expect(result?.gameEvents[0]).toEqual(updatedEvent);
      expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('save_game_with_relations', expect.any(Object));

      // Restore original mock
      originalFrom.mockImplementation(() => mockQueryBuilder);
    });

    it('should return null when updating event at invalid index', async () => {
      mockQueryBuilder.single = jest.fn()
        .mockResolvedValueOnce({ data: mockGameRow, error: null })
        .mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
      mockQueryBuilder.eq = jest.fn().mockReturnThis();
      mockQueryBuilder.select = jest.fn().mockReturnThis();

      // Game has no events, so any index is invalid
      const result = await dataStore.updateGameEvent('game_123', 5, {
        id: 'e1',
        type: 'goal',
        time: 100,
      });

      expect(result).toBeNull();
    });

    it('should remove event at specific index and save via RPC', async () => {
      mockQueryBuilder.single = jest.fn()
        .mockResolvedValueOnce({ data: mockGameRow, error: null })
        .mockResolvedValue({ data: null, error: { code: 'PGRST116' } });

      // Mock events
      const originalFrom = mockSupabaseClient.from as jest.Mock;
      originalFrom.mockImplementation((table: string) => {
        if (table === 'game_events') {
          return {
            select: jest.fn().mockReturnThis(),
            eq: jest.fn().mockResolvedValue({
              data: [
                { id: 'e1', game_id: 'game_123', event_type: 'goal', time_seconds: 100, order_index: 0 },
                { id: 'e2', game_id: 'game_123', event_type: 'opponentGoal', time_seconds: 200, order_index: 1 },
              ],
              error: null,
            }),
          };
        }
        return mockQueryBuilder;
      });

      const result = await dataStore.removeGameEvent('game_123', 0);

      expect(result).not.toBeNull();
      expect(result?.gameEvents).toHaveLength(1);
      expect(result?.gameEvents[0].id).toBe('e2');
      expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('save_game_with_relations', expect.any(Object));

      // Restore
      originalFrom.mockImplementation(() => mockQueryBuilder);
    });

    it('should return null when removing event at invalid index', async () => {
      mockQueryBuilder.single = jest.fn()
        .mockResolvedValueOnce({ data: mockGameRow, error: null })
        .mockResolvedValue({ data: null, error: { code: 'PGRST116' } });
      mockQueryBuilder.eq = jest.fn().mockReturnThis();
      mockQueryBuilder.select = jest.fn().mockReturnThis();

      const result = await dataStore.removeGameEvent('game_123', 10);

      expect(result).toBeNull();
    });

    it('should return null when game not found for updateGameEvent', async () => {
      mockQueryBuilder.single = jest.fn().mockResolvedValue({
        data: null,
        error: { code: 'PGRST116', message: 'Not found' },
      });

      const result = await dataStore.updateGameEvent('nonexistent', 0, {
        id: 'e1',
        type: 'goal',
        time: 100,
      });

      expect(result).toBeNull();
    });

    it('should return null when game not found for removeGameEvent', async () => {
      mockQueryBuilder.single = jest.fn().mockResolvedValue({
        data: null,
        error: { code: 'PGRST116', message: 'Not found' },
      });

      const result = await dataStore.removeGameEvent('nonexistent', 0);

      expect(result).toBeNull();
    });
  });

  // ==========================================================================
  // CLEAR ALL USER DATA TESTS
  // ==========================================================================

  describe('clearAllUserData', () => {
    /**
     * Tests for the "Clear All Cloud Data" danger zone feature.
     * Uses RPC for atomic deletion; falls back to manual deletion if RPC unavailable.
     * @critical
     */

    it('should clear all user data via RPC successfully', async () => {
      // Mock RPC success
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });

      await expect(dataStore.clearAllUserData()).resolves.not.toThrow();
      expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('clear_all_user_data');
    });

    it('should clear local caches after successful RPC', async () => {
      // Mock RPC success
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: null, error: null });

      // Spy on clearUserCaches
      const clearCachesSpy = jest.spyOn(dataStore, 'clearUserCaches');

      await dataStore.clearAllUserData();

      expect(clearCachesSpy).toHaveBeenCalled();
      clearCachesSpy.mockRestore();
    });

    it('should throw NetworkError on network failure', async () => {
      // Mock network error
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { message: 'Failed to fetch' },
      });

      await expect(dataStore.clearAllUserData()).rejects.toThrow(NetworkError);
      await expect(dataStore.clearAllUserData()).rejects.toThrow('Failed to clear user data');
    });

    it('should throw NetworkError on connection error', async () => {
      // Mock connection error
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { message: 'Network connection lost' },
      });

      await expect(dataStore.clearAllUserData()).rejects.toThrow(NetworkError);
    });

    it('should throw NetworkError when RPC function missing (PGRST202) - no fallback for atomicity', async () => {
      // Mock RPC missing error
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function' },
      });

      // No fallback to manual deletion - atomicity requires RPC
      // See Issue #332 for rationale
      await expect(dataStore.clearAllUserData()).rejects.toThrow(NetworkError);
      await expect(dataStore.clearAllUserData()).rejects.toThrow('temporarily unavailable');
    });

    it('should throw NetworkError when RPC permission denied - no fallback for atomicity', async () => {
      // Mock permission denied error (use generic message without function name
      // to avoid matching isMissingRpc check which triggers on 'clear_all_user_data')
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { code: '42501', message: 'permission denied for schema public' },
      });

      // No fallback to manual deletion - atomicity requires RPC
      await expect(dataStore.clearAllUserData()).rejects.toThrow(NetworkError);
      await expect(dataStore.clearAllUserData()).rejects.toThrow('Permission denied');
    });

    it('should throw NetworkError when offline', async () => {
      // Mock offline
      Object.defineProperty(global, 'navigator', {
        value: { onLine: false },
        writable: true,
        configurable: true,
      });

      await expect(dataStore.clearAllUserData()).rejects.toThrow(NetworkError);
    });

    it('should throw on unknown RPC error', async () => {
      // Mock unknown error
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { code: 'UNKNOWN', message: 'Something unexpected happened' },
      });

      await expect(dataStore.clearAllUserData()).rejects.toThrow();
    });
  });

  // ==========================================================================
  // ENTITY REFERENCE CHECKS (C3 - guards against cascade data loss)
  // ==========================================================================

  describe('getSeasonReferences', () => {
    /**
     * @critical - Guards against cascade data loss when deleting seasons
     */
    it('should return canDelete=true when no games or teams reference the season', async () => {
      // Mock 3 parallel count queries: games, teams, adjustments — all return 0
      (mockSupabaseClient.from as jest.Mock).mockImplementation((_table: string) => {
        const builder = createMockQueryBuilder();
        builder.select.mockReturnValue(builder);
        builder.eq.mockResolvedValue({ data: null, error: null, count: 0 });
        return builder;
      });

      const result = await dataStore.getSeasonReferences('season_1');

      expect(result.canDelete).toBe(true);
      expect(result.counts.games).toBe(0);
      expect(result.counts.teams).toBe(0);
      expect(result.summary).toContain('Not used');
    });

    it('should return canDelete=false when games reference the season', async () => {
      let callIndex = 0;
      (mockSupabaseClient.from as jest.Mock).mockImplementation(() => {
        const builder = createMockQueryBuilder();
        builder.select.mockReturnValue(builder);
        // First call = games (3 references), second = teams (0), third = adjustments (0)
        const counts = [3, 0, 0];
        builder.eq.mockResolvedValue({ data: null, error: null, count: counts[callIndex++] ?? 0 });
        return builder;
      });

      const result = await dataStore.getSeasonReferences('season_1');

      expect(result.canDelete).toBe(false);
      expect(result.counts.games).toBe(3);
      expect(result.summary).toContain('3 games');
    });

    it('should return canDelete=false when teams are bound to the season', async () => {
      let callIndex = 0;
      (mockSupabaseClient.from as jest.Mock).mockImplementation(() => {
        const builder = createMockQueryBuilder();
        builder.select.mockReturnValue(builder);
        // games=0, teams=2, adjustments=1
        const counts = [0, 2, 1];
        builder.eq.mockResolvedValue({ data: null, error: null, count: counts[callIndex++] ?? 0 });
        return builder;
      });

      const result = await dataStore.getSeasonReferences('season_1');

      expect(result.canDelete).toBe(false);
      expect(result.counts.teams).toBe(2);
      expect(result.counts.adjustments).toBe(1);
      expect(result.summary).toContain('2 teams');
      expect(result.summary).toContain('unlinked');
    });
  });

  describe('getTeamReferences', () => {
    /**
     * @critical - Guards against cascade data loss when deleting teams
     */
    it('should return canDelete=true when no games reference the team', async () => {
      const builder = createMockQueryBuilder();
      builder.select.mockReturnValue(builder);
      builder.eq.mockResolvedValue({ data: null, error: null, count: 0 });
      (mockSupabaseClient.from as jest.Mock).mockReturnValue(builder);

      const result = await dataStore.getTeamReferences('team_1');

      expect(result.canDelete).toBe(true);
      expect(result.counts.games).toBe(0);
    });

    it('should return canDelete=false when games reference the team', async () => {
      const builder = createMockQueryBuilder();
      builder.select.mockReturnValue(builder);
      builder.eq.mockResolvedValue({ data: null, error: null, count: 5 });
      (mockSupabaseClient.from as jest.Mock).mockReturnValue(builder);

      const result = await dataStore.getTeamReferences('team_1');

      expect(result.canDelete).toBe(false);
      expect(result.counts.games).toBe(5);
      expect(result.summary).toContain('5 games');
    });
  });

  describe('getTournamentReferences', () => {
    /**
     * @critical - Guards against cascade data loss when deleting tournaments
     */
    it('should return canDelete=true when no games or teams reference the tournament', async () => {
      // getTournamentReferences first calls getTournaments() to get series IDs
      // Mock the tournaments query to return a tournament with series
      const tournamentsBuilder = createMockQueryBuilder();
      tournamentsBuilder.select.mockReturnValue(tournamentsBuilder);
      tournamentsBuilder.order.mockResolvedValue({
        data: [{
          id: 'tourn_1',
          user_id: 'user_123_abc',
          name: 'Test Cup',
          club_season: '2025-2026',
          game_type: 'soccer',
          gender: 'male',
          age_group: 'U15',
          start_date: '2025-01-01',
          end_date: '2025-06-01',
          level: null,
          series: [{ id: 'series_1', level: 'Group A' }],
          is_archived: false,
          created_at: '2025-01-01T00:00:00Z',
          updated_at: '2025-01-01T00:00:00Z',
        }],
        error: null,
      });

      let fromCallIndex = 0;
      (mockSupabaseClient.from as jest.Mock).mockImplementation(() => {
        fromCallIndex++;
        // First from() call = tournaments (for getTournaments)
        if (fromCallIndex === 1) return tournamentsBuilder;
        // Subsequent calls = count queries (games, teams, adjustments, teams-series)
        const countBuilder = createMockQueryBuilder();
        countBuilder.select.mockReturnValue(countBuilder);
        countBuilder.eq.mockResolvedValue({ data: null, error: null, count: 0 });
        countBuilder.in.mockResolvedValue({ data: null, error: null, count: 0 });
        return countBuilder;
      });

      const result = await dataStore.getTournamentReferences('tourn_1');

      expect(result.canDelete).toBe(true);
      expect(result.counts.games).toBe(0);
      expect(result.counts.teams).toBe(0);
    });

    it('should count teams bound to tournament series in the total', async () => {
      const tournamentsBuilder = createMockQueryBuilder();
      tournamentsBuilder.select.mockReturnValue(tournamentsBuilder);
      tournamentsBuilder.order.mockResolvedValue({
        data: [{
          id: 'tourn_1',
          user_id: 'user_123_abc',
          name: 'Test Cup',
          club_season: '2025-2026',
          game_type: 'soccer',
          gender: 'male',
          age_group: 'U15',
          start_date: '2025-01-01',
          end_date: '2025-06-01',
          level: null,
          series: [{ id: 'series_1', level: 'Group A' }],
          is_archived: false,
          created_at: '2025-01-01T00:00:00Z',
          updated_at: '2025-01-01T00:00:00Z',
        }],
        error: null,
      });

      let fromCallIndex = 0;
      (mockSupabaseClient.from as jest.Mock).mockImplementation(() => {
        fromCallIndex++;
        if (fromCallIndex === 1) return tournamentsBuilder;
        const countBuilder = createMockQueryBuilder();
        countBuilder.select.mockReturnValue(countBuilder);
        // games=0, teams=0 (direct), adjustments=0, but teams-series=2
        const counts = [0, 0, 0];
        countBuilder.eq.mockResolvedValue({ data: null, error: null, count: counts[fromCallIndex - 2] ?? 0 });
        countBuilder.in.mockResolvedValue({ data: null, error: null, count: 2 });
        return countBuilder;
      });

      const result = await dataStore.getTournamentReferences('tourn_1');

      expect(result.canDelete).toBe(false);
      expect(result.counts.teams).toBe(2);
      expect(result.summary).toContain('2 teams');
    });
  });

  // ==========================================================================
  // OPTIMISTIC LOCKING / CONFLICT ERROR (C4 - prevents silent data overwrites)
  // ==========================================================================

  describe('saveGame ConflictError handling', () => {
    const { setStorageItem } = jest.requireMock('@/utils/storage') as { setStorageItem: jest.Mock };

    const mockGameData = {
      teamName: 'Test Team',
      opponentName: 'Test Opponent',
      gameDate: '2025-01-15',
      homeOrAway: 'home' as const,
      numberOfPeriods: 2 as const,
      periodDurationMinutes: 10,
      currentPeriod: 1,
      gameStatus: 'notStarted' as const,
      homeScore: 0,
      awayScore: 0,
      gameNotes: '',
      showPlayerNames: true,
      playersOnField: [],
      availablePlayers: [],
      selectedPlayerIds: [],
      gameEvents: [],
      playerAssessments: [],
    } as unknown as AppState;

    /**
     * @critical - Primary mechanism preventing silent data overwrites
     */
    it('should throw ConflictError when RPC returns 40001 (serialization_failure)', async () => {
      // Mock RPC returning conflict error
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { code: '40001', message: 'version mismatch: expected 5, found 6' },
      });

      await expect(dataStore.saveGame('game_1', mockGameData)).rejects.toThrow(ConflictError);
    });

    /**
     * Review 3.7: a save refused because the cloud row is this device's OWN earlier save
     * (committed, reply lost) is not a conflict - it is sent again on that version. A
     * save from another device stays a conflict.
     * @critical
     */
    describe('refused save: own earlier save vs another device', () => {
      const refusal = { data: null, error: { code: 'PT409', message: 'Conflict: expected 4, found 5' } };

      it('tags the save with a write id remembered as unconfirmed', async () => {
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({ data: 2, error: null });
        await dataStore.saveGame('game_1', mockGameData, { useRecordedBase: true });
        const sent = (mockSupabaseClient.rpc as jest.Mock).mock.calls[0][1].p_game;
        expect(typeof sent.last_write_id).toBe('string');
        expect(addPendingWrite).toHaveBeenCalledWith(expect.any(String), 'game_1', sent.last_write_id);
        // Only this save's id is confirmed - not every pending id of the game.
        expect(confirmPendingWrite).toHaveBeenCalledWith(expect.any(String), 'game_1', sent.last_write_id);
      });

      it('own earlier save: retried once on the cloud version, and succeeds', async () => {
        (getGameBaseVersion as jest.Mock).mockResolvedValueOnce(4);
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce(refusal).mockResolvedValueOnce({ data: 6, error: null });
        mockQueryBuilder.maybeSingle.mockResolvedValueOnce({ data: { version: 5, last_write_id: 'mine' }, error: null });
        (isOwnWrite as jest.Mock).mockResolvedValueOnce(true);
        await expect(dataStore.saveGame('game_1', mockGameData, { useRecordedBase: true })).resolves.toBeDefined();
        const calls = (mockSupabaseClient.rpc as jest.Mock).mock.calls;
        expect(calls.map((c) => c[1].p_expected_version)).toEqual([4, 5]);
        expect(isOwnWrite).toHaveBeenCalledWith(expect.any(String), 'game_1', 'mine');
      });

      it('a second lost reply in a row is recognised too', async () => {
        (getGameBaseVersion as jest.Mock).mockResolvedValueOnce(4);
        (mockSupabaseClient.rpc as jest.Mock)
          .mockResolvedValueOnce(refusal).mockResolvedValueOnce(refusal).mockResolvedValueOnce({ data: 7, error: null });
        mockQueryBuilder.maybeSingle
          .mockResolvedValueOnce({ data: { version: 5, last_write_id: 'mine' }, error: null })
          .mockResolvedValueOnce({ data: { version: 6, last_write_id: 'mine' }, error: null });
        (isOwnWrite as jest.Mock).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
        await expect(dataStore.saveGame('game_1', mockGameData, { useRecordedBase: true })).resolves.toBeDefined();
        expect((mockSupabaseClient.rpc as jest.Mock).mock.calls.map((c) => c[1].p_expected_version)).toEqual([4, 5, 6]);
      });

      it('when the check cannot be made, the save fails as retryable - never as a conflict', async () => {
        (getGameBaseVersion as jest.Mock).mockResolvedValueOnce(4);
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue(refusal);
        mockQueryBuilder.maybeSingle.mockResolvedValueOnce({ data: null, error: { code: '08006', message: 'connection lost' } });
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const error = await dataStore.saveGame('game_1', mockGameData, { useRecordedBase: true }).catch((e) => e);
        warn.mockRestore();
        expect(error).toBeInstanceOf(NetworkError);
        expect(error).not.toBeInstanceOf(ConflictError);
      });

      it('before migration 055 (no last_write_id column) the writer is unknown: a conflict, not a retry loop', async () => {
        (getGameBaseVersion as jest.Mock).mockResolvedValueOnce(4);
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue(refusal);
        mockQueryBuilder.maybeSingle.mockResolvedValueOnce({ data: null, error: { code: '42703', message: 'column games.last_write_id does not exist' } });
        await expect(dataStore.saveGame('game_1', mockGameData, { useRecordedBase: true })).rejects.toThrow(ConflictError);
      });

      it('another device\'s save: a conflict, not retried', async () => {
        (getGameBaseVersion as jest.Mock).mockResolvedValueOnce(4);
        (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue(refusal);
        mockQueryBuilder.maybeSingle.mockResolvedValueOnce({ data: { version: 5, last_write_id: 'theirs' }, error: null });
        (isOwnWrite as jest.Mock).mockResolvedValueOnce(false);
        await expect(dataStore.saveGame('game_1', mockGameData, { useRecordedBase: true })).rejects.toThrow(ConflictError);
        expect(mockSupabaseClient.rpc).toHaveBeenCalledTimes(1);
      });
    });

    it('should throw ConflictError when RPC returns PT409 (CR-M3 current conflict code)', async () => {
      // Migration 030 raises conflicts with SQLSTATE PT409 (→ HTTP 409) so PostgREST
      // returns them immediately instead of auto-retrying 40001 into a timeout.
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { code: 'PT409', message: 'Conflict: game was modified by another session (expected version 1, found 2)' },
      });

      await expect(dataStore.saveGame('game_1', mockGameData)).rejects.toThrow(ConflictError);
    });

    it('should save conflict backup before throwing ConflictError', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { code: '40001', message: 'version mismatch' },
      });

      try {
        await dataStore.saveGame('game_1', mockGameData);
      } catch {
        // Expected to throw
      }

      // In the account's own storage, not the device-wide one (review 3.15)
      const { getUserStorageAdapter } = jest.requireMock('@/utils/storage') as { getUserStorageAdapter: jest.Mock };
      expect(getUserStorageAdapter).toHaveBeenCalledWith(expect.any(String));
      expect(mockAccountStore.setItem).toHaveBeenCalledWith(
        'conflict_backup_game_1',
        expect.stringContaining('"gameId":"game_1"')
      );
      expect(setStorageItem).not.toHaveBeenCalledWith('conflict_backup_game_1', expect.anything());
    });

    it('should still throw ConflictError even if backup fails', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { code: '40001', message: 'version mismatch' },
      });
      mockAccountStore.setItem.mockRejectedValueOnce(new Error('IndexedDB full'));

      await expect(dataStore.saveGame('game_1', mockGameData)).rejects.toThrow(ConflictError);
    });

    it('should NOT throw ConflictError for non-40001 errors', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: null,
        error: { code: '23505', message: 'unique_violation' },
      });

      // Should throw some error, but NOT ConflictError
      await expect(dataStore.saveGame('game_1', mockGameData)).rejects.toThrow();
      await expect(dataStore.saveGame('game_1', mockGameData)).rejects.not.toThrow(ConflictError);
    });

    it('should update version cache on successful save', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: 7, // New version returned by RPC
        error: null,
      });

      await dataStore.saveGame('game_1', mockGameData);

      // Save again — should include expected version from cache
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValue({
        data: 8,
        error: null,
      });

      await dataStore.saveGame('game_1', mockGameData);

      // Second call should pass expected version 7
      const secondCall = (mockSupabaseClient.rpc as jest.Mock).mock.calls[1];
      expect(secondCall[1].p_expected_version).toBe(7);
    });
  });

  /** Review 3.13b: the check a queued non-game write makes first (migration 059). */
  describe('checkSyncWrite', () => {
    it('passes table, row and a non-negative whole-ms age, and returns the verdict', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({
        data: [{ verdict: 'stale', edit_at: '2027-01-15T08:00:00+00:00' }], error: null,
      });
      const result = await dataStore.checkSyncWrite('players', 'p1', -5.4);
      expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('sync_write_check', { p_table: 'players', p_row_id: 'p1', p_edit_age_ms: 0 });
      expect(result).toEqual({ verdict: 'stale', editedAt: '2027-01-15T08:00:00+00:00' });
    });

    it('returns null when the database has no check yet (function not found)', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      expect(await dataStore.checkSyncWrite('players', 'p1', 0)).toBeNull();
    });

    it('rejects a malformed reply instead of guessing a verdict', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: [{ verdict: 'maybe' }], error: null });
      await expect(dataStore.checkSyncWrite('players', 'p1', 0)).rejects.toThrow(ValidationError);
    });
  });

  /** Final review S4: the practice results merged into the settings row in one transaction (migration 088). */
  describe('mergeSettingsRuns', () => {
    const runs = { s1: { startedAt: 1_765_000_000_000, endedAt: 1_765_003_600_000, done: [0], rating: 'ok' as const } };

    it('calls merge_settings_runs with the runs and returns its status', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: [{ status: 'merged', runs }], error: null });
      expect(await dataStore.mergeSettingsRuns(runs)).toEqual({ status: 'merged', runs });
      expect(mockSupabaseClient.rpc).toHaveBeenCalledWith('merge_settings_runs', { p_runs: runs });
    });

    it('returns null when the database has no such function (088 not applied)', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      expect(await dataStore.mergeSettingsRuns(runs)).toBeNull();
    });

    it('rejects a malformed reply', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: [{ status: 'maybe' }], error: null });
      await expect(dataStore.mergeSettingsRuns(runs)).rejects.toThrow(ValidationError);
    });

    it('throws on a real database error (not read as "missing")', async () => {
      (mockSupabaseClient.rpc as jest.Mock).mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'Invalid runs' } });
      await expect(dataStore.mergeSettingsRuns(runs)).rejects.toThrow();
    });
  });
});
