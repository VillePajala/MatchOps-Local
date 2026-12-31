/**
 * SupabaseDataStore - training planner (drills, training_sessions; migration 071).
 * Pins the table / column mapping, the composite onConflict target, the sync
 * edit time (migration 059 rule), own-rows scoping and tolerant reads.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/supabase';
import { SupabaseDataStore } from '../SupabaseDataStore';
import { TestFixtures } from '../../../tests/fixtures';

interface MockQueryBuilder {
  select: jest.Mock;
  insert: jest.Mock;
  update: jest.Mock;
  delete: jest.Mock;
  upsert: jest.Mock;
  eq: jest.Mock;
  gte: jest.Mock;
  lte: jest.Mock;
  maybeSingle: jest.Mock;
  order: jest.Mock;
  range: jest.Mock;
}

const createMockQueryBuilder = (): MockQueryBuilder => {
  const builder: MockQueryBuilder = {
    select: jest.fn().mockReturnThis(),
    insert: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
    upsert: jest.fn().mockResolvedValue({ error: null }),
    eq: jest.fn().mockReturnThis(),
    gte: jest.fn().mockReturnThis(),
    lte: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    order: jest.fn().mockReturnThis(),
    range: jest.fn().mockResolvedValue({ data: [], error: null, count: 0 }),
  };
  return builder;
};

let mockQueryBuilder = createMockQueryBuilder();

const mockUser = { id: 'user_123_abc', email: 'test@example.com' };

const mockRpc = jest.fn().mockResolvedValue({ data: true, error: null });

const mockSupabaseClient = {
  from: jest.fn(() => mockQueryBuilder),
  rpc: (...args: unknown[]) => mockRpc(...args),
  auth: {
    getUser: jest.fn().mockResolvedValue({ data: { user: mockUser }, error: null }),
    getSession: jest.fn().mockResolvedValue({
      data: { session: { user: mockUser } },
      error: null,
    }),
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

const { drill, session } = TestFixtures.training;
const originalNavigator = global.navigator;

describe('SupabaseDataStore - training planner', () => {
  let dataStore: SupabaseDataStore;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockQueryBuilder = createMockQueryBuilder();
    (mockSupabaseClient.from as jest.Mock).mockReturnValue(mockQueryBuilder);
    Object.defineProperty(global, 'navigator', { value: { onLine: true }, writable: true, configurable: true });
    dataStore = new SupabaseDataStore();
    await dataStore.initialize();
  });

  afterEach(async () => {
    await dataStore.close();
    Object.defineProperty(global, 'navigator', { value: originalNavigator, writable: true, configurable: true });
  });

  it('saveDrill upserts one row on (user_id, id) and returns the stamped drill', async () => {
    const saved = await dataStore.saveDrill(drill({ description: '' }));

    expect(mockSupabaseClient.from).toHaveBeenCalledWith('drills');
    const [row, opts] = mockQueryBuilder.upsert.mock.calls[0];
    expect(opts).toEqual({ onConflict: 'user_id,id' });
    expect(row).toMatchObject({ id: 'drill_1', user_id: mockUser.id, name: 'Rondo 4v1', category: 'rondo', description: null });
    expect(row).not.toHaveProperty('edited_at');
    expect(saved.createdAt).toBe(TestFixtures.training.TRAINING_FIXTURE_TIME);
    expect(row.updated_at).toBe(saved.updatedAt);
  });

  it('a sync write carries the checked edit time', async () => {
    await dataStore.saveTrainingSession(session(), { editedAt: '2026-12-02T08:00:00.000Z' });
    expect(mockSupabaseClient.from).toHaveBeenCalledWith('training_sessions');
    expect(mockQueryBuilder.upsert.mock.calls[0][0]).toMatchObject({
      id: 'ts_1',
      team_id: 'team_1',
      session_date: '2026-12-08',
      edited_at: '2026-12-02T08:00:00.000Z',
    });
  });

  it('refuses a starter drill and a session with a bad date before any request', async () => {
    await expect(dataStore.saveDrill(drill({ source: 'starter' }))).rejects.toThrow('read-only');
    await expect(dataStore.saveTrainingSession(session({ date: '2026-13-45' }))).rejects.toThrow('must be YYYY-MM-DD');
    expect(mockQueryBuilder.upsert).not.toHaveBeenCalled();
  });

  it('getDrills reads own rows, newest first, and skips an unusable row', async () => {
    const good = { ...drillRow(), id: 'good' };
    mockQueryBuilder.range.mockResolvedValueOnce({ data: [good, { ...drillRow(), id: 'bad', name: '' }], error: null, count: 2 });

    const drills = await dataStore.getDrills();

    expect(drills.map((d) => d.id)).toEqual(['good']);
    expect(mockQueryBuilder.eq).toHaveBeenCalledWith('user_id', mockUser.id);
    expect(mockQueryBuilder.order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(mockQueryBuilder.select).toHaveBeenCalledWith('*', { count: 'exact' });
    expect(mockQueryBuilder.range).toHaveBeenCalledWith(0, 999);
  });

  /** T7: PostgREST returns at most 1000 rows a request - the rest must not be dropped silently. */
  it('getDrills reads past 1000 rows page by page; a short read throws instead of returning part', async () => {
    const rows = (n: number, start: number) => Array.from({ length: n }, (_, i) => ({ ...drillRow(), id: `d${start + i}` }));
    mockQueryBuilder.range
      .mockResolvedValueOnce({ data: rows(1000, 0), error: null, count: 1001 })
      .mockResolvedValueOnce({ data: rows(1, 1000), error: null, count: null });
    const drills = await dataStore.getDrills();
    expect(drills).toHaveLength(1001);
    expect(mockQueryBuilder.range).toHaveBeenNthCalledWith(2, 1000, 1999);
    // Pages ordered on a unique key, so they never overlap.
    expect(mockQueryBuilder.order).toHaveBeenCalledWith('id', { ascending: true });

    mockQueryBuilder.range
      .mockResolvedValueOnce({ data: rows(1000, 0), error: null, count: 1500 })
      .mockResolvedValueOnce({ data: [], error: null, count: null });
    await expect(dataStore.getDrills()).rejects.toThrow('Incomplete read');
  });

  /**
   * @edge-case review #1215: a row a concurrent write shifted onto the next page comes back twice.
   * Counted once, so the read cannot look complete while a later row is missing.
   */
  it('getDrills counts a repeated row once: complete when every id came, an error when one is still missing', async () => {
    const rows = (n: number, start: number) => Array.from({ length: n }, (_, i) => ({ ...drillRow(), id: `d${start + i}` }));
    // d999 again on page 2 (a shift), then d1000: all 1001 ids arrived.
    mockQueryBuilder.range
      .mockResolvedValueOnce({ data: rows(1000, 0), error: null, count: 1001 })
      .mockResolvedValueOnce({ data: [...rows(1, 999), ...rows(1, 1000)], error: null, count: null });
    const drills = await dataStore.getDrills();
    expect(drills).toHaveLength(1001);
    expect(new Set(drills.map((d) => d.id)).size).toBe(1001);

    // d999 repeated and d1000 never came: 1001 rows, 1000 ids - an error, not a silent drop.
    mockQueryBuilder.range
      .mockResolvedValueOnce({ data: rows(1000, 0), error: null, count: 1001 })
      .mockResolvedValueOnce({ data: rows(1, 999), error: null, count: null })
      .mockResolvedValueOnce({ data: [], error: null, count: null });
    await expect(dataStore.getDrills()).rejects.toThrow('Incomplete read');
  });

  /** @edge-case a server capped below 1000 rows a request: the next page starts after the rows that came. */
  it('getDrills reads on from where a short page ended', async () => {
    const rows = (n: number, start: number) => Array.from({ length: n }, (_, i) => ({ ...drillRow(), id: `d${start + i}` }));
    mockQueryBuilder.range
      .mockResolvedValueOnce({ data: rows(500, 0), error: null, count: 700 })
      .mockResolvedValueOnce({ data: rows(200, 500), error: null, count: null });
    const drills = await dataStore.getDrills();
    expect(drills).toHaveLength(700);
    expect(mockQueryBuilder.range).toHaveBeenNthCalledWith(2, 500, 1499);
  });

  it('getTrainingSessions applies the date range on session_date and sorts in calendar order', async () => {
    mockQueryBuilder.range.mockResolvedValueOnce({
      data: [
        { ...sessionRow(), id: 'late', start_time: '19:00' },
        { ...sessionRow(), id: 'early', start_time: '17:00' },
      ],
      error: null,
      count: 2,
    });

    const sessions = await dataStore.getTrainingSessions({ from: '2026-12-07', to: '2026-12-13' });

    expect(mockQueryBuilder.gte).toHaveBeenCalledWith('session_date', '2026-12-07');
    expect(mockQueryBuilder.lte).toHaveBeenCalledWith('session_date', '2026-12-13');
    expect(sessions.map((s) => s.id)).toEqual(['early', 'late']);
  });

  it('deleteTrainingSession deletes by user AND id and reports whether a row went', async () => {
    mockQueryBuilder.select.mockResolvedValueOnce({ data: [{ id: 'ts_1' }], error: null });
    await expect(dataStore.deleteTrainingSession('ts_1')).resolves.toBe(true);
    expect(mockQueryBuilder.delete).toHaveBeenCalled();
    expect(mockQueryBuilder.eq).toHaveBeenNthCalledWith(1, 'user_id', mockUser.id);
    expect(mockQueryBuilder.eq).toHaveBeenNthCalledWith(2, 'id', 'ts_1');

    mockQueryBuilder.select.mockResolvedValueOnce({ data: [], error: null });
    await expect(dataStore.deleteDrill('missing')).resolves.toBe(false);
  });

  describe('Aktiivinen aika measurements (active_time_records, 086)', () => {
    const record = {
      id: 'active_1', source: 'run' as const,
      startedAt: Date.parse('2026-12-17T16:00:00.000Z'), endedAt: Date.parse('2026-12-17T17:00:00.000Z'),
      pauses: [{ from: Date.parse('2026-12-17T16:10:00.000Z'), to: Date.parse('2026-12-17T16:12:00.000Z') }],
      sessionId: 'ts_1', ageGroup: 'U10',
      blocks: [{ blockIndex: 0, at: Date.parse('2026-12-17T16:00:00.000Z'), name: 'Rondo', kind: 'drill' as const }],
      createdAt: '2026-12-17T17:00:00.000Z', updatedAt: '2026-12-17T17:00:00.000Z',
    };

    it('saveActiveTimeRecord upserts one row on (user_id, id) with ISO times and the sync edit time', async () => {
      await dataStore.saveActiveTimeRecord(record, { editedAt: '2027-01-15T08:00:00.000Z' });
      expect(mockSupabaseClient.from).toHaveBeenCalledWith('active_time_records');
      const [row, opts] = mockQueryBuilder.upsert.mock.calls[0];
      expect(opts).toEqual({ onConflict: 'user_id,id' });
      expect(row).toEqual(expect.objectContaining({
        user_id: mockUser.id, id: 'active_1', source: 'run',
        started_at: '2026-12-17T16:00:00.000Z', ended_at: '2026-12-17T17:00:00.000Z',
        session_id: 'ts_1', age_group: 'U10', team_id: null, planned_minutes: null,
        edited_at: '2027-01-15T08:00:00.000Z',
      }));
      expect(row.pauses).toEqual(record.pauses);
    });

    it('refuses an end before the start before any request', async () => {
      await expect(dataStore.saveActiveTimeRecord({ ...record, endedAt: record.startedAt - 1 })).rejects.toThrow();
      expect(mockQueryBuilder.upsert).not.toHaveBeenCalled();
    });

    it('getActiveTimeRecords reads own rows, newest first, and skips an unusable row', async () => {
      const row = (id: string, start: string) => ({
        user_id: mockUser.id, id, source: 'clock', started_at: start, ended_at: '2026-12-18T20:00:00.000Z',
        pauses: [], blocks: [], planned_minutes: 60, session_id: null, team_id: null, age_group: null,
        created_at: start, updated_at: start, edited_at: null,
      });
      mockQueryBuilder.range.mockResolvedValueOnce({
        data: [row('older', '2026-12-17T16:00:00.000Z'), row('newer', '2026-12-18T16:00:00.000Z'), { ...row('bad', 'nonsense') }],
        error: null,
        count: 3,
      });
      const list = await dataStore.getActiveTimeRecords();
      expect(mockQueryBuilder.eq).toHaveBeenCalledWith('user_id', mockUser.id);
      expect(list.map((r) => r.id)).toEqual(['newer', 'older']);
      expect(list[0]).toEqual(expect.objectContaining({ plannedMinutes: 60, source: 'clock' }));
      expect(list[0].sessionId).toBeUndefined();
    });

    it('deleteActiveTimeRecord deletes by user AND id', async () => {
      mockQueryBuilder.select.mockResolvedValueOnce({ data: [{ id: 'active_1' }], error: null });
      await expect(dataStore.deleteActiveTimeRecord('active_1')).resolves.toBe(true);
      expect(mockQueryBuilder.eq).toHaveBeenNthCalledWith(1, 'user_id', mockUser.id);
      expect(mockQueryBuilder.eq).toHaveBeenNthCalledWith(2, 'id', 'active_1');
    });
  });
});

function drillRow() {
  return {
    user_id: mockUser.id,
    id: 'drill_1',
    name: 'Rondo',
    category: 'rondo',
    duration_minutes: 10,
    description: null,
    coaching_points: [],
    equipment: [],
    diagram: null,
    game_type: 'soccer',
    is_favorite: false,
    source: 'own',
    age_groups: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    edited_at: null,
  };
}

function sessionRow() {
  return {
    user_id: mockUser.id,
    id: 'ts_1',
    team_id: 'team_1',
    season_id: null,
    session_date: '2026-12-08',
    start_time: null,
    duration_minutes: null,
    location: null,
    theme: null,
    coach_ids: [],
    status: 'planned',
    blocks: [],
    attendance: [],
    next_note: null,
    linked_game_id: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    edited_at: null,
  };
}
