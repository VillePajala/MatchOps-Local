/**
 * Pelikirja own concepts - the LOCAL (IndexedDB) backend.
 *
 * Same shape and rules as the training planner's local store
 * (training/localTrainingStore.ts): a factory over injected JSON IO so it
 * writes the same database as every other entity (the per-user database when
 * signed in), key-locked read-modify-write, and failures are NOT swallowed: an
 * own concept is the coach's work, so a failed write throws, and a failed read
 * inside a write throws too (never written back as an empty map). Only a
 * corrupt record is tolerated: it is dropped (logged) and the rest stays.
 *
 * Stored as one map id -> OwnConcept under OWN_CONCEPTS_KEY. A delete (by the
 * coach, by sync or by the cross-device deletion pass) also notes the title under
 * OWN_CONCEPTS_DELETED_KEY, so a played match's theme can still name it
 * ("<title> (poistettu)"); a save of the same id (Undo) takes it off the list.
 * LocalDataStore is the only runtime consumer.
 */

import { withKeyLock } from '@/utils/storageKeyLock';
import { OWN_CONCEPTS_DELETED_KEY, OWN_CONCEPTS_KEY } from '@/config/storageKeys';
import logger from '@/utils/logger';
import { compareOwnConcepts, normalizeOwnConcept, validateOwnConceptForSave, type OwnConcept } from './ownConcepts';

export interface OwnConceptStoreIO {
  getJSON<T>(key: string, defaultValue: T): Promise<T>;
  setJSON(key: string, value: unknown): Promise<void>;
}

export interface LocalOwnConceptStore {
  getOwnConcepts(): Promise<OwnConcept[]>;
  saveOwnConcept(record: OwnConcept): Promise<OwnConcept>;
  deleteOwnConcept(id: string): Promise<boolean>;
  /**
   * Cloud hydration / reverse migration / backup restore: write each incoming
   * record whose id is missing locally or whose updatedAt is newer than the
   * local copy's; timestamps are kept. Invalid records are skipped. Returns how
   * many were written.
   */
  restoreOwnConcepts(incoming: unknown[]): Promise<number>;
  /** Titles of own concepts deleted on this device (id -> title), newest kept. Never throws. */
  getDeletedOwnConceptTitles(): Promise<Record<string, string>>;
}

/** How many deleted titles are kept (the oldest go first). */
const DELETED_TITLES_MAX = 200;

type DeletedTitles = Record<string, { title: string; deletedAt: string }>;

type Collection = Record<string, OwnConcept>;

export function createLocalOwnConceptStore(io: OwnConceptStoreIO): LocalOwnConceptStore {
  /** Strict: an IO failure throws; a corrupt record drops only itself. */
  const read = async (): Promise<Collection> => {
    const raw = await io.getJSON<Record<string, unknown>>(OWN_CONCEPTS_KEY, {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Collection = {};
    for (const [id, entry] of Object.entries(raw)) {
      const record = normalizeOwnConcept(entry);
      if (!record || record.id !== id) {
        logger.warn('[Playbook] Dropping an invalid stored own concept', { id });
        continue;
      }
      out[id] = record;
    }
    return out;
  };

  const readDeleted = async (): Promise<DeletedTitles> => {
    const raw = await io.getJSON<Record<string, unknown>>(OWN_CONCEPTS_DELETED_KEY, {});
    const out: DeletedTitles = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [id, v] of Object.entries(raw)) {
      const e = v as { title?: unknown; deletedAt?: unknown } | null;
      if (e && typeof e.title === 'string' && typeof e.deletedAt === 'string') out[id] = { title: e.title, deletedAt: e.deletedAt };
    }
    return out;
  };

  /** Notes (title) or forgets (null) a deleted concept's title. Best effort: never fails the delete / save. */
  const noteDeleted = async (id: string, title: string | null): Promise<void> => {
    try {
      await withKeyLock(OWN_CONCEPTS_DELETED_KEY, async () => {
        const all = await readDeleted();
        if (title === null) {
          if (!(id in all)) return;
          delete all[id];
        } else {
          all[id] = { title, deletedAt: new Date().toISOString() };
          const ids = Object.keys(all).sort((a, b) => all[b].deletedAt.localeCompare(all[a].deletedAt));
          for (const old of ids.slice(DELETED_TITLES_MAX)) delete all[old];
        }
        await io.setJSON(OWN_CONCEPTS_DELETED_KEY, all);
      });
    } catch (error) {
      logger.warn('[Playbook] Could not note a deleted own concept title', { error });
    }
  };

  const getDeletedOwnConceptTitles = async (): Promise<Record<string, string>> => {
    try {
      const all = await readDeleted();
      return Object.fromEntries(Object.entries(all).map(([id, e]) => [id, e.title]));
    } catch (error) {
      logger.warn('[Playbook] Could not read the deleted own concept titles', { error });
      return {};
    }
  };

  const getOwnConcepts = async (): Promise<OwnConcept[]> =>
    // A JSON round trip: nothing shared leaves the store.
    (JSON.parse(JSON.stringify(Object.values(await read()))) as OwnConcept[]).sort(compareOwnConcepts);

  const saveOwnConcept = async (record: OwnConcept): Promise<OwnConcept> => {
    validateOwnConceptForSave(record);
    return withKeyLock(OWN_CONCEPTS_KEY, async () => {
      const all = await read();
      const now = new Date().toISOString();
      const normalized = normalizeOwnConcept(
        JSON.parse(
          JSON.stringify({
            ...record,
            createdAt: all[record.id]?.createdAt ?? record.createdAt ?? now,
            updatedAt: now,
          }),
        ),
      );
      // validateOwnConceptForSave passed, so normalize cannot refuse it.
      if (!normalized) throw new Error('Own concept could not be normalized');
      all[normalized.id] = normalized;
      await io.setJSON(OWN_CONCEPTS_KEY, all);
      return normalized;
    }).then(async (saved) => {
      // Saved again (Undo of a delete): no longer a deleted concept.
      await noteDeleted(saved.id, null);
      return saved;
    });
  };

  const deleteOwnConcept = async (id: string): Promise<boolean> => {
    const title = await withKeyLock(OWN_CONCEPTS_KEY, async () => {
      const all = await read();
      if (!(id in all)) return null;
      const gone = all[id].concept.title;
      delete all[id];
      await io.setJSON(OWN_CONCEPTS_KEY, all);
      return gone;
    });
    if (title === null) return false;
    await noteDeleted(id, title);
    return true;
  };

  const restoreOwnConcepts = (incoming: unknown[]): Promise<number> =>
    withKeyLock(OWN_CONCEPTS_KEY, async () => {
      const current = await read();
      let written = 0;
      for (const entry of incoming) {
        const record = normalizeOwnConcept(entry);
        if (!record) continue;
        const local = current[record.id];
        if (local && Date.parse(local.updatedAt) >= Date.parse(record.updatedAt)) continue;
        current[record.id] = record;
        written += 1;
      }
      if (written > 0) await io.setJSON(OWN_CONCEPTS_KEY, current);
      return written;
    });

  return { getOwnConcepts, saveOwnConcept, deleteOwnConcept, restoreOwnConcepts, getDeletedOwnConceptTitles };
}
