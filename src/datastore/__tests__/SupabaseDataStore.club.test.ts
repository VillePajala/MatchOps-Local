/**
 * SupabaseDataStore - club layer reads (migration 070).
 *
 * getClubAccess reads four server-owned tables with NO user_id filter: RLS is
 * what limits the rows (a club user also sees other accounts' access rows of
 * the club's teams). These tests pin the table names, that no filter is added,
 * the row -> app mapping, and that a failed read is thrown, not swallowed.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';
import { SupabaseDataStore } from '../SupabaseDataStore';

type Result = { data: unknown[] | null; error: { message: string; code?: string } | null };

let results: Record<string, Result> = {};
const selectCalls: Array<{ table: string; columns: string }> = [];
const eqCalls: string[] = [];

const builderFor = (table: string) => ({
  select: jest.fn((columns: string) => {
    selectCalls.push({ table, columns });
    const promise = Promise.resolve(results[table] ?? { data: [], error: null });
    return Object.assign(promise, {
      eq: jest.fn((column: string) => {
        eqCalls.push(`${table}.${column}`);
        return promise;
      }),
    });
  }),
});

const mockUser = { id: 'user_123_abc', email: 'test@example.com' };

const mockSupabaseClient = {
  from: jest.fn((table: string) => builderFor(table)),
  rpc: jest.fn(),
  auth: {
    getUser: jest.fn().mockResolvedValue({ data: { user: mockUser }, error: null }),
    getSession: jest.fn().mockResolvedValue({ data: { session: { user: mockUser } }, error: null }),
  },
} as unknown as SupabaseClient<Database>;

jest.mock('@/datastore/supabase', () => ({
  getSupabaseClient: () => mockSupabaseClient,
}));

jest.mock('@/utils/logger', () => {
  const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  return { __esModule: true, default: mockLogger, createLogger: () => mockLogger };
});

// Cut the transitive IndexedDB bootstrap chain (same as the main suite).
jest.mock('@/utils/storage', () => ({
  setStorageItem: jest.fn().mockResolvedValue(undefined),
  getStorageItem: jest.fn().mockResolvedValue(null),
  removeStorageItem: jest.fn().mockResolvedValue(undefined),
  getAllStorageData: jest.fn().mockResolvedValue({}),
  getStorageJSON: jest.fn().mockResolvedValue(null),
  setStorageJSON: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/datastore/supabase/retry', () => {
  const actual = jest.requireActual('@/datastore/supabase/retry');
  return {
    ...actual,
    withRetry: jest.fn(async (fn: () => Promise<unknown>) => fn()),
    throwIfTransient: jest.fn((result: unknown) => result),
  };
});

const originalNavigator = global.navigator;

describe('SupabaseDataStore.getClubAccess (club layer, migration 070)', () => {
  let dataStore: SupabaseDataStore;

  beforeEach(async () => {
    jest.clearAllMocks();
    results = {};
    selectCalls.length = 0;
    eqCalls.length = 0;
    Object.defineProperty(global, 'navigator', { value: { onLine: true }, writable: true, configurable: true });
    dataStore = new SupabaseDataStore();
    await dataStore.initialize();
  });

  afterEach(async () => {
    await dataStore.close();
    Object.defineProperty(global, 'navigator', { value: originalNavigator, writable: true, configurable: true });
  });

  /** @critical RLS, not a client filter, decides what a club user sees. */
  it('reads the four club tables with no user filter', async () => {
    await dataStore.getClubAccess();
    expect(selectCalls.map((c) => c.table).sort()).toEqual(['club_members', 'club_teams', 'clubs', 'team_access']);
    expect(eqCalls).toEqual([]);
  });

  it('maps rows to app types', async () => {
    results = {
      clubs: {
        data: [{
          id: 'club_1', name: 'FC Demo', taso_club_id: '123', status: 'pilot',
          theme: { displayName: 'FC Demo', primaryColor: '#123456', crestPath: 7 },
          dpa_signed_at: null, dpa_version: null, created_at: '2026-12-04T10:00:00Z',
        }],
        error: null,
      },
      club_teams: {
        data: [{
          id: 'ct_1', club_id: 'club_1', taso_team_id: null, name: 'P12', category_name: 'P12',
          kit_color: null, crest_path: null, enabled: true, last_synced_at: null, created_at: '2026-12-04T10:00:00Z',
        }],
        error: null,
      },
      club_members: {
        data: [{
          club_id: 'club_1', user_id: 'admin_1', role: 'club_admin',
          verified_by: null, verified_note: 'board email', created_at: '2026-12-04T10:00:00Z',
        }],
        error: null,
      },
      team_access: {
        data: [{ club_team_id: 'ct_1', user_id: 'coach_1', source: 'operator', granted_by: null, granted_at: '2026-12-04T11:00:00Z' }],
        error: null,
      },
    };

    await expect(dataStore.getClubAccess()).resolves.toEqual({
      clubs: [{ id: 'club_1', name: 'FC Demo', tasoClubId: '123', status: 'pilot', theme: { displayName: 'FC Demo', primaryColor: '#123456' } }],
      clubTeams: [{
        id: 'ct_1', clubId: 'club_1', tasoTeamId: null, name: 'P12', categoryName: 'P12',
        kitColor: null, crestPath: null, enabled: true, lastSyncedAt: null,
      }],
      clubMembers: [{ clubId: 'club_1', userId: 'admin_1', role: 'club_admin' }],
      teamAccess: [{ clubTeamId: 'ct_1', userId: 'coach_1', source: 'operator', grantedAt: '2026-12-04T11:00:00Z' }],
    });
  });

  it('answers with empty lists when RLS shows nothing (every personal account)', async () => {
    await expect(dataStore.getClubAccess()).resolves.toEqual({ clubs: [], clubTeams: [], clubMembers: [], teamAccess: [] });
  });

  /** @edge-case */
  it('throws when one of the reads fails', async () => {
    results = { team_access: { data: null, error: { message: 'permission denied for table team_access', code: '42501' } } };
    await expect(dataStore.getClubAccess()).rejects.toThrow();
  });

  /** @edge-case */
  it('refuses to read while offline', async () => {
    Object.defineProperty(global, 'navigator', { value: { onLine: false }, writable: true, configurable: true });
    await expect(dataStore.getClubAccess()).rejects.toThrow(/offline/i);
    expect(selectCalls).toEqual([]);
  });
});

describe('SupabaseDataStore.getClubCoaches (club layer, migration 072)', () => {
  let dataStore: SupabaseDataStore;
  const rpc = mockSupabaseClient.rpc as jest.Mock;

  beforeEach(async () => {
    jest.clearAllMocks();
    Object.defineProperty(global, 'navigator', { value: { onLine: true }, writable: true, configurable: true });
    dataStore = new SupabaseDataStore();
    await dataStore.initialize();
  });

  afterEach(async () => {
    await dataStore.close();
    Object.defineProperty(global, 'navigator', { value: originalNavigator, writable: true, configurable: true });
  });

  /** @critical the server decides who may see the emails; the app only asks for one club. */
  it('calls get_club_coaches for the club and maps the rows', async () => {
    rpc.mockResolvedValue({
      data: [
        { user_id: 'coach_1', email: 'coach1@example.com', name: ' Aino Valmentaja ' },
        { user_id: 'coach_4', email: 'coach4@example.com', name: '  ' },
        { user_id: 'coach_2', email: '  ', name: 'No email' },
        { user_id: 'coach_3', email: null, name: null },
      ],
      error: null,
    });
    await expect(dataStore.getClubCoaches('club_1')).resolves.toEqual([
      { userId: 'coach_1', email: 'coach1@example.com', name: 'Aino Valmentaja' },
      { userId: 'coach_4', email: 'coach4@example.com', name: null },
    ]);
    expect(rpc).toHaveBeenCalledWith('get_club_coaches', { p_club_id: 'club_1' });
  });

  it('answers an empty list when the RPC returns no rows (not a club user)', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    await expect(dataStore.getClubCoaches('club_1')).resolves.toEqual([]);
  });

  /** @edge-case */
  it('throws when the RPC fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'permission denied for function get_club_coaches', code: '42501' } });
    await expect(dataStore.getClubCoaches('club_1')).rejects.toThrow();
  });

  /** @edge-case */
  it('refuses to read while offline', async () => {
    Object.defineProperty(global, 'navigator', { value: { onLine: false }, writable: true, configurable: true });
    await expect(dataStore.getClubCoaches('club_1')).rejects.toThrow(/offline/i);
    expect(rpc).not.toHaveBeenCalled();
  });
});
