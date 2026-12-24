/**
 * Automatic local restore points (Data Safety - Layer 1).
 *
 * Keeps a small, rotating set of full-backup snapshots in a DEDICATED IndexedDB
 * database (`matchops_backups_{userId}` / `MatchOpsLocal_Backups` for anonymous),
 * separate from the live data database. The isolation is deliberate:
 * - Corruption of the live games blob does NOT take the restore points with it.
 * - A normal "clear all data" / restore-from-backup does NOT delete restore points
 *   (that is the whole point of having them).
 * - Only true account deletion removes them (see deleteBackupsDatabase + GDPR erasure).
 *
 * Snapshots reuse the existing, well-tested `generateFullBackupJson` /
 * `importFullBackup` round-trip - this module only manages WHEN snapshots are taken
 * and where they are stored.
 *
 * See docs/03-active-plans/data-safety-and-backup.md.
 */

import logger from '@/utils/logger';
import { validateUserId } from '@/datastore/userDatabase';
import { generateFullBackupJson } from '@/utils/fullBackup';
import type { ContentEntityType } from '@/datastore/syncedEntities';
import {
  MASTER_ROSTER_KEY,
  PERSONNEL_KEY,
  PLAYTIME_PLANS_KEY,
  SAVED_GAMES_KEY,
  SEASONS_LIST_KEY,
  TEAMS_INDEX_KEY,
  TOURNAMENTS_LIST_KEY,
  TRAINING_DRILLS_KEY,
  TRAINING_SESSIONS_KEY,
  WARMUP_PLAN_KEY,
  ACTIVE_TIME_RECORDS_KEY,
  OWN_CONCEPTS_KEY,
} from '@/config/storageKeys';

/** Object store holding the snapshot records. */
const SNAPSHOT_STORE = 'snapshots';
/** Backups DB name for anonymous/local-only mode (mirrors LEGACY_DATABASE_NAME). */
const LEGACY_BACKUPS_DB_NAME = 'MatchOpsLocal_Backups';
/** Prefix for user-scoped backups databases. */
const USER_BACKUPS_DB_PREFIX = 'matchops_backups_';

/** Keep at most this many restore points; the oldest is rotated out. */
export const MAX_SNAPSHOTS = 5;
/**
 * The newest "before reset" / "before restore" points kept on top of MAX_SNAPSHOTS
 * (review 10.7): they are the only copy of the data a mistaken reset or restore
 * replaced, and daily auto snapshots must never push them out. One shared pool for
 * both reasons: at most MAX_SNAPSHOTS + KEPT_RECOVERY_POINTS (7) full backups stored.
 */
export const KEPT_RECOVERY_POINTS = 2;
const isRecoveryPoint = (reason: SnapshotReason) => reason === 'pre-clear' || reason === 'pre-restore';
/** Auto-snapshot on app open only if the newest is older than this. */
export const AUTO_SNAPSHOT_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Why a snapshot was taken (for display + debugging). */
export type SnapshotReason = 'auto' | 'pre-restore' | 'pre-clear' | 'manual';

/** A one-line content summary, shown in the restore-point list. */
export interface SnapshotSummary {
  games: number;
  players: number;
  seasons: number;
  tournaments: number;
  /** The training planner (r31; absent in restore points stored before it). */
  drills?: number;
  trainingSessions?: number;
  /** Aktiivinen aika measurements (086; absent in older restore points). */
  activeTimeRecords?: number;
  /** Pelikirja own concepts (089; absent in older restore points). */
  ownConcepts?: number;
}

/**
 * The backup key each content type (syncedEntities.ts) is stored under. A Record
 * over ContentEntityType: a new content type cannot be left out of the "is this
 * restore point empty" check (r31 - a Treenit-only device had no automatic ones).
 */
const CONTENT_BACKUP_KEYS: Record<ContentEntityType, string> = {
  games: SAVED_GAMES_KEY,
  players: MASTER_ROSTER_KEY,
  teams: TEAMS_INDEX_KEY,
  seasons: SEASONS_LIST_KEY,
  tournaments: TOURNAMENTS_LIST_KEY,
  personnel: PERSONNEL_KEY,
  drills: TRAINING_DRILLS_KEY,
  trainingSessions: TRAINING_SESSIONS_KEY,
  activeTimeRecords: ACTIVE_TIME_RECORDS_KEY,
  ownConcepts: OWN_CONCEPTS_KEY,
  playtimePlans: PLAYTIME_PLANS_KEY,
  warmupPlan: WARMUP_PLAN_KEY,
};

/** Entries in a backed-up value: list length, record size, 0 for nothing. */
function entryCount(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === 'object') return Object.keys(value).length;
  return 0;
}

/** Whether a backup holds any record a coach made. */
function backupHasContent(ls: Record<string, unknown>): boolean {
  return Object.values(CONTENT_BACKUP_KEYS).some((key) => entryCount(ls[key]) > 0);
}

/** Metadata for a stored snapshot (everything except the heavy JSON payload). */
export interface SnapshotMeta {
  id: string;
  createdAt: string; // ISO timestamp
  reason: SnapshotReason;
  summary: SnapshotSummary;
  sizeBytes: number;
}

/** A full stored snapshot record (metadata + the backup JSON string). */
interface SnapshotRecord extends SnapshotMeta {
  json: string;
}

/**
 * Resolve the backups database name for a user (or anonymous/local mode).
 * Exported so account deletion can target the same DB.
 */
export function getBackupsDatabaseName(userId?: string): string {
  if (!userId) {
    return LEGACY_BACKUPS_DB_NAME;
  }
  const result = validateUserId(userId);
  if (!result.valid) {
    // Fall back to the legacy DB rather than throwing - a bad id must never
    // crash the (best-effort) backup path.
    logger.warn('[backupSnapshots] Invalid userId for backups DB name; using legacy DB', { error: result.error });
    return LEGACY_BACKUPS_DB_NAME;
  }
  return `${USER_BACKUPS_DB_PREFIX}${result.trimmedId}`;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(userId?: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(getBackupsDatabaseName(userId), 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        const store = db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function promisifyRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Ask the browser for persistent storage so IndexedDB (live data AND these
 * restore points) is far less likely to be evicted under storage pressure.
 * Best-effort and idempotent; returns whether storage is now persisted.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
      return false;
    }
    if (navigator.storage.persisted) {
      const already = await navigator.storage.persisted();
      if (already) return true;
    }
    const granted = await navigator.storage.persist();
    logger.log('[backupSnapshots] navigator.storage.persist() ->', granted);
    return granted;
  } catch (error) {
    logger.warn('[backupSnapshots] requestPersistentStorage failed (non-fatal):', error);
    return false;
  }
}

function summarize(json: string): SnapshotSummary {
  const parsed = JSON.parse(json) as {
    localStorage?: Record<string, unknown>;
  };
  const ls = parsed.localStorage ?? {};
  const games = ls['savedSoccerGames'];
  const players = ls['soccerMasterRoster'];
  const seasons = ls['soccerSeasons'];
  const tournaments = ls['soccerTournaments'];
  const drills = ls[TRAINING_DRILLS_KEY];
  const trainingSessions = ls[TRAINING_SESSIONS_KEY];
  const activeTimeRecords = ls[ACTIVE_TIME_RECORDS_KEY];
  const ownConcepts = ls[OWN_CONCEPTS_KEY];
  return {
    games: games && typeof games === 'object' ? Object.keys(games).length : 0,
    players: Array.isArray(players) ? players.length : 0,
    seasons: Array.isArray(seasons) ? seasons.length : 0,
    tournaments: Array.isArray(tournaments) ? tournaments.length : 0,
    drills: Array.isArray(drills) ? drills.length : 0,
    trainingSessions: Array.isArray(trainingSessions) ? trainingSessions.length : 0,
    activeTimeRecords: Array.isArray(activeTimeRecords) ? activeTimeRecords.length : 0,
    ownConcepts: Array.isArray(ownConcepts) ? ownConcepts.length : 0,
  };
}

/**
 * Keep the newest MAX_SNAPSHOTS automatic/manual snapshots and, separately, the
 * newest KEPT_RECOVERY_POINTS pre-clear/pre-restore ones (one pool for both
 * reasons); delete the rest. One
 * list for all of them let five days of auto snapshots (of the empty or wrong
 * data) delete the only copy of what a mistaken reset replaced (review 10.7).
 */
async function rotate(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
  const store = tx.objectStore(SNAPSHOT_STORE);
  const all = (await promisifyRequest(store.getAll())) as SnapshotRecord[];
  const newestFirst = (list: SnapshotRecord[]) => [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const recovery = newestFirst(all.filter((s) => isRecoveryPoint(s.reason)));
  const regular = newestFirst(all.filter((s) => !isRecoveryPoint(s.reason)));
  const doomed = [...recovery.slice(KEPT_RECOVERY_POINTS), ...regular.slice(MAX_SNAPSHOTS)];
  if (doomed.length === 0) return;
  for (const snapshot of doomed) {
    store.delete(snapshot.id);
  }
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Capture a full snapshot of the user's data and store it as a restore point.
 * Best-effort: returns the new snapshot's metadata, or null on any failure
 * (never throws - a backup failure must not break the calling flow).
 */
export async function createSnapshot(userId?: string, reason: SnapshotReason = 'manual'): Promise<SnapshotMeta | null> {
  if (!hasIndexedDb()) return null;
  let db: IDBDatabase | null = null;
  try {
    const json = await generateFullBackupJson(userId);

    // Light sanity check - never store an obviously broken snapshot. (The heavy
    // structural validation lives in importFullBackup, on the untrusted-import path;
    // our own freshly-generated export is trusted, so a parse + shape check suffices.)
    const parsed = JSON.parse(json) as { meta?: unknown; localStorage?: unknown };
    if (!parsed || typeof parsed !== 'object' || !parsed.localStorage) {
      logger.warn('[backupSnapshots] Generated snapshot failed sanity check; not stored');
      return null;
    }

    // Derive id + createdAt from a single timestamp so behavior is deterministic
    // under a mocked Date.now() (and the id sorts in creation order).
    const summary = summarize(json);
    // An automatic snapshot of nothing is skipped (review 10.7): after a mistaken
    // reset, empty daily copies would only crowd the list.
    if (reason === 'auto' && !backupHasContent(parsed.localStorage as Record<string, unknown>)) {
      logger.log('[backupSnapshots] Nothing to snapshot yet; auto restore point skipped');
      return null;
    }

    const now = Date.now();
    const meta: SnapshotMeta = {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date(now).toISOString(),
      reason,
      summary,
      sizeBytes: json.length,
    };
    const record: SnapshotRecord = { ...meta, json };

    db = await openDb(userId);
    const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
    tx.objectStore(SNAPSHOT_STORE).put(record);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

    await rotate(db);
    logger.log('[backupSnapshots] Stored restore point', { reason, summary: meta.summary });
    return meta;
  } catch (error) {
    logger.warn('[backupSnapshots] createSnapshot failed (non-fatal):', error);
    return null;
  } finally {
    db?.close();
  }
}

/**
 * Newest snapshot creation time in ms, or null if there are none. With `reason`,
 * only snapshots taken for that reason count.
 */
export async function getNewestSnapshotTime(userId?: string, reason?: SnapshotReason): Promise<number | null> {
  if (!hasIndexedDb()) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb(userId);
    const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
    const all = (await promisifyRequest(tx.objectStore(SNAPSHOT_STORE).getAll())) as SnapshotRecord[];
    const counted = reason ? all.filter((r) => r.reason === reason) : all;
    if (counted.length === 0) return null;
    return counted.reduce((max, r) => Math.max(max, new Date(r.createdAt).getTime()), 0);
  } catch (error) {
    logger.warn('[backupSnapshots] getNewestSnapshotTime failed (non-fatal):', error);
    return null;
  } finally {
    db?.close();
  }
}

/** The automatic snapshot being taken per backups database, so two callers share one. */
const autoSnapshotsInFlight = new Map<string, Promise<SnapshotMeta | null>>();

/**
 * Take an automatic snapshot if the newest AUTOMATIC one is older than the auto
 * interval (or there are none). Called once the app has started (page.tsx,
 * useDailyRestorePoint). Best-effort; returns the new snapshot metadata, or null
 * if none was taken / on failure.
 *
 * Only automatic snapshots count toward the daily limit (r32): a manual point or a
 * "before restore" / "before reset" point holds what was there at that moment, not
 * the day's copy, and used to block the day's automatic one. A second call while
 * one is running gets the same result instead of taking a second snapshot.
 */
export function maybeCreateAutoSnapshot(userId?: string): Promise<SnapshotMeta | null> {
  const key = getBackupsDatabaseName(userId);
  const running = autoSnapshotsInFlight.get(key);
  if (running) return running;
  const run = (async () => {
    const newest = await getNewestSnapshotTime(userId, 'auto');
    if (newest !== null && Date.now() - newest < AUTO_SNAPSHOT_INTERVAL_MS) {
      return null; // fresh enough
    }
    return createSnapshot(userId, 'auto');
  })().finally(() => autoSnapshotsInFlight.delete(key));
  autoSnapshotsInFlight.set(key, run);
  return run;
}

/** List snapshot metadata, newest first (without the heavy JSON payloads). */
export async function listSnapshots(userId?: string): Promise<SnapshotMeta[]> {
  if (!hasIndexedDb()) return [];
  let db: IDBDatabase | null = null;
  try {
    db = await openDb(userId);
    const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
    const all = (await promisifyRequest(tx.objectStore(SNAPSHOT_STORE).getAll())) as SnapshotRecord[];
    return all
      .map(({ json, ...meta }) => { void json; return meta; })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    logger.warn('[backupSnapshots] listSnapshots failed (non-fatal):', error);
    return [];
  } finally {
    db?.close();
  }
}

/** Get the backup JSON string for a snapshot id, or null if not found. */
export async function getSnapshotJson(userId: string | undefined, id: string): Promise<string | null> {
  if (!hasIndexedDb()) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openDb(userId);
    const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
    const record = (await promisifyRequest(tx.objectStore(SNAPSHOT_STORE).get(id))) as SnapshotRecord | undefined;
    return record?.json ?? null;
  } catch (error) {
    logger.warn('[backupSnapshots] getSnapshotJson failed (non-fatal):', error);
    return null;
  } finally {
    db?.close();
  }
}

/**
 * Delete the entire backups database for a user. Used ONLY on true account
 * deletion (GDPR erasure) - never on a normal data clear or restore.
 * Best-effort; never rejects.
 */
export function deleteBackupsDatabase(userId?: string): Promise<void> {
  if (!hasIndexedDb()) return Promise.resolve();
  const name = getBackupsDatabaseName(userId);
  return new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    try {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => {
        logger.info('[backupSnapshots] Deleted backups database', { name });
        done();
      };
      request.onerror = () => {
        logger.warn('[backupSnapshots] Failed to delete backups database', { name });
        done();
      };
      request.onblocked = done;
    } catch {
      done();
    }
    // Never hang a deletion flow.
    setTimeout(done, 3000);
  });
}
