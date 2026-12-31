/**
 * TrainingStore - the training planner's (Harjoitukset) data contract.
 *
 * Its own interface instead of more methods on the DataStore god interface
 * (training-planner-plan.md, section 4.2); DataStore extends it, so every
 * backend (LocalDataStore, SupabaseDataStore, SyncedDataStore) implements it.
 *
 * Both records are whole documents: a save replaces the record (blocks and
 * attendance travel inside the session), a delete removes it. Sync conflict
 * rule = the non-game rule (migration 059): the newer edit wins and a record
 * deleted on another device stays deleted.
 */

import type { Drill, TrainingSession, TrainingSessionRange } from '@/training/types';
import type { ActiveTimeRecord } from '@/training/activeTime';

export interface TrainingStore {
  /** The coach's own drills (starter drills ship with the app and are not stored), newest first. */
  getDrills(): Promise<Drill[]>;

  /**
   * Insert or replace a drill by id. Stamps updatedAt (and createdAt when new).
   * @throws ValidationError on an empty name or a starter drill
   */
  saveDrill(drill: Drill): Promise<Drill>;

  /** @returns true when deleted, false when it did not exist */
  deleteDrill(id: string): Promise<boolean>;

  /**
   * Sessions in calendar order (date, then start time), optionally only those
   * whose date falls inside the range (both ends inclusive).
   */
  getTrainingSessions(range?: TrainingSessionRange): Promise<TrainingSession[]>;

  /**
   * Insert or replace a session by id. Stamps updatedAt (and createdAt when new).
   * @throws ValidationError without a team or a valid YYYY-MM-DD date
   */
  saveTrainingSession(session: TrainingSession): Promise<TrainingSession>;

  /** @returns true when deleted, false when it did not exist */
  deleteTrainingSession(id: string): Promise<boolean>;

  /**
   * Aktiivinen aika measurements (migration 086), newest first. A measurement is
   * a whole document like the others; it may name a practice (sessionId).
   */
  getActiveTimeRecords(): Promise<ActiveTimeRecord[]>;

  /**
   * Insert or replace a measurement by id. Stamps updatedAt (and createdAt when new).
   * @throws ValidationError on a missing id or an end before the start
   */
  saveActiveTimeRecord(record: ActiveTimeRecord): Promise<ActiveTimeRecord>;

  /** @returns true when deleted, false when it did not exist */
  deleteActiveTimeRecord(id: string): Promise<boolean>;
}
