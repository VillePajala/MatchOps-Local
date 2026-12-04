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
 * LocalDataStore is the only runtime consumer.
 */

import { withKeyLock } from '@/utils/storageKeyLock';
import { TRAINING_DRILLS_KEY, TRAINING_SESSIONS_KEY } from '@/config/storageKeys';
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

export function createLocalTrainingStore(io: TrainingStoreIO): LocalTrainingStore {
  const read = async <T,>(key: string, normalize: (raw: unknown) => T | null, what: string): Promise<Collection<T>> => {
    const raw = await io.getJSON<Record<string, unknown>>(key, {});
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

  const readDrills = () => read(TRAINING_DRILLS_KEY, normalizeDrill, 'drill');
  const readSessions = () => read(TRAINING_SESSIONS_KEY, normalizeTrainingSession, 'training session');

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
      await io.setJSON(TRAINING_DRILLS_KEY, all);
      return normalized;
    });
  };

  const deleteDrill = (id: string): Promise<boolean> =>
    withKeyLock(TRAINING_DRILLS_KEY, async () => {
      const all = await readDrills();
      if (!(id in all)) return false;
      delete all[id];
      await io.setJSON(TRAINING_DRILLS_KEY, all);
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
      await io.setJSON(TRAINING_SESSIONS_KEY, all);
      return normalized;
    });
  };

  const deleteTrainingSession = (id: string): Promise<boolean> =>
    withKeyLock(TRAINING_SESSIONS_KEY, async () => {
      const all = await readSessions();
      if (!(id in all)) return false;
      delete all[id];
      await io.setJSON(TRAINING_SESSIONS_KEY, all);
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
      if (written > 0) await io.setJSON(key, current);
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
      if (changed.length > 0) await io.setJSON(TRAINING_SESSIONS_KEY, all);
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
    removePlayerFromSessions: (playerId) => rewriteSessions((s) => sessionWithoutPlayer(s, playerId)),
    removeCoachFromSessions: (personnelId) => rewriteSessions((s) => sessionWithoutCoach(s, personnelId)),
  };
}
