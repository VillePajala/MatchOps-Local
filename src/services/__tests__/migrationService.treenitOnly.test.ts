/**
 * r31: a coach who uses ONLY Treenit (drills and practices, no players or games) moves
 * their local data to the cloud. Before the fix the migration said "No data to migrate"
 * and "Transfer complete!" while the cloud stayed empty.
 *
 * Runs the real migration code end to end: the real LocalDataStore on IndexedDB
 * (fake-indexeddb) and the real SupabaseDataStore. Only the Supabase boundary is
 * replaced - an in-memory Postgres-ish client (tables of rows, eq filters, upsert on
 * user_id+id, head counts, paging) and the auth session.
 * @critical
 * @integration
 */

if (typeof structuredClone === 'undefined') {
  global.structuredClone = (obj: unknown) => JSON.parse(JSON.stringify(obj));
}

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { TestFixtures } from '../../../tests/fixtures';

jest.mock('@/utils/logger', () => {
  const log = { log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});

// ---------------------------------------------------------------------------
// The Supabase boundary: an in-memory client.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown>;
const USER_ID = 'user-treenit-only';
const cloudTables = new Map<string, Row[]>();
const tableRows = (name: string): Row[] => {
  if (!cloudTables.has(name)) cloudTables.set(name, []);
  return cloudTables.get(name)!;
};

type Result = { data: unknown; error: null; count: number | null };

/** A chainable, awaitable query on one table. Unknown chain methods are no-ops. */
function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let range: [number, number] | null = null;
  let head = false;
  let wantCount = false;
  let single: 'single' | 'maybe' | null = null;
  let op: 'select' | 'delete' = 'select';

  const run = (): Result => {
    const rows = tableRows(table);
    const matched = rows.filter((r) => filters.every((f) => f(r)));
    if (op === 'delete') {
      cloudTables.set(table, rows.filter((r) => !matched.includes(r)));
      return { data: matched.map((r) => ({ id: r.id })), error: null, count: null };
    }
    const page = range ? matched.slice(range[0], range[1] + 1) : matched;
    if (single) return { data: page[0] ?? null, error: null, count: null };
    return { data: head ? null : page, error: null, count: wantCount ? matched.length : null };
  };

  const builder: Record<string, unknown> = {
    select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
      if (opts?.count) wantCount = true;
      if (opts?.head) head = true;
      return proxy;
    },
    eq: (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return proxy;
    },
    in: (col: string, vals: unknown[]) => {
      filters.push((r) => vals.includes(r[col]));
      return proxy;
    },
    range: (from: number, to: number) => {
      range = [from, to];
      return proxy;
    },
    single: () => {
      single = 'single';
      return proxy;
    },
    maybeSingle: () => {
      single = 'maybe';
      return proxy;
    },
    delete: () => {
      op = 'delete';
      return proxy;
    },
    upsert: (input: Row | Row[]) => {
      const rows = tableRows(table);
      for (const row of Array.isArray(input) ? input : [input]) {
        const at = rows.findIndex((r) => r.id === row.id && r.user_id === row.user_id);
        if (at >= 0) rows[at] = { ...rows[at], ...row };
        else rows.push({ ...row });
      }
      return proxy;
    },
    then: (resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) => {
      try {
        return Promise.resolve(run()).then(resolve, reject);
      } catch (e) {
        return reject ? Promise.resolve(reject(e)) : Promise.reject(e);
      }
    },
  };
  const proxy: unknown = new Proxy(builder, {
    get: (target, prop: string) => (prop in target ? target[prop] : () => proxy),
  });
  return proxy;
}

const fakeSupabase = {
  from: (table: string) => query(table),
  rpc: (name: string) => {
    if (name === 'clear_all_user_data') {
      for (const name of [...cloudTables.keys()]) {
        cloudTables.set(name, tableRows(name).filter((r) => r.user_id !== USER_ID));
      }
    }
    return Promise.resolve({ data: null, error: null });
  },
  auth: {
    getSession: async () => ({ data: { session: { user: { id: USER_ID } } }, error: null }),
    getUser: async () => ({ data: { user: { id: USER_ID } }, error: null }),
  },
};

jest.mock('@/datastore/supabase', () => ({ getSupabaseClient: () => fakeSupabase }));
jest.mock('@/datastore/supabase/client', () => ({ getSupabaseClient: () => fakeSupabase }));
jest.mock('@/datastore/factory', () => ({
  getAuthService: async () => ({ refreshSession: async () => ({ user: { id: USER_ID } }) }),
  getDataStore: jest.fn(),
}));

import { LocalDataStore } from '@/datastore/LocalDataStore';
import { SupabaseDataStore } from '@/datastore/SupabaseDataStore';
import {
  decidePreSignInOffer,
  getLocalDataSummary,
  hasLocalDataToMigrate,
  migrateLocalToCloud,
  type MigrationMode,
} from '@/services/migrationService';
import { getCloudDataSummary } from '@/services/reverseMigrationService';
import { setMigrationOfferPostponed, clearMigrationOfferPostponed } from '@/config/backendConfig';

const drills = [
  TestFixtures.training.drill({ id: 'drill-a', name: 'Rondo 4v1' }),
  TestFixtures.training.drill({ id: 'drill-b', name: 'Passing square' }),
  TestFixtures.training.drill({ id: 'drill-c', name: '1v1 to goal' }),
];
const practice = TestFixtures.training.session({ id: 'session-1', date: '2026-12-10' });

/** A device that holds only the training planner: 3 drills and 1 practice. */
async function seedTreenitOnlyDevice(): Promise<void> {
  const store = new LocalDataStore();
  await store.initialize();
  for (const drill of drills) await store.saveDrill(drill);
  await store.saveTrainingSession(practice);
}

/** What a fresh profile signed in to the account reads from the cloud. */
async function readCloudAsFreshDevice() {
  const cloud = new SupabaseDataStore();
  await cloud.initialize();
  return { drills: await cloud.getDrills(), sessions: await cloud.getTrainingSessions() };
}

describe('a fresh device (real local store, nothing saved)', () => {
  beforeEach(() => {
    global.indexedDB = new IDBFactory();
    cloudTables.clear();
  });

  it('has no data to move: nothing is seeded locally on first run', async () => {
    const store = new LocalDataStore();
    await store.initialize();
    await expect(hasLocalDataToMigrate()).resolves.toEqual({ hasData: false, checkFailed: false });
  });
});

describe('migrateLocalToCloud - a Treenit-only coach (r31)', () => {
  beforeEach(async () => {
    global.indexedDB = new IDBFactory();
    cloudTables.clear();
    await seedTreenitOnlyDevice();
  });

  it('sees the drills and the practice as data to move, and counts them for the summary', async () => {
    await expect(hasLocalDataToMigrate()).resolves.toEqual({ hasData: true, checkFailed: false });
    const summary = await getLocalDataSummary();
    expect(summary.drills).toBe(3);
    expect(summary.trainingSessions).toBe(1);
    expect(summary.players + summary.games).toBe(0);
  });

  it.each<MigrationMode>(['merge', 'replace'])(
    'uploads the drills and the practice to the cloud (%s), and a fresh device reads them',
    async (mode) => {
      const result = await migrateLocalToCloud(() => {}, mode);

      expect(result.errors).toEqual([]);
      expect(result.warnings).not.toContain('No local data found to migrate.');
      expect(result.success).toBe(true);
      expect(result.migrated.drills).toBe(3);
      expect(result.migrated.trainingSessions).toBe(1);

      const cloud = await readCloudAsFreshDevice();
      expect(cloud.drills.map((d) => d.id).sort()).toEqual(['drill-a', 'drill-b', 'drill-c']);
      expect(cloud.drills.find((d) => d.id === 'drill-a')?.name).toBe('Rondo 4v1');
      expect(cloud.sessions.map((s) => s.id)).toEqual(['session-1']);
      expect(cloud.sessions[0].date).toBe('2026-12-10');
    },
  );

  it('names drills and practices in the progress, within the progress bar (r32)', async () => {
    const seen: Array<{ stage: string; progress: number; currentEntity?: string }> = [];
    await migrateLocalToCloud((p) => seen.push(p), 'merge');
    const entities = seen.map((p) => p.currentEntity);
    for (const name of ['drills', 'training sessions', 'playtime plans']) {
      expect(entities.filter((e) => e === name).length).toBe(2); // exporting + uploading
    }
    expect(Math.max(...seen.map((p) => p.progress))).toBeLessThanOrEqual(100);
    // Monotonic: no step jumps past the next stage's start.
    const progress = seen.map((p) => p.progress);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
  });

  it('lists the drills and practices in the cloud summary (download / delete-cloud wizard)', async () => {
    await migrateLocalToCloud(() => {}, 'merge');
    const summary = await getCloudDataSummary();
    expect(summary.drills).toBe(3);
    expect(summary.trainingSessions).toBe(1);
  });

  it('fails the move instead of reporting it done when a drill does not reach the cloud', async () => {
    const save = jest
      .spyOn(SupabaseDataStore.prototype, 'saveDrill')
      .mockRejectedValueOnce(new Error('upload refused'));
    try {
      const result = await migrateLocalToCloud(() => {}, 'merge');
      expect(result.success).toBe(false);
      expect(result.errors.join(' ')).toMatch(/drill/i);
    } finally {
      save.mockRestore();
    }
  });

  it('fails the move when the cloud does not hold a drill afterwards (read-back), even if the save said OK', async () => {
    // The save resolves but writes nothing: only the read-back can see the drill is missing.
    const save = jest
      .spyOn(SupabaseDataStore.prototype, 'saveDrill')
      .mockImplementationOnce(async (drill) => drill);
    try {
      const result = await migrateLocalToCloud(() => {}, 'merge');
      expect(result.success).toBe(false);
      expect(result.errors.join(' ')).toMatch(/Drills: 1 entities failed to upload/);
    } finally {
      save.mockRestore();
    }
  });

  /**
   * r32: "Peruuta" after a failed move keeps the question open. The failed move left
   * part of the data in the cloud, which alone records the device's data as taken
   * and never offers it again.
   * @critical
   */
  it('offers the move again after a failed move the coach closed, until answered', async () => {
    const save = jest.spyOn(SupabaseDataStore.prototype, 'saveDrill').mockRejectedValueOnce(new Error('500'));
    try {
      expect((await migrateLocalToCloud(() => {}, 'merge')).success).toBe(false);
    } finally {
      save.mockRestore();
    }
    // The practice and two drills did reach the cloud.
    expect((await getCloudDataSummary()).trainingSessions).toBe(1);

    setMigrationOfferPostponed(USER_ID);
    try {
      expect(await decidePreSignInOffer(USER_ID)).toBe('offer');
      expect(await decidePreSignInOffer(USER_ID)).toBe('offer'); // not one-shot
    } finally {
      clearMigrationOfferPostponed(USER_ID);
    }
    // Answered: the partial cloud copy records the data as taken, as before.
    expect(await decidePreSignInOffer(USER_ID)).toBe('none');
  });
});

/**
 * 086: a coach who has used ONLY the Aktiivinen aika clock (no plan, no drills) moves
 * their measurements to the cloud, end to end on the real stores.
 * @critical
 * @integration
 */
describe('migrateLocalToCloud - an Aktiivinen aika-only coach (086)', () => {
  const measurement = {
    id: 'active_1', source: 'clock' as const,
    startedAt: Date.parse('2026-12-17T16:00:00Z'), endedAt: Date.parse('2026-12-17T17:14:00Z'),
    pauses: [{ from: Date.parse('2026-12-17T16:00:00Z'), to: Date.parse('2026-12-17T16:03:00Z') }],
    plannedMinutes: 75, ageGroup: 'U11', sessionId: 'no-such-session',
    createdAt: '2026-12-17T17:14:00.000Z', updatedAt: '2026-12-17T17:14:00.000Z',
  };

  beforeEach(async () => {
    global.indexedDB = new IDBFactory();
    cloudTables.clear();
    const store = new LocalDataStore();
    await store.initialize();
    await store.saveActiveTimeRecord(measurement);
  });

  it('sees the measurement as data to move, uploads it, and a fresh device reads it back', async () => {
    await expect(hasLocalDataToMigrate()).resolves.toEqual({ hasData: true, checkFailed: false });
    expect((await getLocalDataSummary()).activeTimeRecords).toBe(1);

    const result = await migrateLocalToCloud(() => {}, 'merge');
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
    expect(result.migrated.activeTimeRecords).toBe(1);

    const cloud = new SupabaseDataStore();
    await cloud.initialize();
    const [read] = await cloud.getActiveTimeRecords();
    expect(read).toEqual(expect.objectContaining({
      id: 'active_1', startedAt: measurement.startedAt, endedAt: measurement.endedAt,
      pauses: measurement.pauses, plannedMinutes: 75, ageGroup: 'U11', sessionId: 'no-such-session',
    }));
    expect((await getCloudDataSummary()).activeTimeRecords).toBe(1);
  });

  it('fails the move when a measurement does not reach the cloud', async () => {
    const save = jest
      .spyOn(SupabaseDataStore.prototype, 'saveActiveTimeRecord')
      .mockImplementationOnce(async (r) => r);
    try {
      const result = await migrateLocalToCloud(() => {}, 'merge');
      expect(result.success).toBe(false);
      expect(result.errors.join(' ')).toMatch(/Active time records: 1 entities failed to upload/);
    } finally {
      save.mockRestore();
    }
  });
});
