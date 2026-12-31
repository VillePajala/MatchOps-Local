/**
 * Training planner local (IndexedDB) backend over an in-memory JSON IO.
 */
import { TestFixtures } from '../../../tests/fixtures';
import { ACTIVE_TIME_RECORDS_KEY, TRAINING_DRILLS_KEY, TRAINING_SESSIONS_KEY } from '@/config/storageKeys';
import { createLocalTrainingStore, type TrainingStoreIO } from '../localTrainingStore';
import type { TrainingSession } from '../types';

jest.mock('@/utils/logger', () => {
  const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), log: jest.fn() };
  return { __esModule: true, default: mockLogger, createLogger: () => mockLogger };
});

const { drill, session, legacySessionRaw } = TestFixtures.training;

// Count normalisations (release review T4) - the real function, wrapped.
jest.mock('../types', () => {
  const actual = jest.requireActual<typeof import('../types')>('../types');
  return { ...actual, normalizeTrainingSession: jest.fn(actual.normalizeTrainingSession) };
});
const normalizeSessionSpy = jest.requireMock<{ normalizeTrainingSession: jest.Mock }>('../types').normalizeTrainingSession;

/** The LocalDataStore-shaped IO: JSON helpers over the same raw strings, plus raw access. */
const rawIO = () => {
  const data = new Map<string, string>();
  const io: TrainingStoreIO & { data: Map<string, string> } = {
    data,
    getJSON: jest.fn(async <T,>(key: string, defaultValue: T): Promise<T> =>
      (data.has(key) ? JSON.parse(data.get(key)!) : defaultValue) as T),
    setJSON: jest.fn(async (key: string, value: unknown) => {
      data.set(key, JSON.stringify(value));
    }),
    getRaw: jest.fn(async (key: string) => data.get(key) ?? null),
    setRaw: jest.fn(async (key: string, value: string) => {
      data.set(key, value);
    }),
  };
  return io;
};

const memoryIO = () => {
  const data = new Map<string, unknown>();
  const io: TrainingStoreIO & { data: Map<string, unknown> } = {
    data,
    getJSON: jest.fn(async <T,>(key: string, defaultValue: T): Promise<T> =>
      (data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : defaultValue) as T),
    setJSON: jest.fn(async (key: string, value: unknown) => {
      data.set(key, JSON.parse(JSON.stringify(value)));
    }),
  };
  return io;
};

describe('createLocalTrainingStore', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('drills', () => {
    it('saves, reads (newest first) and deletes drills', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      await store.saveDrill(drill({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z' }));
      await store.saveDrill(drill({ id: 'new', createdAt: '2026-06-01T00:00:00.000Z' }));

      expect((await store.getDrills()).map((d) => d.id)).toEqual(['new', 'old']);
      await expect(store.deleteDrill('old')).resolves.toBe(true);
      await expect(store.deleteDrill('old')).resolves.toBe(false);
      expect((await store.getDrills()).map((d) => d.id)).toEqual(['new']);
    });

    /** Owner r19: a stored r17 / r18 eighth (upright, no piece) reads turned onto today's eighth. @critical */
    it('reads a stored pre-r19 eighth turned onto today\'s board (piece 2)', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      await store.saveDrill(drill({ id: 'e8', gameType: 'soccer' }));
      const stored = io.data.get(TRAINING_DRILLS_KEY) as Record<string, { diagram: unknown }>;
      // The drills are a collection keyed by id: write the legacy drawing straight into the saved one.
      expect(stored.e8).toBeDefined();
      stored.e8.diagram = { v: 2, area: 'eighth', players: [{ id: 'p1', x: 10, y: 20, side: 'A' }], objects: [], arrows: [], zones: [], texts: [] };
      const [read] = await store.getDrills();
      expect(read.diagram?.areaPart).toBe(2);
      expect(read.diagram?.players[0]).toMatchObject({ x: 13.6, y: 85.3 });
    });

    it('stamps updatedAt on save and keeps the first createdAt', async () => {
      const store = createLocalTrainingStore(memoryIO());
      const first = await store.saveDrill(drill({ createdAt: '2026-01-01T00:00:00.000Z' }));
      const second = await store.saveDrill({ ...first, name: 'Renamed', createdAt: '2030-01-01T00:00:00.000Z' });
      expect(second.createdAt).toBe('2026-01-01T00:00:00.000Z');
      expect(second.name).toBe('Renamed');
      expect(Date.parse(second.updatedAt)).toBeGreaterThan(Date.parse('2026-12-01T10:00:00.000Z'));
    });

    it('refuses a starter drill and writes nothing', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      await expect(store.saveDrill(drill({ source: 'starter' }))).rejects.toThrow('read-only');
      expect(io.setJSON).not.toHaveBeenCalled();
    });

    /** @edge-case */
    it('drops a corrupt stored drill and keeps the rest', async () => {
      const io = memoryIO();
      io.data.set(TRAINING_DRILLS_KEY, { ok: drill({ id: 'ok' }), bad: { id: 'bad' } });
      const store = createLocalTrainingStore(io);
      expect((await store.getDrills()).map((d) => d.id)).toEqual(['ok']);
    });

    /**
     * A failed read inside a write must never be written back as "no drills".
     * @critical
     */
    it('propagates a read failure and does not overwrite the collection', async () => {
      const io = memoryIO();
      (io.getJSON as jest.Mock).mockRejectedValueOnce(new Error('IDB read failed'));
      const store = createLocalTrainingStore(io);
      await expect(store.saveDrill(drill())).rejects.toThrow('IDB read failed');
      expect(io.setJSON).not.toHaveBeenCalled();
    });
  });

  describe('sessions', () => {
    it('reads sessions in calendar order, optionally by date range', async () => {
      const store = createLocalTrainingStore(memoryIO());
      await store.saveTrainingSession(session({ id: 'c', date: '2026-12-15' }));
      await store.saveTrainingSession(session({ id: 'a', date: '2026-12-01' }));
      await store.saveTrainingSession(session({ id: 'b', date: '2026-12-08' }));

      expect((await store.getTrainingSessions()).map((s) => s.id)).toEqual(['a', 'b', 'c']);
      expect(
        (await store.getTrainingSessions({ from: '2026-12-02', to: '2026-12-15' })).map((s) => s.id),
      ).toEqual(['b', 'c']);
    });

    it('stores blocks and attendance inside the session (one record)', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      const saved = await store.saveTrainingSession(session());
      const stored = io.data.get(TRAINING_SESSIONS_KEY) as Record<string, unknown>;
      expect(Object.keys(stored)).toEqual(['ts_1']);
      expect(saved.blocks).toHaveLength(3);
      expect(saved.attendance).toEqual(session().attendance);
    });

    it('saves a session without a team (#2: the whole age group)', async () => {
      const store = createLocalTrainingStore(memoryIO());
      const saved = await store.saveTrainingSession(session({ teamId: undefined, expectedCount: 30 }));
      expect(saved).not.toHaveProperty('teamId');
      expect(saved.expectedCount).toBe(30);
    });

    /**
     * A session stored before iteration 1 (warm-up and stations blocks) reads
     * in the new shape, nothing lost, and is written back in it on the next save.
     * @critical
     */
    it('reads a session stored before iteration 1 in the new shape and keeps it on save', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      io.data.set(TRAINING_SESSIONS_KEY, { ts_legacy: legacySessionRaw() });
      const [read] = await store.getTrainingSessions();
      expect(read.blocks.map((b) => b.type)).toEqual(['activity', 'activity', 'groups']);
      expect(read.attendance).toHaveLength(2);
      const saved = await store.saveTrainingSession(read);
      const stored = (io.data.get(TRAINING_SESSIONS_KEY) as Record<string, TrainingSession>).ts_legacy;
      expect(stored.blocks).toEqual(saved.blocks);
      expect(stored.blocks).toEqual(read.blocks);
    });

    it('deletes a session', async () => {
      const store = createLocalTrainingStore(memoryIO());
      await store.saveTrainingSession(session());
      await expect(store.deleteTrainingSession('ts_1')).resolves.toBe(true);
      await expect(store.getTrainingSessions()).resolves.toEqual([]);
    });
  });

  describe('Aktiivinen aika measurements (086)', () => {
    const measurement = (id: string, startedAt: number, extra: Record<string, unknown> = {}) => ({
      id, source: 'clock' as const, startedAt, endedAt: startedAt + 3_600_000,
      pauses: [{ from: startedAt + 60_000, to: startedAt + 120_000 }],
      createdAt: '2026-12-17T16:00:00.000Z', updatedAt: '2026-12-17T16:00:00.000Z', ...extra,
    });
    const T = Date.parse('2026-12-17T16:00:00.000Z');

    it('saves (stamped), reads newest first and deletes measurements', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      await store.saveActiveTimeRecord(measurement('older', T));
      const saved = await store.saveActiveTimeRecord(measurement('newer', T + 86_400_000));
      expect(saved.updatedAt).not.toBe('2026-12-17T16:00:00.000Z');
      expect((await store.getActiveTimeRecords()).map((r) => r.id)).toEqual(['newer', 'older']);
      expect(io.data.has(ACTIVE_TIME_RECORDS_KEY)).toBe(true);
      await expect(store.deleteActiveTimeRecord('older')).resolves.toBe(true);
      await expect(store.deleteActiveTimeRecord('older')).resolves.toBe(false);
      expect((await store.getActiveTimeRecords()).map((r) => r.id)).toEqual(['newer']);
    });

    it('refuses an end before the start and writes nothing', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      await expect(store.saveActiveTimeRecord({ ...measurement('bad', T), endedAt: T - 1 })).rejects.toThrow();
      expect(io.data.has(ACTIVE_TIME_RECORDS_KEY)).toBe(false);
    });

    it('restore writes missing and newer measurements with their own timestamps; a newer local copy wins', async () => {
      const store = createLocalTrainingStore(memoryIO());
      const local = await store.saveActiveTimeRecord(measurement('a', T));
      const written = await store.restoreActiveTimeRecords([
        measurement('a', T, { updatedAt: '2020-01-01T00:00:00.000Z', plannedMinutes: 45 }),
        measurement('b', T, { updatedAt: '2026-12-18T10:00:00.000Z' }),
      ]);
      expect(written).toBe(1);
      const all = await store.getActiveTimeRecords();
      expect(all.find((r) => r.id === 'a')).toEqual(local);
      expect(all.find((r) => r.id === 'b')?.updatedAt).toBe('2026-12-18T10:00:00.000Z');
    });

    it('drops a corrupt stored measurement and keeps the rest', async () => {
      const io = memoryIO();
      io.data.set(ACTIVE_TIME_RECORDS_KEY, { ok: measurement('ok', T), broken: { id: 'broken', startedAt: 'x' } });
      const store = createLocalTrainingStore(io);
      expect((await store.getActiveTimeRecords()).map((r) => r.id)).toEqual(['ok']);
    });
  });

  describe('restore (cloud hydration)', () => {
    it('writes missing and newer records with their own timestamps; a newer local copy wins', async () => {
      const io = memoryIO();
      io.data.set(TRAINING_SESSIONS_KEY, {
        local_newer: session({ id: 'local_newer', theme: 'local', updatedAt: '2026-12-05T00:00:00.000Z' }),
        local_older: session({ id: 'local_older', theme: 'local', updatedAt: '2026-12-01T00:00:00.000Z' }),
      });
      const store = createLocalTrainingStore(io);

      const written = await store.restoreTrainingSessions([
        session({ id: 'local_newer', theme: 'cloud', updatedAt: '2026-12-02T00:00:00.000Z' }),
        session({ id: 'local_older', theme: 'cloud', updatedAt: '2026-12-03T00:00:00.000Z' }),
        session({ id: 'cloud_only', theme: 'cloud', updatedAt: '2026-12-03T00:00:00.000Z' }),
      ]);

      expect(written).toBe(2);
      const byId = Object.fromEntries((await store.getTrainingSessions()).map((s) => [s.id, s]));
      expect(byId.local_newer.theme).toBe('local');
      expect(byId.local_older.theme).toBe('cloud');
      expect(byId.cloud_only.updatedAt).toBe('2026-12-03T00:00:00.000Z');
    });

    it('writes nothing when nothing is newer', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      await store.saveDrill(drill());
      (io.setJSON as jest.Mock).mockClear();
      await expect(store.restoreDrills([drill({ updatedAt: '2000-01-01T00:00:00.000Z' })])).resolves.toBe(0);
      expect(io.setJSON).not.toHaveBeenCalled();
    });
  });

  /**
   * Plan section 4.2 / T11: a deleted player leaves attendance and station
   * groups; a deleted personnel member leaves the session and station coaches.
   * @critical
   */
  describe('cascades', () => {
    const withGroups = (groups: string[][]) => {
      const base = session();
      return session({
        blocks: base.blocks.map((b) =>
          b.type === 'groups' ? { ...b, groups: b.groups.map((g, i) => ({ ...g, playerIds: groups[i] ?? [] })) } : b,
        ),
      });
    };

    it('removes a deleted player from attendance and station groups, re-stamped', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      io.data.set(TRAINING_SESSIONS_KEY, {
        ts_1: withGroups([['p1', 'p3'], ['p2'], []]),
        ts_2: session({ id: 'ts_2', attendance: [{ playerId: 'p9', status: 'present' }] }),
      });

      const changed = await store.removePlayerFromSessions('p1');

      expect(changed.map((s) => s.id)).toEqual(['ts_1']);
      const byId = Object.fromEntries((await store.getTrainingSessions()).map((s) => [s.id, s]));
      expect(byId.ts_1.attendance).toEqual([{ playerId: 'p2', status: 'late' }]);
      const part = byId.ts_1.blocks.find((b) => b.type === 'groups');
      expect(part && part.type === 'groups' ? part.groups.map((g) => g.playerIds) : null).toEqual([['p3'], ['p2'], []]);
      expect(Date.parse(byId.ts_1.updatedAt)).toBeGreaterThan(Date.parse(session().updatedAt));
      // Untouched session keeps its stamp.
      expect(byId.ts_2.updatedAt).toBe(session().updatedAt);
    });

    it('removes a deleted personnel member from session and station coaches', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      await store.saveTrainingSession(session({ coachIds: ['personnel_1', 'personnel_2'] }));

      const changed = await store.removeCoachFromSessions('personnel_1');

      expect(changed).toHaveLength(1);
      const [stored] = await store.getTrainingSessions();
      expect(stored.coachIds).toEqual(['personnel_2']);
      const part = stored.blocks.find((b) => b.type === 'groups');
      expect(part && part.type === 'groups' ? part.drills.map((s) => s.coachIds) : null)
        .toEqual([[], [], []]);
    });

    it('writes nothing when no session mentions the id', async () => {
      const io = memoryIO();
      const store = createLocalTrainingStore(io);
      await store.saveTrainingSession(session());
      (io.setJSON as jest.Mock).mockClear();

      await expect(store.removePlayerFromSessions('nobody')).resolves.toEqual([]);
      await expect(store.removeCoachFromSessions('nobody')).resolves.toEqual([]);
      expect(io.setJSON).not.toHaveBeenCalled();
    });
  });

  /**
   * Release review T4: with raw IO an unchanged collection is not normalised again on
   * every read or save (each attendance tap) - and memory never wins over storage.
   * @critical
   */
  describe('unchanged-collection snapshot (raw IO)', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => session({ id: `ts_${i}`, date: `2026-03-${String((i % 28) + 1).padStart(2, '0')}` }));

    it('a save after a save normalises only the saved session, not the whole collection', async () => {
      const io = rawIO();
      const store = createLocalTrainingStore(io);
      for (const s of many(5)) await store.saveTrainingSession(s);
      normalizeSessionSpy.mockClear();
      await store.saveTrainingSession({ ...session({ id: 'ts_2' }), theme: 'Muutettu' });
      expect(normalizeSessionSpy).toHaveBeenCalledTimes(1);
      const all = await store.getTrainingSessions();
      expect(normalizeSessionSpy).toHaveBeenCalledTimes(1);
      expect(all).toHaveLength(5);
      expect(all.find((x) => x.id === 'ts_2')?.theme).toBe('Muutettu');
      expect(io.setJSON).not.toHaveBeenCalled();
    });

    it('a write by anyone else (another store instance, a restore) is read, never overwritten from memory', async () => {
      const io = rawIO();
      const store = createLocalTrainingStore(io);
      const other = createLocalTrainingStore(io);
      await store.saveTrainingSession(session({ id: 'mine' }));
      await other.saveTrainingSession(session({ id: 'theirs' }));
      await store.saveTrainingSession(session({ id: 'mine2' }));
      expect((await store.getTrainingSessions()).map((x) => x.id).sort()).toEqual(['mine', 'mine2', 'theirs']);
      // The data cleared under it: empty, and a save starts from empty.
      io.data.clear();
      expect(await store.getTrainingSessions()).toEqual([]);
      await store.saveTrainingSession(session({ id: 'after' }));
      expect(Object.keys(JSON.parse(io.data.get(TRAINING_SESSIONS_KEY)!))).toEqual(['after']);
    });

    it('hands out fresh objects: changing a returned session changes nothing stored', async () => {
      const store = createLocalTrainingStore(rawIO());
      const saved = await store.saveTrainingSession(session({ id: 'x', theme: 'Alkuperäinen' }));
      saved.theme = 'Muutettu muistissa';
      const first = (await store.getTrainingSessions())[0];
      first.theme = 'Muutettu taas';
      expect((await store.getTrainingSessions())[0].theme).toBe('Alkuperäinen');
    });

    it('reads a corrupt stored value as empty (logged), like the JSON IO', async () => {
      const io = rawIO();
      io.data.set(TRAINING_SESSIONS_KEY, '{not json');
      const store = createLocalTrainingStore(io);
      expect(await store.getTrainingSessions()).toEqual([]);
    });

    it('a stored legacy session is normalised on read (the snapshot starts from what is stored)', async () => {
      const io = rawIO();
      io.data.set(TRAINING_SESSIONS_KEY, JSON.stringify({ legacy: legacySessionRaw() }));
      const store = createLocalTrainingStore(io);
      const [first] = await store.getTrainingSessions();
      normalizeSessionSpy.mockClear();
      const [again] = await store.getTrainingSessions();
      expect(normalizeSessionSpy).not.toHaveBeenCalled();
      expect(again).toEqual(first);
    });

    it('a cascade write is not trusted as normalised: the next read normalises again', async () => {
      const io = rawIO();
      const store = createLocalTrainingStore(io);
      await store.saveTrainingSession(session({ id: 's1', attendance: [{ playerId: 'p1', status: 'present' }] }));
      await store.removePlayerFromSessions('p1');
      normalizeSessionSpy.mockClear();
      const [s1] = await store.getTrainingSessions();
      expect(normalizeSessionSpy).toHaveBeenCalledTimes(1);
      expect(s1.attendance.some((a) => a.playerId === 'p1')).toBe(false);
    });

    it('a failed write leaves no snapshot behind: the next read goes to storage', async () => {
      const io = rawIO();
      const store = createLocalTrainingStore(io);
      await store.saveTrainingSession(session({ id: 'kept' }));
      (io.setRaw as jest.Mock).mockRejectedValueOnce(new Error('QuotaExceededError'));
      await expect(store.saveTrainingSession(session({ id: 'lost' }))).rejects.toThrow('QuotaExceededError');
      expect((await store.getTrainingSessions()).map((x) => x.id)).toEqual(['kept']);
    });
  });
});
