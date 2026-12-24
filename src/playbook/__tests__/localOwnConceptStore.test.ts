/**
 * Pelikirja own concepts - the local (IndexedDB) backend over an in-memory JSON IO.
 */
import { OWN_CONCEPTS_DELETED_KEY, OWN_CONCEPTS_KEY } from '@/config/storageKeys';
import { ValidationError } from '@/interfaces/DataStoreErrors';
import logger from '@/utils/logger';
import { createLocalOwnConceptStore, type OwnConceptStoreIO } from '../localOwnConceptStore';
import { copyAsOwnConcept, type OwnConcept } from '../ownConcepts';
import { DEMO_CONCEPT } from './demoConcept.fixture';

jest.mock('@/utils/logger', () => {
  const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), log: jest.fn() };
  return { __esModule: true, default: mockLogger, createLogger: () => mockLogger };
});

const memoryIO = () => {
  const data = new Map<string, unknown>();
  const io: OwnConceptStoreIO & { data: Map<string, unknown> } = {
    data,
    getJSON: jest.fn(async <T,>(key: string, defaultValue: T): Promise<T> =>
      (data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : defaultValue) as T),
    setJSON: jest.fn(async (key: string, value: unknown) => {
      data.set(key, JSON.parse(JSON.stringify(value)));
    }),
  };
  return io;
};

/** A deterministic own concept: id and title given, fixed times. */
const own = (id: string, title = `Konsepti ${id}`, updatedAt = '2026-12-01T10:00:00.000Z'): OwnConcept => {
  const copy = copyAsOwnConcept(DEMO_CONCEPT, { playbookId: 'matchops-8v8' });
  return { ...copy, id, concept: { ...copy.concept, id, title }, createdAt: '2026-12-01T10:00:00.000Z', updatedAt };
};

const T0 = new Date('2026-12-24T08:00:00.000Z').getTime();

describe('createLocalOwnConceptStore', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Only Date is faked (the save stamps updatedAt); promises and the key lock run as usual.
    jest.useFakeTimers({ now: T0, doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  /** @critical */
  it('saves (stamped) and reads newest edit first', async () => {
    const store = createLocalOwnConceptStore(memoryIO());
    const first = await store.saveOwnConcept(own('a'));
    jest.setSystemTime(T0 + 60_000);
    await store.saveOwnConcept(own('b'));

    expect(first.updatedAt).toBe(new Date(T0).toISOString());
    expect(first.createdAt).toBe('2026-12-01T10:00:00.000Z');
    expect((await store.getOwnConcepts()).map((r) => r.id)).toEqual(['b', 'a']);

    // Editing 'a' later moves it first; its creation time stays.
    jest.setSystemTime(T0 + 120_000);
    const edited = await store.saveOwnConcept({ ...own('a', 'Uusi nimi'), createdAt: '2027-01-01T00:00:00.000Z' });
    expect(edited.createdAt).toBe('2026-12-01T10:00:00.000Z');
    const list = await store.getOwnConcepts();
    expect(list.map((r) => r.id)).toEqual(['a', 'b']);
    expect(list[0].concept.title).toBe('Uusi nimi');
  });

  it('equal edit times sort by title', async () => {
    const store = createLocalOwnConceptStore(memoryIO());
    await store.saveOwnConcept(own('x', 'Ö-konsepti'));
    await store.saveOwnConcept(own('y', 'A-konsepti'));
    expect((await store.getOwnConcepts()).map((r) => r.id)).toEqual(['y', 'x']);
  });

  it('a read hands out copies: changing one leaves the store alone', async () => {
    const store = createLocalOwnConceptStore(memoryIO());
    await store.saveOwnConcept(own('a', 'Alkuperäinen'));
    const [read] = await store.getOwnConcepts();
    read.concept.title = 'Muutettu';
    expect((await store.getOwnConcepts())[0].concept.title).toBe('Alkuperäinen');
  });

  it('refuses an invalid concept before any write', async () => {
    const io = memoryIO();
    const store = createLocalOwnConceptStore(io);
    await expect(store.saveOwnConcept(own('a', 'a'.repeat(37)))).rejects.toThrow(ValidationError);
    expect(io.setJSON).not.toHaveBeenCalled();
  });

  /** @critical a failed write is not swallowed: it is the coach's work */
  it('a failed write throws', async () => {
    const io = memoryIO();
    (io.setJSON as jest.Mock).mockRejectedValueOnce(new Error('IDB write failed'));
    const store = createLocalOwnConceptStore(io);
    await expect(store.saveOwnConcept(own('a'))).rejects.toThrow('IDB write failed');
  });

  it('deletes; an unknown id returns false and writes nothing', async () => {
    const io = memoryIO();
    const store = createLocalOwnConceptStore(io);
    await store.saveOwnConcept(own('a'));
    await expect(store.deleteOwnConcept('a')).resolves.toBe(true);
    await expect(store.getOwnConcepts()).resolves.toEqual([]);
    (io.setJSON as jest.Mock).mockClear();
    await expect(store.deleteOwnConcept('a')).resolves.toBe(false);
    await expect(store.deleteOwnConcept('missing')).resolves.toBe(false);
    expect(io.setJSON).not.toHaveBeenCalled();
  });

  /** A delete notes the title (a played match's theme still names it); Undo (a save) forgets it. @critical */
  it('notes a deleted title and forgets it when the concept is saved again (Undo)', async () => {
    const store = createLocalOwnConceptStore(memoryIO());
    const saved = await store.saveOwnConcept(own('a', 'Kolmio'));
    await store.saveOwnConcept(own('b', 'Laita'));
    await expect(store.getDeletedOwnConceptTitles()).resolves.toEqual({});

    await store.deleteOwnConcept('a');
    await expect(store.getDeletedOwnConceptTitles()).resolves.toEqual({ a: 'Kolmio' });

    await store.saveOwnConcept(saved);
    await expect(store.getDeletedOwnConceptTitles()).resolves.toEqual({});
    expect((await store.getOwnConcepts()).map((r) => r.id).sort()).toEqual(['a', 'b']);
  });

  /** @edge-case at most 200 deleted titles are kept: the oldest go first */
  it('keeps the newest 200 deleted titles', async () => {
    const io = memoryIO();
    const old: Record<string, { title: string; deletedAt: string }> = {};
    for (let i = 0; i < 200; i += 1) old[`old_${i}`] = { title: `Vanha ${i}`, deletedAt: new Date(T0 - 1_000_000 + i).toISOString() };
    io.data.set(OWN_CONCEPTS_DELETED_KEY, old);
    const store = createLocalOwnConceptStore(io);
    await store.saveOwnConcept(own('new', 'Uusin'));
    await store.deleteOwnConcept('new');

    const titles = await store.getDeletedOwnConceptTitles();
    expect(Object.keys(titles)).toHaveLength(200);
    expect(titles.new).toBe('Uusin');
    expect(titles).not.toHaveProperty('old_0');
    expect(titles.old_199).toBe('Vanha 199');
  });

  /** @edge-case noting a deleted title is best effort: the delete still succeeds */
  it('a failed note of the deleted title does not fail the delete', async () => {
    const io = memoryIO();
    const store = createLocalOwnConceptStore(io);
    await store.saveOwnConcept(own('a'));
    (io.setJSON as jest.Mock).mockImplementation(async (key: string, value: unknown) => {
      if (key === OWN_CONCEPTS_DELETED_KEY) throw new Error('quota');
      io.data.set(key, JSON.parse(JSON.stringify(value)));
    });
    await expect(store.deleteOwnConcept('a')).resolves.toBe(true);
    await expect(store.getOwnConcepts()).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('[Playbook] Could not note a deleted own concept title', expect.anything());
  });

  it('getDeletedOwnConceptTitles never throws', async () => {
    const io = memoryIO();
    (io.getJSON as jest.Mock).mockRejectedValue(new Error('IDB read failed'));
    const store = createLocalOwnConceptStore(io);
    await expect(store.getDeletedOwnConceptTitles()).resolves.toEqual({});
  });

  /** @edge-case a corrupt stored record drops only itself */
  it('drops a corrupt stored record and keeps the rest', async () => {
    const io = memoryIO();
    io.data.set(OWN_CONCEPTS_KEY, {
      good: own('good'),
      bad: { id: 'bad', concept: { title: 'x' } },
      mismatch: own('other'),
    });
    const store = createLocalOwnConceptStore(io);
    expect((await store.getOwnConcepts()).map((r) => r.id)).toEqual(['good']);
    expect(logger.warn).toHaveBeenCalledWith('[Playbook] Dropping an invalid stored own concept', { id: 'bad' });
  });

  describe('restoreOwnConcepts', () => {
    /** Hydration / restore: the newer updatedAt wins; timestamps are kept. @critical */
    it('writes missing and newer records, keeps the newer local copy, keeps timestamps', async () => {
      const io = memoryIO();
      io.data.set(OWN_CONCEPTS_KEY, {
        a: own('a', 'Paikallinen uudempi', '2026-12-10T00:00:00.000Z'),
        b: own('b', 'Paikallinen vanhempi', '2026-12-01T00:00:00.000Z'),
      });
      const store = createLocalOwnConceptStore(io);

      const written = await store.restoreOwnConcepts([
        own('a', 'Pilvi vanhempi', '2026-12-05T00:00:00.000Z'),
        own('b', 'Pilvi uudempi', '2026-12-08T00:00:00.000Z'),
        own('c', 'Uusi', '2026-12-02T00:00:00.000Z'),
      ]);

      expect(written).toBe(2);
      const byId = Object.fromEntries((await store.getOwnConcepts()).map((r) => [r.id, r]));
      expect(byId.a.concept.title).toBe('Paikallinen uudempi');
      expect(byId.b.concept.title).toBe('Pilvi uudempi');
      expect(byId.b.updatedAt).toBe('2026-12-08T00:00:00.000Z');
      expect(byId.c.updatedAt).toBe('2026-12-02T00:00:00.000Z');
    });

    it('an equal updatedAt keeps the local copy', async () => {
      const io = memoryIO();
      io.data.set(OWN_CONCEPTS_KEY, { a: own('a', 'Paikallinen') });
      const store = createLocalOwnConceptStore(io);
      await expect(store.restoreOwnConcepts([own('a', 'Pilvi')])).resolves.toBe(0);
      expect((await store.getOwnConcepts())[0].concept.title).toBe('Paikallinen');
    });

    /** @edge-case invalid entries are skipped; nothing to write writes nothing */
    it('skips invalid entries; writes nothing when nothing is new', async () => {
      const io = memoryIO();
      const store = createLocalOwnConceptStore(io);
      await expect(store.restoreOwnConcepts([null, 'x', { id: 'bad' }, own('t', 'a'.repeat(37))])).resolves.toBe(0);
      expect(io.setJSON).not.toHaveBeenCalled();
      await expect(store.restoreOwnConcepts([own('ok'), { id: 'bad' }])).resolves.toBe(1);
      expect((await store.getOwnConcepts()).map((r) => r.id)).toEqual(['ok']);
    });
  });
});
