/**
 * SyncedDataStore
 *
 * Local-first DataStore implementation that writes to local storage immediately
 * and queues operations for background sync to the cloud.
 *
 * This is the DataStore used in cloud mode. It provides:
 * - Instant writes (to IndexedDB)
 * - Background sync (via SyncQueue + SyncEngine)
 * - Offline support (operations queue until online)
 * - Data safety (local-first, never lose data)
 *
 * @see docs/03-active-plans/local-first-sync-plan.md
 */

import type {
  Player,
  Team,
  TeamPlayer,
  Season,
  Tournament,
  PlayerStatAdjustment,
} from '@/types';
import { NetworkError } from '@/interfaces/DataStoreErrors';
import type { AppState, SavedGamesCollection, GameEvent } from '@/types/game';
import type { Personnel } from '@/types/personnel';
import type { WarmupPlan } from '@/types/warmupPlan';
import type { AppSettings } from '@/types/settings';
import type { TimerState } from '@/utils/timerStateManager';
import type { DataStore, EntityReferences } from '@/interfaces/DataStore';
import type { PlaytimePlan, PlaytimePlanCollection } from '@/utils/playtimePlanner/types';
import type { PlanLink, PlanLinksCollection } from '@/utils/playtimePlanner/planLinks';
import type { PlannedGameSub, GameSubsCollection } from '@/utils/playtimePlanner/gameSubs';
import type { GameTheme, GameThemesCollection } from '@/playbook/gameThemeTypes';
import { emptyClubAccess, type ClubAccess, type ClubCoach } from '@/types/club';
import type { Drill, TrainingSession, TrainingSessionRange } from '@/training/types';
import type { ActiveTimeRecord } from '@/training/activeTime';
import type { OwnConcept } from '@/playbook/ownConcepts';
import { sessionWithoutCoach, sessionWithoutPlayer } from '@/training/types';
import { LocalDataStore } from './LocalDataStore';
import { normalizeWarmupPlanForSave } from './normalizers';
import { SyncQueue, SyncEngine, getSyncEngine, resetSyncEngine, type SyncOperationExecutor } from '@/sync';
import type { SyncEntityType, SyncOperationType, SyncStatusInfo } from '@/sync';
import { recordMissedSyncOp, loadMissedSyncOps, hasMissedSyncOps, replayMissedSyncOps, clearMissedSyncOps, discardMissedSyncOp, isCurrentMissedSyncOp } from '@/sync/missedSyncOps';
import logger from '@/utils/logger';
import { retryWithBackoff, chunkArray, countPushFailures } from '@/utils/retry';
import * as Sentry from '@sentry/nextjs';
// Shared error message extraction — aliased for backwards compatibility within this file
import { getErrorMessage as getSafeErrorMessage } from '@/utils/transientErrors';

/**
 * Number of entities to process in parallel during bulk cloud push.
 *
 * This balances throughput (more parallel = faster) vs resource usage
 * (too many parallel requests can overwhelm the server or hit rate limits).
 *
 * 10 is a reasonable default for typical backup imports (50-200 entities).
 * Increase for faster imports on reliable connections, decrease if hitting rate limits.
 */
const BULK_PUSH_CHUNK_SIZE = 10;

/**
 * Error info passed to queue error listeners
 */
export interface SyncQueueErrorInfo {
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  error: string;
}

/**
 * A strict (restore) clear failed. `cloudCleared`: 'no' = nothing changed anywhere;
 * 'maybe' = the cloud call failed in a way that may still have cleared it; 'yes' = the
 * cloud was cleared and a later step failed (review 3.16).
 */
export class RestoreClearError extends Error {
  constructor(cause: unknown, public readonly cloudCleared: 'no' | 'maybe' | 'yes') {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'RestoreClearError';
  }
}

/**
 * Result of pushAllToCloud operation.
 * Includes counts of successfully pushed entities and tracking of failures.
 */
export interface PushAllToCloudResult {
  /** Number of successfully pushed players */
  players: number;
  /** Number of successfully pushed teams */
  teams: number;
  /** Number of successfully pushed seasons */
  seasons: number;
  /** Number of successfully pushed tournaments */
  tournaments: number;
  /** Number of successfully pushed personnel */
  personnel: number;
  /** Number of successfully pushed games */
  games: number;
  /** Whether settings were successfully pushed */
  settings: boolean;
  /** Whether warmup plan was successfully pushed */
  warmupPlan: boolean;
  /** Number of successfully pushed playtime plans */
  playtimePlans: number;
  /** Number of successfully pushed playtime plan links */
  playtimePlanLinks: number;
  /** Number of successfully pushed playtime game-sub entries */
  playtimeGameSubs: number;
  /** Number of games whose Playbook themes were pushed */
  gameThemes?: number;
  /** Training planner drills / sessions pushed */
  drills?: number;
  trainingSessions?: number;
  /** Aktiivinen aika measurements pushed (086) */
  activeTimeRecords?: number;
  /** Pelikirja own concepts pushed (089) */
  ownConcepts?: number;
  /**
   * How many of the failed items were handed to the sync queue, so the engine keeps
   * retrying them like any other unsent change (review 3.16).
   */
  requeued?: number;
  /** Tracking of failed entities */
  failures: {
    /** IDs of players that failed to push */
    players: string[];
    /** IDs of teams that failed to push */
    teams: string[];
    /** IDs of seasons that failed to push */
    seasons: string[];
    /** IDs of tournaments that failed to push */
    tournaments: string[];
    /** IDs of personnel that failed to push */
    personnel: string[];
    /** IDs of games that failed to push */
    games: string[];
    /** IDs of team rosters that failed to push */
    rosters: string[];
    /** IDs of adjustments that failed to push */
    adjustments: string[];
    /** Whether settings failed to push */
    settings: boolean;
    /** Whether warmup plan failed to push */
    warmupPlan: boolean;
    /** IDs of playtime plans that failed to push */
    playtimePlans: string[];
    /** Game IDs whose plan link failed to push */
    playtimePlanLinks: string[];
    /** Game IDs whose planned subs failed to push */
    playtimeGameSubs: string[];
    /** Game IDs whose Playbook themes failed to push */
    gameThemes?: string[];
    /** IDs of training drills / sessions that failed to push */
    drills?: string[];
    trainingSessions?: string[];
    /** IDs of Aktiivinen aika measurements that failed to push */
    activeTimeRecords?: string[];
    /** IDs of Pelikirja own concepts that failed to push */
    ownConcepts?: string[];
  };
  /**
   * Warnings about orphaned references that were fixed during push.
   * Present only if orphans were detected and fixed.
   */
  orphanWarnings?: string[];
}

/**
 * Listener for queue errors - called when an operation fails to queue for sync.
 * This allows the app layer to notify users that their change may not sync.
 */
export type SyncQueueErrorListener = (error: SyncQueueErrorInfo) => void;

/**
 * SyncedDataStore - Local-first DataStore with background cloud sync.
 *
 * All operations:
 * 1. Execute immediately on local storage (IndexedDB via LocalDataStore)
 * 2. Queue sync operation (via SyncQueue)
 * 3. Return result immediately (user sees instant save)
 *
 * The SyncEngine processes the queue in the background when online.
 */
export class SyncedDataStore implements DataStore {
  private localStore: LocalDataStore;
  private syncQueue: SyncQueue;
  private syncEngine: SyncEngine | null = null;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private queueErrorListeners: Set<SyncQueueErrorListener> = new Set();

  /**
   * Reference to the remote (cloud) DataStore for operations that need direct cloud access.
   * Set by the factory after cloud store is initialized.
   * Used by clearAllUserData() to clear both local AND cloud data.
   */
  private remoteStore: DataStore | null = null;

  /**
   * User ID for user-scoped storage.
   * If set, the underlying LocalDataStore uses a user-specific IndexedDB database.
   */
  private readonly userId?: string;

  /**
   * True after close() has been called. Prevents operations on closed store.
   */
  private closed = false;

  /**
   * Creates a new SyncedDataStore instance.
   *
   * @param userId - Optional user ID for user-scoped storage.
   *                 If provided, data is stored in database `matchops_user_{userId}`.
   *                 If omitted, uses legacy global database `MatchOpsLocal`.
   */
  constructor(userId?: string) {
    this.userId = userId;
    this.localStore = new LocalDataStore(userId);
    // Pass userId to SyncQueue for user-scoped queue database.
    // This prevents stale operations from other users appearing in the queue.
    this.syncQueue = new SyncQueue(userId);
    logger.info('[SyncedDataStore] Created', { userId: userId || '(none)' });
  }

  // ==========================================================================
  // LIFECYCLE
  // ==========================================================================

  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    // Deduplicate concurrent calls: if initialization is already in progress,
    // return the same promise so callers await the same result.
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.doInitialize();
    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  private async doInitialize(): Promise<void> {
    logger.info('[SyncedDataStore] Initializing');

    // Initialize local store first (this is the source of truth)
    await this.localStore.initialize();

    // Initialize sync queue
    await this.syncQueue.initialize();

    // Get or create the sync engine singleton
    this.syncEngine = getSyncEngine(this.syncQueue);

    // Note: The executor is NOT set here - it will be set by the factory
    // when it has the cloud store available. This allows SyncedDataStore
    // to work without a cloud connection (queue-only mode for testing).

    this.initialized = true;
    logger.info('[SyncedDataStore] Initialized');

    // Changes saved locally that could not be queued in an earlier session (review 3.9).
    if (this.userId) {
      await loadMissedSyncOps(this.userId);
      void this.replayMissedSyncOps();
    }
  }

  /** Enqueues of saves and of replayed missed changes never interleave (review 3.9). */
  private enqueueChain: Promise<unknown> = Promise.resolve();
  private enqueueSerial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.enqueueChain.then(fn, fn);
    this.enqueueChain = next.catch(() => undefined);
    return next;
  }

  /** Queue changes that missed the sync queue (review 3.9). One run at a time. Never throws. */
  private replayInFlight: Promise<void> | null = null;
  private replayMissedSyncOps(): Promise<void> {
    if (this.replayInFlight) return this.replayInFlight;
    this.replayInFlight = this.doReplayMissedSyncOps().finally(() => { this.replayInFlight = null; });
    return this.replayInFlight;
  }

  private async doReplayMissedSyncOps(): Promise<void> {
    if (!this.userId || !hasMissedSyncOps(this.userId) || !this.initialized || this.closed) return;
    try {
      const userId = this.userId;
      const replayed = await replayMissedSyncOps(userId, (op) => this.enqueueSerial(async () => {
        // Re-checked inside the serial section: a save of this entity may have
        // discarded the snapshot since the replay started.
        if (!isCurrentMissedSyncOp(userId, op)) return;
        await this.syncQueue.enqueue(op);
      }));
      if (replayed > 0) this.syncEngine?.nudge();
    } catch (error) {
      logger.warn('[SyncedDataStore] Could not replay missed changes', { error });
    }
  }

  /** The local write succeeded but the change could not be queued: keep it (review 3.9). */
  private async recordMissed(entityType: SyncEntityType, entityId: string, operation: SyncOperationType, data: unknown) {
    if (!this.userId) return;
    await recordMissedSyncOp(this.userId, { entityType, entityId, operation, data, timestamp: Date.now() });
  }

  async close(): Promise<void> {
    const closeStartTime = Date.now();
    logger.info('[SyncedDataStore] Closing', { userId: this.userId });

    // CRITICAL: Mark as closed FIRST to prevent any concurrent operations
    // This prevents race conditions where setExecutor() is called during close
    this.closed = true;

    // CRITICAL: Reset the sync engine singleton so a new engine is created for the next user.
    // Without this, the new SyncedDataStore's getSyncEngine() would return the OLD
    // instance that still references the OLD SyncQueue, causing:
    // - User B's operations go to SyncQueue B
    // - But SyncEngine processes SyncQueue A (closed/empty)
    // - Result: operations never sync
    // Note: resetSyncEngine() calls dispose() internally, which waits for in-flight ops
    // and clears listeners.
    // Note: factory.ts also calls resetSyncEngine() as a defense-in-depth fallback.
    // The double-reset is intentional: close() handles normal shutdown, factory handles
    // edge cases where close() might not complete (e.g., user switch during close).
    if (this.syncEngine) {
      logger.info('[SyncedDataStore] Resetting sync engine...');
      // Null the reference BEFORE reset to prevent race conditions where
      // setExecutor() is called on the old engine during dispose.
      // CR-H2: pass the owned engine so a stale store's late close() (after an
      // account switch already installed a new engine) doesn't dispose the new
      // user's live engine — resetSyncEngine only resets if it still owns the singleton.
      const ownedEngine = this.syncEngine;
      this.syncEngine = null;
      await resetSyncEngine({ engine: ownedEngine });
      logger.info('[SyncedDataStore] Sync engine reset', { elapsedMs: Date.now() - closeStartTime });
    }

    // Clear queue error listeners to prevent memory leaks on mode switch
    this.queueErrorListeners.clear();

    // Close local store
    logger.info('[SyncedDataStore] Closing local store...');
    await this.localStore.close();
    logger.info('[SyncedDataStore] Local store closed', { elapsedMs: Date.now() - closeStartTime });

    // An account's queue lives in its own database (matchops_sync_queue_<userId>), so
    // another user never sees it: KEEP it. Its unsent changes then go out the next time
    // this account signs in on this device. Clearing it here lost them - a coach who
    // signed out (or whose tablet someone else signed in to) with offline edits had
    // them stay local forever while the app showed "synced" (review 3.13).
    // Only the shared queue without an account (no userId) is cleared, so operations
    // queued there can never be processed for whoever signs in next (MATCHOPS-LOCAL-23).
    // Deleting an account or clearing its data still clears its queue explicitly.
    // Trade-off: kept non-game changes are last-write-wins when they go out later, so
    // they can overwrite a newer edit made elsewhere meanwhile (games are protected by
    // base versions) - follow-up 3.13b. Still better than silently losing them.
    if (!this.userId) {
      logger.info('[SyncedDataStore] Clearing the shared (no-account) sync queue...');
      await this.syncQueue.clear();
      logger.info('[SyncedDataStore] Sync queue cleared', { elapsedMs: Date.now() - closeStartTime });
    }

    // Close sync queue (releases IndexedDB connection)
    await this.syncQueue.close();

    // Close remote store if set (releases Supabase connections)
    // Without this, SupabaseDataStore instances leak on each account switch
    if (this.remoteStore) {
      logger.info('[SyncedDataStore] Closing remote store...');
      try {
        await this.remoteStore.close();
      } catch (e) {
        logger.warn('[SyncedDataStore] Error closing remote store:', e);
      }
      this.remoteStore = null;
    }

    this.initialized = false;
    logger.info('[SyncedDataStore] Closed', { totalDurationMs: Date.now() - closeStartTime });
  }

  getBackendName(): string {
    return 'synced';
  }

  async isAvailable(): Promise<boolean> {
    return this.localStore.isAvailable();
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  clearUserCaches(): void {
    // SyncedDataStore doesn't maintain its own caches.
    // LocalDataStore is called directly for all operations.
    // SyncQueue and SyncEngine manage their own state independently
    // and don't have user-specific caches to clear.
  }

  // ==========================================================================
  // SYNC ENGINE CONTROL
  // ==========================================================================

  /**
   * Set the executor that syncs operations to the cloud.
   * Called by the factory after cloud store is available.
   */
  setExecutor(executor: SyncOperationExecutor): void {
    // Guard: Prevent setting executor on closed store (race condition during user switch)
    if (this.closed) {
      logger.warn('[SyncedDataStore] Cannot set executor - store is closed (user switched?)');
      return;
    }
    if (!this.syncEngine) {
      logger.warn('[SyncedDataStore] Cannot set executor - sync engine not initialized');
      return;
    }
    logger.info('[SyncedDataStore] Setting executor on sync engine');
    this.syncEngine.setExecutor(executor);
  }

  /**
   * Set the remote (cloud) DataStore reference.
   * Called by the factory after cloud store is available.
   * This allows clearAllUserData() to clear both local AND cloud data.
   *
   * @param store - The SupabaseDataStore instance for direct cloud operations
   */
  setRemoteStore(store: DataStore): void {
    // Guard: Prevent setting remote store on closed store (race condition during user switch)
    if (this.closed) {
      logger.warn('[SyncedDataStore] Cannot set remote store - store is closed (user switched?)');
      return;
    }
    this.remoteStore = store;
    logger.info('[SyncedDataStore] Remote store set');
  }

  /**
   * Get the underlying local store for direct writes.
   * Used by conflict resolution to update local without re-queueing for sync.
   *
   * @returns The LocalDataStore instance
   */
  getLocalStore(): DataStore {
    return this.localStore;
  }

  /** Drop queued (not in-flight) changes for one entity (review 3.7; see SyncQueue). */
  async discardQueuedChanges(entityType: SyncEntityType, entityId: string): Promise<{ deleteQueued: boolean }> {
    const { removed, deleteQueued } = await this.syncQueue.discardQueuedForEntity(entityType, entityId);
    if (removed > 0) {
      logger.info('[SyncedDataStore] Discarded changes queued on an outdated copy', { entityType, entityId, removed });
    }
    return { deleteQueued };
  }

  /**
   * Whether a queued op was superseded by a newer change to its entity while in flight
   * (review 3.6b). A missing op counts as not superseded.
   */
  async isOperationSuperseded(opId: string): Promise<boolean> {
    const op = await this.syncQueue.getById(opId);
    return op?.superseded === true;
  }

  /**
   * Start the sync engine.
   * Called by the factory after executor is set.
   */
  startSync(): void {
    if (!this.syncEngine) {
      logger.warn('[SyncedDataStore] Cannot start sync - sync engine not initialized');
      return;
    }
    // DIAGNOSTIC: Log queue state before starting to help debug sync issues
    this.syncQueue.getStats().then(stats => {
      // Guard: store may have been closed while getStats() was in-flight
      if (this.closed) return;
      logger.info('[SyncedDataStore] Starting sync engine', {
        userId: this.userId || '(none)',
        queueStats: stats,
      });
    }).catch(e => {
      logger.warn('[SyncedDataStore] Could not get queue stats before start:', e);
    });
    this.syncEngine.start();
  }

  /**
   * Stop the sync engine.
   */
  stopSync(): void {
    if (this.syncEngine) {
      this.syncEngine.stop();
    }
  }

  /**
   * Get the current sync status.
   */
  async getSyncStatus(): Promise<SyncStatusInfo> {
    if (!this.syncEngine) {
      // Log when returning fallback status to aid debugging
      logger.debug('[SyncedDataStore] getSyncStatus: returning fallback (no sync engine)');
      return {
        state: 'offline',
        pendingCount: 0,
        failedCount: 0,
        lastSyncedAt: null,
        isOnline: false,
        cloudConnected: false,
      };
    }
    return this.syncEngine.getStatus();
  }

  /**
   * Subscribe to sync status changes.
   */
  onSyncStatusChange(listener: (status: SyncStatusInfo) => void): () => void {
    if (!this.syncEngine) {
      return () => {};
    }
    return this.syncEngine.onStatusChange(listener);
  }

  /**
   * Subscribe to queue error events.
   * Called when an operation fails to queue for sync (local write succeeds but sync won't happen).
   * This allows the app to notify users that their change may not sync to cloud.
   *
   * @returns Unsubscribe function
   */
  onQueueError(listener: SyncQueueErrorListener): () => void {
    this.queueErrorListeners.add(listener);
    let unsubscribed = false;
    return () => {
      if (unsubscribed) return; // Idempotent unsubscribe
      unsubscribed = true;
      this.queueErrorListeners.delete(listener);
    };
  }

  // ==========================================================================
  // PRIVATE HELPERS
  // ==========================================================================

  /**
   * Notify all queue error listeners.
   */
  private notifyQueueError(info: SyncQueueErrorInfo): void {
    for (const listener of this.queueErrorListeners) {
      try {
        listener(info);
      } catch (listenerError) {
        logger.error('[SyncedDataStore] Queue error listener threw:', listenerError);
        // Track in Sentry - listener bugs could cause sync errors to go unreported to users
        try {
          Sentry.captureException(listenerError, {
            tags: { component: 'SyncedDataStore', action: 'notifyQueueError' },
            level: 'error',
            extra: { queueErrorInfo: info },
          });
        } catch {
          // Sentry failure must not prevent other listeners from being notified
        }
      }
    }

    // Also dispatch a DOM event so UI components (e.g., page.tsx toast) can react
    // without needing to thread callbacks through hook layers
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('sync-queue-error', { detail: info }));
    }
  }

  /**
   * Queue a sync operation and nudge the engine.
   */
  private async queueSync(
    entityType: SyncEntityType,
    entityId: string,
    operation: SyncOperationType,
    data: unknown
  ): Promise<void> {
    // Guard: Skip queueing if not initialized or already closed
    // This prevents "SyncQueue not initialized" errors when saves happen before
    // the DataStore is fully ready, or after close() has been called.
    // The local write still succeeds, but won't sync.
    if (!this.initialized || this.closed) {
      logger.warn(`[SyncedDataStore] queueSync called while ${this.closed ? 'closed' : 'not initialized'}, skipping`, {
        entityType,
        entityId,
        operation,
      });
      // The LOCAL write already succeeded but will never sync - that must not
      // be silent (review finding: a flush racing close() dropped ops with no
      // user-visible signal). Same listener path as an enqueue failure.
      this.notifyQueueError({
        entityType,
        entityId,
        operation,
        error: 'Sync queue unavailable (store closing)',
      });
      await this.recordMissed(entityType, entityId, operation, data);
      return;
    }

    try {
      // Serialised with replays of missed changes, and the older missed snapshot of this
      // entity is dropped FIRST, so a replay can never send it after this newer change.
      await this.enqueueSerial(async () => {
        if (this.userId && hasMissedSyncOps(this.userId)) {
          await discardMissedSyncOp(this.userId, entityType, entityId);
        }
        await this.syncQueue.enqueue({
          entityType,
          entityId,
          operation,
          data,
          timestamp: Date.now(),
        });
      });

      // Nudge the engine to process soon
      if (this.syncEngine) {
        this.syncEngine.nudge();
      }
      // The queue works: other entities' missed changes can go in now.
      if (this.userId && hasMissedSyncOps(this.userId)) void this.replayMissedSyncOps();
    } catch (error) {
      // Local write succeeded, but failed to queue sync operation.
      // This is not fatal - log and continue. The operation will be
      // missing from sync, but local data is safe. User can trigger
      // a full sync later if needed.
      //
      // IMPORTANT: This is a data loss scenario - the change won't sync to cloud.
      // We log to Sentry and notify listeners so the app can alert the user.
      const errorMessage = error instanceof Error ? error.message : String(error);
      const context = {
        entityType,
        entityId,
        operation,
        error: errorMessage,
      };
      logger.error('[SyncedDataStore] Failed to queue sync operation', context);

      // Report to Sentry for production tracking
      try {
        Sentry.captureException(error, {
          tags: { component: 'SyncedDataStore', action: 'queueSync' },
          extra: context,
        });
      } catch {
        // Sentry failure must not prevent listener notification
      }

      // Notify listeners so the app can alert the user
      this.notifyQueueError({
        entityType,
        entityId,
        operation,
        error: errorMessage,
      });
      // Keep it, so it is queued once the queue works again (review 3.9).
      await this.recordMissed(entityType, entityId, operation, data);
    }
  }

  // ==========================================================================
  // PLAYERS (Master Roster)
  // ==========================================================================

  async getPlayers(): Promise<Player[]> {
    return this.localStore.getPlayers();
  }

  async createPlayer(player: Omit<Player, 'id'>): Promise<Player> {
    const created = await this.localStore.createPlayer(player);
    await this.queueSync('player', created.id, 'create', created);
    return created;
  }

  async updatePlayer(id: string, updates: Partial<Player>): Promise<Player | null> {
    const updated = await this.localStore.updatePlayer(id, updates);
    if (updated) {
      await this.queueSync('player', id, 'update', updated);
    }
    return updated;
  }

  async deletePlayer(id: string): Promise<boolean> {
    const affectedSessionIds = await this.trainingSessionIdsMentioning(id, 'player');
    const deleted = await this.localStore.deletePlayer(id);
    if (deleted) {
      await this.queueSync('player', id, 'delete', null);
      // LocalDataStore.deletePlayer takes the player out of training sessions
      // (attendance, station groups): send the changed sessions too.
      await this.queueChangedTrainingSessions(affectedSessionIds);
    }
    return deleted;
  }

  /** Ids of the local training sessions that mention a player / personnel member. */
  private async trainingSessionIdsMentioning(id: string, kind: 'player' | 'personnel'): Promise<string[]> {
    try {
      const sessions = await this.localStore.getTrainingSessions();
      return sessions
        .filter((s) => (kind === 'player' ? sessionWithoutPlayer(s, id) : sessionWithoutCoach(s, id)) !== null)
        .map((s) => s.id);
    } catch (error) {
      logger.warn('[SyncedDataStore] Could not read training sessions before a delete', { error });
      return [];
    }
  }

  /** Queue the current local copy of each session (after a cascade changed it). */
  private async queueChangedTrainingSessions(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
      const wanted = new Set(ids);
      for (const session of await this.localStore.getTrainingSessions()) {
        if (wanted.has(session.id)) await this.queueSync('trainingSession', session.id, 'update', session);
      }
    } catch (error) {
      logger.warn('[SyncedDataStore] Could not queue training sessions after a delete', { error });
    }
  }

  async upsertPlayer(player: Player): Promise<Player> {
    const result = await this.localStore.upsertPlayer(player);
    // Queue as 'update' — the cloud executor uses upsert for both create and update,
    // so the op type only affects queue coalescing. An upsert can target an entity
    // that ALREADY exists on the server, so it must NOT use 'create' (CREATE + DELETE
    // coalesces to nothing, silently dropping a needed delete). 'update' coalesces
    // UPDATE + DELETE → DELETE, which correctly reaches the server.
    await this.queueSync('player', player.id, 'update', result);
    return result;
  }

  // ==========================================================================
  // TEAMS
  // ==========================================================================

  async getTeams(includeArchived?: boolean): Promise<Team[]> {
    return this.localStore.getTeams(includeArchived);
  }

  async getTeamById(id: string): Promise<Team | null> {
    return this.localStore.getTeamById(id);
  }

  async createTeam(team: Omit<Team, 'id' | 'createdAt' | 'updatedAt'>): Promise<Team> {
    const created = await this.localStore.createTeam(team);
    await this.queueSync('team', created.id, 'create', created);
    return created;
  }

  async updateTeam(id: string, updates: Partial<Team>): Promise<Team | null> {
    const updated = await this.localStore.updateTeam(id, updates);
    if (updated) {
      await this.queueSync('team', id, 'update', updated);
    }
    return updated;
  }

  async deleteTeam(id: string): Promise<boolean> {
    const deleted = await this.localStore.deleteTeam(id);
    if (deleted) {
      await this.queueSync('team', id, 'delete', null);
    }
    return deleted;
  }

  async upsertTeam(team: Team): Promise<Team> {
    const result = await this.localStore.upsertTeam(team);
    // Queue as 'update' so UPDATE + DELETE coalesces to DELETE (see upsertPlayer).
    await this.queueSync('team', team.id, 'update', result);
    return result;
  }

  // ==========================================================================
  // TEAM ROSTERS
  // ==========================================================================

  async getTeamRoster(teamId: string): Promise<TeamPlayer[]> {
    return this.localStore.getTeamRoster(teamId);
  }

  async setTeamRoster(teamId: string, roster: TeamPlayer[]): Promise<void> {
    await this.localStore.setTeamRoster(teamId, roster);
    await this.queueSync('teamRoster', teamId, 'update', roster);
  }

  async getAllTeamRosters(): Promise<Record<string, TeamPlayer[]>> {
    return this.localStore.getAllTeamRosters();
  }

  // ==========================================================================
  // SEASONS
  // ==========================================================================

  async getSeasons(includeArchived?: boolean): Promise<Season[]> {
    return this.localStore.getSeasons(includeArchived);
  }

  async createSeason(
    name: string,
    extra?: Partial<Omit<Season, 'id' | 'name'>>
  ): Promise<Season> {
    const created = await this.localStore.createSeason(name, extra);
    await this.queueSync('season', created.id, 'create', created);
    return created;
  }

  async updateSeason(season: Season): Promise<Season | null> {
    const updated = await this.localStore.updateSeason(season);
    if (updated) {
      await this.queueSync('season', season.id, 'update', updated);
    }
    return updated;
  }

  async deleteSeason(id: string): Promise<boolean> {
    const linked = await this.adjustmentsLinkedTo('seasonId', id);
    const deleted = await this.localStore.deleteSeason(id);
    if (deleted) {
      await this.queueSync('season', id, 'delete', null);
      await this.queueUnlinkedAdjustments(linked, 'seasonId');
    }
    return deleted;
  }

  /** External games pointing at a season/tournament, read before it is deleted. */
  private async adjustmentsLinkedTo(field: 'seasonId' | 'tournamentId', id: string): Promise<PlayerStatAdjustment[]> {
    try {
      return [...(await this.localStore.getAllPlayerAdjustments()).values()].flat().filter((a) => a[field] === id);
    } catch (error) {
      logger.warn('[SyncedDataStore] Could not read external games before a delete - their unlink is not queued', { field, error });
      return [];
    }
  }

  /**
   * Queue the unlinked version of each external game (review 3.19). The local store
   * unlinks them; without this, an edit queued earlier (offline) still carries the
   * deleted id - the season delete syncs first and that edit is then rejected (23503).
   * The newer queued op replaces the stale one.
   */
  private async queueUnlinkedAdjustments(linked: PlayerStatAdjustment[], field: 'seasonId' | 'tournamentId'): Promise<void> {
    for (const adjustment of linked) {
      await this.queueSync('playerAdjustment', adjustment.id, 'update', { ...adjustment, [field]: undefined });
    }
  }

  async upsertSeason(season: Season): Promise<Season> {
    const result = await this.localStore.upsertSeason(season);
    // Queue as 'update' so UPDATE + DELETE coalesces to DELETE (see upsertPlayer).
    await this.queueSync('season', season.id, 'update', result);
    return result;
  }

  // ==========================================================================
  // TOURNAMENTS
  // ==========================================================================

  async getTournaments(includeArchived?: boolean): Promise<Tournament[]> {
    return this.localStore.getTournaments(includeArchived);
  }

  async createTournament(
    name: string,
    extra?: Partial<Omit<Tournament, 'id' | 'name'>>
  ): Promise<Tournament> {
    const created = await this.localStore.createTournament(name, extra);
    await this.queueSync('tournament', created.id, 'create', created);
    return created;
  }

  async updateTournament(tournament: Tournament): Promise<Tournament | null> {
    const updated = await this.localStore.updateTournament(tournament);
    if (updated) {
      await this.queueSync('tournament', tournament.id, 'update', updated);
    }
    return updated;
  }

  async deleteTournament(id: string): Promise<boolean> {
    const linked = await this.adjustmentsLinkedTo('tournamentId', id);
    const deleted = await this.localStore.deleteTournament(id);
    if (deleted) {
      await this.queueSync('tournament', id, 'delete', null);
      await this.queueUnlinkedAdjustments(linked, 'tournamentId');
    }
    return deleted;
  }

  async upsertTournament(tournament: Tournament): Promise<Tournament> {
    const result = await this.localStore.upsertTournament(tournament);
    // Queue as 'update' so UPDATE + DELETE coalesces to DELETE (see upsertPlayer).
    await this.queueSync('tournament', tournament.id, 'update', result);
    return result;
  }

  // ==========================================================================
  // PERSONNEL
  // ==========================================================================

  async getAllPersonnel(): Promise<Personnel[]> {
    return this.localStore.getAllPersonnel();
  }

  async getPersonnelById(id: string): Promise<Personnel | null> {
    return this.localStore.getPersonnelById(id);
  }

  async addPersonnelMember(
    data: Omit<Personnel, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<Personnel> {
    const created = await this.localStore.addPersonnelMember(data);
    await this.queueSync('personnel', created.id, 'create', created);
    return created;
  }

  async updatePersonnelMember(
    id: string,
    updates: Partial<Personnel>
  ): Promise<Personnel | null> {
    const updated = await this.localStore.updatePersonnelMember(id, updates);
    if (updated) {
      await this.queueSync('personnel', id, 'update', updated);
    }
    return updated;
  }

  async removePersonnelMember(id: string): Promise<boolean> {
    // Get all games BEFORE deletion to identify which ones have this personnel member
    const gamesBefore = await this.localStore.getGames();
    const affectedGameIds = Object.entries(gamesBefore)
      .filter(([, game]) => game.gamePersonnel?.includes(id))
      .map(([gameId]) => gameId);
    const affectedSessionIds = await this.trainingSessionIdsMentioning(id, 'personnel');

    const deleted = await this.localStore.removePersonnelMember(id);
    if (deleted) {
      await this.queueSync('personnel', id, 'delete', null);

      // LocalDataStore.removePersonnelMember cascades to remove this ID from all games'
      // gamePersonnel arrays. Queue those modified games for sync so the cloud stays consistent.
      for (const gameId of affectedGameIds) {
        try {
          const updatedGame = await this.localStore.getGameById(gameId);
          if (updatedGame) {
            await this.queueSync('game', gameId, 'update', updatedGame);
          }
        } catch (error) {
          logger.warn(`[SyncedDataStore] Failed to queue game ${gameId} after personnel removal:`, error);
        }
      }
      // ...and out of training sessions' coaches (session and station level).
      await this.queueChangedTrainingSessions(affectedSessionIds);
    }
    return deleted;
  }

  async upsertPersonnelMember(personnel: Personnel): Promise<Personnel> {
    const result = await this.localStore.upsertPersonnelMember(personnel);
    // Queue as 'update' so UPDATE + DELETE coalesces to DELETE (see upsertPlayer).
    await this.queueSync('personnel', personnel.id, 'update', result);
    return result;
  }

  // ==========================================================================
  // GAMES
  // ==========================================================================

  async getGames(): Promise<SavedGamesCollection> {
    return this.localStore.getGames();
  }

  async getGameById(id: string): Promise<AppState | null> {
    return this.localStore.getGameById(id);
  }

  async createGame(
    game: Partial<AppState>
  ): Promise<{ gameId: string; gameData: AppState }> {
    const result = await this.localStore.createGame(game);
    await this.queueSync('game', result.gameId, 'create', result.gameData);
    return result;
  }

  async saveGame(id: string, game: AppState): Promise<AppState> {
    // Always save to local to ensure writes are never lost.
    // Previous implementation skipped saves when isDataEqual() returned true to preserve
    // timestamps for conflict resolution. However, this caused a race condition (#343):
    // the SyncEngine could overwrite IndexedDB between the caller's state read and the
    // isDataEqual check, causing the comparison to use stale data and incorrectly skip the save.
    const saved = await this.localStore.saveGame(id, game);
    await this.queueSync('game', id, 'update', saved);
    return saved;
  }

  async saveAllGames(games: SavedGamesCollection): Promise<void> {
    await this.localStore.saveAllGames(games);

    // Queue all games in parallel - use allSettled so one failure doesn't
    // prevent other queue attempts. queueSync already logs individual errors.
    const results = await Promise.allSettled(
      Object.entries(games).map(([gameId, gameData]) =>
        this.queueSync('game', gameId, 'update', gameData)
      )
    );

    // Log summary if any failed to queue
    const failures = results.filter((r) => r.status === 'rejected');
    if (failures.length > 0) {
      logger.warn('[SyncedDataStore] Some games failed to queue for sync', {
        failed: failures.length,
        total: Object.keys(games).length,
      });
    }
  }

  async deleteGame(id: string): Promise<boolean> {
    const deleted = await this.localStore.deleteGame(id);
    if (deleted) {
      await this.queueSync('game', id, 'delete', null);
    }
    return deleted;
  }

  // ==========================================================================
  // GAME EVENTS
  // ==========================================================================

  async addGameEvent(gameId: string, event: GameEvent): Promise<AppState | null> {
    const updated = await this.localStore.addGameEvent(gameId, event);
    if (updated) {
      await this.queueSync('game', gameId, 'update', updated);
    }
    return updated;
  }

  async updateGameEvent(
    gameId: string,
    eventIndex: number,
    event: GameEvent
  ): Promise<AppState | null> {
    const updated = await this.localStore.updateGameEvent(gameId, eventIndex, event);
    if (updated) {
      await this.queueSync('game', gameId, 'update', updated);
    }
    return updated;
  }

  async removeGameEvent(
    gameId: string,
    eventIndex: number
  ): Promise<AppState | null> {
    const updated = await this.localStore.removeGameEvent(gameId, eventIndex);
    if (updated) {
      await this.queueSync('game', gameId, 'update', updated);
    }
    return updated;
  }

  // ==========================================================================
  // SETTINGS
  // ==========================================================================

  async getSettings(): Promise<AppSettings> {
    return this.localStore.getSettings();
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    // Always save and queue for sync. The previous isDataEqual optimization was removed
    // because SyncEngine can overwrite IndexedDB between the caller's read and this
    // comparison, causing legitimate changes to be silently skipped.
    await this.localStore.saveSettings(settings);
    await this.queueSync('settings', 'app', 'update', settings);
  }

  async updateSettings(updates: Partial<AppSettings>): Promise<AppSettings> {
    // Always save and queue for sync (see saveSettings comment for rationale)
    const updated = await this.localStore.updateSettings(updates);
    await this.queueSync('settings', 'app', 'update', updated);
    return updated;
  }

  // ==========================================================================
  // PLAYER ADJUSTMENTS
  // ==========================================================================

  async getPlayerAdjustments(playerId: string): Promise<PlayerStatAdjustment[]> {
    return this.localStore.getPlayerAdjustments(playerId);
  }

  async addPlayerAdjustment(
    adjustment: Omit<PlayerStatAdjustment, 'id' | 'appliedAt'> & {
      id?: string;
      appliedAt?: string;
    }
  ): Promise<PlayerStatAdjustment> {
    const created = await this.localStore.addPlayerAdjustment(adjustment);
    await this.queueSync('playerAdjustment', created.id, 'create', created);
    return created;
  }

  async upsertPlayerAdjustment(
    adjustment: Omit<PlayerStatAdjustment, 'id' | 'appliedAt'> & {
      id?: string;
      appliedAt?: string;
    }
  ): Promise<PlayerStatAdjustment> {
    const result = await this.localStore.upsertPlayerAdjustment(adjustment);
    // Queue as 'update' so UPDATE + DELETE coalesces to DELETE (see upsertPlayer).
    await this.queueSync('playerAdjustment', result.id, 'update', result);
    return result;
  }

  async updatePlayerAdjustment(
    playerId: string,
    adjustmentId: string,
    patch: Partial<PlayerStatAdjustment>
  ): Promise<PlayerStatAdjustment | null> {
    const updated = await this.localStore.updatePlayerAdjustment(
      playerId,
      adjustmentId,
      patch
    );
    if (updated) {
      await this.queueSync('playerAdjustment', adjustmentId, 'update', updated);
    }
    return updated;
  }

  async deletePlayerAdjustment(
    playerId: string,
    adjustmentId: string
  ): Promise<boolean> {
    const deleted = await this.localStore.deletePlayerAdjustment(
      playerId,
      adjustmentId
    );
    if (deleted) {
      // playerAdjustment delete requires playerId in data (composite key in cloud)
      await this.queueSync('playerAdjustment', adjustmentId, 'delete', { playerId });
    }
    return deleted;
  }

  async getAllPlayerAdjustments(): Promise<Map<string, PlayerStatAdjustment[]>> {
    return this.localStore.getAllPlayerAdjustments();
  }

  // ==========================================================================
  // WARMUP PLAN
  // ==========================================================================

  async getWarmupPlan(): Promise<WarmupPlan | null> {
    return this.localStore.getWarmupPlan();
  }

  async saveWarmupPlan(plan: WarmupPlan): Promise<boolean> {
    // Normalize once to ensure local and cloud get identical timestamps
    const normalizedPlan = normalizeWarmupPlanForSave(plan);
    const result = await this.localStore.saveWarmupPlan(normalizedPlan);
    if (result) {
      await this.queueSync('warmupPlan', 'default', 'update', normalizedPlan);
    }
    return result;
  }

  async deleteWarmupPlan(): Promise<boolean> {
    const deleted = await this.localStore.deleteWarmupPlan();
    if (deleted) {
      await this.queueSync('warmupPlan', 'default', 'delete', null);
    }
    return deleted;
  }

  // ==========================================================================
  // TIMER STATE
  // ==========================================================================

  async getTimerState(): Promise<TimerState | null> {
    return this.localStore.getTimerState();
  }

  async saveTimerState(state: TimerState): Promise<void> {
    // Timer state is ephemeral - local only, no sync needed
    return this.localStore.saveTimerState(state);
  }

  async clearTimerState(): Promise<void> {
    // Timer state is ephemeral - local only, no sync needed
    return this.localStore.clearTimerState();
  }

  // ==========================================================================
  // DATA MANAGEMENT
  // ==========================================================================

  /**
   * Push all local data directly to cloud, bypassing the sync queue.
   * Use this for bulk operations like backup import where the sync queue
   * approach would be too slow or unreliable due to network issues.
   *
   * This method:
   * 1. Pauses the sync engine to prevent queue processing
   * 2. Clears any pending operations in the queue
   * 3. Reads all local data
   * 4. Writes directly to cloud store (chunked parallel with retry)
   * 5. Resumes the sync engine
   *
   * Uses chunked parallel processing with retry for reliability:
   * - Major entities (players, teams, etc.) processed in chunks of BULK_PUSH_CHUNK_SIZE
   * - Each operation is retried up to 3 times on transient failures
   * - Failed entity IDs are tracked and returned for reporting
   *
   * **⚠️ CRITICAL: Entity Order Dependency**
   * Entities MUST be pushed in this order due to foreign key relationships:
   * 1. Players, Seasons, Tournaments, Teams, Personnel (referenced by games)
   * 2. Team rosters (references teams and players)
   * 3. Games (references all of the above)
   * 4. Settings, Warmup plan, Adjustments (independent or reference players)
   * DO NOT reorder these operations - it will cause foreign key constraint failures.
   *
   * **Assumptions:**
   * - Team rosters: Typically 1-10 per import, processed sequentially (not chunked)
   * - Player adjustments: Typically 0-20 per import, processed sequentially (not chunked)
   * If these assumptions change significantly, consider adding chunking.
   *
   * @returns Summary of what was pushed including failures
   * @throws If cloud store is not available
   */
  async pushAllToCloud(): Promise<PushAllToCloudResult> {
    if (!this.remoteStore) {
      throw new Error('Cloud store not available - cannot push to cloud');
    }

    // Store in local variable after null check to avoid repeated non-null assertions
    const remoteStore = this.remoteStore;

    const summary: PushAllToCloudResult = {
      players: 0,
      teams: 0,
      seasons: 0,
      tournaments: 0,
      personnel: 0,
      games: 0,
      settings: false,
      warmupPlan: false,
      playtimePlans: 0,
      playtimePlanLinks: 0,
      playtimeGameSubs: 0,
      gameThemes: 0,
      drills: 0,
      trainingSessions: 0,
      activeTimeRecords: 0,
      ownConcepts: 0,
      failures: {
        players: [] as string[],
        teams: [] as string[],
        seasons: [] as string[],
        tournaments: [] as string[],
        personnel: [] as string[],
        games: [] as string[],
        rosters: [] as string[],
        adjustments: [] as string[],
        settings: false,
        warmupPlan: false,
        playtimePlans: [] as string[],
        playtimePlanLinks: [] as string[],
        playtimeGameSubs: [] as string[],
        gameThemes: [] as string[],
        drills: [] as string[],
        trainingSessions: [] as string[],
        activeTimeRecords: [] as string[],
        ownConcepts: [] as string[],
      },
    };

    logger.info('[SyncedDataStore] Starting bulk push to cloud (with retry)...');

    // Pause sync engine to prevent queue processing during bulk push, then wait
    // for any in-flight op to drain (pause alone is not a barrier) so a stray
    // write can't race the queue clear below. Only resume what WE paused.
    const engine = this.syncEngine;
    const wasPaused = engine ? engine.getIsPaused() : false;
    if (engine) {
      engine.pause();
      // Best-effort barrier: if the in-flight op doesn't drain within the timeout
      // we proceed anyway — blocking the bulk push indefinitely would be worse than
      // the small residual race. waitForIdle() already logs a warning on timeout.
      const idle = await engine.waitForIdle();
      if (!idle) {
        logger.warn('[SyncedDataStore] Proceeding with bulk push despite in-flight sync (waitForIdle timed out)');
      }
    }

    try {
      // Clear sync queue - we're doing direct push instead
      await this.syncQueue.clear();
      logger.info('[SyncedDataStore] Sync queue cleared for bulk push');

      // Read all local data
      const [
        players,
        teams,
        teamRosters,
        seasons,
        tournaments,
        personnel,
        games,
        settings,
        warmupPlan,
        adjustmentsMap,
      ] = await Promise.all([
        this.localStore.getPlayers(),
        this.localStore.getTeams(true),
        this.localStore.getAllTeamRosters(),
        this.localStore.getSeasons(true),
        this.localStore.getTournaments(true),
        this.localStore.getAllPersonnel(),
        this.localStore.getGames(),
        this.localStore.getSettings(),
        this.localStore.getWarmupPlan(),
        this.localStore.getAllPlayerAdjustments(),
      ]);

      // ========================================================================
      // ORPHAN DETECTION & FIX (Safety Net for Legacy Data)
      // ========================================================================
      // Check for orphaned references in games (seasonId, tournamentId, teamId
      // pointing to entities that don't exist). Fix them to prevent FK violations.
      // Fixes are applied to BOTH local and cloud to keep them in sync.
      //
      // LIMITATION: This only runs during bulk push (import/migration), not during
      // normal incremental sync. If orphans are created between bulk pushes, they
      // won't be auto-fixed until the next import or "Re-sync from Cloud" operation.
      // This is acceptable because:
      // 1. UI now blocks deletion of entities with references (DeleteBlockedDialog)
      // 2. Incremental sync validates individual operations server-side (FK constraints)
      // 3. Users can trigger manual re-sync from Settings if needed
      // ========================================================================
      const seasonIds = new Set(seasons.map(s => s.id));
      const tournamentIds = new Set(tournaments.map(t => t.id));
      const teamIds = new Set(teams.map(t => t.id));
      const orphanWarnings: string[] = [];

      for (const [gameId, originalGame] of Object.entries(games)) {
        let game = originalGame;
        let modified = false;
        const gameLabel = `"${game.teamName} vs ${game.opponentName}" (${game.gameDate})`;

        if (game.seasonId && !seasonIds.has(game.seasonId)) {
          orphanWarnings.push(`Game ${gameLabel} had invalid season reference (${game.seasonId}) - fixed to empty`);
          game = { ...game, seasonId: '' };
          modified = true;
        }

        if (game.tournamentId && !tournamentIds.has(game.tournamentId)) {
          orphanWarnings.push(`Game ${gameLabel} had invalid tournament reference (${game.tournamentId}) - fixed to empty`);
          game = { ...game, tournamentId: '', tournamentSeriesId: '', tournamentLevel: '' };
          modified = true;
        }

        if (game.teamId && !teamIds.has(game.teamId)) {
          orphanWarnings.push(`Game ${gameLabel} had invalid team reference (${game.teamId}) - fixed to empty`);
          game = { ...game, teamId: '' };
          modified = true;
        }

        if (modified) {
          // Update local storage and games map to keep local and cloud in sync
          games[gameId] = game;
          await this.localStore.saveGame(gameId, game);
        }
      }

      // Fix orphaned team references (boundSeasonId/boundTournamentId pointing to deleted entities)
      // Build set of tournament series IDs for checking boundTournamentSeriesId
      const tournamentSeriesIds = new Set<string>();
      for (const tournament of tournaments) {
        if (tournament.series) {
          for (const series of tournament.series) {
            tournamentSeriesIds.add(series.id);
          }
        }
      }

      for (let i = 0; i < teams.length; i++) {
        let team = teams[i];
        let modified = false;

        if (team.boundSeasonId && !seasonIds.has(team.boundSeasonId)) {
          orphanWarnings.push(`Team "${team.name}" had invalid season reference (${team.boundSeasonId}) - unbound`);
          team = { ...team, boundSeasonId: '' };
          modified = true;
        }

        if (team.boundTournamentId && !tournamentIds.has(team.boundTournamentId)) {
          orphanWarnings.push(`Team "${team.name}" had invalid tournament reference (${team.boundTournamentId}) - unbound`);
          team = { ...team, boundTournamentId: '', boundTournamentSeriesId: '' };
          modified = true;
        } else if (team.boundTournamentSeriesId && !tournamentSeriesIds.has(team.boundTournamentSeriesId)) {
          orphanWarnings.push(`Team "${team.name}" had invalid series reference (${team.boundTournamentSeriesId}) - unbound`);
          team = { ...team, boundTournamentSeriesId: '' };
          modified = true;
        }

        if (modified) {
          teams[i] = team;
          await this.localStore.upsertTeam(team);
        }
      }

      // Skip rosters for teams that don't exist (orphaned rosters)
      const validRosterTeamIds = Object.keys(teamRosters).filter(teamId => teamIds.has(teamId));
      const skippedRosters = Object.keys(teamRosters).length - validRosterTeamIds.length;
      if (skippedRosters > 0) {
        orphanWarnings.push(`Skipped ${skippedRosters} roster(s) for deleted/missing teams`);
      }

      // Fix orphaned player adjustments (reference to deleted seasons/tournaments)
      // Use spread copies and update the in-memory array to keep adjustmentsMap consistent
      for (const [playerId, adjustments] of adjustmentsMap) {
        for (let i = 0; i < adjustments.length; i++) {
          let adj = adjustments[i];
          let modified = false;

          if (adj.seasonId && !seasonIds.has(adj.seasonId)) {
            orphanWarnings.push(`Player adjustment for ${playerId} had invalid season reference - fixed to empty`);
            adj = { ...adj, seasonId: '' };
            modified = true;
          }

          if (adj.tournamentId && !tournamentIds.has(adj.tournamentId)) {
            orphanWarnings.push(`Player adjustment for ${playerId} had invalid tournament reference - fixed to empty`);
            adj = { ...adj, tournamentId: '' };
            modified = true;
          }

          if (modified) {
            adjustments[i] = adj;
            await this.localStore.updatePlayerAdjustment(playerId, adj.id, adj);
          }
        }
      }

      if (orphanWarnings.length > 0) {
        logger.warn('[SyncedDataStore] Fixed orphaned references before cloud push:', orphanWarnings);
        summary.orphanWarnings = orphanWarnings;
      }

      // Push to cloud with chunked parallel processing and retry
      // Order matters: referenced entities first, then games

      // 1. Players (games reference these)
      logger.info(`[SyncedDataStore] Pushing ${players.length} players to cloud...`);
      const playerChunks = chunkArray(players, BULK_PUSH_CHUNK_SIZE);
      for (const chunk of playerChunks) {
        const results = await Promise.allSettled(
          chunk.map(player =>
            retryWithBackoff(
              () => remoteStore.upsertPlayer(player),
              { operationName: `upsertPlayer(${player.id})` }
            )
          )
        );
        for (let i = 0; i < results.length; i++) {
          if (results[i].status === 'fulfilled') {
            summary.players++;
          } else {
            summary.failures.players.push(chunk[i].id);
            logger.error(`[SyncedDataStore] Failed player ${chunk[i].id} after retries:`,
              getSafeErrorMessage((results[i] as PromiseRejectedResult).reason));
          }
        }
      }

      // 2. Seasons (games reference these)
      logger.info(`[SyncedDataStore] Pushing ${seasons.length} seasons to cloud...`);
      const seasonChunks = chunkArray(seasons, BULK_PUSH_CHUNK_SIZE);
      for (const chunk of seasonChunks) {
        const results = await Promise.allSettled(
          chunk.map(season =>
            retryWithBackoff(
              () => remoteStore.upsertSeason(season),
              { operationName: `upsertSeason(${season.id})` }
            )
          )
        );
        for (let i = 0; i < results.length; i++) {
          if (results[i].status === 'fulfilled') {
            summary.seasons++;
          } else {
            summary.failures.seasons.push(chunk[i].id);
            logger.error(`[SyncedDataStore] Failed season ${chunk[i].id} after retries:`,
              getSafeErrorMessage((results[i] as PromiseRejectedResult).reason));
          }
        }
      }

      // 3. Tournaments (games reference these)
      logger.info(`[SyncedDataStore] Pushing ${tournaments.length} tournaments to cloud...`);
      const tournamentChunks = chunkArray(tournaments, BULK_PUSH_CHUNK_SIZE);
      for (const chunk of tournamentChunks) {
        const results = await Promise.allSettled(
          chunk.map(tournament =>
            retryWithBackoff(
              () => remoteStore.upsertTournament(tournament),
              { operationName: `upsertTournament(${tournament.id})` }
            )
          )
        );
        for (let i = 0; i < results.length; i++) {
          if (results[i].status === 'fulfilled') {
            summary.tournaments++;
          } else {
            summary.failures.tournaments.push(chunk[i].id);
            logger.error(`[SyncedDataStore] Failed tournament ${chunk[i].id} after retries:`,
              getSafeErrorMessage((results[i] as PromiseRejectedResult).reason));
          }
        }
      }

      // 4. Teams (games reference these)
      logger.info(`[SyncedDataStore] Pushing ${teams.length} teams to cloud...`);
      const teamChunks = chunkArray(teams, BULK_PUSH_CHUNK_SIZE);
      for (const chunk of teamChunks) {
        const results = await Promise.allSettled(
          chunk.map(team =>
            retryWithBackoff(
              () => remoteStore.upsertTeam(team),
              { operationName: `upsertTeam(${team.id})` }
            )
          )
        );
        for (let i = 0; i < results.length; i++) {
          if (results[i].status === 'fulfilled') {
            summary.teams++;
          } else {
            summary.failures.teams.push(chunk[i].id);
            logger.error(`[SyncedDataStore] Failed team ${chunk[i].id} after retries:`,
              getSafeErrorMessage((results[i] as PromiseRejectedResult).reason));
          }
        }
      }

      // 5. Team rosters (only for teams that exist - orphaned rosters already logged above)
      // Assumption: Typically 1-10 rosters per import (one per team).
      // Sequential processing is acceptable at this scale. If imports regularly
      // include 50+ rosters, consider adding chunked parallel processing.
      logger.info(`[SyncedDataStore] Pushing ${validRosterTeamIds.length} team rosters to cloud...`);
      for (const teamId of validRosterTeamIds) {
        try {
          await retryWithBackoff(
            () => remoteStore.setTeamRoster(teamId, teamRosters[teamId]),
            { operationName: `setTeamRoster(${teamId})` }
          );
        } catch (error) {
          summary.failures.rosters.push(teamId);
          logger.error(`[SyncedDataStore] Failed roster for team ${teamId} after retries:`, getSafeErrorMessage(error));
        }
      }

      // 6. Personnel (games reference these)
      logger.info(`[SyncedDataStore] Pushing ${personnel.length} personnel to cloud...`);
      const personnelChunks = chunkArray(personnel, BULK_PUSH_CHUNK_SIZE);
      for (const chunk of personnelChunks) {
        const results = await Promise.allSettled(
          chunk.map(member =>
            retryWithBackoff(
              () => remoteStore.upsertPersonnelMember(member),
              { operationName: `upsertPersonnelMember(${member.id})` }
            )
          )
        );
        for (let i = 0; i < results.length; i++) {
          if (results[i].status === 'fulfilled') {
            summary.personnel++;
          } else {
            summary.failures.personnel.push(chunk[i].id);
            logger.error(`[SyncedDataStore] Failed personnel ${chunk[i].id} after retries:`,
              getSafeErrorMessage((results[i] as PromiseRejectedResult).reason));
          }
        }
      }

      // 7. Games (the main data - do these last as they reference other entities)
      const gameIds = Object.keys(games);
      logger.info(`[SyncedDataStore] Pushing ${gameIds.length} games to cloud...`);
      const gameIdChunks = chunkArray(gameIds, BULK_PUSH_CHUNK_SIZE);
      for (const chunk of gameIdChunks) {
        const results = await Promise.allSettled(
          chunk.map(gameId =>
            retryWithBackoff(
              () => remoteStore.saveGame(gameId, games[gameId]),
              { operationName: `saveGame(${gameId})` }
            )
          )
        );
        for (let i = 0; i < results.length; i++) {
          if (results[i].status === 'fulfilled') {
            summary.games++;
          } else {
            summary.failures.games.push(chunk[i]);
            logger.error(`[SyncedDataStore] Failed game ${chunk[i]} after retries:`,
              getSafeErrorMessage((results[i] as PromiseRejectedResult).reason));
          }
        }
      }

      // 8. Settings (single item, just retry)
      logger.info('[SyncedDataStore] Pushing settings to cloud...');
      try {
        await retryWithBackoff(
          () => remoteStore.saveSettings(settings),
          { operationName: 'saveSettings' }
        );
        summary.settings = true;
      } catch (error) {
        summary.failures.settings = true;
        logger.error('[SyncedDataStore] Failed to push settings after retries:', getSafeErrorMessage(error));
      }

      // 9. Warmup plan (single item, just retry)
      if (warmupPlan) {
        logger.info('[SyncedDataStore] Pushing warmup plan to cloud...');
        try {
          await retryWithBackoff(
            () => remoteStore.saveWarmupPlan(warmupPlan),
            { operationName: 'saveWarmupPlan' }
          );
          summary.warmupPlan = true;
        } catch (error) {
          summary.failures.warmupPlan = true;
          logger.error('[SyncedDataStore] Failed to push warmup plan after retries:', getSafeErrorMessage(error));
        }
      }

      // 10. Playing-time planner stores. Plans are self-contained blobs;
      // links + planned subs are keyed per real game (subs exist only for
      // plan-created games, i.e. the link keys).
      const [plans, planLinks] = await Promise.all([
        this.localStore.getPlaytimePlans(),
        this.localStore.getPlaytimePlanLinks(),
      ]);
      const planList = Object.values(plans);
      logger.info(`[SyncedDataStore] Pushing ${planList.length} playtime plans to cloud...`);
      for (const chunk of chunkArray(planList, BULK_PUSH_CHUNK_SIZE)) {
        const results = await Promise.allSettled(
          chunk.map(plan =>
            retryWithBackoff(
              () => remoteStore.savePlaytimePlan(plan),
              { operationName: `savePlaytimePlan(${plan.id})` }
            )
          )
        );
        for (let i = 0; i < results.length; i++) {
          if (results[i].status === 'fulfilled') {
            summary.playtimePlans++;
          } else {
            summary.failures.playtimePlans.push(chunk[i].id);
            logger.error(`[SyncedDataStore] Failed playtime plan ${chunk[i].id} after retries:`,
              getSafeErrorMessage((results[i] as PromiseRejectedResult).reason));
          }
        }
      }
      const linkEntries = Object.entries(planLinks);
      logger.info(`[SyncedDataStore] Pushing ${linkEntries.length} playtime plan links to cloud...`);
      for (const [gameId, link] of linkEntries) {
        try {
          await retryWithBackoff(
            () => remoteStore.setPlaytimePlanLink(gameId, link),
            { operationName: `setPlaytimePlanLink(${gameId})` }
          );
          summary.playtimePlanLinks++;
        } catch (error) {
          summary.failures.playtimePlanLinks.push(gameId);
          logger.error(`[SyncedDataStore] Failed playtime link for game ${gameId} after retries:`,
            getSafeErrorMessage(error));
        }
      }
      // Whole subs collection - NOT link-keyed: subs can outlive their link
      // (plan deleted, game kept) and must still reach the cloud.
      const allGameSubs = await this.localStore.getAllPlaytimeGameSubs();
      for (const [gameId, gameSubs] of Object.entries(allGameSubs)) {
        if (gameSubs.length === 0) continue;
        try {
          await retryWithBackoff(
            () => remoteStore.setPlaytimeGameSubs(gameId, gameSubs),
            { operationName: `setPlaytimeGameSubs(${gameId})` }
          );
          summary.playtimeGameSubs++;
        } catch (error) {
          summary.failures.playtimeGameSubs.push(gameId);
          logger.error(`[SyncedDataStore] Failed playtime subs for game ${gameId} after retries:`,
            getSafeErrorMessage(error));
        }
      }

      // 10b. Playbook game themes (per real game, like the planned subs).
      const allGameThemes = await this.localStore.getAllGameThemes();
      for (const [gameId, themes] of Object.entries(allGameThemes)) {
        if (themes.length === 0) continue;
        try {
          await retryWithBackoff(
            () => remoteStore.setGameThemes(gameId, themes),
            { operationName: `setGameThemes(${gameId})` }
          );
          summary.gameThemes = (summary.gameThemes ?? 0) + 1;
        } catch (error) {
          summary.failures.gameThemes?.push(gameId);
          logger.error(`[SyncedDataStore] Failed game themes for game ${gameId} after retries:`,
            getSafeErrorMessage(error));
        }
      }

      // 10c. Training planner (071): self-contained records (team / player ids are not
      // FKs). Only accounts with the training flag have any, so others make no request.
      const allDrills = await this.localStore.getDrills();
      for (const drill of allDrills) {
        try {
          await retryWithBackoff(() => remoteStore.saveDrill(drill), { operationName: `saveDrill(${drill.id})` });
          summary.drills = (summary.drills ?? 0) + 1;
        } catch (error) {
          summary.failures.drills?.push(drill.id);
          logger.error(`[SyncedDataStore] Failed drill ${drill.id} after retries:`, getSafeErrorMessage(error));
        }
      }
      const allSessions = await this.localStore.getTrainingSessions();
      for (const session of allSessions) {
        try {
          await retryWithBackoff(
            () => remoteStore.saveTrainingSession(session),
            { operationName: `saveTrainingSession(${session.id})` }
          );
          summary.trainingSessions = (summary.trainingSessions ?? 0) + 1;
        } catch (error) {
          summary.failures.trainingSessions?.push(session.id);
          logger.error(`[SyncedDataStore] Failed training session ${session.id} after retries:`,
            getSafeErrorMessage(error));
        }
      }
      // 10d. Aktiivinen aika measurements (086): self-contained like the sessions.
      const allActiveTime = await this.localStore.getActiveTimeRecords();
      for (const record of allActiveTime) {
        try {
          await retryWithBackoff(
            () => remoteStore.saveActiveTimeRecord(record),
            { operationName: `saveActiveTimeRecord(${record.id})` }
          );
          summary.activeTimeRecords = (summary.activeTimeRecords ?? 0) + 1;
        } catch (error) {
          summary.failures.activeTimeRecords?.push(record.id);
          logger.error(`[SyncedDataStore] Failed active time record ${record.id} after retries:`,
            getSafeErrorMessage(error));
        }
      }
      // 10e. Pelikirja own concepts (089): self-contained records.
      const allOwnConcepts = await this.localStore.getOwnConcepts();
      for (const record of allOwnConcepts) {
        try {
          await retryWithBackoff(
            () => remoteStore.saveOwnConcept(record),
            { operationName: `saveOwnConcept(${record.id})` }
          );
          summary.ownConcepts = (summary.ownConcepts ?? 0) + 1;
        } catch (error) {
          summary.failures.ownConcepts?.push(record.id);
          logger.error(`[SyncedDataStore] Failed own concept ${record.id} after retries:`,
            getSafeErrorMessage(error));
        }
      }

      // 11. Player adjustments
      // Assumption: Typically 0-20 adjustments per import (0-2 per player, ~10 players).
      // Sequential processing is acceptable at this scale. If imports regularly
      // include 100+ adjustments, consider adding chunked parallel processing.
      logger.info(`[SyncedDataStore] Pushing adjustments for ${adjustmentsMap.size} players to cloud...`);
      for (const [playerId, adjustments] of adjustmentsMap) {
        for (const adjustment of adjustments) {
          try {
            await retryWithBackoff(
              () => remoteStore.upsertPlayerAdjustment(adjustment),
              { operationName: `upsertPlayerAdjustment(${playerId}/${adjustment.id})` }
            );
          } catch (error) {
            summary.failures.adjustments.push(adjustment.id);
            logger.error(`[SyncedDataStore] Failed adjustment ${adjustment.id} after retries:`, getSafeErrorMessage(error));
          }
        }
      }

      // Items that failed after their retries go to the sync queue (review 3.16). The
      // queue was cleared for this bulk push, so before this they existed only on this
      // device: "Sync now" had nothing to do, the status read "synced", and they were
      // lost on a reinstall or "Re-sync from Cloud". Queued, the engine retries them.
      const f = summary.failures;
      const requeue: Array<[SyncEntityType, string, unknown]> = [];
      const byId = <T extends { id: string }>(list: T[], ids: string[], type: SyncEntityType) => {
        for (const id of ids) {
          const item = list.find((x) => x.id === id);
          if (item) requeue.push([type, id, item]);
        }
      };
      byId(players, f.players, 'player');
      byId(teams, f.teams, 'team');
      byId(seasons, f.seasons, 'season');
      byId(tournaments, f.tournaments, 'tournament');
      byId(personnel, f.personnel, 'personnel');
      for (const teamId of f.rosters) {
        if (teamRosters[teamId]) requeue.push(['teamRoster', teamId, teamRosters[teamId]]);
      }
      for (const gameId of f.games) {
        if (games[gameId]) requeue.push(['game', gameId, games[gameId]]);
      }
      const allAdjustments = [...adjustmentsMap.values()].flat();
      byId(allAdjustments, f.adjustments, 'playerAdjustment');
      if (f.settings) requeue.push(['settings', 'app', settings]);
      if (f.warmupPlan && warmupPlan) requeue.push(['warmupPlan', 'default', warmupPlan]);
      for (const id of f.playtimePlans) {
        if (plans[id]) requeue.push(['playtimePlan', id, plans[id]]);
      }
      for (const gameId of f.playtimePlanLinks) {
        if (planLinks[gameId]) requeue.push(['playtimePlanLink', gameId, planLinks[gameId]]);
      }
      for (const gameId of f.playtimeGameSubs) {
        if (allGameSubs[gameId]) requeue.push(['playtimeGameSubs', gameId, allGameSubs[gameId]]);
      }
      for (const gameId of f.gameThemes ?? []) {
        if (allGameThemes[gameId]) requeue.push(['gameThemes', gameId, allGameThemes[gameId]]);
      }
      byId(allDrills, f.drills ?? [], 'drill');
      byId(allSessions, f.trainingSessions ?? [], 'trainingSession');
      byId(allActiveTime, f.activeTimeRecords ?? [], 'activeTimeRecord');
      byId(allOwnConcepts, f.ownConcepts ?? [], 'ownConcept');
      for (const [type, id, data] of requeue) {
        // queueSync never throws; a change it cannot queue is kept as a missed op (3.9).
        await this.queueSync(type, id, 'update', data);
      }
      summary.requeued = requeue.length;

      // Log summary
      const totalFailures = countPushFailures(summary.failures);
      if (totalFailures > 0) {
        logger.warn('[SyncedDataStore] Bulk push completed with failures:', {
          ...summary,
          totalFailures,
        });
      } else {
        logger.info('[SyncedDataStore] Bulk push to cloud complete - all succeeded', summary);
      }

      return summary;
    } finally {
      // Resume only if we were the ones who paused it (don't un-pause an engine
      // that an outer operation had already paused).
      if (engine && !wasPaused) {
        engine.resume();
      }
    }
  }

  /**
   * Clear the account's data, local and cloud.
   *
   * `requireCloud` (backup restore, review 3.16): the cloud must be cleared, and it is
   * cleared FIRST - if it cannot be (no connection, or the cloud store is not
   * attached), this throws with NOTHING changed on the device. Without it, a restore
   * emptied the device, kept going, and the old cloud data stayed behind to come back
   * later. Other callers (factory reset) keep clearing the device even when the cloud
   * fails.
   */
  async clearAllUserData(options: { requireCloud?: boolean } = {}): Promise<void> {
    if (options.requireCloud && !this.remoteStore) {
      throw new NetworkError('Cloud is not available - nothing was cleared');
    }
    // Changes that missed the queue belong to the data being cleared (review 3.9).
    if (this.userId && !options.requireCloud) await clearMissedSyncOps(this.userId);
    // Pause sync engine (not stop) so new operations can be queued after clear.
    // Stopping the engine prevents nudge() from triggering processing,
    // which breaks backup import flow where operations are queued after clear.
    const engine = this.syncEngine;
    const wasRunning = engine?.isEngineRunning() ?? false;
    const wasPaused = engine ? engine.getIsPaused() : false;
    if (engine) {
      engine.pause();
      // Barrier: wait for any in-flight op to drain before clearing, so a stray
      // write can't land in the just-cleared local/cloud store. Best-effort —
      // proceed on timeout rather than hang the clear (waitForIdle logs a warning).
      const idle = await engine.waitForIdle();
      if (!idle) {
        logger.warn('[SyncedDataStore] Proceeding with data clear despite in-flight sync (waitForIdle timed out)');
      }
      logger.info('[SyncedDataStore] Sync engine paused and idle, proceeding with data clear');
    }

    if (options.requireCloud) {
      try {
        // Before the cloud may change: see forgetSeenCloudIds.
        if (this.userId) {
          const { forgetSeenCloudIds } = await import('@/services/reverseMigrationService');
          await forgetSeenCloudIds(this.userId);
        }
        let cloudCleared: RestoreClearError['cloudCleared'] = 'no';
        try {
          logger.info('[SyncedDataStore] Clearing remote (cloud) data first...');
          await this.remoteStore!.clearAllUserData();
          cloudCleared = 'yes';
          if (this.userId) await clearMissedSyncOps(this.userId);
          await this.syncQueue.clear();
          await this.localStore.clearAllUserData();
        } catch (error) {
          // Offline before anything was sent (SupabaseDataStore's checkOnline): the
          // cloud is certainly unchanged. Anything else may have cleared it despite the
          // failure (a lost reply). Matching the message errs safe: unrecognised means
          // 'maybe', i.e. "repeat the restore", never a false "nothing changed".
          // (The seen-in-cloud record is already forgotten either way; that only makes
          // the next sync record ids again, which is harmless.)
          if (cloudCleared === 'no' && !(error instanceof NetworkError && /offline/i.test(error.message))) {
            cloudCleared = 'maybe';
          }
          throw new RestoreClearError(error, cloudCleared);
        }
        logger.info('[SyncedDataStore] All user data cleared (cloud first, then local)');
        return;
      } finally {
        if (wasRunning && !wasPaused && engine) engine.resume();
      }
    }

    // Clear the sync queue (pending operations will be discarded)
    await this.syncQueue.clear();

    // Try to clear cloud data first (while we still have auth/connection)
    // If cloud clear fails (e.g., AbortError on Chrome Mobile), we still
    // clear local data so the user isn't stuck with an unrecoverable state.
    let cloudError: unknown = null;
    if (this.remoteStore) {
      try {
        logger.info('[SyncedDataStore] Clearing remote (cloud) data...');
        await this.remoteStore.clearAllUserData();
        logger.info('[SyncedDataStore] Remote data cleared');
      } catch (error) {
        cloudError = error;
        logger.warn('[SyncedDataStore] Failed to clear remote data, continuing with local clear:', error);
      }
    }

    // Always clear local data, even if cloud clear failed
    await this.localStore.clearAllUserData();

    if (cloudError) {
      // Do NOT resume sync engine — cloud state is inconsistent (local empty, cloud has old data).
      // Let the caller handle the error and decide when to resume.
      logger.warn('[SyncedDataStore] Local data cleared but cloud clear failed - sync engine stays paused');
      throw cloudError;
    }

    // Resume sync engine only if everything succeeded, it was running, and WE
    // paused it (don't un-pause an engine an outer operation had already paused).
    if (wasRunning && !wasPaused && engine) {
      engine.resume();
      logger.info('[SyncedDataStore] Sync engine resumed after data clear');
    }

    logger.info('[SyncedDataStore] All user data cleared (local and cloud)');
  }

  // ==========================================================================
  // ENTITY REFERENCE CHECKS
  // Delegate to local store - reference checks are against local data
  // ==========================================================================

  async getSeasonReferences(seasonId: string): Promise<EntityReferences> {
    return this.localStore.getSeasonReferences(seasonId);
  }

  async getTournamentReferences(tournamentId: string): Promise<EntityReferences> {
    return this.localStore.getTournamentReferences(tournamentId);
  }

  // ==========================================================================
  // PLAYING-TIME PLANNER
  // Local-first like everything else: reads are local, writes land locally
  // and queue a background push. The local store stamps updatedAt, so the
  // queued payload carries the timestamp per-plan LWW relies on.
  // ==========================================================================

  async getPlaytimePlans(): Promise<PlaytimePlanCollection> {
    return this.localStore.getPlaytimePlans();
  }

  async savePlaytimePlan(plan: PlaytimePlan): Promise<PlaytimePlan | null> {
    const saved = await this.localStore.savePlaytimePlan(plan);
    if (saved) {
      await this.queueSync('playtimePlan', saved.id, 'update', saved);
    }
    return saved;
  }

  async deletePlaytimePlan(id: string): Promise<boolean> {
    const deleted = await this.localStore.deletePlaytimePlan(id);
    if (deleted) {
      await this.queueSync('playtimePlan', id, 'delete', null);
    }
    return deleted;
  }

  async getPlaytimePlanLinks(): Promise<PlanLinksCollection> {
    return this.localStore.getPlaytimePlanLinks();
  }

  async setPlaytimePlanLink(gameId: string, link: PlanLink): Promise<boolean> {
    const ok = await this.localStore.setPlaytimePlanLink(gameId, link);
    if (ok) {
      await this.queueSync('playtimePlanLink', gameId, 'update', link);
    }
    return ok;
  }

  async deletePlaytimePlanLink(gameId: string): Promise<boolean> {
    const ok = await this.localStore.deletePlaytimePlanLink(gameId);
    if (ok) {
      await this.queueSync('playtimePlanLink', gameId, 'delete', null);
    }
    return ok;
  }

  async deletePlaytimePlanLinksForPlan(planId: string): Promise<boolean> {
    const ok = await this.localStore.deletePlaytimePlanLinksForPlan(planId);
    if (ok) {
      // Delete-for-plan rides the link entity with the plan id in the payload
      // (the executor routes on data.planId); entityId is namespaced so it can
      // never coalesce with a single game's link op.
      await this.queueSync('playtimePlanLink', `plan:${planId}`, 'delete', { planId });
    }
    return ok;
  }

  async getPlaytimeGameSubs(gameId: string): Promise<PlannedGameSub[]> {
    return this.localStore.getPlaytimeGameSubs(gameId);
  }

  async getAllPlaytimeGameSubs(): Promise<GameSubsCollection> {
    return this.localStore.getAllPlaytimeGameSubs();
  }

  async setPlaytimeGameSubs(gameId: string, subs: PlannedGameSub[]): Promise<boolean> {
    const ok = await this.localStore.setPlaytimeGameSubs(gameId, subs);
    if (ok) {
      await this.queueSync('playtimeGameSubs', gameId, 'update', subs);
    }
    return ok;
  }

  async getGameThemes(gameId: string): Promise<GameTheme[]> {
    return this.localStore.getGameThemes(gameId);
  }

  async getAllGameThemes(): Promise<GameThemesCollection> {
    return this.localStore.getAllGameThemes();
  }

  async setGameThemes(gameId: string, themes: GameTheme[]): Promise<boolean> {
    const ok = await this.localStore.setGameThemes(gameId, themes);
    if (ok) {
      // The stored (cleaned) list, so the cloud gets exactly what is local.
      const stored = await this.localStore.getGameThemes(gameId);
      await this.queueSync('gameThemes', gameId, stored.length > 0 ? 'update' : 'delete', stored.length > 0 ? stored : null);
    }
    return ok;
  }

  async deleteGameThemes(gameId: string): Promise<boolean> {
    const ok = await this.localStore.deleteGameThemes(gameId);
    if (ok) {
      await this.queueSync('gameThemes', gameId, 'delete', null);
    }
    return ok;
  }

  /**
   * Club layer (migration 070): server-owned and read-only, so it is read
   * straight from the cloud store - never written locally or queued. With no
   * remote store (not set up / signed out) there is no club data.
   */
  async getClubAccess(): Promise<ClubAccess> {
    if (!this.remoteStore) return emptyClubAccess();
    return this.remoteStore.getClubAccess();
  }

  /** Club layer (migration 072): read from the cloud, like getClubAccess. */
  async getClubCoaches(clubId: string): Promise<ClubCoach[]> {
    if (!this.remoteStore) return [];
    return this.remoteStore.getClubCoaches(clubId);
  }

  async deletePlaytimeGameSubs(gameId: string): Promise<boolean> {
    const ok = await this.localStore.deletePlaytimeGameSubs(gameId);
    if (ok) {
      await this.queueSync('playtimeGameSubs', gameId, 'delete', null);
    }
    return ok;
  }

  // ==========================================================================
  // TRAINING PLANNER
  // Local-first: reads are local; a write lands locally (which stamps
  // updatedAt) and queues the stored record for the background push. Queued as
  // 'update' so UPDATE + DELETE coalesces to DELETE (see upsertPlayer).
  // ==========================================================================

  async getDrills(): Promise<Drill[]> {
    return this.localStore.getDrills();
  }

  async saveDrill(drill: Drill): Promise<Drill> {
    const saved = await this.localStore.saveDrill(drill);
    await this.queueSync('drill', saved.id, 'update', saved);
    return saved;
  }

  async deleteDrill(id: string): Promise<boolean> {
    const deleted = await this.localStore.deleteDrill(id);
    if (deleted) {
      await this.queueSync('drill', id, 'delete', null);
    }
    return deleted;
  }

  async getTrainingSessions(range?: TrainingSessionRange): Promise<TrainingSession[]> {
    return this.localStore.getTrainingSessions(range);
  }

  async saveTrainingSession(session: TrainingSession): Promise<TrainingSession> {
    const saved = await this.localStore.saveTrainingSession(session);
    await this.queueSync('trainingSession', saved.id, 'update', saved);
    return saved;
  }

  async deleteTrainingSession(id: string): Promise<boolean> {
    const deleted = await this.localStore.deleteTrainingSession(id);
    if (deleted) {
      await this.queueSync('trainingSession', id, 'delete', null);
    }
    return deleted;
  }

  async getActiveTimeRecords(): Promise<ActiveTimeRecord[]> {
    return this.localStore.getActiveTimeRecords();
  }

  async saveActiveTimeRecord(record: ActiveTimeRecord): Promise<ActiveTimeRecord> {
    const saved = await this.localStore.saveActiveTimeRecord(record);
    await this.queueSync('activeTimeRecord', saved.id, 'update', saved);
    return saved;
  }

  async deleteActiveTimeRecord(id: string): Promise<boolean> {
    const deleted = await this.localStore.deleteActiveTimeRecord(id);
    if (deleted) {
      await this.queueSync('activeTimeRecord', id, 'delete', null);
    }
    return deleted;
  }

  // Pelikirja own concepts (089): local first, then queued like the drills.
  async getOwnConcepts(): Promise<OwnConcept[]> {
    return this.localStore.getOwnConcepts();
  }

  async saveOwnConcept(record: OwnConcept): Promise<OwnConcept> {
    const saved = await this.localStore.saveOwnConcept(record);
    await this.queueSync('ownConcept', saved.id, 'update', saved);
    return saved;
  }

  async getDeletedOwnConceptTitles(): Promise<Record<string, string>> {
    return this.localStore.getDeletedOwnConceptTitles();
  }

  async deleteOwnConcept(id: string): Promise<boolean> {
    const deleted = await this.localStore.deleteOwnConcept(id);
    if (deleted) {
      await this.queueSync('ownConcept', id, 'delete', null);
    }
    return deleted;
  }

  async getTeamReferences(teamId: string): Promise<EntityReferences> {
    return this.localStore.getTeamReferences(teamId);
  }
}
