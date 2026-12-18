/**
 * Training planner - the LOCAL (IndexedDB) backend for drills and sessions.
 *
 * Same shape as the other per-feature local stores (playbook/localGameThemeStore,
 * utils/playtimePlanner/localPlanStore): a factory over injected JSON IO so it
 * writes the same database as every other entity (the per-user database when
 * signed in), and key-locked read-modify-write.
 *
 * Unlike those stores, failures are NOT swallowed: a session is the coach's
 * work, so a failed write throws to the caller, and a failed READ throws too -
 * inside a write it must never be taken as "no data" and written back as an
 * empty map (CR-C2). Only a corrupt record is tolerated: it is dropped (logged)
 * and the rest of the collection stays.
 *
 * Speed (release review T4): each collection is one JSON value, and every
 * session holds full drill copies with their pictures, so normalising the
 * whole collection on every read and every save (each attendance tap) grows
 * with the coach's history. With the IO's raw string access the store keeps,
 * per key, the stored string it last saw and the JSON of its normalised
 * records: while the stored string is EXACTLY that one, a read only parses the
 * normalised JSON (fresh objects every time - nothing shared leaves the store)
 * and skips normalising. Any other writer (another LocalDataStore instance, a
 * backup restore, clearing the data) changes the string, which simply misses
 * the snapshot - the store never trusts memory over what is stored.
 *
 * LocalDataStore is the only runtime consumer.
 */

import { withKeyLock } from '@/utils/storageKeyLock';
import { ACTIVE_TIME_RECORDS_KEY, TRAINING_DRILLS_KEY, TRAINING_SESSIONS_KEY } from '@/config/storageKeys';
import { ValidationError } from '@/interfaces/DataStoreErrors';
import { compareActiveTimeRecords, normalizeActiveTimeRecord, type ActiveTimeRecord } from './activeTime';
import logger from '@/utils/logger';
import {
  compareTrainingSessions,
  isInTrainingRange,
  normalizeDrill,
  normalizeTrainingSession,
  sessionWithoutCoach,
  sessionWithoutPlayer,
  validateDrillForSave,
  validateTrainingSessionForSave,
  type Drill,
  type TrainingSession,
  type TrainingSessionRange,
} from './types';

export interface TrainingStoreIO {
  getJSON<T>(key: string, defaultValue: T): Promise<T>;
  setJSON(key: string, value: unknown): Promise<void>;
  /**
   * Optional raw access to the same values (both or neither): the stored
   * string as it is (null when missing), and a write of a prepared string.
   * With them the store skips re-normalising unchanged collections (T4).
   */
  getRaw?(key: string): Promise<string | null>;
  setRaw?(key: string, value: string): Promise<void>;
}

export interface LocalTrainingStore {
  getDrills(): Promise<Drill[]>;
  saveDrill(drill: Drill): Promise<Drill>;
  deleteDrill(id: string): Promise<boolean>;
  getTrainingSessions(range?: TrainingSessionRange): Promise<TrainingSession[]>;
  saveTrainingSession(session: TrainingSession): Promise<TrainingSession>;
  deleteTrainingSession(id: string): Promise<boolean>;
  /**
   * Cloud hydration: write each incoming record whose id is missing locally or
   * whose updatedAt is newer than the local copy's; timestamps are kept as they
   * are (a normal save would re-stamp them). Returns how many were written.
   */
  restoreDrills(incoming: Drill[]): Promise<number>;
  restoreTrainingSessions(incoming: TrainingSession[]): Promise<number>;
  /** Aktiivinen aika measurements (086): the same whole-record collection. */
  getActiveTimeRecords(): Promise<ActiveTimeRecord[]>;
  saveActiveTimeRecord(record: ActiveTimeRecord): Promise<ActiveTimeRecord>;
  deleteActiveTimeRecord(id: string): Promise<boolean>;
  restoreActiveTimeRecords(incoming: ActiveTimeRecord[]): Promise<number>;
  /**
   * Cascades (plan section 4.2): take a deleted player out of every session's
   * attendance and station groups / a deleted personnel member out of the
   * session and station coaches. Changed sessions are re-stamped (an edit, so
   * the newer-edit-wins sync carries it) and returned.
   */
  removePlayerFromSessions(playerId: string): Promise<TrainingSession[]>;
  removeCoachFromSessions(personnelId: string): Promise<TrainingSession[]>;
}

type Collection<T> = Record<string, T>;

/** The stored string last seen for a key, and the JSON of its normalised records (T4). */
interface Snapshot {
  stored: string | null;
  normalizedJson: string;
}

export function createLocalTrainingStore(io: TrainingStoreIO): LocalTrainingStore {
  const getRaw = io.getRaw && io.setRaw ? io.getRaw.bind(io) : null;
  const snapshots = new Map<string, Snapshot>();

  const normalizeAll = <T,>(raw: unknown, normalize: (raw: unknown) => T | null, what: string): Collection<T> => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Collection<T> = {};
    for (const [id, entry] of Object.entries(raw)) {
      const record = normalize(entry);
      if (!record) {
        logger.warn(`[Training] Dropping an invalid stored ${what}`, { id });
        continue;
      }
      out[id] = record;
    }
    return out;
  };

  const read = async <T,>(key: string, normalize: (raw: unknown) => T | null, what: string): Promise<Collection<T>> => {
    if (!getRaw) return normalizeAll(await io.getJSON<Record<string, unknown>>(key, {}), normalize, what);
    // A failed read throws (never "no data" inside a write, CR-C2).
    const stored = await getRaw(key);
    const snapshot = snapshots.get(key);
    if (snapshot && snapshot.stored === stored) return JSON.parse(snapshot.normalizedJson) as Collection<T>;
    let parsed: unknown = {};
    if (stored !== null) {
      try {
        parsed = JSON.parse(stored);
      } catch (error) {
        // As getJSON: a corrupt value reads as empty (logged).
        logger.warn(`[Training] Corrupt stored ${what} collection, reading it as empty`, { error });
      }
    }
    const records = normalizeAll(parsed, normalize, what);
    snapshots.set(key, { stored, normalizedJson: JSON.stringify(records) });
    return records;
  };

  /**
   * Writes a whole collection. With raw IO the written string becomes the key's
   * snapshot - only when every record in it came out of normalize (`normalized`);
   * otherwise the next read normalises again.
   */
  const write = async (key: string, all: Collection<unknown>, normalized = true): Promise<void> => {
    if (!getRaw || !io.setRaw) {
      await io.setJSON(key, all);
      return;
    }
    const json = JSON.stringify(all);
    // Forget the snapshot first: if the write fails, the next read starts over.
    snapshots.delete(key);
    await io.setRaw(key, json);
    if (normalized) snapshots.set(key, { stored: json, normalizedJson: json });
  };

  const readDrills = () => read(TRAINING_DRILLS_KEY, normalizeDrill, 'drill');
  const readSessions = () => read(TRAINING_SESSIONS_KEY, normalizeTrainingSession, 'training session');

  const readActiveTime = () => read(ACTIVE_TIME_RECORDS_KEY, normalizeActiveTimeRecord, 'active time record');

  const getDrills = async (): Promise<Drill[]> =>
    Object.values(await readDrills()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const saveDrill = async (drill: Drill): Promise<Drill> => {
    validateDrillForSave(drill);
    return withKeyLock(TRAINING_DRILLS_KEY, async () => {
      const all = await readDrills();
      const now = new Date().toISOString();
      const normalized = normalizeDrill({
        ...drill,
        createdAt: all[drill.id]?.createdAt ?? drill.createdAt ?? now,
        updatedAt: now,
      });
      // validateDrillForSave guarantees id + name, so normalize cannot refuse it.
      if (!normalized) throw new Error('Drill could not be normalized');
      all[normalized.id] = normalized;
      await write(TRAINING_DRILLS_KEY, all);
      return normalized;
    });
  };

  const deleteDrill = (id: string): Promise<boolean> =>
    withKeyLock(TRAINING_DRILLS_KEY, async () => {
      const all = await readDrills();
      if (!(id in all)) return false;
      delete all[id];
      await write(TRAINING_DRILLS_KEY, all);
      return true;
    });

  const getTrainingSessions = async (range?: TrainingSessionRange): Promise<TrainingSession[]> =>
    Object.values(await readSessions())
      .filter((s) => isInTrainingRange(s.date, range))
      .sort(compareTrainingSessions);

  const saveTrainingSession = async (session: TrainingSession): Promise<TrainingSession> => {
    validateTrainingSessionForSave(session);
    return withKeyLock(TRAINING_SESSIONS_KEY, async () => {
      const all = await readSessions();
      const now = new Date().toISOString();
      const normalized = normalizeTrainingSession({
        ...session,
        createdAt: all[session.id]?.createdAt ?? session.createdAt ?? now,
        updatedAt: now,
      });
      if (!normalized) throw new Error('Training session could not be normalized');
      all[normalized.id] = normalized;
      await write(TRAINING_SESSIONS_KEY, all);
      return normalized;
    });
  };

  const deleteTrainingSession = (id: string): Promise<boolean> =>
    withKeyLock(TRAINING_SESSIONS_KEY, async () => {
      const all = await readSessions();
      if (!(id in all)) return false;
      delete all[id];
      await write(TRAINING_SESSIONS_KEY, all);
      return true;
    });

  const getActiveTimeRecords = async (): Promise<ActiveTimeRecord[]> =>
    Object.values(await readActiveTime()).sort(compareActiveTimeRecords);

  const saveActiveTimeRecord = async (record: ActiveTimeRecord): Promise<ActiveTimeRecord> => {
    if (!record?.id || typeof record.startedAt !== 'number' || typeof record.endedAt !== 'number' || record.endedAt < record.startedAt) {
      throw new ValidationError('Active time record needs an id and an end after its start', 'activeTimeRecord', record);
    }
    return withKeyLock(ACTIVE_TIME_RECORDS_KEY, async () => {
      const all = await readActiveTime();
      const now = new Date().toISOString();
      const normalized = normalizeActiveTimeRecord({
        ...record,
        createdAt: all[record.id]?.createdAt ?? record.createdAt ?? now,
        updatedAt: now,
      });
      if (!normalized) throw new ValidationError('Active time record could not be normalized', 'activeTimeRecord', record);
      all[normalized.id] = normalized;
      await write(ACTIVE_TIME_RECORDS_KEY, all);
      return normalized;
    });
  };

  const deleteActiveTimeRecord = (id: string): Promise<boolean> =>
    withKeyLock(ACTIVE_TIME_RECORDS_KEY, async () => {
      const all = await readActiveTime();
      if (!(id in all)) return false;
      delete all[id];
      await write(ACTIVE_TIME_RECORDS_KEY, all);
      return true;
    });

  const restore = async <T extends { id: string; updatedAt: string }>(
    key: string,
    readAll: () => Promise<Collection<T>>,
    normalize: (raw: unknown) => T | null,
    incoming: T[],
  ): Promise<number> =>
    withKeyLock(key, async () => {
      const current = await readAll();
      let written = 0;
      for (const entry of incoming) {
        const record = normalize(entry);
        if (!record) continue;
        const local = current[record.id];
        if (local && Date.parse(local.updatedAt) >= Date.parse(record.updatedAt)) continue;
        current[record.id] = record;
        written += 1;
      }
      if (written > 0) await write(key, current);
      return written;
    });

  const restoreDrills = (incoming: Drill[]) => restore(TRAINING_DRILLS_KEY, readDrills, normalizeDrill, incoming);
  const restoreTrainingSessions = (incoming: TrainingSession[]) =>
    restore(TRAINING_SESSIONS_KEY, readSessions, normalizeTrainingSession, incoming);

  const rewriteSessions = (change: (s: TrainingSession) => TrainingSession | null): Promise<TrainingSession[]> =>
    withKeyLock(TRAINING_SESSIONS_KEY, async () => {
      const all = await readSessions();
      const now = new Date().toISOString();
      const changed: TrainingSession[] = [];
      for (const session of Object.values(all)) {
        const next = change(session);
        if (!next) continue;
        const stamped = { ...next, updatedAt: now };
        all[stamped.id] = stamped;
        changed.push(stamped);
      }
      // The cascades change records outside normalize: not a trusted snapshot.
      if (changed.length > 0) await write(TRAINING_SESSIONS_KEY, all, false);
      return changed;
    });

  return {
    getDrills,
    saveDrill,
    deleteDrill,
    getTrainingSessions,
    saveTrainingSession,
    deleteTrainingSession,
    restoreDrills,
    restoreTrainingSessions,
    getActiveTimeRecords,
    saveActiveTimeRecord,
    deleteActiveTimeRecord,
    restoreActiveTimeRecords: (incoming) => restore(ACTIVE_TIME_RECORDS_KEY, readActiveTime, normalizeActiveTimeRecord, incoming),
    removePlayerFromSessions: (playerId) => rewriteSessions((s) => sessionWithoutPlayer(s, playerId)),
    removeCoachFromSessions: (personnelId) => rewriteSessions((s) => sessionWithoutCoach(s, personnelId)),
  };
}
