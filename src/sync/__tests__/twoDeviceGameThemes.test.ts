/**
 * Two devices, one account: Pelikirja match themes across devices (final review D3 + D4).
 *
 * Each device is a real SyncedDataStore (its own IndexedDB and sync queue, fake IndexedDB) with
 * its own SyncEngine running the real sync executor against one shared in-memory cloud. A
 * device's pull of the themes is the hydration step itself (pullGameThemesFromCloud) with that
 * device's real queue read. The clock is moved on between the devices' steps, as on two phones.
 * @integration
 * @critical a theme deleted on one device must not linger on the other; an offline edit is never lost
 */

if (typeof structuredClone === 'undefined') {
  (globalThis as unknown as { structuredClone: (v: unknown) => unknown }).structuredClone =
    (value: unknown) => JSON.parse(JSON.stringify(value));
}

import 'fake-indexeddb/auto';
import { SyncedDataStore } from '@/datastore/SyncedDataStore';
import type { LocalDataStore } from '@/datastore/LocalDataStore';
import { SyncEngine, resetSyncEngine } from '@/sync';
import type { SyncQueue } from '@/sync/SyncQueue';
import { createSyncExecutor } from '@/sync/createSyncExecutor';
import type { DataStore } from '@/interfaces/DataStore';
import { pullGameThemesFromCloud, readQueuedIds } from '@/services/reverseMigrationService';
import { normalizeGameThemes, type GameTheme, type GameThemesCollection } from '@/playbook/gameThemeTypes';
import { copyAsOwnConcept, type OwnConcept } from '@/playbook/ownConcepts';
import { DEMO_CONCEPT } from '@/playbook/__tests__/demoConcept.fixture';
import { TestFixtures } from '../../../tests/fixtures';

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), log: jest.fn() },
  createLogger: jest.fn(() => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() })),
}));

/** One account's cloud: game_themes (066) and own_concepts with deletion records (089 / 059 check). */
class FakeCloud {
  themes: GameThemesCollection = {};
  own = new Map<string, OwnConcept>();
  deleted = new Set<string>();
  gameIds = new Set<string>();

  async getGameThemes(gameId: string) { return [...(this.themes[gameId] ?? [])]; }
  async getAllGameThemes() { return structuredClone(this.themes) as GameThemesCollection; }
  async setGameThemes(gameId: string, list: GameTheme[]) {
    const clean = normalizeGameThemes(list);
    if (clean.length === 0) delete this.themes[gameId];
    else this.themes[gameId] = clean;
    return true;
  }
  async deleteGameThemes(gameId: string) { delete this.themes[gameId]; return true; }
  async getOwnConcepts() { return [...this.own.values()]; }
  async saveOwnConcept(record: OwnConcept) {
    this.own.set(record.id, record);
    this.deleted.delete(record.id);
    return record;
  }
  async deleteOwnConcept(id: string) {
    const had = this.own.delete(id);
    if (had) this.deleted.add(id);
    return had;
  }
  async checkSyncWrite(_table: string, id: string) {
    return { verdict: this.deleted.has(id) ? 'deleted' : 'apply', editedAt: new Date(Date.now()).toISOString() };
  }
}

interface Device {
  store: SyncedDataStore;
  local: LocalDataStore;
  engine: SyncEngine;
  userKey: string;
}

let clock = Date.UTC(2026, 11, 26, 10, 0, 0);
/** Another device's step happens a while later (past the pull's "changed here just now" margin). */
const later = () => {
  clock += 5 * 60_000;
};

const own = (conceptId: string): GameTheme => ({ playbookId: 'own', conceptId });
const club = (conceptId: string): GameTheme => ({ playbookId: 'matchops-8v8', conceptId });
const ownConcept = (id: string, title = 'Oma kolmio'): OwnConcept => {
  const copy = copyAsOwnConcept(DEMO_CONCEPT, { playbookId: 'matchops-8v8' });
  return { ...copy, id, concept: { ...copy.concept, id, title } };
};

describe('Pelikirja match themes on two devices', () => {
  let cloud: FakeCloud;
  let a: Device;
  let b: Device;
  let run = 0;

  const device = async (name: string): Promise<Device> => {
    const userKey = `${name}-${run}`;
    const store = new SyncedDataStore(userKey);
    await store.initialize();
    const internals = store as unknown as { localStore: LocalDataStore; syncQueue: SyncQueue };
    const engine = new SyncEngine(internals.syncQueue);
    engine.setExecutor(createSyncExecutor(cloud as unknown as DataStore, internals.localStore, {
      isOperationSuperseded: async () => false,
    }));
    return { store, local: internals.localStore, engine, userKey };
  };

  /** The device comes online: its queue is sent. */
  const push = async (d: Device) => {
    await d.engine.processQueue();
    const left = await (d.store as unknown as { syncQueue: SyncQueue }).syncQueue.getAllOperations();
    expect(left).toEqual([]);
  };

  /** The pull when the device's sync queue cannot be read. */
  const pull = (d: Device) =>
    pullGameThemesFromCloud(d.local, cloud as never, { queued: null, startedAt: Date.now(), cloudGameIds: cloud.gameIds });
  /** The device's launch/resume pull of the themes (the hydration step), with its real queue read. */
  const pullWithQueue = async (d: Device) => {
    const queued = await readQueuedIds(d.userKey);
    expect(queued).not.toBeNull();
    return pullGameThemesFromCloud(d.local, cloud as never, { queued, startedAt: Date.now(), cloudGameIds: cloud.gameIds });
  };

  /** A match both devices (and the cloud) have. */
  const addGame = async (id: string, gameDate: string, played = false) => {
    const game = played
      ? TestFixtures.games.completed({ gameDate })
      : TestFixtures.games.newGame({ gameDate });
    await a.local.saveGame(id, game);
    await b.local.saveGame(id, game);
    cloud.gameIds.add(id);
  };

  /** The app's delete of an own concept (useOwnConcepts.remove): off the upcoming match, then deleted. */
  const deleteOwnOnA = async (conceptId: string, upcomingGameId: string) => {
    const themes = await a.store.getGameThemes(upcomingGameId);
    await a.store.setGameThemes(upcomingGameId, themes.filter((t) => t.conceptId !== conceptId));
    await a.store.deleteOwnConcept(conceptId);
  };

  beforeEach(async () => {
    run += 1;
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    await resetSyncEngine();
    cloud = new FakeCloud();
    a = await device('device-a');
    b = await device('device-b');
  });

  afterEach(async () => {
    await a.engine.dispose({ skipWait: true });
    await b.engine.dispose({ skipWait: true });
    await a.store.close();
    await b.store.close();
    await resetSyncEngine();
    jest.restoreAllMocks();
  });

  /** D3: a concept deleted on A leaves the upcoming match on B too. @critical */
  it('a theme removed on device A leaves the match on device B at its next pull', async () => {
    await addGame('m1', '2099-03-01');
    await a.store.saveOwnConcept(ownConcept('own_x'));
    await a.store.setGameThemes('m1', [own('own_x'), club('a')]);
    await push(a);
    later();
    await pullWithQueue(b);
    await expect(b.store.getGameThemes('m1')).resolves.toEqual([own('own_x'), club('a')]);

    later();
    await deleteOwnOnA('own_x', 'm1');
    await push(a);
    expect(cloud.themes.m1).toEqual([club('a')]);

    later();
    await expect(pullWithQueue(b)).resolves.toBe(1);
    await expect(b.store.getGameThemes('m1')).resolves.toEqual([club('a')]);

    // The last theme cleared on A: the cloud has no list for the match; B's goes too.
    later();
    await a.store.setGameThemes('m1', []);
    await push(a);
    expect(cloud.themes).not.toHaveProperty('m1');
    later();
    await pullWithQueue(b);
    await expect(b.store.getAllGameThemes()).resolves.not.toHaveProperty('m1');
  });

  /** D3 guard: a cloud that does not list the match is no proof the selection was cleared. @edge-case */
  it('a list for a match the cloud listing lacks is kept', async () => {
    await b.local.setGameThemes('local-only', [club('a')]);
    later();
    await pullWithQueue(b);
    await expect(b.store.getGameThemes('local-only')).resolves.toEqual([club('a')]);
  });

  /** Offline safety: B's newer offline edit is never overwritten by the older cloud list. @critical */
  it('an offline theme edit on B survives the pull and then wins on both devices', async () => {
    await addGame('m1', '2099-03-01');
    await a.store.setGameThemes('m1', [club('a')]);
    await push(a);
    later();
    await pullWithQueue(b);

    later();
    await a.store.setGameThemes('m1', [club('a'), club('b')]); // A, online
    await push(a);
    later();
    await b.store.setGameThemes('m1', [club('c')]); // B, offline: newer, still queued
    later();
    await pullWithQueue(b); // B back online: the pull runs before the queue is sent
    await expect(b.store.getGameThemes('m1')).resolves.toEqual([club('c')]);

    await push(b);
    expect(cloud.themes.m1).toEqual([club('c')]);
    later();
    await pullWithQueue(a);
    await expect(a.store.getGameThemes('m1')).resolves.toEqual([club('c')]);
  });

  /** An unreadable queue: nothing is replaced (only the old fill-in). @edge-case */
  it('without a readable queue the pull only fills in missing matches', async () => {
    await addGame('m1', '2099-03-01');
    await b.local.setGameThemes('m1', [club('old')]);
    cloud.themes = { m1: [club('new')], m2: [club('x')] };
    later();
    await pull(b);
    await expect(b.store.getAllGameThemes()).resolves.toEqual({ m1: [club('old')], m2: [club('x')] });
  });

  /**
   * D4: B edits own concept X offline while A deletes it. B's edit is kept as a new copy X'; the
   * upcoming match's theme moves onto X' on both devices; the played match keeps X (history).
   * @critical
   */
  it('an offline edit kept as a new copy takes over the upcoming match\'s theme; played keeps its history', async () => {
    await addGame('next', '2099-03-01');
    await addGame('past', '2020-03-01', true);
    await a.store.saveOwnConcept(ownConcept('own_x'));
    await a.store.setGameThemes('next', [club('a'), own('own_x')]);
    await a.store.setGameThemes('past', [own('own_x')]);
    await push(a);
    later();
    // B has everything (as after its launch pull).
    await b.local.saveOwnConcept(ownConcept('own_x'));
    await pullWithQueue(b);
    await expect(b.store.getAllGameThemes()).resolves.toEqual({ next: [club('a'), own('own_x')], past: [own('own_x')] });

    // B, offline: edits the concept, and also reorders the next match's themes (queued with X).
    later();
    await b.store.saveOwnConcept(ownConcept('own_x', 'Muokattu kolmio'));
    await b.store.setGameThemes('next', [own('own_x'), club('a')]);
    // A, online: deletes X (off the upcoming match; the played match keeps it).
    later();
    await deleteOwnOnA('own_x', 'next');
    await push(a);
    expect(cloud.themes.next).toEqual([club('a')]);
    expect(cloud.deleted.has('own_x')).toBe(true);

    // B back online: the pull keeps B's list (a queued change), then the queue is sent.
    later();
    await pullWithQueue(b);
    await expect(b.store.getGameThemes('next')).resolves.toEqual([own('own_x'), club('a')]);
    await push(b);

    const keptId = [...cloud.own.keys()].find((id) => id.startsWith('own_x_k'));
    expect(keptId).toBeDefined();
    expect(cloud.own.get(keptId!)?.concept.title).toBe('Muokattu kolmio');
    expect(cloud.own.has('own_x')).toBe(false); // the deletion stays
    // The upcoming match: the new copy in the old one's place, in the cloud and on B.
    expect(cloud.themes.next).toEqual([own(keptId!), club('a')]);
    await expect(b.store.getGameThemes('next')).resolves.toEqual([own(keptId!), club('a')]);
    // The played match keeps its history (shown as "(poistettu)").
    expect(cloud.themes.past).toEqual([own('own_x')]);
    await expect(b.store.getGameThemes('past')).resolves.toEqual([own('own_x')]);
    await expect(b.store.getDeletedOwnConceptTitles()).resolves.toHaveProperty('own_x');

    // A's next pull: the moved theme reaches it too.
    later();
    await pullWithQueue(a);
    await expect(a.store.getGameThemes('next')).resolves.toEqual([own(keptId!), club('a')]);
    await expect(a.store.getGameThemes('past')).resolves.toEqual([own('own_x')]);
  });
});
