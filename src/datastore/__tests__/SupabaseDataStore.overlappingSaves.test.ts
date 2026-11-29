/**
 * Overlapping cloud saves of the SAME game from ONE device (data-loss regression).
 *
 * In production the sync engine's per-operation timeout fired while
 * SupabaseDataStore.saveGame was still retrying on a weak signal, and the same game
 * was sent again with the same expected version. The first save landed, confirming
 * it forgot the second save's write id, the second was refused, and the refusal was
 * handled as another device's save: the cloud copy (the OLDER first save) replaced
 * the newer local edits.
 *
 * Uses the REAL gameBaseVersions module (base versions, write ids) and a fake server
 * implementing save_game_with_relations' version check (migration 061: PT409 on
 * mismatch, records last_write_id). Each RPC is held until the test releases it.
 *
 * @critical
 * @integration
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppState } from '@/types/game';
import type { Database } from '@/types/supabase';
import { SupabaseDataStore, GAME_WRITE_WAIT_CAP_MS } from '../SupabaseDataStore';
import logger from '@/utils/logger';
import { ConflictError, NetworkError } from '@/interfaces/DataStoreErrors';
import { setGameBaseVersion, getGameBaseVersion } from '../gameBaseVersions';
import { withRetry, throwIfTransient } from '@/datastore/supabase/retry';

const mem = new Map<string, string>();
const adapter = {
  getItem: jest.fn(async (k: string) => mem.get(k) ?? null),
  setItem: jest.fn(async (k: string, v: string) => { mem.set(k, v); }),
  removeItem: jest.fn(async (k: string) => { mem.delete(k); }),
  getKeys: jest.fn(async () => [...mem.keys()]),
};
jest.mock('@/utils/storage', () => ({
  setStorageItem: jest.fn(),
  getStorageItem: jest.fn(),
  removeStorageItem: jest.fn(),
  getAllStorageData: jest.fn(async () => ({})),
  getUserStorageAdapter: jest.fn(async () => adapter),
}));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), log: jest.fn() },
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn(), captureMessage: jest.fn() }));
// One attempt per RPC (the retry wrapper's timing is not what is tested here).
jest.mock('@/datastore/supabase/retry', () => {
  const actual = jest.requireActual('@/datastore/supabase/retry');
  return {
    ...actual,
    withRetry: jest.fn(async (fn: () => Promise<unknown>) => fn()),
    throwIfTransient: jest.fn((r: unknown) => r),
  };
});

// ---- fake server ---------------------------------------------------------------
type Row = { version: number; last_write_id: string | null; awayScore: number };
const rows = new Map<string, Row>();
type SaveParams = {
  p_game: { id: string; last_write_id: string; away_score: number };
  p_expected_version: number | null;
};
type Held = { params: SaveParams; release: (outcome?: { error?: { code: string; message: string } }) => void };
const held: Held[] = [];
const user = { id: 'user_1' };

let selectedGameId = '';
let lastTable = '';
const deletes: Array<{ table: string; id: string }> = [];
const qb: Record<string, jest.Mock> = {};
// from(table).delete().eq(..).eq(..) - awaited directly.
qb.delete = jest.fn(() => {
  const table = lastTable;
  const filters: Record<string, string> = {};
  type DeleteBuilder = {
    eq: (col: string, val: string) => DeleteBuilder;
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise<unknown>;
  };
  const builder: DeleteBuilder = {
    eq: (col: string, val: string): DeleteBuilder => { filters[col] = val; return builder; },
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      const id = filters.id ?? filters.game_id;
      deletes.push({ table, id });
      const existed = table === 'games' && rows.delete(id);
      return Promise.resolve({ error: null, count: existed ? 1 : 0 }).then(resolve, reject);
    },
  };
  return builder;
});
qb.select = jest.fn(() => qb);
qb.eq = jest.fn((col: string, val: string) => { if (col === 'id') selectedGameId = val; return qb; });
qb.maybeSingle = jest.fn(async () => {
  const row = rows.get(selectedGameId);
  return { data: row ? { version: row.version, last_write_id: row.last_write_id } : null, error: null };
});

const client = {
  from: jest.fn((table: string) => { lastTable = table; return qb; }),
  rpc: jest.fn((fn: string, params: SaveParams) => new Promise((resolve) => {
    if (fn === 'clear_all_user_data') {
      rows.clear();
      resolve({ data: null, error: null });
      return;
    }
    held.push({
      params,
      release: (outcome) => {
        if (outcome?.error) {
          resolve({ data: null, error: outcome.error });
          return;
        }
        const row = rows.get(params.p_game.id);
        if (row && params.p_expected_version !== null && params.p_expected_version !== row.version) {
          resolve({ data: null, error: { code: 'PT409', message: `Conflict: expected ${params.p_expected_version}, found ${row.version}` } });
          return;
        }
        const next: Row = {
          version: (row?.version ?? 0) + 1,
          last_write_id: params.p_game.last_write_id,
          awayScore: params.p_game.away_score,
        };
        rows.set(params.p_game.id, next);
        resolve({ data: next.version, error: null });
      },
    });
  })),
  auth: {
    getUser: jest.fn(async () => ({ data: { user }, error: null })),
    getSession: jest.fn(async () => ({ data: { session: { user } }, error: null })),
  },
} as unknown as SupabaseClient<Database>;
jest.mock('@/datastore/supabase', () => ({ getSupabaseClient: () => client }));

const game = (away: number) => ({
  teamName: 'Us', opponentName: 'Them', gameDate: '2026-11-29', homeOrAway: 'home',
  numberOfPeriods: 2, periodDurationMinutes: 25, currentPeriod: 1, gameStatus: 'inProgress',
  homeScore: 0, awayScore: away, gameNotes: '', showPlayerNames: true,
  playersOnField: [], availablePlayers: [], selectedPlayerIds: [], playerAssessments: [],
  gameEvents: Array.from({ length: away }, (_, i) => ({
    id: `oppGoal-${i}`, type: 'opponentGoal', time: 60 * (i + 1), scorerId: 'opponent',
  })),
}) as unknown as AppState;

/** Let pending promise chains run (no timers involved). */
const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); };
const waitHeld = async (n: number) => {
  for (let i = 0; i < 200 && held.length < n; i++) await flush();
  expect(held.length).toBeGreaterThanOrEqual(n);
};

describe('SupabaseDataStore: overlapping saves of the same game (one device)', () => {
  let store: SupabaseDataStore;
  let n = 0;
  let gameId = '';

  beforeAll(() => {
    Object.defineProperty(global, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
  });

  beforeEach(async () => {
    held.length = 0;
    deletes.length = 0;
    (client.rpc as jest.Mock).mockClear();
    // Module state (base versions, write ids, save lock) is keyed by game: a fresh game per test.
    gameId = `g${++n}`;
    rows.set(gameId, { version: 5, last_write_id: 'earlier-save', awayScore: 0 });
    store = new SupabaseDataStore();
    await store.initialize();
    await setGameBaseVersion('user_1', gameId, 5, { exact: true }); // this device is at v5
  });

  afterEach(async () => {
    await store.close();
  });

  it('a second save waits for the first, then is based on the version the first wrote - no conflict, latest edits win', async () => {
    const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
    const b = store.saveGame(gameId, game(2), { useRecordedBase: true });
    await waitHeld(1);
    await flush();
    expect(held).toHaveLength(1); // B is NOT sent while A is in flight

    held[0].release(); // A commits: v6
    await expect(a).resolves.toBeDefined();
    await waitHeld(2);
    expect(held[1].params.p_expected_version).toBe(6); // B is based on A's version
    held[1].release();

    await expect(b).resolves.toBeDefined(); // no ConflictError
    expect(rows.get(gameId)).toMatchObject({ version: 7, awayScore: 2, last_write_id: held[1].params.p_game.last_write_id });
    expect(await getGameBaseVersion('user_1', gameId)).toBe(7);
  });

  it('a refusal over this device\'s own CONFIRMED save is not a conflict: rebased and sent again', async () => {
    // A lands and is confirmed.
    const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
    await waitHeld(1);
    held[0].release();
    await a;
    const writeIdA = held[0].params.p_game.last_write_id;
    // B was prepared on the old base (as when two saves overlapped before this fix,
    // or another tab of this device): it is refused over A.
    await setGameBaseVersion('user_1', gameId, 5, { exact: true });

    const b = store.saveGame(gameId, game(2), { useRecordedBase: true });
    await waitHeld(2);
    expect(held[1].params.p_expected_version).toBe(5);
    held[1].release(); // PT409: expected 5, found 6 (last_write_id = A, ours)
    await waitHeld(3);
    expect(rows.get(gameId)?.last_write_id).toBe(writeIdA);
    expect(held[2].params.p_expected_version).toBe(6); // rebased on our own save
    held[2].release();

    await expect(b).resolves.toBeDefined();
    expect(rows.get(gameId)).toMatchObject({ version: 7, awayScore: 2 });
    expect(mem.has(`conflict_backup_${gameId}`)).toBe(false);
  });

  it('another device\'s save is still a conflict (with the recovery backup)', async () => {
    rows.set(gameId, { version: 6, last_write_id: 'other-device-save', awayScore: 3 });

    const b = store.saveGame(gameId, game(2), { useRecordedBase: true }).catch((e) => e);
    await waitHeld(1);
    held[0].release(); // PT409: expected 5, found 6 (another device)
    const outcome = await b;

    expect(outcome).toBeInstanceOf(ConflictError);
    expect(held).toHaveLength(1); // not retried
    expect(rows.get(gameId)).toMatchObject({ version: 6, awayScore: 3 });
    expect(JSON.parse(mem.get(`conflict_backup_${gameId}`) ?? '{}').gameData.awayScore).toBe(2);
  });

  it('a failed save releases the game: the next save runs', async () => {
    const a = store.saveGame(gameId, game(1), { useRecordedBase: true }).catch((e) => e);
    const b = store.saveGame(gameId, game(2), { useRecordedBase: true });
    await waitHeld(1);
    held[0].release({ error: { code: '08006', message: 'connection failure' } });
    expect(await a).toBeInstanceOf(Error);

    await waitHeld(2);
    expect(held[1].params.p_expected_version).toBe(5);
    held[1].release();
    await expect(b).resolves.toBeDefined();
    expect(rows.get(gameId)).toMatchObject({ version: 6, awayScore: 2 });
  });

  it('a save that throws before sending (invalid game, offline) releases the game too', async () => {
    const invalid = { ...game(1), teamName: '' } as AppState;
    const a = store.saveGame(gameId, invalid, { useRecordedBase: true }).catch((e) => e);
    expect(await a).toBeInstanceOf(Error);

    Object.defineProperty(global, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
    const offline = await store.saveGame(gameId, game(1), { useRecordedBase: true }).catch((e) => e);
    Object.defineProperty(global, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
    expect(offline).toBeInstanceOf(NetworkError);

    const c = store.saveGame(gameId, game(2), { useRecordedBase: true });
    await waitHeld(1);
    held[0].release();
    await expect(c).resolves.toBeDefined();
  });

  it('several queued saves of one game run in call order; the cloud ends with the latest', async () => {
    const saves = [1, 2, 3].map((away) => store.saveGame(gameId, game(away), { useRecordedBase: true }));
    for (let i = 0; i < 3; i++) {
      await waitHeld(i + 1);
      await flush();
      expect(held).toHaveLength(i + 1); // one at a time
      expect(held[i].params.p_game.away_score).toBe(i + 1);
      expect(held[i].params.p_expected_version).toBe(5 + i);
      held[i].release();
    }
    await Promise.all(saves);
    expect(rows.get(gameId)).toMatchObject({ version: 8, awayScore: 3 });
  });

  /** Makes the next save on a NEW store hang before it sends anything (auth client stuck). */
  async function storeStuckBeforeSending() {
    const stuck = new SupabaseDataStore();
    await stuck.initialize();
    (stuck as unknown as { cachedUserId: string | null }).cachedUserId = null;
    let unblock!: () => void;
    (client.auth.getSession as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => {
      unblock = () => resolve({ data: { session: { user } }, error: null });
    }));
    return { stuck, unblock: () => unblock() };
  }

  /**
   * A write that never settles must not block the game's later saves forever, and
   * once abandoned it must never write its older copy (it would read the newer base
   * version, so the server's version check could not stop it).
   * @edge-case
   */
  it('a save stuck before sending is abandoned after the wait cap: the next save goes ahead, the stuck one never writes', async () => {
    jest.useFakeTimers();
    const { stuck, unblock } = await storeStuckBeforeSending();
    try {
      const a = stuck.saveGame(gameId, game(1), { useRecordedBase: true }).catch((e) => e);
      const b = store.saveGame(gameId, game(2), { useRecordedBase: true });
      await flush();
      await jest.advanceTimersByTimeAsync(GAME_WRITE_WAIT_CAP_MS - 1000);
      expect(held).toHaveLength(0); // still waiting for A

      await jest.advanceTimersByTimeAsync(1000);
      await waitHeld(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('has not finished'), expect.objectContaining({ gameId }));
      expect(held[0].params.p_game.away_score).toBe(2);
      held[0].release();
      await expect(b).resolves.toBeDefined();

      unblock(); // A wakes up after B landed
      expect(await a).toBeInstanceOf(NetworkError);
      await flush();
      expect(held).toHaveLength(1); // A never sent
      expect(rows.get(gameId)).toMatchObject({ version: 6, awayScore: 2 });
    } finally {
      await stuck.close();
      jest.useRealTimers();
    }
  });

  it('a delete waits for the save in flight, then deletes', async () => {
    const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
    await waitHeld(1);
    const d = store.deleteGame(gameId);
    await flush();
    expect(deletes.filter((x) => x.table === 'games')).toHaveLength(0); // waits

    held[0].release();
    await a;
    await expect(d).resolves.toBe(true);
    expect(rows.has(gameId)).toBe(false);
  });

  /** Games have no server tombstone (migration 059 is non-game only) and the save RPC re-creates a missing game. */
  it('a save stuck before sending cannot re-create the game deleted after the wait cap', async () => {
    jest.useFakeTimers();
    const { stuck, unblock } = await storeStuckBeforeSending();
    try {
      const a = stuck.saveGame(gameId, game(1), { useRecordedBase: true }).catch((e) => e);
      const d = store.deleteGame(gameId);
      await flush();
      await jest.advanceTimersByTimeAsync(GAME_WRITE_WAIT_CAP_MS);
      await expect(d).resolves.toBe(true);
      expect(rows.has(gameId)).toBe(false);

      unblock();
      expect(await a).toBeInstanceOf(NetworkError);
      await flush();
      expect(held).toHaveLength(0);
      expect(rows.has(gameId)).toBe(false); // stays deleted
    } finally {
      await stuck.close();
      jest.useRealTimers();
    }
  });

  it('a save made after the delete (a new edit) is sent normally', async () => {
    await store.deleteGame(gameId);
    const c = store.saveGame(gameId, game(3), { useRecordedBase: true });
    await waitHeld(1);
    held[0].release();
    await expect(c).resolves.toBeDefined();
    expect(rows.get(gameId)).toMatchObject({ version: 1, awayScore: 3 });
  });

  /** A delete stalled past the wait cap is abandoned like a save: it must not remove the newer game. */
  it('a delete stuck before sending, abandoned after the wait cap, never deletes the newer game', async () => {
    jest.useFakeTimers();
    const { stuck, unblock } = await storeStuckBeforeSending();
    try {
      const d = stuck.deleteGame(gameId).catch((e) => e);
      const b = store.saveGame(gameId, game(2), { useRecordedBase: true });
      await flush();
      await jest.advanceTimersByTimeAsync(GAME_WRITE_WAIT_CAP_MS);
      await waitHeld(1);
      held[0].release();
      await expect(b).resolves.toBeDefined();

      unblock(); // the delete wakes up after the newer save landed
      expect(await d).toBeInstanceOf(NetworkError);
      await flush();
      expect(deletes.filter((x) => x.table === 'games')).toHaveLength(0);
      expect(rows.get(gameId)).toMatchObject({ version: 6, awayScore: 2 });
    } finally {
      await stuck.close();
      jest.useRealTimers();
    }
  });

  /**
   * Clear-all: a save already running (stuck before sending) and one waiting for its
   * turn must not re-create the game after the clear. No wait cap involved.
   * @critical
   */
  it('clearing all data ends running and waiting game saves: nothing is re-created', async () => {
    const { stuck, unblock } = await storeStuckBeforeSending();
    try {
      const a = stuck.saveGame(gameId, game(1), { useRecordedBase: true }).catch((e) => e);
      const b = store.saveGame(gameId, game(2), { useRecordedBase: true }).catch((e) => e);
      await flush();
      await store.clearAllUserData();
      expect(rows.has(gameId)).toBe(false);

      unblock();
      expect(await a).toBeInstanceOf(NetworkError);
      expect(await b).toBeInstanceOf(NetworkError); // was waiting behind A
      await flush();
      expect(held).toHaveLength(0);
      expect(rows.has(gameId)).toBe(false);

      // A save made after the clear is sent normally.
      const c = store.saveGame(gameId, game(3), { useRecordedBase: true });
      await waitHeld(1);
      held[0].release();
      await expect(c).resolves.toBeDefined();
      expect(rows.get(gameId)).toMatchObject({ awayScore: 3 });
    } finally {
      await stuck.close();
    }
  });

  it('closing the store (sign-out) ends a game save still running: it never sends', async () => {
    const { stuck, unblock } = await storeStuckBeforeSending();
    const a = stuck.saveGame(gameId, game(1), { useRecordedBase: true }).catch((e) => e);
    await flush();
    await stuck.close();
    unblock();
    expect(await a).toBeInstanceOf(Error); // closed store / turn ended - either way not sent
    await flush();
    expect(held).toHaveLength(0);
    expect(rows.get(gameId)).toMatchObject({ version: 5, awayScore: 0 });
  });

  /** The turn is checked before EVERY attempt of the real retry wrapper, not just the first. */
  it('with real retries: a save in backoff after a transient failure does not send again once its turn ended', async () => {
    const actual = jest.requireActual('@/datastore/supabase/retry');
    (withRetry as jest.Mock).mockImplementation(actual.withRetry);
    (throwIfTransient as jest.Mock).mockImplementation(actual.throwIfTransient);
    jest.useFakeTimers();
    try {
      const a = store.saveGame(gameId, game(1), { useRecordedBase: true }).catch((e) => e);
      await waitHeld(1);
      held[0].release({ error: { code: 'PGRST000', message: 'fetch failed' } }); // transient: backoff
      await flush();
      const clear = store.clearAllUserData(); // ends the turn during the backoff
      await jest.advanceTimersByTimeAsync(60_000);
      await clear;

      const outcome = await a;
      expect(outcome).toBeInstanceOf(NetworkError);
      expect(String(outcome)).toContain('superseded'); // stopped by the turn check, not by running out of retries
      const saveCalls = (client.rpc as jest.Mock).mock.calls.filter(([fn]) => fn === 'save_game_with_relations');
      expect(saveCalls).toHaveLength(1); // the retry never went out
      expect(rows.has(gameId)).toBe(false);
    } finally {
      jest.useRealTimers();
      (withRetry as jest.Mock).mockImplementation(async (fn: () => Promise<unknown>) => fn());
      (throwIfTransient as jest.Mock).mockImplementation((r: unknown) => r);
    }
  });

  /** Runs `body` with the REAL retry wrapper (backoff on transient failures) and fake timers. */
  async function withRealRetries(body: () => Promise<void>) {
    const actual = jest.requireActual('@/datastore/supabase/retry');
    (withRetry as jest.Mock).mockImplementation(actual.withRetry);
    (throwIfTransient as jest.Mock).mockImplementation(actual.throwIfTransient);
    jest.useFakeTimers();
    try {
      await body();
    } finally {
      jest.useRealTimers();
      (withRetry as jest.Mock).mockImplementation(async (fn: () => Promise<unknown>) => fn());
      (throwIfTransient as jest.Mock).mockImplementation((r: unknown) => r);
    }
  }
  const saveRpcCalls = () => (client.rpc as jest.Mock).mock.calls.filter(([fn]) => fn === 'save_game_with_relations');

  /**
   * Pins close() ending the store's game writes: the retry attempt itself does not
   * re-check that the store is open, so only the ended turn stops it.
   * @critical
   */
  it('closing the store (sign-out) ends a game save in retry backoff: the retry never goes out', async () => {
    await withRealRetries(async () => {
      const a = store.saveGame(gameId, game(1), { useRecordedBase: true }).catch((e) => e);
      await waitHeld(1);
      held[0].release({ error: { code: 'PGRST000', message: 'fetch failed' } }); // transient: backoff
      await flush();
      await store.close(); // during the backoff
      await jest.advanceTimersByTimeAsync(60_000);

      const outcome = await a;
      expect(outcome).toBeInstanceOf(NetworkError);
      expect(String(outcome)).toContain('superseded');
      expect(saveRpcCalls()).toHaveLength(1);
      expect(rows.get(gameId)).toMatchObject({ version: 5, awayScore: 0 });
    });
  });

  /** Sign-out then sign-in on the same store: a save waiting from before must not send into the new session. */
  it('closing the store ends a game save still waiting for its turn, even once the store is opened again', async () => {
    const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
    const b = store.saveGame(gameId, game(2), { useRecordedBase: true }).catch((e) => e);
    await waitHeld(1);
    await store.close(); // B is waiting behind A
    await store.initialize(); // next session
    held[0].release(); // A was already on the wire: lands
    await a;
    expect(await b).toBeInstanceOf(NetworkError);
    await flush();
    expect(held).toHaveLength(1); // B never sent
    expect(rows.get(gameId)).toMatchObject({ version: 6, awayScore: 1 });
  });

  /**
   * Closing a throwaway store (cloud export, orphaned setup store, migration) must not
   * end the live store's saves: a migration upload would report the game as failed.
   * @critical
   */
  it('closing ANOTHER store instance does not end this store\'s save in retry backoff', async () => {
    await withRealRetries(async () => {
      const throwaway = new SupabaseDataStore();
      await throwaway.initialize();
      const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
      await waitHeld(1);
      held[0].release({ error: { code: 'PGRST000', message: 'fetch failed' } }); // transient: backoff
      await flush();
      await throwaway.close();
      for (let i = 0; i < 60 && held.length < 2; i++) await jest.advanceTimersByTimeAsync(1_000);
      expect(held).toHaveLength(2); // the retry went out
      held[1].release();

      await expect(a).resolves.toBeDefined();
      expect(rows.get(gameId)).toMatchObject({ version: 6, awayScore: 1 });
    });
  });

  it('closing ANOTHER store instance does not end this store\'s save waiting for its turn', async () => {
    const throwaway = new SupabaseDataStore();
    await throwaway.initialize();
    const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
    const b = store.saveGame(gameId, game(2), { useRecordedBase: true });
    await waitHeld(1);
    await throwaway.close();
    held[0].release();
    await a;
    await waitHeld(2);
    held[1].release();
    await expect(b).resolves.toBeDefined();
    expect(rows.get(gameId)).toMatchObject({ version: 7, awayScore: 2 });
  });

  /** A clear ends the writes of the account it cleared only. */
  it('clearing ANOTHER account\'s data (another store) does not end this account\'s save', async () => {
    const otherAccount = new SupabaseDataStore();
    await otherAccount.initialize();
    (otherAccount as unknown as { cachedUserId: string | null }).cachedUserId = null;
    (client.auth.getSession as jest.Mock).mockImplementationOnce(async () => ({
      data: { session: { user: { id: 'user_2' } } }, error: null,
    }));
    try {
      const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
      const b = store.saveGame(gameId, game(2), { useRecordedBase: true });
      await waitHeld(1);
      // (The fake server clears every row; only the turn of user_1's waiting save matters here.)
      await otherAccount.clearAllUserData();
      held[0].release();
      await a;
      await waitHeld(2); // B was not ended
      held[1].release();
      await expect(b).resolves.toBeDefined();
    } finally {
      await otherAccount.close();
    }
  });

  /** A new store that has not read its account yet (cloud auth modal, migration). */
  async function uncachedStore() {
    const other = new SupabaseDataStore();
    await other.initialize();
    (other as unknown as { cachedUserId: string | null }).cachedUserId = null;
    return other;
  }

  /**
   * A clear on a store that must first read its account ends earlier writes AT THE
   * CALL: a save waiting before the clear cannot be sent while the account is read.
   * @critical
   */
  it('a save waiting before a clear is never sent while the clearing store is still reading its account', async () => {
    const clearing = await uncachedStore();
    try {
      const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
      const b = store.saveGame(gameId, game(2), { useRecordedBase: true }).catch((e) => e);
      await waitHeld(1);
      let resolveSession!: () => void;
      (client.auth.getSession as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => {
        resolveSession = () => resolve({ data: { session: { user } }, error: null });
      }));
      const clear = clearing.clearAllUserData();
      await flush();
      held[0].release(); // A was on the wire before the clear: lands
      await a;
      expect(await b).toBeInstanceOf(NetworkError); // ended while the account is still unknown
      await flush();
      expect(held).toHaveLength(1);

      resolveSession();
      await clear;
      expect(rows.has(gameId)).toBe(false);
    } finally {
      await clearing.close();
    }
  });

  /** Whose data was cleared is unknown (account read failed): every account's earlier writes end. */
  it('a clear that cannot read its account ends every account\'s earlier saves', async () => {
    const clearing = await uncachedStore();
    try {
      const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
      const b = store.saveGame(gameId, game(2), { useRecordedBase: true }).catch((e) => e);
      await waitHeld(1);
      (client.auth.getSession as jest.Mock).mockImplementationOnce(async () => ({ data: { session: null }, error: null }));
      await clearing.clearAllUserData(); // account unknown, resolved before B's turn
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('user unknown'), expect.anything());
      held[0].release();
      await a;
      expect(await b).toBeInstanceOf(NetworkError);
      await flush();
      expect(held).toHaveLength(1); // B never sent
    } finally {
      await clearing.close();
    }
  });

  it('saves of different games are not held up by each other', async () => {
    const other = `${gameId}-other`;
    rows.set(other, { version: 1, last_write_id: null, awayScore: 0 });
    await setGameBaseVersion('user_1', other, 1, { exact: true });

    const a = store.saveGame(gameId, game(1), { useRecordedBase: true });
    const b = store.saveGame(other, game(4), { useRecordedBase: true });
    await waitHeld(2); // both in flight at once
    held.forEach((h) => h.release());
    await Promise.all([a, b]);
    expect(rows.get(other)).toMatchObject({ version: 2, awayScore: 4 });
  });
});
