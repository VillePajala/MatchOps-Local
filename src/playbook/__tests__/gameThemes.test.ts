/**
 * Playbook game themes: the clean-up rules and the local (IndexedDB) store.
 * @critical a coach's picked themes must round-trip and a storage failure must never wipe them
 */

import { normalizeGameThemes, MAX_GAME_THEMES, type GameTheme } from '../gameThemeTypes';
import { createLocalGameThemeStore, type GameThemeStoreIO } from '../localGameThemeStore';
import { GAME_THEMES_KEY } from '@/config/storageKeys';

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), log: jest.fn() },
}));

const theme = (conceptId: string, playbookId = 'pepo'): GameTheme => ({ playbookId, conceptId });

function memoryIO(initial: Record<string, unknown> = {}) {
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(initial)) data[k] = JSON.stringify(v);
  const io: GameThemeStoreIO & { failReads: boolean } = {
    failReads: false,
    getJSON: async <T,>(key: string, defaultValue: T): Promise<T> => {
      if (io.failReads) throw new Error('IndexedDB read failed');
      return key in data ? (JSON.parse(data[key]) as T) : defaultValue;
    },
    setJSON: async (key: string, value: unknown) => {
      data[key] = JSON.stringify(value);
    },
  };
  return { io, raw: () => (data[GAME_THEMES_KEY] ? JSON.parse(data[GAME_THEMES_KEY]) : undefined) };
}

describe('normalizeGameThemes', () => {
  it('keeps valid themes in order, each concept once, extra fields dropped', () => {
    expect(
      normalizeGameThemes([
        theme('laita'),
        { playbookId: 'pepo', conceptId: 'avaus', note: 'x' },
        theme('laita'),
        theme('laita', 'other-club'),
      ]),
    ).toEqual([theme('laita'), theme('avaus'), theme('laita', 'other-club')]);
  });

  /** @edge-case */
  it('drops malformed entries', () => {
    expect(
      normalizeGameThemes([null, 'x', { playbookId: 'pepo' }, { playbookId: '', conceptId: 'a' }, { playbookId: 'p', conceptId: 'x'.repeat(129) }, theme('ok')]),
    ).toEqual([theme('ok')]);
  });

  /** @edge-case */
  it('caps the list at MAX_GAME_THEMES', () => {
    const many = Array.from({ length: MAX_GAME_THEMES + 5 }, (_, i) => theme(`c${i}`));
    expect(normalizeGameThemes(many)).toHaveLength(MAX_GAME_THEMES);
  });
});

describe('local game theme store', () => {
  it('saves, reads and replaces a game\'s themes', async () => {
    const { io } = memoryIO();
    const store = createLocalGameThemeStore(io);
    await expect(store.getGameThemes('g1')).resolves.toEqual([]);
    await expect(store.setGameThemes('g1', [theme('laita'), theme('avaus')])).resolves.toBe(true);
    await expect(store.getGameThemes('g1')).resolves.toEqual([theme('laita'), theme('avaus')]);
    await store.setGameThemes('g1', [theme('avaus')]);
    await expect(store.getGameThemes('g1')).resolves.toEqual([theme('avaus')]);
  });

  it('keeps games apart and lists them all', async () => {
    const { io } = memoryIO();
    const store = createLocalGameThemeStore(io);
    await store.setGameThemes('g1', [theme('laita')]);
    await store.setGameThemes('g2', [theme('avaus')]);
    await expect(store.getAllGameThemes()).resolves.toEqual({ g1: [theme('laita')], g2: [theme('avaus')] });
  });

  it('an empty list removes the entry instead of storing []', async () => {
    const { io, raw } = memoryIO();
    const store = createLocalGameThemeStore(io);
    await store.setGameThemes('g1', [theme('laita')]);
    await store.setGameThemes('g1', []);
    expect(raw()).toEqual({});
  });

  it('deleteGameThemes removes one game only (game deletion)', async () => {
    const { io } = memoryIO();
    const store = createLocalGameThemeStore(io);
    await store.setGameThemes('g1', [theme('laita')]);
    await store.setGameThemes('g2', [theme('avaus')]);
    await expect(store.deleteGameThemes('g1')).resolves.toBe(true);
    await expect(store.getAllGameThemes()).resolves.toEqual({ g2: [theme('avaus')] });
    // Deleting a game with no themes is a successful no-op.
    await expect(store.deleteGameThemes('nope')).resolves.toBe(true);
  });

  /** @edge-case */
  it('drops a corrupt entry on read without losing the others', async () => {
    const { io } = memoryIO({ [GAME_THEMES_KEY]: { g1: 'garbage', g2: [theme('avaus'), { bad: true }] } });
    const store = createLocalGameThemeStore(io);
    await expect(store.getAllGameThemes()).resolves.toEqual({ g2: [theme('avaus')] });
  });

  /** @critical */
  it('a failed read aborts a write instead of writing back an empty map', async () => {
    const { io, raw } = memoryIO();
    const store = createLocalGameThemeStore(io);
    await store.setGameThemes('g1', [theme('laita')]);
    io.failReads = true;
    await expect(store.setGameThemes('g2', [theme('avaus')])).resolves.toBe(false);
    await expect(store.deleteGameThemes('g1')).resolves.toBe(false);
    io.failReads = false;
    expect(raw()).toEqual({ g1: [theme('laita')] });
  });

  it('restore (cloud hydration) fills in missing games and never overwrites a local selection', async () => {
    const { io } = memoryIO();
    const store = createLocalGameThemeStore(io);
    await store.setGameThemes('g1', [theme('local')]);
    const written = await store.restoreGameThemes({
      g1: [theme('cloud')],
      g2: [theme('avaus'), theme('avaus')],
      g3: [],
    });
    expect(written).toBe(1);
    await expect(store.getAllGameThemes()).resolves.toEqual({ g1: [theme('local')], g2: [theme('avaus')] });
  });

  /**
   * Final review D3: the cloud's list is the newer one for a game this device has no change for
   * (another device removed a deleted concept from it, or cleared it).
   * @critical
   */
  describe('takeCloudGameThemes (cloud hydration, the cloud list wins)', () => {
    const takeAll = { keep: () => false, canRemove: () => true };

    it('replaces a different local list, adds a game only the cloud has, and skips an equal one', async () => {
      const { io } = memoryIO({ [GAME_THEMES_KEY]: { g1: [theme('x'), theme('y')], g2: [theme('same')] } });
      const store = createLocalGameThemeStore(io);
      const written = await store.takeCloudGameThemes(
        { g1: [theme('y')], g2: [theme('same')], g3: [theme('new')] },
        { since: Date.now() + 60_000, ...takeAll },
      );
      expect(written).toBe(2);
      await expect(store.getAllGameThemes()).resolves.toEqual({ g1: [theme('y')], g2: [theme('same')], g3: [theme('new')] });
    });

    it('removes a local list the cloud no longer has, only where the caller allows it', async () => {
      const { io } = memoryIO({ [GAME_THEMES_KEY]: { cleared: [theme('x')], unknown: [theme('z')] } });
      const store = createLocalGameThemeStore(io);
      const written = await store.takeCloudGameThemes({}, {
        since: Date.now() + 60_000,
        keep: () => false,
        canRemove: (gameId) => gameId === 'cleared',
      });
      expect(written).toBe(1);
      await expect(store.getAllGameThemes()).resolves.toEqual({ unknown: [theme('z')] });
    });

    /** @critical an offline change (still queued) is never overwritten by the older cloud list */
    it('keeps every game the caller marks (a queued change), both for a replace and a removal', async () => {
      const { io } = memoryIO({ [GAME_THEMES_KEY]: { g1: [theme('mine')], g2: [theme('mine2')] } });
      const store = createLocalGameThemeStore(io);
      const keep = jest.fn((gameId: string) => gameId === 'g1' || gameId === 'g2');
      const written = await store.takeCloudGameThemes({ g1: [theme('cloud')] }, { since: Date.now() + 60_000, keep, canRemove: () => true });
      expect(written).toBe(0);
      expect(keep).toHaveBeenCalledWith('g1', [theme('mine')]);
      expect(keep).toHaveBeenCalledWith('g2', [theme('mine2')]);
      await expect(store.getAllGameThemes()).resolves.toEqual({ g1: [theme('mine')], g2: [theme('mine2')] });
    });

    /** @edge-case a change made while the pull ran (not in the queue the pull read yet) stays */
    it('keeps a game changed on this device at or after `since`', async () => {
      const { io } = memoryIO();
      const store = createLocalGameThemeStore(io);
      const before = Date.now();
      await store.setGameThemes('g1', [theme('fresh')]);
      await store.setGameThemes('g2', [theme('fresh2')]);
      await store.deleteGameThemes('g2');
      const written = await store.takeCloudGameThemes({ g1: [theme('old')], g2: [theme('old2')] }, { since: before, ...takeAll });
      expect(written).toBe(0);
      await expect(store.getAllGameThemes()).resolves.toEqual({ g1: [theme('fresh')] });
      // An older change is not protected.
      await expect(store.takeCloudGameThemes({ g1: [theme('old')] }, { since: Date.now() + 60_000, ...takeAll })).resolves.toBe(1);
    });

    /** @critical a failed read never writes a partial map */
    it('a failed read writes nothing and reports 0', async () => {
      const { io, raw } = memoryIO({ [GAME_THEMES_KEY]: { g1: [theme('x')] } });
      const store = createLocalGameThemeStore(io);
      io.failReads = true;
      await expect(store.takeCloudGameThemes({ g1: [theme('y')] }, { since: Date.now() + 60_000, ...takeAll })).resolves.toBe(0);
      io.failReads = false;
      expect(raw()).toEqual({ g1: [theme('x')] });
    });
  });
});
