/**
 * Sync Queue Type Definitions
 *
 * Types for the local-first sync system. Operations are queued in IndexedDB
 * and processed by the SyncEngine when online.
 *
 * @see docs/03-active-plans/local-first-sync-plan.md
 */

/**
 * Entity types that can be synced to cloud.
 * Maps to DataStore method categories.
 *
 * NOTE: `timerState` is intentionally excluded - it's ephemeral UI recovery state
 * that is updated every second while a game timer runs. It's device-specific and
 * would cause sync conflicts if the same game is open on multiple devices.
 *
 * Game duration data IS synced via the 'game' entity - the game object contains:
 * - completedIntervalDurations: actual time played per period
 * - gameEvents with timestamps: detailed timing of all events
 * - totalGameTimeSeconds: computed total time
 * This covers post-game analysis needs without syncing ephemeral timer state.
 */
export type SyncEntityType =
  | 'player'
  | 'team'
  | 'game'
  | 'season'
  | 'tournament'
  | 'personnel'
  | 'settings' // Note: delete not supported - settings always exist
  | 'teamRoster' // Note: delete clears roster (sets empty array)
  | 'playerAdjustment' // Note: delete requires playerId in data (composite key)
  | 'warmupPlan'
  | 'playtimePlan' // Playing-time planner: one op per plan (opaque blob)
  | 'playtimePlanLink' // Keyed per real game; delete with data.planId = delete-for-plan
  | 'playtimeGameSubs' // Keyed per real game (planned subs array)
  | 'gameThemes' // Playbook themes, keyed per real game (array; [] / delete clears)
  | 'drill' // Training planner: one of the coach's drills (whole record)
  | 'trainingSession' // Training planner: one session (whole record incl. blocks + attendance)
  | 'activeTimeRecord' // Aktiivinen aika: one measurement (whole record; session_id is not a FK)
  | 'ownConcept'; // Pelikirja: one own concept (whole record)

/**
 * Types of sync operations.
 */
export type SyncOperationType = 'create' | 'update' | 'delete';

/**
 * Status of a sync operation in the queue.
 */
export type SyncOperationStatus = 'pending' | 'syncing' | 'failed';

/**
 * A single sync operation stored in the queue.
 *
 * Operations are persisted in IndexedDB and survive app restarts.
 * The SyncEngine processes them in order when online.
 */
export interface SyncOperation {
  /** Unique identifier for this operation (UUID) */
  id: string;

  /** Type of entity being synced */
  entityType: SyncEntityType;

  /** ID of the entity being synced */
  entityId: string;

  /** Type of operation (create/update/delete) */
  operation: SyncOperationType;

  /** Full entity data for create/update operations */
  data: unknown;

  /** Timestamp when the user action occurred (ms since epoch). Used for conflict resolution (last-write-wins). */
  timestamp: number;

  /** Current status of the operation */
  status: SyncOperationStatus;

  /** Number of sync attempts made */
  retryCount: number;

  /**
   * Whether this entity's change may have been sent (review 3.20): set when the op is
   * sent, kept through resets ("Retry failed" clears lastAttempt/retryCount) and
   * through a merge with a newer edit, which starts a fresh op. A create that was sent
   * may exist on the server even though its reply was lost, so a later delete must
   * still be sent, not cancelled with it. false = queued by this version and not sent
   * yet; undefined = an op from an older version (treated as possibly sent).
   */
  attempted?: boolean;

  /** Maximum retry attempts before giving up */
  maxRetries: number;

  /** Error message from last failed attempt */
  lastError?: string;

  /** Timestamp of last sync attempt (ms since epoch) */
  lastAttempt?: number;

  /** Timestamp when the queue entry was created (ms since epoch). Preserved during deduplication. */
  createdAt: number;

  /**
   * Set while this operation is in flight ('syncing') and a newer change to the same
   * entity was queued as a separate operation. The newer one carries newer data, so
   * if this one fails or is interrupted it is dropped instead of retried - a retry
   * would replay this older snapshot over the newer one (review 3.6).
   */
  superseded?: boolean;

  /**
   * Consecutive connection failures (review 3.8). They set the retry backoff but never
   * use up maxRetries: a save made with bad signal must still reach the cloud once the
   * connection works, without the coach having to press "retry".
   */
  networkFailures?: number;
}

/**
 * Input for creating a new sync operation.
 * ID, status, retryCount, and createdAt are set automatically.
 */
export type SyncOperationInput = Omit<
  SyncOperation,
  'id' | 'status' | 'retryCount' | 'maxRetries' | 'createdAt'
>;

/**
 * Sync status states for UI display.
 */
export type SyncStatusState =
  | 'synced'    // All operations synced successfully
  | 'syncing'   // Currently processing queue
  | 'pending'   // Has operations waiting (offline or between syncs)
  | 'error'     // Has failed operations that need attention
  | 'offline';  // No network connection

/**
 * Sync status information for UI components.
 */
export interface SyncStatusInfo {
  /** Current sync state */
  state: SyncStatusState;

  /** Number of pending operations */
  pendingCount: number;

  /** Number of failed operations */
  failedCount: number;

  /** Timestamp of last successful sync (ms since epoch), null if never synced */
  lastSyncedAt: number | null;

  /** Whether the device is currently online */
  isOnline: boolean;

  /** True if failed to reset stale operations on startup - some operations may be stuck */
  hasStaleResetFailure?: boolean;

  /**
   * Whether the cloud executor is connected and ready to sync.
   * False during initial load (local-first: cloud setup is async/background).
   * True once cloud store is initialized and executor is set on the engine.
   */
  cloudConnected?: boolean;

  /**
   * Whether sync is manually paused by the user.
   * When paused, operations are still queued but not processed until resumed.
   */
  isPaused?: boolean;

  /** Whether sync is paused due to repeated auth failures (session expired) */
  hasAuthFailure?: boolean;

  /** Whether sync is paused due to server overload (503s) - circuit breaker active */
  hasServerFailure?: boolean;
}

/**
 * Queue statistics for monitoring.
 */
export interface SyncQueueStats {
  /** Number of pending operations */
  pending: number;

  /** Number of operations currently syncing */
  syncing: number;

  /** Number of failed operations */
  failed: number;

  /** Total operations in queue */
  total: number;

  /** Oldest operation timestamp (ms since epoch), null if queue empty */
  oldestTimestamp: number | null;
}

/**
 * Result of a conflict resolution.
 */
export interface ConflictResolution {
  /** Which version won (local or cloud) */
  winner: 'local' | 'cloud';

  /** Entity type involved */
  entityType: SyncEntityType;

  /** Entity ID involved */
  entityId: string;

  /** Local timestamp */
  localTimestamp: number;

  /** Cloud timestamp */
  cloudTimestamp: number;
}

/**
 * Events emitted by the SyncEngine.
 */
export interface SyncEngineEvents {
  /** Emitted when sync status changes */
  statusChange: (status: SyncStatusState) => void;

  /** Emitted when a conflict is resolved */
  conflictResolved: (resolution: ConflictResolution) => void;

  /** Emitted when an operation fails after max retries */
  operationFailed: (operation: SyncOperation) => void;

  /** Emitted when an operation succeeds */
  operationSuccess: (operation: SyncOperation) => void;

  /** Emitted when online status changes */
  onlineChange: (isOnline: boolean) => void;
}

/**
 * Configuration for the SyncEngine.
 */
export interface SyncEngineConfig {
  /** Interval between automatic sync attempts (ms). Default: 30000 (30s) */
  syncIntervalMs: number;

  /** Maximum retry attempts per operation. Default: 10 */
  maxRetries: number;

  /** Base delay for exponential backoff (ms). Default: 1000 (1s) */
  backoffBaseMs: number;

  /** Maximum backoff delay (ms). Default: 300000 (5 min) */
  backoffMaxMs: number;

  /** Batch size for processing queue. Default: 10 */
  batchSize: number;
}

/**
 * Default SyncEngine configuration.
 */
export const DEFAULT_SYNC_CONFIG: SyncEngineConfig = {
  syncIntervalMs: 30000,      // 30 seconds
  maxRetries: 10,
  backoffBaseMs: 1000,        // 1 second
  backoffMaxMs: 300000,       // 5 minutes
  batchSize: 10,
};

/**
 * Error codes specific to sync operations.
 */
export enum SyncErrorCode {
  /** Network unavailable */
  OFFLINE = 'SYNC_OFFLINE',

  /** Server returned error */
  SERVER_ERROR = 'SYNC_SERVER_ERROR',

  /** Conflict detected during sync */
  CONFLICT = 'SYNC_CONFLICT',

  /** Operation data invalid */
  INVALID_DATA = 'SYNC_INVALID_DATA',

  /** Authentication required */
  AUTH_REQUIRED = 'SYNC_AUTH_REQUIRED',

  /** Queue storage error */
  QUEUE_ERROR = 'SYNC_QUEUE_ERROR',

  /** Max retries exceeded */
  MAX_RETRIES = 'SYNC_MAX_RETRIES',

  /** IndexedDB quota exceeded */
  QUOTA_EXCEEDED = 'SYNC_QUOTA_EXCEEDED',

  /** Sync engine or queue not initialized */
  NOT_INITIALIZED = 'SYNC_NOT_INITIALIZED',
}

/**
 * Custom error class for sync-related errors.
 */
export class SyncError extends Error {
  constructor(
    public readonly code: SyncErrorCode,
    message: string,
    public readonly cause?: Error
  ) {
    super(message);
    this.name = 'SyncError';

    // Maintain proper stack trace in V8 environments
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, SyncError);
    }
  }
}
