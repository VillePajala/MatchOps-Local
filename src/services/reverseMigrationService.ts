/**
 * Reverse Migration Service - Cloud to Local Data Migration
 *
 * Handles migration from Supabase (cloud mode) to IndexedDB (local mode).
 * This allows users to downgrade from cloud sync while keeping their data.
 *
 * CRITICAL PRINCIPLES:
 * 1. Cloud data is READ during migration
 * 2. Local writes use upserts - safe to retry, handles duplicates
 * 3. Verification required - migration not "complete" until counts verified
 * 4. Cloud deletion is OPTIONAL and happens AFTER successful download
 * 5. Mode switch happens AFTER successful verification
 *
 * Part of Phase 4 Supabase implementation (PR #11).
 *
 * @see docs/03-active-plans/pr11-reverse-migration-plan.md
 */

import { LocalDataStore } from '@/datastore/LocalDataStore';
import type { GameSubsCollection } from '@/utils/playtimePlanner/gameSubs';
import type { GameThemesCollection } from '@/playbook/gameThemeTypes';
import { hasCachedAccountFeature } from '@/hooks/useAccountFeatures';
import { mergeRunsAfterRefusedWrite, type Drill, type TrainingSession } from '@/training/types';
import type { ActiveTimeRecord } from '@/training/activeTime';
import { OWN_PLAYBOOK_ID, type OwnConcept } from '@/playbook/ownConcepts';
import { CONTENT_ENTITY_TABLES, CRITICAL_RECORD_KINDS, type ContentEntityTable } from '@/datastore/syncedEntities';
import { PLAYBOOK_FEATURE } from '@/playbook/feature';
import type { PlaytimePlanCollection } from '@/utils/playtimePlanner/types';
import type { PlanLinksCollection } from '@/utils/playtimePlanner/planLinks';
import { SupabaseDataStore, type CloudEntityIds, type TrainingEntityIds, type SyncCheckedTable } from '@/datastore/SupabaseDataStore';
import { getGameBaseVersion, setGameBaseVersion } from '@/datastore/gameBaseVersions';
import { getAuthService } from '@/datastore/factory';
import { NetworkError, AuthError } from '@/interfaces/DataStoreErrors';
import type { Player, Team, TeamPlayer, Season, Tournament, Personnel, SavedGamesCollection, PlayerStatAdjustment, AppSettings } from '@/types';
import type { WarmupPlan } from '@/types/warmupPlan';
import { disableCloudMode, clearCloudAccountInfo, updateCloudAccountInfo } from '@/config/backendConfig';
import logger from '@/utils/logger';
import { isTransientStorageError, TRANSIENT_STORAGE_OPEN_MESSAGE } from '@/utils/storageFactory';
import { collectStorageDiagnostics } from '@/utils/storage';
import { AGE_GROUPS } from '@/config/gameOptions';
import * as Sentry from '@sentry/nextjs';

// =============================================================================
// TIMESTAMP COMPARISON HELPERS
// =============================================================================

/**
 * Compare two ISO timestamps and determine if source is newer than destination.
 * Used for timestamp-based conflict resolution (newer version wins).
 *
 * @param sourceTimestamp - ISO timestamp of the source entity (e.g., from cloud)
 * @param destTimestamp - ISO timestamp of the destination entity (e.g., from local)
 * @returns true if source is newer than dest, false otherwise
 */
function isNewer(sourceTimestamp: string | undefined, destTimestamp: string | undefined): boolean {
  // If source has no timestamp, it's not newer
  if (!sourceTimestamp) return false;
  // If dest has no timestamp, source is considered newer
  if (!destTimestamp) return true;

  const sourceTime = new Date(sourceTimestamp).getTime();
  const destTime = new Date(destTimestamp).getTime();

  // Handle invalid/corrupted timestamps safely
  const sourceInvalid = isNaN(sourceTime);
  const destInvalid = isNaN(destTime);

  if (sourceInvalid && destInvalid) {
    // Both timestamps corrupted - keep local version (safer tie-break)
    logger.warn('[reverseMigration] Both timestamps invalid, keeping local version', {
      sourceTimestamp,
      destTimestamp,
    });
    return false;
  }
  if (sourceInvalid) {
    // Cloud timestamp corrupted - keep local version
    logger.warn('[reverseMigration] Source timestamp invalid, keeping local version', {
      sourceTimestamp,
    });
    return false;
  }
  if (destInvalid) {
    // Local timestamp corrupted - use cloud version
    logger.warn('[reverseMigration] Destination timestamp invalid, using source version', {
      destTimestamp,
    });
    return true;
  }

  return sourceTime > destTime;
}

/**
 * Check if an entity should be written based on timestamp comparison.
 * Returns true if:
 * - Destination doesn't exist (existingTimestamp is undefined)
 * - Source is newer than destination
 *
 * @param sourceTimestamp - ISO timestamp of the source entity
 * @param existingTimestamp - ISO timestamp of the existing destination entity, or undefined if not exists
 */
function shouldWriteBasedOnTimestamp(
  sourceTimestamp: string | undefined,
  existingTimestamp: string | undefined
): boolean {
  // If destination doesn't exist, always write
  if (!existingTimestamp) return true;
  // Otherwise, only write if source is newer
  return isNewer(sourceTimestamp, existingTimestamp);
}

// =============================================================================
// REVERSE MIGRATION CRASH RECOVERY
// =============================================================================

/**
 * SessionStorage key for tracking reverse-migration-in-progress state.
 * Persists across page reloads (same tab) but not tab close — prevents stale flags.
 * If the page reloads during reverse migration, this flag signals the UI
 * to show a "migration may be incomplete, retry?" message.
 *
 * Mirrors the pattern in migrationService.ts for forward (local→cloud) migrations.
 */
const REVERSE_MIGRATION_IN_PROGRESS_KEY = 'matchops_reverse_migration_in_progress';

function setReverseMigrationInProgress(): void {
  try {
    sessionStorage.setItem(REVERSE_MIGRATION_IN_PROGRESS_KEY, Date.now().toString());
  } catch {
    // sessionStorage unavailable (private browsing) — non-critical
  }
}

function clearReverseMigrationInProgress(): void {
  try {
    sessionStorage.removeItem(REVERSE_MIGRATION_IN_PROGRESS_KEY);
  } catch {
    // sessionStorage unavailable — non-critical
  }
}

/**
 * Check if a previous reverse migration was interrupted (page reload during migration).
 * Returns true if reverse migration was in progress when the page last reloaded.
 */
export function wasReverseMigrationInterrupted(): boolean {
  try {
    return sessionStorage.getItem(REVERSE_MIGRATION_IN_PROGRESS_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Clear the interrupted reverse migration flag (call after user acknowledges or retries).
 */
export function clearInterruptedReverseMigrationFlag(): void {
  clearReverseMigrationInProgress();
}

// =============================================================================
// TYPES
// =============================================================================

/**
 * Reverse migration progress stages.
 */
export type ReverseMigrationStage =
  | 'preparing'
  | 'downloading'
  | 'saving'
  | 'verifying'
  | 'deleting'
  | 'complete'
  | 'error';

/**
 * Progress information during reverse migration.
 */
export interface ReverseMigrationProgress {
  stage: ReverseMigrationStage;
  progress: number; // 0-100
  currentEntity?: string;
  message?: string;
  error?: string;
}

/**
 * Counts of migrated entities.
 */
export interface ReverseMigrationCounts {
  /** Playtime planner entries hydrated (optional: hydration path only). */
  playtimePlans?: number;
  playtimePlanLinks?: number;
  playtimeGameSubs?: number;
  /** Games whose Playbook themes were written locally (optional, like the planner counts). */
  gameThemes?: number;
  /** Training planner records written locally (optional, like the planner counts). */
  drills?: number;
  trainingSessions?: number;
  /** Aktiivinen aika measurements written locally (086). */
  activeTimeRecords?: number;
  /** Pelikirja own concepts written locally (089). */
  ownConcepts?: number;
  players: number;
  teams: number;
  /** Count of player-team assignments (roster entries), not number of teams with rosters */
  teamRosters: number;
  seasons: number;
  tournaments: number;
  games: number;
  personnel: number;
  playerAdjustments: number;
  warmupPlan: boolean;
  settings: boolean;
}

/**
 * Result of reverse migration operation.
 */
export interface ReverseMigrationResult {
  success: boolean;
  downloaded: ReverseMigrationCounts;
  errors: string[];
  warnings: string[];
  cloudDeleted: boolean;
}

/**
 * Progress callback type.
 */
export type ReverseMigrationProgressCallback = (progress: ReverseMigrationProgress) => void;

/**
 * Reverse migration mode.
 * - 'keep-cloud': Download data but keep cloud copy
 * - 'delete-cloud': Download data then delete from cloud
 */
export type ReverseMigrationMode = 'keep-cloud' | 'delete-cloud';

/**
 * Result of checking if user has cloud data.
 * Distinguishes between "no data" and "check failed".
 */
export interface CloudDataCheckResult {
  /** Whether user has data in cloud (only valid if checkFailed is false) */
  hasData: boolean;
  /** Whether the check itself failed (network error, auth expired, etc.) */
  checkFailed: boolean;
  /** Error message if check failed */
  error?: string;
}

/**
 * Tracks an individual entity that failed to save during migration.
 */
export interface EntitySaveFailure {
  /** Type of entity that failed */
  entityType: 'player' | 'team' | 'teamRoster' | 'season' | 'tournament' | 'personnel' | 'game' | 'adjustment' | 'warmupPlan' | 'settings' | 'playtimePlan' | 'drill' | 'trainingSession' | 'activeTimeRecord' | 'ownConcept';
  /** ID of the entity (if available) */
  entityId?: string;
  /** Display name for the entity (for user-friendly error messages) */
  entityName?: string;
  /** Error message */
  error: string;
}

/**
 * Result of saving data to local storage.
 */
interface SaveToLocalResult {
  counts: ReverseMigrationCounts;
  failures: EntitySaveFailure[];
}

/**
 * Cloud data snapshot for reverse migration.
 */
interface CloudDataSnapshot {
  players: Player[];
  teams: Team[];
  teamRosters: Map<string, TeamPlayer[]>; // teamId -> roster
  seasons: Season[];
  tournaments: Tournament[];
  personnel: Personnel[];
  games: SavedGamesCollection;
  playerAdjustments: Map<string, PlayerStatAdjustment[]>; // playerId -> adjustments
  warmupPlan: WarmupPlan | null;
  settings: AppSettings | null;
  playtimePlans: PlaytimePlanCollection;
  playtimePlanLinks: PlanLinksCollection;
  playtimeGameSubs: GameSubsCollection;
  /** Playbook game themes (best effort: {} when they could not be read). */
  gameThemes: GameThemesCollection;
  /**
   * Training planner (071). Always read, whatever the Treenit UI switch says, and
   * required: a failed read fails the download, so "delete cloud" never removes
   * sessions that were not saved here. Empty when the account has none.
   */
  drills: Drill[];
  trainingSessions: TrainingSession[];
  /** Aktiivinen aika measurements (086): read like the training planner, required. */
  activeTimeRecords: ActiveTimeRecord[];
  /** Pelikirja own concepts (089): the coach's own work, required like the training planner. */
  ownConcepts: OwnConcept[];
}

// =============================================================================
// CONSTANTS
// =============================================================================

/**
 * User-facing messages for reverse migration states.
 * UI components should use i18n translation keys to display these.
 */
export const REVERSE_MIGRATION_MESSAGES = {
  PREPARING: 'Preparing download...',
  DOWNLOADING: 'Downloading from cloud...',
  SAVING: 'Saving to local storage...',
  VERIFYING: 'Verifying download...',
  DELETING: 'Deleting cloud data...',
  SUCCESS: 'Download complete! Your data is now stored locally.',
  SUCCESS_DELETED: 'Download complete! Cloud data has been deleted.',
  NETWORK_ERROR: 'Network error during download. Please try again.',
  VERIFICATION_FAILED: 'Download completed but verification failed. Please retry.',
} as const;

/**
 * Progress ranges for each stage (percentage).
 */
export const REVERSE_PROGRESS_RANGES = {
  PREPARING: { start: 0, end: 5 },
  DOWNLOADING: { start: 5, end: 50 },
  SAVING: { start: 50, end: 85 },
  VERIFYING: { start: 85, end: 95 },
  DELETING: { start: 95, end: 100 },
} as const;

/**
 * Maximum number of failure details to include in results.
 */
const MAX_FAILURES_TO_REPORT = 5;

/**
 * Entity names used in progress reporting.
 */
const REVERSE_MIGRATION_ENTITY_NAMES = {
  PLAYERS: 'players',
  TEAMS: 'teams',
  TEAM_ROSTERS: 'team rosters',
  SEASONS: 'seasons',
  TOURNAMENTS: 'tournaments',
  PERSONNEL: 'personnel',
  GAMES: 'games',
  ADJUSTMENTS: 'adjustments',
  WARMUP_PLAN: 'warmup plan',
  SETTINGS: 'settings',
  DRILLS: 'drills',
  TRAINING_SESSIONS: 'training sessions',
  ACTIVE_TIME_RECORDS: 'active time records',
  OWN_CONCEPTS: 'own concepts',
} as const;

const REVERSE_MIGRATION_ENTITY_ORDER = [
  REVERSE_MIGRATION_ENTITY_NAMES.PLAYERS,
  REVERSE_MIGRATION_ENTITY_NAMES.TEAMS,
  REVERSE_MIGRATION_ENTITY_NAMES.TEAM_ROSTERS,
  REVERSE_MIGRATION_ENTITY_NAMES.SEASONS,
  REVERSE_MIGRATION_ENTITY_NAMES.TOURNAMENTS,
  REVERSE_MIGRATION_ENTITY_NAMES.PERSONNEL,
  REVERSE_MIGRATION_ENTITY_NAMES.GAMES,
  REVERSE_MIGRATION_ENTITY_NAMES.ADJUSTMENTS,
  REVERSE_MIGRATION_ENTITY_NAMES.WARMUP_PLAN,
  REVERSE_MIGRATION_ENTITY_NAMES.SETTINGS,
  REVERSE_MIGRATION_ENTITY_NAMES.DRILLS,
  REVERSE_MIGRATION_ENTITY_NAMES.TRAINING_SESSIONS,
  REVERSE_MIGRATION_ENTITY_NAMES.ACTIVE_TIME_RECORDS,
  REVERSE_MIGRATION_ENTITY_NAMES.OWN_CONCEPTS,
] as const;

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Check for save tracking inconsistency between expected and actual counts.
 * This catches silent failures where saveToLocal thought it succeeded but didn't track correctly.
 *
 * @param entityType - The type of entity being checked (e.g., 'player', 'team', 'game')
 * @param expected - Expected count from cloud data
 * @param savedCount - Number successfully saved
 * @param failures - List of failures to count matching entity type
 * @returns Error message if inconsistent, null if counts match
 */
function checkSaveTrackingConsistency(
  entityType: string,
  expected: number,
  savedCount: number,
  failures: EntitySaveFailure[]
): string | null {
  const failureCount = failures.filter(f => f.entityType === entityType).length;
  const actual = savedCount + failureCount;
  if (actual !== expected) {
    const msg = `Save tracking inconsistency: ${actual} ${entityType}s tracked (saved: ${savedCount}, failed: ${failureCount}) but ${expected} expected`;
    logger.error('[ReverseMigrationService] ' + msg);
    // Track in Sentry - this indicates a code bug in the migration logic
    // Wrap in try/catch - Sentry failure must not change function behavior
    try {
      Sentry.captureMessage(msg, {
        level: 'error',
        tags: { component: 'ReverseMigrationService', action: 'saveTrackingCheck' },
        extra: { entityType, expected, savedCount, failureCount, actual },
      });
    } catch {
      // Sentry failure is acceptable - function must return warning message
    }
    return msg;
  }
  return null;
}

// =============================================================================
// MIGRATION LOCK (Promise Deduplication Pattern)
// =============================================================================

/**
 * Prevents concurrent reverse migrations using Promise deduplication.
 *
 * Pattern: Store the in-flight Promise so concurrent callers wait for the
 * same result instead of getting an error. This matches the pattern used
 * in migrationService.ts, SupabaseDataStore.initialize(), and
 * SupabaseAuthService.initialize().
 *
 * Why Promise > boolean flag:
 * - Boolean: Concurrent call #2 gets "already in progress" error, must retry
 * - Promise: Concurrent call #2 waits and gets the same result as call #1
 *
 * The promise is reset to null in finally block, so next call starts fresh.
 */
let reverseMigrationPromise: Promise<ReverseMigrationResult> | null = null;

/**
 * Check if a reverse migration is currently in progress.
 */
export function isReverseMigrationRunning(): boolean {
  return reverseMigrationPromise !== null;
}

// =============================================================================
// MAIN MIGRATION FUNCTION
// =============================================================================

/**
 * Migrate all data from cloud (Supabase) to local (IndexedDB).
 *
 * Process:
 * 1. Download all data from Supabase
 * 2. Save to IndexedDB
 * 3. Verify counts match
 * 4. Optionally delete cloud data
 * 5. Switch to local mode
 *
 * @param onProgress - Callback for progress updates
 * @param mode - 'keep-cloud' or 'delete-cloud'
 * @param userId - Authenticated user's ID for user-scoped local storage.
 *   REQUIRED so that downloaded data lands in `matchops_user_{userId}`
 *   instead of the legacy shared `MatchOpsLocal` database.
 * @returns Migration result with counts and status
 */
export async function migrateCloudToLocal(
  onProgress: ReverseMigrationProgressCallback,
  mode: ReverseMigrationMode = 'keep-cloud',
  userId?: string
): Promise<ReverseMigrationResult> {
  // Promise deduplication: if migration is already in progress, wait for it
  // This is safer than returning an error because concurrent callers get the
  // actual result instead of having to implement retry logic
  //
  // NOTE: Concurrent callers will NOT receive progress callbacks - only the first
  // caller's onProgress function is used. Concurrent callers receive the final
  // result when the migration completes. This is acceptable because:
  // 1. Concurrent calls are rare (user double-clicking, navigation)
  // 2. The result is what matters, not the progress display
  if (reverseMigrationPromise) {
    logger.info('[ReverseMigrationService] Reverse migration already in progress, waiting for completion (progress callbacks will not be received)');
    return reverseMigrationPromise;
  }

  // Start new migration and store the promise
  reverseMigrationPromise = performReverseMigration(onProgress, mode, userId);

  try {
    return await reverseMigrationPromise;
  } finally {
    // Reset promise so next call starts fresh
    reverseMigrationPromise = null;
  }
}

/**
 * Internal reverse migration implementation.
 * Separated from migrateCloudToLocal to enable Promise deduplication pattern.
 */
async function performReverseMigration(
  onProgress: ReverseMigrationProgressCallback,
  mode: ReverseMigrationMode,
  userId?: string
): Promise<ReverseMigrationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  let cloudDeleted = false;
  let cloudStore: SupabaseDataStore | null = null;
  let localStore: LocalDataStore | null = null;

  // Safe progress callback that won't throw
  const safeProgress = (progress: ReverseMigrationProgress) => {
    try {
      onProgress(progress);
    } catch (e) {
      logger.warn('[ReverseMigrationService] Progress callback threw error:', e);
      // Track in Sentry - callback failures could indicate UI bugs
      // Wrap in nested try/catch so Sentry failure doesn't defeat purpose of safeProgress
      try {
        Sentry.captureException(e, {
          tags: { component: 'ReverseMigrationService', action: 'progressCallback' },
          level: 'warning',
          extra: { stage: progress.stage, progress: progress.progress },
        });
      } catch {
        // Sentry failure is acceptable - migration must continue
      }
    }
  };

  // Set crash recovery flag before starting
  setReverseMigrationInProgress();

  try {
    // Check network connectivity
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      logger.warn('[ReverseMigrationService] Reverse migration aborted: No network connectivity');
      throw new NetworkError('Cannot download while offline. Please check your connection.');
    }

    // Step 1: Prepare
    safeProgress({ stage: 'preparing', progress: REVERSE_PROGRESS_RANGES.PREPARING.start, message: REVERSE_MIGRATION_MESSAGES.PREPARING });

    cloudStore = new SupabaseDataStore();
    await cloudStore.initialize();

    // Refresh session before long operation to ensure we have a valid token.
    // Reverse migrations can take minutes for large datasets.
    const authService = await getAuthService();
    try {
      const session = await authService.refreshSession();
      if (!session) {
        logger.warn('[ReverseMigrationService] Session refresh returned null');
        throw new NetworkError('Session expired. Please sign in again and retry.');
      }
      logger.debug('[ReverseMigrationService] Session refreshed successfully before migration');
    } catch (refreshError) {
      if (refreshError instanceof NetworkError) throw refreshError;
      const errorMsg = refreshError instanceof Error ? refreshError.message : 'Unknown error';
      logger.warn('[ReverseMigrationService] Failed to refresh session:', errorMsg);
      throw new NetworkError(`Session refresh failed: ${errorMsg}. Please sign in again.`);
    }

    localStore = new LocalDataStore(userId);
    await localStore.initialize();

    // Step 2: Download from cloud
    safeProgress({ stage: 'downloading', progress: REVERSE_PROGRESS_RANGES.DOWNLOADING.start, message: REVERSE_MIGRATION_MESSAGES.DOWNLOADING });

    // Strict only when the cloud will be deleted: keeping it, a game that cannot be
    // loaded is not lost (review 3.17).
    // The training planner's drills and sessions are always downloaded (Treenit is
    // released to everyone): they are data, never gated by a UI switch, so a
    // "delete cloud" can never clear practices this device did not download.
    const cloudData = await downloadFromCloud(cloudStore, safeProgress, {
      requireAllGames: mode === 'delete-cloud',
    });

    // Step 3: Save to local
    safeProgress({ stage: 'saving', progress: REVERSE_PROGRESS_RANGES.SAVING.start, message: REVERSE_MIGRATION_MESSAGES.SAVING });

    const { counts: savedCounts, failures: saveFailures } = await saveToLocal(cloudData, localStore, safeProgress);

    // Cross-check: savedCounts + failures should equal cloud data counts
    // This catches silent failures where saveToLocal thought it succeeded but didn't track correctly
    // These are treated as ERRORS (not warnings) because they indicate a code bug in the migration
    const playerError = checkSaveTrackingConsistency('player', cloudData.players.length, savedCounts.players, saveFailures);
    if (playerError) errors.push(playerError);

    const teamError = checkSaveTrackingConsistency('team', cloudData.teams.length, savedCounts.teams, saveFailures);
    if (teamError) errors.push(teamError);

    const gameError = checkSaveTrackingConsistency('game', Object.keys(cloudData.games).length, savedCounts.games, saveFailures);
    if (gameError) errors.push(gameError);

    // Report save failures as errors (critical failures for important data types)
    // or warnings (for less critical data like adjustments)
    if (saveFailures.length > 0) {
      const criticalFailures = saveFailures.filter(f => CRITICAL_RECORD_KINDS.includes(f.entityType));
      const otherFailures = saveFailures.filter(f => !CRITICAL_RECORD_KINDS.includes(f.entityType));

      // Report critical failures as errors
      for (const failure of criticalFailures.slice(0, MAX_FAILURES_TO_REPORT)) {
        errors.push(`Failed to save ${failure.entityType} "${failure.entityName || failure.entityId}": ${failure.error}`);
      }
      if (criticalFailures.length > MAX_FAILURES_TO_REPORT) {
        errors.push(`... and ${criticalFailures.length - MAX_FAILURES_TO_REPORT} more critical failures`);
      }

      // Report other failures as warnings
      for (const failure of otherFailures.slice(0, MAX_FAILURES_TO_REPORT)) {
        warnings.push(`Failed to save ${failure.entityType} "${failure.entityName || failure.entityId}": ${failure.error}`);
      }
      if (otherFailures.length > MAX_FAILURES_TO_REPORT) {
        warnings.push(`... and ${otherFailures.length - MAX_FAILURES_TO_REPORT} more non-critical failures`);
      }
    }

    // Step 4: Verify
    safeProgress({ stage: 'verifying', progress: REVERSE_PROGRESS_RANGES.VERIFYING.start, message: REVERSE_MIGRATION_MESSAGES.VERIFYING });

    const verificationResult = await verifyReverseMigration(cloudData, localStore);
    if (verificationResult.warnings.length > 0) {
      warnings.push(...verificationResult.warnings);
    }
    if (!verificationResult.success) {
      errors.push('Verification failed: Local counts do not match downloaded data');
    }

    // Check for critical save failures that should prevent success
    const hasCriticalSaveFailures = saveFailures.some(f => CRITICAL_RECORD_KINDS.includes(f.entityType));

    // Step 5: Switch to local mode FIRST (before deleting cloud data)
    // CRITICAL: We switch mode BEFORE deleting cloud data to prevent a scenario where:
    // - Cloud deletion succeeds (cloud data gone)
    // - Mode switch fails
    // - User is stuck in cloud mode with no cloud data
    // By switching first, if mode switch fails, cloud data is preserved as backup.
    let modeSwitch = false;
    const canSwitchMode = verificationResult.success && !hasCriticalSaveFailures;

    if (!canSwitchMode) {
      // Don't switch to local mode - local data is incomplete
      logger.warn('[ReverseMigrationService] Not switching to local mode: verification failed or critical save failures occurred');
      warnings.push(
        'Mode switch skipped: Local data may be incomplete. Your data remains in cloud mode. ' +
        'Please retry the migration to ensure all data is saved locally before switching.'
      );
    } else {
      const switchResult = disableCloudMode();
      modeSwitch = switchResult.success;
      if (!switchResult.success) {
        // Mode switch failure is an error - the migration goal was not achieved
        // Include the detailed error message from the switch result
        const detail = switchResult.message || 'Unknown error.';
        errors.push(`Failed to switch to local mode. ${detail} Your data was downloaded but the app is still in cloud mode. Please go to Settings and disable cloud sync manually.`);
      }
    }

    // Step 6: Delete cloud data if requested (only AFTER successful mode switch)
    // This ensures user has working local mode before we delete their cloud backup
    if (mode === 'delete-cloud' && modeSwitch) {
      safeProgress({ stage: 'deleting', progress: REVERSE_PROGRESS_RANGES.DELETING.start, message: REVERSE_MIGRATION_MESSAGES.DELETING });

      try {
        // Last guard before an irreversible delete (review 3.17): EVERY item the cloud
        // holds must now be on this device, compared by id (getAllEntityIds is complete
        // or throws). A count could match while a cloud item is missing, e.g. when the
        // device already held local-only items.
        // Types without id lists (team rosters, playtime plans/links/subs, warmup plan,
        // settings) are covered by their save results: ANY item that failed to save
        // locally means the cloud may hold its only copy.
        if (saveFailures.length > 0) {
          throw new Error(`${saveFailures.length} items could not be saved on this device`);
        }
        // Only cloud ⊆ device is required: items that exist only on the device are fine.
        const missing = await cloudItemsMissingLocally(cloudStore, localStore);
        if (missing.length > 0) {
          // Ids to the log only - the reason is shown to the user.
          logger.warn('[ReverseMigrationService] Cloud items missing locally - cloud kept', { missing: missing.slice(0, 20) });
          throw new Error(`${missing.length} cloud items are not on this device`);
        }
        await cloudStore.clearAllUserData();
        cloudDeleted = true;
        clearCloudAccountInfo();
        logger.info('[ReverseMigrationService] Cloud data deleted successfully');
      } catch (deleteError) {
        const errorMsg = deleteError instanceof Error ? deleteError.message : 'Unknown error';
        // Mode switch already succeeded, so user is in local mode. Cloud data deletion failed
        // but this is non-critical - they can delete it later from settings.
        warnings.push(`Failed to delete cloud data: ${errorMsg}. You are now in local mode, but your data still exists in the cloud. You can delete it later from Settings > Cloud Account.`);
        logger.error('[ReverseMigrationService] Failed to delete cloud data:', deleteError);
      }
    } else if (mode === 'delete-cloud' && !modeSwitch && canSwitchMode) {
      // Mode switch failed but data was valid - don't delete cloud data, it's the user's only backup
      warnings.push('Cloud data was NOT deleted because mode switch failed. Your cloud data is preserved as backup.');
    } else if (mode === 'delete-cloud' && hasCriticalSaveFailures) {
      warnings.push('Cloud data was NOT deleted because some entities failed to save locally. Please retry the migration.');
    } else if (mode === 'keep-cloud') {
      // Update cloud account info to indicate data still exists
      const updateSuccess = updateCloudAccountInfo({ hasCloudData: true, lastSyncedAt: new Date().toISOString() });
      if (!updateSuccess) {
        // Non-critical: UI display may be stale but data is safe
        logger.warn('[ReverseMigrationService] Could not update cloud account info display');
      }
    }

    // Determine overall success: verification passed AND mode switched AND no critical save failures
    // Note: In delete-cloud mode, cloud deletion failure is non-critical if mode switch succeeded.
    // User is safely in local mode; cloud data can be deleted later from Settings.
    const overallSuccess = verificationResult.success && modeSwitch && !hasCriticalSaveFailures;

    // Complete
    const message = cloudDeleted ? REVERSE_MIGRATION_MESSAGES.SUCCESS_DELETED : REVERSE_MIGRATION_MESSAGES.SUCCESS;
    safeProgress({ stage: 'complete', progress: 100, message });

    logger.info('[ReverseMigrationService] Reverse migration completed', { savedCounts, success: overallSuccess, failureCount: saveFailures.length });

    return {
      success: overallSuccess,
      downloaded: savedCounts,
      errors,
      warnings,
      cloudDeleted,
    };

  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : 'Unknown error occurred';
    logger.error('[ReverseMigrationService] Reverse migration failed:', error);

    safeProgress({
      stage: 'error',
      progress: 0,
      message: REVERSE_MIGRATION_MESSAGES.NETWORK_ERROR,
      error: errorMsg,
    });

    return {
      success: false,
      downloaded: createEmptyCounts(),
      errors: [errorMsg],
      warnings,
      cloudDeleted: false,
    };

  } finally {
    // Clear crash recovery flag — migration completed (successfully or with error)
    clearReverseMigrationInProgress();

    // Clean up resources
    // Note: Migration lock (reverseMigrationPromise) is reset in the wrapper function
    if (cloudStore) {
      try {
        await cloudStore.close();
      } catch (e) {
        logger.warn('[ReverseMigrationService] Error closing cloudStore:', e);
      }
    }
    // Not closed, for the reason given in hydrateLocalFromCloud's cleanup.
  }
}

// =============================================================================
// HELPER: DOWNLOAD FROM CLOUD
// =============================================================================

/** Cloud items (by type:id) that are not in the local store - review 3.17. */
async function cloudItemsMissingLocally(
  cloudStore: SupabaseDataStore,
  localStore: LocalDataStore,
): Promise<string[]> {
  const cloud = await cloudStore.getAllEntityIds();
  const [players, teams, seasons, tournaments, personnel, games, adjustments] = await Promise.all([
    localStore.getPlayers(),
    localStore.getTeams(true),
    localStore.getSeasons(true),
    localStore.getTournaments(true),
    localStore.getAllPersonnel(),
    localStore.getGames(),
    localStore.getAllPlayerAdjustments(),
  ]);
  const local: Record<keyof typeof cloud, Set<string>> = {
    players: new Set(players.map((x) => x.id)),
    teams: new Set(teams.map((x) => x.id)),
    seasons: new Set(seasons.map((x) => x.id)),
    tournaments: new Set(tournaments.map((x) => x.id)),
    personnel: new Set(personnel.map((x) => x.id)),
    games: new Set(Object.keys(games)),
    playerAdjustments: new Set([...adjustments.values()].flat().map((x) => x.id)),
  };
  const missing: string[] = [];
  for (const type of Object.keys(cloud) as Array<keyof typeof cloud>) {
    for (const id of cloud[type]) if (!local[type].has(id)) missing.push(`${type}:${id}`);
  }
  // Training planner (always: never gated by the Treenit UI switch).
  const [cloudTraining, drills, sessions, measurements, ownConcepts] = await Promise.all([
    cloudStore.getTrainingEntityIds(),
    localStore.getDrills(),
    localStore.getTrainingSessions(),
    localStore.getActiveTimeRecords(),
    localStore.getOwnConcepts(),
  ]);
  const localDrills = new Set(drills.map((x) => x.id));
  const localSessions = new Set(sessions.map((x) => x.id));
  const localMeasurements = new Set(measurements.map((x) => x.id));
  for (const id of cloudTraining.drills) if (!localDrills.has(id)) missing.push(`drills:${id}`);
  for (const id of cloudTraining.trainingSessions) if (!localSessions.has(id)) missing.push(`trainingSessions:${id}`);
  for (const id of cloudTraining.activeTimeRecords) if (!localMeasurements.has(id)) missing.push(`activeTimeRecords:${id}`);
  const localOwnConcepts = new Set(ownConcepts.map((x) => x.id));
  for (const id of cloudTraining.ownConcepts) if (!localOwnConcepts.has(id)) missing.push(`ownConcepts:${id}`);
  return missing;
}

async function downloadFromCloud(
  cloudStore: SupabaseDataStore,
  onProgress: ReverseMigrationProgressCallback,
  options: { requireAllGames?: boolean } = {},
): Promise<CloudDataSnapshot> {
  const { start, end } = REVERSE_PROGRESS_RANGES.DOWNLOADING;
  const range = end - start;
  // 12 top-level progress steps (note: team rosters and player adjustments also fetch within loops)
  const stepCount = 12;

  let step = 0;
  const reportProgress = (fraction = 1, entityName?: string) => {
    const clamped = Math.max(0, Math.min(1, fraction));
    const progress = start + ((step + clamped) / stepCount) * range;
    onProgress({ stage: 'downloading', progress, currentEntity: entityName ?? getEntityName(step + 1) });
  };

  const completeStep = (entityName?: string) => {
    reportProgress(1, entityName);
    step++;
  };

  // Download all entities
  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.PLAYERS);
  const players = await cloudStore.getPlayers();
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.PLAYERS);

  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.TEAMS);
  const teams = await cloudStore.getTeams(true); // includeDeleted=true for full backup
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.TEAMS);

  // Get team rosters
  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.TEAM_ROSTERS);
  const teamRosters = new Map<string, TeamPlayer[]>();
  const teamCount = teams.length;
  for (let index = 0; index < teamCount; index++) {
    const team = teams[index];
    const roster = await cloudStore.getTeamRoster(team.id);
    teamRosters.set(team.id, roster);
    if (teamCount > 0) {
      reportProgress(
        (index + 1) / teamCount,
        `${REVERSE_MIGRATION_ENTITY_NAMES.TEAM_ROSTERS} (${index + 1}/${teamCount})`
      );
    }
  }
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.TEAM_ROSTERS);

  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.SEASONS);
  const seasons = await cloudStore.getSeasons(true);
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.SEASONS);

  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.TOURNAMENTS);
  const tournaments = await cloudStore.getTournaments(true);
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.TOURNAMENTS);

  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.PERSONNEL);
  const personnel = await cloudStore.getAllPersonnel();
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.PERSONNEL);

  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.GAMES);
  // Complete or nothing when the cloud copy will be deleted (review 3.17): a partial
  // download used to pass verification against itself.
  const games = await cloudStore.getGames({ requireAll: options.requireAllGames === true });
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.GAMES);

  // Get all player adjustments in a single batch operation (avoids N+1 queries)
  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.ADJUSTMENTS);
  const playerAdjustments = await cloudStore.getAllPlayerAdjustments();
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.ADJUSTMENTS);

  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.WARMUP_PLAN);
  const warmupPlan = await cloudStore.getWarmupPlan();
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.WARMUP_PLAN);

  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.SETTINGS);
  const settings = await cloudStore.getSettings();

  // Playtime planner stores (plans + links + planned subs per linked game)
  const playtimePlans = await cloudStore.getPlaytimePlans();
  const playtimePlanLinks = await cloudStore.getPlaytimePlanLinks();
  // Whole collection - subs can outlive their link (plan deleted, game kept).
  const playtimeGameSubs = await cloudStore.getAllPlaytimeGameSubs();
  // Playbook game themes: best effort. A theme selection is quick to redo and
  // must never fail the whole switch to local (nor would an older database
  // without the game_themes table).
  let gameThemes: GameThemesCollection = {};
  try {
    gameThemes = await cloudStore.getAllGameThemes();
  } catch (err) {
    logger.warn('[ReverseMigration] Could not read game themes; continuing without them', {
      error: err instanceof Error ? err.message : 'Unknown error',
    });
  }
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.SETTINGS);

  // Training planner: always read (data paths are never gated by the Treenit UI
  // switch); a failed read fails the download (see the snapshot). Own progress
  // steps (r32), so the screen names them.
  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.DRILLS);
  const drills = await cloudStore.getDrills();
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.DRILLS);
  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.TRAINING_SESSIONS);
  const trainingSessions = await cloudStore.getTrainingSessions();
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.TRAINING_SESSIONS);
  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.ACTIVE_TIME_RECORDS);
  const activeTimeRecords = await cloudStore.getActiveTimeRecords();
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.ACTIVE_TIME_RECORDS);
  reportProgress(0, REVERSE_MIGRATION_ENTITY_NAMES.OWN_CONCEPTS);
  const ownConcepts = await cloudStore.getOwnConcepts();
  completeStep(REVERSE_MIGRATION_ENTITY_NAMES.OWN_CONCEPTS);

  return {
    players,
    teams,
    teamRosters,
    seasons,
    tournaments,
    personnel,
    games,
    playerAdjustments,
    warmupPlan,
    settings,
    playtimePlans,
    playtimePlanLinks,
    playtimeGameSubs,
    gameThemes,
    drills,
    trainingSessions,
    activeTimeRecords,
    ownConcepts,
  };
}

function getEntityName(step: number): string {
  return REVERSE_MIGRATION_ENTITY_ORDER[step - 1] || 'data';
}

// =============================================================================
// HELPER: SAVE TO LOCAL
// =============================================================================

/** How many of the cloud's records this device holds (by id). */
function countHeld(cloud: ReadonlyArray<{ id: string }>, local: ReadonlyArray<{ id: string }>): number {
  const held = new Set(local.map((r) => r.id));
  return cloud.filter((r) => held.has(r.id)).length;
}

async function saveToLocal(
  data: CloudDataSnapshot,
  localStore: LocalDataStore,
  onProgress: ReverseMigrationProgressCallback
): Promise<SaveToLocalResult> {
  const { start, end } = REVERSE_PROGRESS_RANGES.SAVING;
  const range = end - start;
  // 12 top-level progress steps (individual entities save within loops per step)
  const stepCount = 12;

  let step = 0;
  const progressStep = (entityName: string) => {
    step++;
    const progress = start + (step / stepCount) * range;
    onProgress({ stage: 'saving', progress, currentEntity: entityName });
  };

  const counts: ReverseMigrationCounts = createEmptyCounts();
  const failures: EntitySaveFailure[] = [];

  // Save players (upsert: insert if new, update if exists)
  for (const player of data.players) {
    try {
      await localStore.upsertPlayer(player);
      counts.players++;
    } catch (err) {
      failures.push({
        entityType: 'player',
        entityId: player.id,
        entityName: player.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[ReverseMigration] Failed to save player ${player.id}:`, err);
    }
  }
  progressStep('players');

  // Save teams (upsert)
  for (const team of data.teams) {
    try {
      await localStore.upsertTeam(team);
      counts.teams++;
    } catch (err) {
      failures.push({
        entityType: 'team',
        entityId: team.id,
        entityName: team.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[ReverseMigration] Failed to save team ${team.id}:`, err);
    }
  }
  progressStep('teams');

  // Save team rosters
  for (const [teamId, roster] of data.teamRosters) {
    try {
      await localStore.setTeamRoster(teamId, roster);
      counts.teamRosters += roster.length;
    } catch (err) {
      failures.push({
        entityType: 'teamRoster',
        entityId: teamId,
        entityName: `Roster for team ${teamId}`,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[ReverseMigration] Failed to save team roster ${teamId}:`, err);
    }
  }
  progressStep('team rosters');

  // Save seasons (upsert)
  for (const season of data.seasons) {
    try {
      await localStore.upsertSeason(season);
      counts.seasons++;
    } catch (err) {
      failures.push({
        entityType: 'season',
        entityId: season.id,
        entityName: season.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[ReverseMigration] Failed to save season ${season.id}:`, err);
    }
  }
  progressStep('seasons');

  // Save tournaments (upsert)
  for (const tournament of data.tournaments) {
    try {
      await localStore.upsertTournament(tournament);
      counts.tournaments++;
    } catch (err) {
      failures.push({
        entityType: 'tournament',
        entityId: tournament.id,
        entityName: tournament.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[ReverseMigration] Failed to save tournament ${tournament.id}:`, err);
    }
  }
  progressStep('tournaments');

  // Save personnel (upsert)
  for (const person of data.personnel) {
    try {
      await localStore.upsertPersonnelMember(person);
      counts.personnel++;
    } catch (err) {
      failures.push({
        entityType: 'personnel',
        entityId: person.id,
        entityName: person.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[ReverseMigration] Failed to save personnel ${person.id}:`, err);
    }
  }
  progressStep('personnel');

  // Save games
  for (const gameId of Object.keys(data.games)) {
    const game = data.games[gameId];
    try {
      await localStore.saveGame(gameId, game);
      counts.games++;
    } catch (err) {
      failures.push({
        entityType: 'game',
        entityId: gameId,
        entityName: `${game.teamName} vs ${game.opponentName}`,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[ReverseMigration] Failed to save game ${gameId}:`, err);
    }
  }
  progressStep('games');

  // Save player adjustments
  for (const [playerId, adjustments] of data.playerAdjustments) {
    for (const adjustment of adjustments) {
      try {
        await localStore.upsertPlayerAdjustment(adjustment);
        counts.playerAdjustments++;
      } catch (err) {
        failures.push({
          entityType: 'adjustment',
          entityId: adjustment.id,
          entityName: `Adjustment for player ${playerId}`,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        logger.error(`[ReverseMigration] Failed to save adjustment ${adjustment.id}:`, err);
      }
    }
  }
  progressStep('adjustments');

  // Save warmup plan
  if (data.warmupPlan) {
    try {
      await localStore.saveWarmupPlan(data.warmupPlan);
      counts.warmupPlan = true;
    } catch (err) {
      failures.push({
        entityType: 'warmupPlan',
        entityName: 'Warmup plan',
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error('[ReverseMigration] Failed to save warmup plan:', err);
    }
  }
  progressStep('warmup plan');

  // Save settings
  if (data.settings) {
    try {
      await localStore.saveSettings(data.settings);
      counts.settings = true;
    } catch (err) {
      failures.push({
        entityType: 'settings',
        entityName: 'Settings',
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error('[ReverseMigration] Failed to save settings:', err);
    }
  }
  progressStep('settings');

  // Playtime planner stores - restore helpers PRESERVE cloud timestamps
  // (a normal save would re-stamp updatedAt and defeat per-plan LWW) and let
  // a newer local copy win, mirroring the per-entity skip logic above.
  try {
    counts.playtimePlans = await localStore.restorePlaytimePlans(data.playtimePlans);
    counts.playtimePlanLinks = await localStore.restorePlaytimePlanLinks(data.playtimePlanLinks);
    counts.playtimeGameSubs = await localStore.restorePlaytimeGameSubs(data.playtimeGameSubs);
  } catch (err) {
    failures.push({
      entityType: 'playtimePlan',
      entityName: 'Playtime plans',
      error: err instanceof Error ? err.message : 'Unknown error',
    });
    logger.error('[ReverseMigration] Failed to save playtime plans:', err);
  }

  // Playbook game themes (best effort, local edits win - same as the planned subs).
  counts.gameThemes = await localStore.restoreGameThemes(data.gameThemes ?? {});

  // Training planner: cloud timestamps kept, a newer local copy wins. A failure is
  // recorded, which keeps the cloud copy (the delete-cloud step needs no failures).
  //
  // The count shown is what this device now holds of the cloud's records, read back
  // after the write (r32): restore() returns only the records it WROTE, so a device
  // that already held them showed "Drills 0" on the completion screen.
  progressStep(REVERSE_MIGRATION_ENTITY_NAMES.DRILLS);
  if (data.drills.length > 0) {
    try {
      await localStore.restoreDrills(data.drills);
      counts.drills = countHeld(data.drills, await localStore.getDrills());
    } catch (err) {
      failures.push({ entityType: 'drill', entityName: 'Drills', error: err instanceof Error ? err.message : 'Unknown error' });
      logger.error('[ReverseMigration] Failed to save drills:', err);
    }
  }
  progressStep(REVERSE_MIGRATION_ENTITY_NAMES.TRAINING_SESSIONS);
  if (data.trainingSessions.length > 0) {
    try {
      await localStore.restoreTrainingSessions(data.trainingSessions);
      counts.trainingSessions = countHeld(data.trainingSessions, await localStore.getTrainingSessions());
    } catch (err) {
      failures.push({
        entityType: 'trainingSession',
        entityName: 'Training sessions',
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error('[ReverseMigration] Failed to save training sessions:', err);
    }
  }
  progressStep(REVERSE_MIGRATION_ENTITY_NAMES.ACTIVE_TIME_RECORDS);
  if (data.activeTimeRecords.length > 0) {
    try {
      await localStore.restoreActiveTimeRecords(data.activeTimeRecords);
      counts.activeTimeRecords = countHeld(data.activeTimeRecords, await localStore.getActiveTimeRecords());
    } catch (err) {
      failures.push({
        entityType: 'activeTimeRecord',
        entityName: 'Active time records',
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error('[ReverseMigration] Failed to save active time records:', err);
    }
  }
  progressStep(REVERSE_MIGRATION_ENTITY_NAMES.OWN_CONCEPTS);
  if ((data.ownConcepts ?? []).length > 0) {
    try {
      await localStore.restoreOwnConcepts(data.ownConcepts);
      counts.ownConcepts = countHeld(data.ownConcepts, await localStore.getOwnConcepts());
    } catch (err) {
      failures.push({
        entityType: 'ownConcept',
        entityName: 'Own concepts',
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error('[ReverseMigration] Failed to save own concepts:', err);
    }
  }

  return { counts, failures };
}

// =============================================================================
// HELPER: VERIFY MIGRATION
// =============================================================================

interface VerificationResult {
  success: boolean;
  warnings: string[];
  // Explicit missing counts for structured verification (avoid fragile string matching)
  missingCounts: {
    players: number;
    teams: number;
    seasons: number;
    tournaments: number;
    personnel: number;
    games: number;
    gameContentMismatches: number;
    rosterEntries: number;
    adjustments: number;
  };
}

async function verifyReverseMigration(
  cloudData: CloudDataSnapshot,
  localStore: LocalDataStore
): Promise<VerificationResult> {
  const warnings: string[] = [];
  // Track missing counts explicitly for structured success determination
  const missingCounts = {
    players: 0,
    teams: 0,
    seasons: 0,
    tournaments: 0,
    personnel: 0,
    games: 0,
    gameContentMismatches: 0,
    rosterEntries: 0,
    adjustments: 0,
  };

  // Get local data
  const localPlayers = await localStore.getPlayers();
  const localTeams = await localStore.getTeams(true);
  const localSeasons = await localStore.getSeasons(true);
  const localTournaments = await localStore.getTournaments(true);
  const localPersonnel = await localStore.getAllPersonnel();
  const localGames = await localStore.getGames();

  // IMPORTANT: Verify by ID, not count
  // Count comparison is insufficient because:
  // - User may have existing local data (local count > cloud count is normal)
  // - If upsert fails, count might still match due to existing data
  // Instead, verify that EVERY cloud entity ID exists in local storage

  // Create ID sets for efficient lookup
  const localPlayerIds = new Set(localPlayers.map(p => p.id));
  const localTeamIds = new Set(localTeams.map(t => t.id));
  const localSeasonIds = new Set(localSeasons.map(s => s.id));
  const localTournamentIds = new Set(localTournaments.map(t => t.id));
  const localPersonnelIds = new Set(localPersonnel.map(p => p.id));
  const localGameIds = new Set(Object.keys(localGames));

  // Verify all cloud entities exist in local by ID
  const missingPlayersList = cloudData.players.filter(p => !localPlayerIds.has(p.id));
  missingCounts.players = missingPlayersList.length;
  if (missingPlayersList.length > 0) {
    warnings.push(`Missing ${missingPlayersList.length} player(s): ${missingPlayersList.slice(0, 3).map(p => p.name).join(', ')}${missingPlayersList.length > 3 ? '...' : ''}`);
  }

  const missingTeamsList = cloudData.teams.filter(t => !localTeamIds.has(t.id));
  missingCounts.teams = missingTeamsList.length;
  if (missingTeamsList.length > 0) {
    warnings.push(`Missing ${missingTeamsList.length} team(s): ${missingTeamsList.slice(0, 3).map(t => t.name).join(', ')}${missingTeamsList.length > 3 ? '...' : ''}`);
  }

  const missingSeasonsList = cloudData.seasons.filter(s => !localSeasonIds.has(s.id));
  missingCounts.seasons = missingSeasonsList.length;
  if (missingSeasonsList.length > 0) {
    warnings.push(`Missing ${missingSeasonsList.length} season(s): ${missingSeasonsList.slice(0, 3).map(s => s.name).join(', ')}${missingSeasonsList.length > 3 ? '...' : ''}`);
  }

  const missingTournamentsList = cloudData.tournaments.filter(t => !localTournamentIds.has(t.id));
  missingCounts.tournaments = missingTournamentsList.length;
  if (missingTournamentsList.length > 0) {
    warnings.push(`Missing ${missingTournamentsList.length} tournament(s): ${missingTournamentsList.slice(0, 3).map(t => t.name).join(', ')}${missingTournamentsList.length > 3 ? '...' : ''}`);
  }

  const missingPersonnelList = cloudData.personnel.filter(p => !localPersonnelIds.has(p.id));
  missingCounts.personnel = missingPersonnelList.length;
  if (missingPersonnelList.length > 0) {
    warnings.push(`Missing ${missingPersonnelList.length} personnel: ${missingPersonnelList.slice(0, 3).map(p => p.name).join(', ')}${missingPersonnelList.length > 3 ? '...' : ''}`);
  }

  const cloudGameIds = Object.keys(cloudData.games);
  const missingGamesList = cloudGameIds.filter(id => !localGameIds.has(id));
  missingCounts.games = missingGamesList.length;
  if (missingGamesList.length > 0) {
    warnings.push(`Missing ${missingGamesList.length} game(s)`);
  }

  // Content verification for games (most complex entity)
  // Check that event counts match to detect partial/corrupted saves
  for (const gameId of cloudGameIds) {
    if (localGameIds.has(gameId)) {
      const cloudGame = cloudData.games[gameId];
      const localGame = localGames[gameId];

      // Verify event count matches
      const cloudEventCount = cloudGame.gameEvents?.length ?? 0;
      const localEventCount = localGame.gameEvents?.length ?? 0;
      if (cloudEventCount !== localEventCount) {
        missingCounts.gameContentMismatches++;
      }

      // Verify player count matches
      const cloudPlayerCount = cloudGame.availablePlayers?.length ?? 0;
      const localPlayerCount = localGame.availablePlayers?.length ?? 0;
      if (cloudPlayerCount !== localPlayerCount) {
        missingCounts.gameContentMismatches++;
      }
    }
  }
  if (missingCounts.gameContentMismatches > 0) {
    warnings.push(`${missingCounts.gameContentMismatches} game(s) have content mismatches (events or players differ)`);
  }

  // Verify team rosters by player ID, not just count
  // This ensures all cloud roster entries exist locally, even if local has extra entries
  let rosterVerifyErrors = 0;
  for (const [teamId, cloudRoster] of cloudData.teamRosters) {
    if (localTeamIds.has(teamId)) {
      try {
        const localRoster = await localStore.getTeamRoster(teamId);
        const localRosterPlayerIds = new Set(localRoster.map(tp => tp.id));
        // Check that all cloud roster entries exist locally
        for (const cloudEntry of cloudRoster) {
          if (!localRosterPlayerIds.has(cloudEntry.id)) {
            missingCounts.rosterEntries++;
          }
        }
      } catch (err) {
        // Individual roster verification failure shouldn't fail entire migration
        logger.warn(`[ReverseMigrationService] Failed to verify roster for team ${teamId}:`, err);
        rosterVerifyErrors++;
      }
    }
  }
  if (missingCounts.rosterEntries > 0) {
    warnings.push(`Missing ${missingCounts.rosterEntries} team roster entry(ies) from cloud`);
  }
  if (rosterVerifyErrors > 0) {
    warnings.push(`Could not verify ${rosterVerifyErrors} team roster(s)`);
  }

  // Verify player adjustments by ID, not just count
  // This ensures all cloud adjustments exist locally, even if local has extra adjustments
  let adjustmentVerifyErrors = 0;
  for (const [playerId, cloudAdjustments] of cloudData.playerAdjustments) {
    if (localPlayerIds.has(playerId)) {
      try {
        const localAdjustments = await localStore.getPlayerAdjustments(playerId);
        const localAdjustmentIds = new Set(localAdjustments.map(a => a.id));
        // Check that all cloud adjustments exist locally
        for (const cloudAdj of cloudAdjustments) {
          if (!localAdjustmentIds.has(cloudAdj.id)) {
            missingCounts.adjustments++;
          }
        }
      } catch (err) {
        // Individual adjustment verification failure shouldn't fail entire migration
        logger.warn(`[ReverseMigrationService] Failed to verify adjustments for player ${playerId}:`, err);
        adjustmentVerifyErrors++;
      }
    }
  }
  if (missingCounts.adjustments > 0) {
    warnings.push(`Missing ${missingCounts.adjustments} player adjustment(s) from cloud`);
  }
  if (adjustmentVerifyErrors > 0) {
    warnings.push(`Could not verify ${adjustmentVerifyErrors} player adjustment(s)`);
  }

  // Determine success using structured counts (avoid fragile string matching)
  // Critical entities: players, teams, games, seasons, tournaments, personnel
  // Also critical: game content mismatches (events/players differ between cloud and local)
  // Non-critical: roster entries, adjustments (can be re-synced)
  const hasMissingCriticalEntities =
    missingCounts.players > 0 ||
    missingCounts.teams > 0 ||
    missingCounts.games > 0 ||
    missingCounts.seasons > 0 ||
    missingCounts.tournaments > 0 ||
    missingCounts.personnel > 0 ||
    missingCounts.gameContentMismatches > 0; // Game content corruption is critical - data loss

  // Roster entries and adjustments are non-critical - warn but don't fail
  const hasMissingNonCriticalEntities =
    missingCounts.rosterEntries > 0 ||
    missingCounts.adjustments > 0;

  if (hasMissingNonCriticalEntities && !hasMissingCriticalEntities) {
    // All critical entities present, but some roster/adjustment data missing
    // This is acceptable - user can re-assign players to teams
    logger.warn('[ReverseMigrationService] Non-critical data missing but all entities present');
  }

  return {
    success: !hasMissingCriticalEntities,
    warnings,
    missingCounts,
  };
}

// =============================================================================
// UTILITY FUNCTIONS
// =============================================================================

function createEmptyCounts(): ReverseMigrationCounts {
  return {
    players: 0,
    teams: 0,
    teamRosters: 0,
    seasons: 0,
    tournaments: 0,
    games: 0,
    personnel: 0,
    playerAdjustments: 0,
    warmupPlan: false,
    settings: false,
  };
}

// =============================================================================
// CLOUD DATA CHECK FUNCTIONS
// =============================================================================

/**
 * The tables whose rows mean "this account has data" (hasCloudData): the content
 * types' tables from the shared list (syncedEntities.ts) - every table a coach creates
 * records in on their own; the rest hang off these (game events, rosters, adjustments,
 * themes, plan links) or always exist (user_settings).
 */
type CloudDataTable = ContentEntityTable;
/** Checked first, one at a time (most accounts have games). */
export const CLOUD_DATA_PRIMARY_TABLES: readonly CloudDataTable[] = ['games', 'players', 'teams', 'seasons'];
/** Checked together when none of the first ones has rows: every other content table. */
export const CLOUD_DATA_OTHER_TABLES: readonly CloudDataTable[] = Object.values(CONTENT_ENTITY_TABLES).filter(
  (table) => !CLOUD_DATA_PRIMARY_TABLES.includes(table),
);

/**
 * Check if user has any data in Supabase.
 * Works even in local mode (uses stored auth session).
 *
 * This is an optimized existence check that only queries record counts (not full data).
 * For full data counts, use getCloudDataSummary() instead.
 *
 * @returns CloudDataCheckResult that distinguishes "no data" from "check failed"
 */
export async function hasCloudData(): Promise<CloudDataCheckResult> {
  logger.info('[ReverseMigrationService] hasCloudData: starting quick existence check');

  try {
    // Check network connectivity first
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new NetworkError('Cannot check cloud data while offline.');
    }

    // Get Supabase client and verify session
    const { getSupabaseClient } = await import('@/datastore/supabase');
    const supabase = getSupabaseClient();

    logger.info('[ReverseMigrationService] hasCloudData: checking session');
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      throw new AuthError(`Session error: ${sessionError.message}`);
    }
    if (!sessionData.session) {
      throw new AuthError('No active session. Please sign in again.');
    }

    // Quick existence check: a head-only count per table (no rows fetched).
    // MUCH faster than fetching all data.
    logger.info('[ReverseMigrationService] hasCloudData: checking tables for any data');
    const countRows = async (table: CloudDataTable): Promise<number> => {
      const { count, error } = await supabase.from(table).select('*', { count: 'exact', head: true });
      if (error) {
        logger.warn(`[ReverseMigrationService] hasCloudData: ${table} check error`, { error: error.message });
        throw new NetworkError(`Failed to check ${table}: ${error.message}`);
      }
      return count ?? 0;
    };

    // The common tables first, one at a time: almost every account stops at games.
    for (const table of CLOUD_DATA_PRIMARY_TABLES) {
      const count = await countRows(table);
      if (count > 0) {
        logger.info(`[ReverseMigrationService] hasCloudData: found ${table}`, { count });
        return { hasData: true, checkFailed: false };
      }
    }

    // The rest together (r30): an account can hold ONLY these - a coach who uses just
    // Treenit has drills and practices and nothing else - and a new device then
    // downloaded nothing.
    const counts = await Promise.all(CLOUD_DATA_OTHER_TABLES.map(countRows));
    const found = CLOUD_DATA_OTHER_TABLES.find((_, i) => counts[i] > 0);
    if (found) {
      logger.info(`[ReverseMigrationService] hasCloudData: found ${found}`);
      return { hasData: true, checkFailed: false };
    }

    logger.info('[ReverseMigrationService] hasCloudData: no data found in cloud');
    return { hasData: false, checkFailed: false };

  } catch (err) {
    // Log the actual error for debugging
    const errorMsg = err instanceof Error ? err.message : 'Unknown error';
    logger.error('[ReverseMigrationService] Failed to check cloud data:', err);
    // Transient network failures (mobile tab suspension, account-switch request
    // cancellation, offline/flaky mobile connectivity, DNS hiccups) all surface
    // here. Callers already treat checkFailed as a no-op and retry on the next
    // cycle, so capturing them adds noise without signal.
    const isTransientNetwork =
      errorMsg.includes('AbortError') ||
      errorMsg.includes('signal is aborted') ||
      errorMsg.includes('Failed to fetch') ||
      errorMsg.includes('NetworkError');
    if (!isTransientNetwork) {
      // Track in Sentry - cloud data check failure could indicate auth or network issues
      try {
        Sentry.captureException(err, {
          tags: { component: 'ReverseMigrationService', action: 'hasCloudData' },
          level: 'error',
        });
      } catch {
        // Sentry failure is acceptable - error is already logged
      }
    }
    return { hasData: false, checkFailed: true, error: errorMsg };
  }
}

/**
 * Is this failure about the session rather than the network? The caller waits for
 * auth to settle instead (and the next effect cycle retries), so these are not
 * retried here.
 */
export const isCloudCheckAuthOrAbort = (error?: string): boolean =>
  !!error && (
    error.includes('Not authenticated') ||
    error.includes('auth') ||
    error.includes('sign in') ||
    error.includes('AbortError') ||
    error.includes('signal is aborted')
  );

/**
 * hasCloudData with a few quick retries for network failures (review 7.3). One
 * failed count query on a flaky mobile network used to end the first sign-in check:
 * a returning coach on a new phone was let in on an empty device as a new coach.
 */
export async function hasCloudDataWithRetry(
  attempts = 3,
  delayMs = (attempt: number) => 1000 * attempt,
): Promise<CloudDataCheckResult> {
  let result = await hasCloudData();
  for (let attempt = 1; attempt < attempts && result.checkFailed && !isCloudCheckAuthOrAbort(result.error); attempt++) {
    logger.info('[ReverseMigrationService] hasCloudData failed, retrying', { attempt, error: result.error });
    await new Promise((resolve) => setTimeout(resolve, delayMs(attempt)));
    result = await hasCloudData();
  }
  return result;
}

/**
 * Get counts of all cloud data.
 * Used for preview in reverse migration wizard.
 *
 * @returns Counts of all entity types in cloud
 * @throws {NetworkError} If offline or network error
 * @throws {AuthError} If session expired (with user-friendly message)
 */
export async function getCloudDataSummary(): Promise<ReverseMigrationCounts> {
  // Check network connectivity first for clear error message
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new NetworkError('Cannot check cloud data while offline. Please check your connection.');
  }

  logger.info('[ReverseMigrationService] getCloudDataSummary: starting');

  const cloudStore = new SupabaseDataStore();
  try {
    logger.info('[ReverseMigrationService] getCloudDataSummary: initializing SupabaseDataStore');
    await cloudStore.initialize();

    // Verify there's an authenticated session before making requests
    // The Supabase client loads the session from localStorage asynchronously,
    // and isAvailable() only checks for errors, not session presence.
    // We need to explicitly check for a valid session to avoid 406 errors.
    logger.info('[ReverseMigrationService] getCloudDataSummary: checking session');
    const { getSupabaseClient } = await import('@/datastore/supabase');
    const supabase = getSupabaseClient();
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      throw new AuthError(`Session error: ${sessionError.message}`);
    }
    if (!sessionData.session) {
      throw new AuthError('No active session. Please sign in again.');
    }
    logger.info('[ReverseMigrationService] getCloudDataSummary: session valid, fetching data');

    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching players');
    const players = await cloudStore.getPlayers();
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching teams');
    const teams = await cloudStore.getTeams(true);
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching seasons');
    const seasons = await cloudStore.getSeasons(true);
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching tournaments');
    const tournaments = await cloudStore.getTournaments(true);
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching personnel');
    const personnel = await cloudStore.getAllPersonnel();
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching games');
    const games = await cloudStore.getGames();
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching warmupPlan');
    const warmupPlan = await cloudStore.getWarmupPlan();
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching settings');
    const settings = await cloudStore.getSettings();
    // The training planner (r31): for a coach who uses only Treenit, all there is.
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching training planner');
    // Final review S5: the active-time records are read on their own - a failure there (086
    // late, a transient error) counts none instead of failing the whole check (the sign-in's
    // "has data" question). Drills and practices stay required like the other core data: a
    // count of 0 for an unread type could call a full account empty.
    const [drills, trainingSessions, activeTimeRecords, ownConcepts] = await Promise.all([
      cloudStore.getDrills(),
      cloudStore.getTrainingSessions(),
      cloudStore.getActiveTimeRecords().catch((err: unknown) => {
        logger.warn('[ReverseMigrationService] getCloudDataSummary: active-time records unread; counted as none', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        return [] as ActiveTimeRecord[];
      }),
      // Own concepts (089): read on their own like the active-time records.
      cloudStore.getOwnConcepts().catch((err: unknown) => {
        logger.warn('[ReverseMigrationService] getCloudDataSummary: own concepts unread; counted as none', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        return [] as OwnConcept[];
      }),
    ]);
    logger.info('[ReverseMigrationService] getCloudDataSummary: all core data fetched');

    // Count team rosters
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching team rosters', { teamCount: teams.length });
    let teamRostersCount = 0;
    for (const team of teams) {
      const roster = await cloudStore.getTeamRoster(team.id);
      teamRostersCount += roster.length;
    }

    // Count player adjustments
    logger.info('[ReverseMigrationService] getCloudDataSummary: fetching player adjustments', { playerCount: players.length });
    let adjustmentCount = 0;
    for (const player of players) {
      const adjustments = await cloudStore.getPlayerAdjustments(player.id);
      adjustmentCount += adjustments.length;
    }

    logger.info('[ReverseMigrationService] getCloudDataSummary: complete', {
      players: players.length,
      teams: teams.length,
      games: Object.keys(games).length,
    });

    return {
      players: players.length,
      teams: teams.length,
      teamRosters: teamRostersCount,
      seasons: seasons.length,
      tournaments: tournaments.length,
      games: Object.keys(games).length,
      personnel: personnel.length,
      playerAdjustments: adjustmentCount,
      warmupPlan: warmupPlan !== null,
      settings: settings !== null,
      drills: drills.length,
      trainingSessions: trainingSessions.length,
      activeTimeRecords: activeTimeRecords.length,
      ownConcepts: ownConcepts.length,
    };
  } catch (error) {
    // Wrap errors with user-friendly messages
    if (error instanceof NetworkError || error instanceof AuthError) {
      throw error; // Already has user-friendly message
    }
    // Check for common Supabase auth errors and wrap with friendly message
    const errorMsg = error instanceof Error ? error.message : String(error);
    if (errorMsg.includes('JWT') || errorMsg.includes('expired') || errorMsg.includes('401')) {
      throw new AuthError('Session expired. Please sign in again.');
    }
    // Re-throw with context for other errors
    logger.error('[ReverseMigrationService] getCloudDataSummary failed:', error);
    throw new NetworkError(`Failed to check cloud data: ${errorMsg}`);
  } finally {
    try {
      await cloudStore.close();
    } catch (e) {
      logger.warn('[ReverseMigrationService] Error closing cloudStore in getCloudDataSummary:', e);
    }
  }
}

// =============================================================================
// HYDRATION FUNCTION (for initial sync in cloud mode)
// =============================================================================

/**
 * Result of hydration operation.
 */
export interface HydrationResult {
  success: boolean;
  counts: ReverseMigrationCounts;
  /** Counts of entities skipped because local version was newer */
  skipped: ReverseMigrationCounts;
  /** Local items removed because they were deleted on another device (review 3.3) */
  removed?: number;
  errors: string[];
}

/**
 * Strip an age group the app no longer recognises, keeping the record.
 *
 * RESTORING IS NOT THE SAME AS CREATING. `AGE_GROUPS` is U7-U21, and write
 * validation rejects anything else - which is right for a coach filling in a
 * form, and wrong for data the cloud already holds. Seasons and games written
 * by an older build (or by a Finnish label like "P10") were being thrown out
 * whole on the way down, one bad string costing an entire game.
 *
 * So the unrecognised value is dropped and the record kept. The age group is a
 * label; the match is the thing the coach cannot get back. `RulesDirectoryModal`
 * already takes this line, falling back to '' rather than trusting a stored
 * value blindly.
 *
 * Logged rather than silent: it is still a small loss, and a run that quietly
 * edits data on the way in should say so.
 */
function withRestorableAgeGroup<T extends { id?: string; ageGroup?: string }>(
  entity: T,
  what: string,
): T {
  if (!entity.ageGroup || (AGE_GROUPS as readonly string[]).includes(entity.ageGroup)) {
    return entity;
  }
  logger.warn('[ReverseMigrationService] Dropping unrecognised age group on restore', {
    what,
    id: entity.id,
    ageGroup: entity.ageGroup,
  });
  return { ...entity, ageGroup: undefined };
}

/** Ids with a change still waiting in this account's sync queue, per entity type. */
export type QueuedIds = Map<string, Set<string>>;

/**
 * Read the sync queue. Anything in it has not reached the cloud yet (completed operations
 * are removed), so hydration must not overwrite or delete it. Null when unreadable.
 */
export async function readQueuedIds(userId: string): Promise<QueuedIds | null> {
  try {
    const { SyncQueue } = await import('@/sync/SyncQueue');
    const queue = new SyncQueue(userId);
    await queue.initialize();
    try {
      const queued: QueuedIds = new Map();
      for (const op of await queue.getAllOperations()) {
        let ids = queued.get(op.entityType);
        if (!ids) queued.set(op.entityType, (ids = new Set()));
        ids.add(op.entityId);
      }
      return queued;
    } finally {
      await queue.close();
    }
  } catch (error) {
    logger.warn('[ReverseMigrationService] Could not read the sync queue', { error });
    return null;
  }
}

const isQueued = (queued: QueuedIds | null, type: string, id: string): boolean =>
  queued?.get(type)?.has(id) ?? false;
const anyQueued = (queued: QueuedIds | null, type: string): boolean =>
  (queued?.get(type)?.size ?? 0) > 0;

/**
 * Margin before the hydration start: a local item changed after it is never removed. It
 * covers the moment between a local save and its sync-queue entry (the same call, so
 * milliseconds apart). Kept short: hydration itself re-stamps what it writes, so a long
 * margin would also spare items pulled moments earlier and delay their removal.
 */
const RECENT_LOCAL_CHANGE_MARGIN_MS = 10_000;

/**
 * The cloud's game themes onto this device (final review D3): the cloud list is the newer one
 * for a game this device has no change on its way for - another device removed a deleted
 * concept from it, or cleared it - so it replaces the local list, and a list the cloud no
 * longer has is removed. Kept as they are ("anything uncertain means keep"):
 * - a game whose themes have a change in the sync queue (an offline edit: the queue pushes it);
 * - a game with an own concept that has a change in the queue (that edit may be kept as a new
 *   concept, and the themes then move onto it - D4);
 * - a game changed on this device since shortly before the pull started;
 * - a list missing from the cloud for a game the cloud listing does not have (an incomplete or
 *   emptied cloud is no proof the selection was cleared).
 * An unreadable queue falls back to the old fill-in (only games with no local list are written).
 * Exported for the two-device tests.
 */
export async function pullGameThemesFromCloud(
  localStore: Pick<LocalDataStore, 'restoreGameThemes' | 'takeCloudGameThemes'>,
  cloudStore: Pick<SupabaseDataStore, 'getAllGameThemes'>,
  { queued, startedAt, cloudGameIds }: { queued: QueuedIds | null; startedAt: number; cloudGameIds: ReadonlySet<string> },
): Promise<number> {
  const cloud = await cloudStore.getAllGameThemes();
  if (!queued) return localStore.restoreGameThemes(cloud);
  return localStore.takeCloudGameThemes(cloud, {
    since: startedAt - RECENT_LOCAL_CHANGE_MARGIN_MS,
    keep: (gameId, local) =>
      isQueued(queued, 'gameThemes', gameId)
      || (local ?? []).some((t) => t.playbookId === OWN_PLAYBOOK_ID && isQueued(queued, 'ownConcept', t.conceptId)),
    canRemove: (gameId) => cloudGameIds.has(gameId),
  });
}

/** Ids this device has seen in a complete cloud listing, per type (user-scoped storage). */
const CLOUD_IDS_SEEN_KEY = 'matchops_cloud_ids_seen';
/**
 * The types whose "cloud empty, items kept" case was already reported from this device for this
 * account (r33 T15): one report per account, type and device, not one per launch.
 */
export const CLOUD_EMPTY_REPORTED_KEY = 'matchops_cloud_empty_reported';
type EntityKind = keyof CloudEntityIds | keyof TrainingEntityIds;
type SeenIds = Partial<Record<EntityKind, Set<string>>>;

/**
 * The cloud table sync_write_check knows for each type (games are versioned, not checked - an
 * empty games listing keeps everything, as before).
 */
const WRITE_CHECK_TABLE: Partial<Record<EntityKind, SyncCheckedTable>> = {
  players: 'players',
  teams: 'teams',
  seasons: 'seasons',
  tournaments: 'tournaments',
  personnel: 'personnel',
  playerAdjustments: 'player_adjustments',
  drills: 'drills',
  trainingSessions: 'training_sessions',
  activeTimeRecords: 'active_time_records',
  ownConcepts: 'own_concepts',
};

async function readEmptyReported(userId: string): Promise<Set<string>> {
  try {
    const { getUserStorageAdapter } = await import('@/utils/storage');
    const raw = await (await getUserStorageAdapter(userId)).getItem(CLOUD_EMPTY_REPORTED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

async function writeEmptyReported(userId: string, kinds: Set<string>): Promise<void> {
  try {
    const { getUserStorageAdapter } = await import('@/utils/storage');
    await (await getUserStorageAdapter(userId)).setItem(CLOUD_EMPTY_REPORTED_KEY, JSON.stringify([...kinds]));
  } catch (error) {
    // Not recording only means one more report later.
    logger.warn('[ReverseMigrationService] Could not record the empty-cloud report', { error });
  }
}

async function readSeenCloudIds(userId: string): Promise<SeenIds> {
  const { getUserStorageAdapter } = await import('@/utils/storage');
  const raw = await (await getUserStorageAdapter(userId)).getItem(CLOUD_IDS_SEEN_KEY);
  if (!raw) return {};
  let parsed: Partial<Record<EntityKind, unknown>>;
  try {
    parsed = JSON.parse(raw) as Partial<Record<EntityKind, unknown>>;
  } catch {
    // A damaged record is treated as a first run: nothing is removed this launch, and a
    // valid record replaces it (otherwise every launch would fail the same way).
    logger.warn('[ReverseMigrationService] The cloud-ids record is unreadable - starting over');
    return {};
  }
  const seen: SeenIds = {};
  for (const [kind, ids] of Object.entries(parsed)) {
    if (Array.isArray(ids)) seen[kind as EntityKind] = new Set(ids.filter((x): x is string => typeof x === 'string'));
  }
  return seen;
}

async function writeSeenCloudIds(userId: string, seen: SeenIds): Promise<void> {
  try {
    const { getUserStorageAdapter } = await import('@/utils/storage');
    const plain = Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...(v ?? [])]]));
    await (await getUserStorageAdapter(userId)).setItem(CLOUD_IDS_SEEN_KEY, JSON.stringify(plain));
  } catch (error) {
    // Not recording only delays removals to a later launch; it never causes one.
    logger.warn('[ReverseMigrationService] Could not record the cloud ids seen', { error });
  }
}

/**
 * Forget which ids this device has seen in the cloud (review 3.16). Called BEFORE the
 * cloud is cleared for a restore: if the restore then stops with the cloud already
 * empty (a lost reply, or a failure after the clear), the old record would make the
 * next sync treat every local item as "deleted elsewhere" once anything reaches the
 * cloud again. Without the record the next sync only records. Throws if it cannot be
 * removed (the restore must not clear the cloud then).
 */
export async function forgetSeenCloudIds(userId: string): Promise<void> {
  const { getUserStorageAdapter } = await import('@/utils/storage');
  await (await getUserStorageAdapter(userId)).removeItem(CLOUD_IDS_SEEN_KEY);
}

function unionQueued(a: QueuedIds, b: QueuedIds): QueuedIds {
  const out: QueuedIds = new Map();
  for (const source of [a, b]) {
    for (const [type, ids] of source) {
      const set = out.get(type) ?? new Set<string>();
      ids.forEach((id) => set.add(id));
      out.set(type, set);
    }
  }
  return out;
}

/**
 * Remove local items that were deleted on another device (review 3.3). Hydration only
 * adds and updates, so a deletion made elsewhere never reached this device - its season
 * stats kept a deleted game, and saving that game re-created it in the cloud.
 *
 * The rule: remove only an item this device has SEEN in the cloud before (in a complete
 * listing, recorded per account) that the cloud no longer has. Absence alone proves
 * nothing - an item created offline, whose sync failed or was discarded, or whose queue
 * entry was cleared (e.g. "discard" when switching to local mode) was never in the cloud
 * and must stay. The first run with this code only records what the cloud has.
 *
 * Extra guards - anything uncertain means "keep":
 * - the cloud lists come from getAllEntityIds, which is complete or throws;
 * - an item with a change in the sync queue is kept (the queue is read before the pull
 *   and again after the listing: an op that completes in between was already pushed);
 * - an item changed on this device since shortly before hydration started is kept;
 * - when the cloud has none of a type, only the items the server confirms deleted (a
 *   deletion record via sync_write_check) are removed; the rest are kept and the case is
 *   reported once per account, type and device (r33 T15).
 * Items kept by a guard stay in the "seen" record, so a later launch decides again.
 */
async function removeItemsDeletedElsewhere(
  localStore: LocalDataStore,
  cloudStore: SupabaseDataStore,
  userId: string,
  startedAt: number,
  queuedBefore: QueuedIds,
): Promise<number> {
  const cloud = await cloudStore.getAllEntityIds();
  const queuedAfter = await readQueuedIds(userId);
  if (queuedAfter === null) {
    logger.warn('[ReverseMigrationService] Skipping deletion pass: sync queue unreadable');
    return 0;
  }
  const queued = unionQueued(queuedBefore, queuedAfter);
  const seen = await readSeenCloudIds(userId); // throws when unreadable: no removals
  const nextSeen: SeenIds = {};
  const emptyReported = await readEmptyReported(userId);
  let emptyReportedChanged = false;
  const cutoff = startedAt - RECENT_LOCAL_CHANGE_MARGIN_MS;
  const isRecent = (iso?: string) => {
    const t = iso ? Date.parse(iso) : NaN;
    return !Number.isNaN(t) && t >= cutoff;
  };

  const [players, teams, seasons, tournaments, personnel, games, adjustments] = await Promise.all([
    localStore.getPlayers(),
    localStore.getTeams(true),
    localStore.getSeasons(true),
    localStore.getTournaments(true),
    localStore.getAllPersonnel(),
    localStore.getGames(),
    localStore.getAllPlayerAdjustments(),
  ]);

  let removed = 0;
  const pass = async <T>(
    kind: EntityKind,
    queueType: string,
    local: T[],
    idOf: (x: T) => string,
    changedAt: (x: T) => string | undefined,
    remove: (x: T) => Promise<unknown>,
    cloudIds: Set<string> = cloud[kind as keyof CloudEntityIds],
  ) => {
    const seenIds = seen[kind] ?? new Set<string>();
    const next = new Set(cloudIds);
    nextSeen[kind] = next;
    const candidates = local.filter((x) => seenIds.has(idOf(x)) && !cloudIds.has(idOf(x)));
    if (candidates.length === 0) return;
    // The cloud has none of this type (r33 T15). An empty listing alone proves nothing (a
    // reset, a cleanup), so ask the server about each item: only one with a deletion record
    // newer than this device's last change ('deleted') goes. Anything else - 'apply', no
    // check on the server, an error, a type without a check (games) - is kept and reported
    // once per account, type and device.
    let toRemove = candidates;
    if (cloudIds.size === 0) {
      const table = WRITE_CHECK_TABLE[kind];
      const confirmed: T[] = [];
      const kept: T[] = [];
      for (const x of candidates) {
        let deleted = false;
        if (table) {
          try {
            const at = Date.parse(changedAt(x) ?? '');
            // Unknown edit time: "edited now", so only a deletion from the future would win - never.
            const editAgeMs = Number.isNaN(at) ? 0 : Math.max(0, Date.now() - at);
            const check = await cloudStore.checkSyncWrite(table, idOf(x), editAgeMs);
            deleted = check?.verdict === 'deleted';
          } catch (error) {
            logger.warn(`[ReverseMigrationService] Could not check a ${kind} item missing from an empty cloud - keeping it`, {
              id: idOf(x),
              error: error instanceof Error ? error.message : 'Unknown error',
            });
          }
        }
        (deleted ? confirmed : kept).push(x);
      }
      kept.forEach((x) => next.add(idOf(x)));
      if (kept.length > 0) {
        logger.warn(`[ReverseMigrationService] Cloud has no ${kind} but this device has ${local.length} - keeping ${kept.length}`);
        if (!emptyReported.has(kind)) {
          emptyReported.add(kind);
          emptyReportedChanged = true;
          try {
            Sentry.captureMessage('Hydration deletion pass skipped: cloud type empty', {
              level: 'warning',
              tags: { component: 'ReverseMigrationService', action: 'deletion-pass-empty-cloud' },
              extra: { type: kind, localCount: local.length, keptCount: kept.length, confirmedDeleted: confirmed.length },
            });
          } catch {
            // reporting must not break hydration
          }
        }
      }
      if (confirmed.length === 0) return;
      toRemove = confirmed;
    }
    let removedHere = 0;
    for (const x of toRemove) {
      if (isQueued(queued, queueType, idOf(x)) || isRecent(changedAt(x))) {
        next.add(idOf(x)); // kept by a guard: decide again next launch
        continue;
      }
      try {
        await remove(x);
        removedHere++;
      } catch (error) {
        next.add(idOf(x));
        logger.warn(`[ReverseMigrationService] Could not remove a ${kind} item deleted elsewhere`, { id: idOf(x), error });
      }
    }
    removed += removedHere;
    if (removedHere > 0) {
      logger.info(`[ReverseMigrationService] Removed ${removedHere} ${kind} deleted on another device`);
    }
  };

  await pass('games', 'game', Object.entries(games), ([id]) => id,
    ([, g]) => g.updatedAt, async ([id]) => {
      await localStore.deleteGame(id);
      // Its Playbook themes go with it (the deleting device removed the cloud rows).
      await localStore.deleteGameThemes(id);
    });
  await pass('playerAdjustments', 'playerAdjustment', [...adjustments.values()].flat(), (a) => a.id,
    (a) => a.appliedAt, (a) => localStore.deletePlayerAdjustment(a.playerId, a.id));
  await pass('personnel', 'personnel', personnel, (p) => p.id, (p) => p.updatedAt,
    (p) => localStore.removePersonnelMember(p.id));
  await pass('teams', 'team', teams, (t) => t.id, (t) => t.updatedAt, (t) => localStore.deleteTeam(t.id));
  await pass('tournaments', 'tournament', tournaments, (t) => t.id, (t) => t.updatedAt,
    (t) => localStore.deleteTournament(t.id));
  await pass('seasons', 'season', seasons, (x) => x.id, (x) => x.updatedAt, (x) => localStore.deleteSeason(x.id));
  await pass('players', 'player', players, (p) => p.id, (p) => p.updatedAt, (p) => localStore.deletePlayer(p.id));

  // Training planner (071): always (never gated by the Treenit UI switch). Its own
  // listings, one per type (final review S5): a type whose listing or pass fails is
  // skipped alone - its earlier "seen" record is kept for the next launch - and the
  // other training types still get their pass.
  let training: Partial<TrainingEntityIds> = {};
  try {
    training = await cloudStore.getTrainingEntityIdsPerTable();
  } catch (error) {
    logger.warn('[ReverseMigrationService] Training deletion pass skipped', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
  const trainingPass = async (kind: keyof TrainingEntityIds, run: (cloudIds: Set<string>) => Promise<void>) => {
    const cloudIds = training[kind];
    try {
      if (!cloudIds) throw new Error('no complete listing');
      await run(cloudIds);
    } catch (error) {
      logger.warn(`[ReverseMigrationService] Training deletion pass skipped for ${kind}`, {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      if (seen[kind]) nextSeen[kind] = seen[kind];
      else delete nextSeen[kind];
    }
  };
  await trainingPass('drills', async (ids) => pass('drills', 'drill', await localStore.getDrills(), (d) => d.id, (d) => d.updatedAt,
    (d) => localStore.deleteDrill(d.id), ids));
  await trainingPass('trainingSessions', async (ids) => pass('trainingSessions', 'trainingSession', await localStore.getTrainingSessions(),
    (t) => t.id, (t) => t.updatedAt, (t) => localStore.deleteTrainingSession(t.id), ids));
  await trainingPass('activeTimeRecords', async (ids) => pass('activeTimeRecords', 'activeTimeRecord', await localStore.getActiveTimeRecords(),
    (r) => r.id, (r) => r.updatedAt, (r) => localStore.deleteActiveTimeRecord(r.id), ids));
  await trainingPass('ownConcepts', async (ids) => pass('ownConcepts', 'ownConcept', await localStore.getOwnConcepts(),
    (r) => r.id, (r) => r.updatedAt, (r) => localStore.deleteOwnConcept(r.id), ids));
  await writeSeenCloudIds(userId, nextSeen);
  if (emptyReportedChanged) await writeEmptyReported(userId, emptyReported);
  return removed;
}

/**
 * Hydrate local storage from cloud data.
 *
 * This is used when a user signs in to cloud mode but has no local data.
 * Unlike migrateCloudToLocal, this function:
 * - Does NOT switch modes (stays in cloud mode)
 * - Does NOT delete cloud data
 * - Is designed for initial seeding of local storage in local-first sync
 *
 * @param userId - The authenticated user's ID (for user-scoped storage)
 * @param onProgress - Optional callback for progress updates
 * @returns HydrationResult with counts of imported entities
 */
export async function hydrateLocalFromCloud(
  userId: string,
  onProgress?: (message: string, progress: number) => void
): Promise<HydrationResult> {
  const errors: string[] = [];
  let cloudStore: SupabaseDataStore | null = null;
  let localStore: LocalDataStore | null = null;

  const safeProgress = (message: string, progress: number) => {
    try {
      onProgress?.(message, progress);
    } catch {
      // Progress callback error is non-fatal
    }
  };

  const counts: ReverseMigrationCounts = {
    players: 0,
    teams: 0,
    teamRosters: 0,
    seasons: 0,
    tournaments: 0,
    games: 0,
    personnel: 0,
    playerAdjustments: 0,
    warmupPlan: false,
    settings: false,
  };

  // Track entities skipped because local version was newer
  const skipped: ReverseMigrationCounts = {
    players: 0,
    teams: 0,
    teamRosters: 0,
    seasons: 0,
    tournaments: 0,
    games: 0,
    personnel: 0,
    playerAdjustments: 0,
    warmupPlan: false,
    settings: false,
  };

  const startedAt = Date.now();
  logger.info('[ReverseMigrationService] Starting hydration from cloud', { userId });
  safeProgress('Connecting to cloud...', 0);

  try {
    // Initialize stores
    cloudStore = new SupabaseDataStore();
    await cloudStore.initialize();

    // Verify there's an authenticated session before making requests
    // The Supabase client loads the session from localStorage asynchronously,
    // and isAvailable() only checks for errors, not session presence.
    // We need to explicitly check for a valid session to avoid 406 errors.
    const { getSupabaseClient } = await import('@/datastore/supabase');
    const supabase = getSupabaseClient();
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) {
      logger.warn('[ReverseMigrationService] Hydration aborted: session error', { error: sessionError.message });
      errors.push(`Session error: ${sessionError.message}`);
      return { success: false, counts, skipped, errors };
    }
    if (!sessionData.session) {
      logger.warn('[ReverseMigrationService] Hydration aborted: no active session');
      errors.push('No active session. Please sign in again.');
      return { success: false, counts, skipped, errors };
    }
    // The cloud reads below are scoped by the SESSION's account, the local writes by
    // userId - during an account switch they can differ, and this account's store would
    // receive (and, with the deletion pass, lose to) another account's data.
    if (sessionData.session.user?.id !== userId) {
      logger.warn('[ReverseMigrationService] Hydration aborted: signed-in account does not match');
      errors.push('Not authenticated as this account yet.');
      return { success: false, counts, skipped, errors };
    }

    localStore = new LocalDataStore(userId);
    await localStore.initialize();

    // Changes still waiting to be sent: never overwritten by the (older) cloud copy -
    // e.g. a game deleted offline would otherwise be written back before the delete
    // reaches the cloud (review 3.3). Unreadable queue: writes as before, no deletions.
    const queued = await readQueuedIds(userId);

    safeProgress('Downloading data from cloud...', 10);

    // Download all cloud data. The reads are independent, so they run in parallel
    // (one round trip of wall time instead of eight in a row). allSettled + the first
    // failure IN THIS ORDER keeps the error exactly what the old one-by-one reads
    // threw: the earliest read in the list that failed, whichever finished first.
    logger.info('[ReverseMigrationService] Fetching cloud data...');
    const settled = await Promise.allSettled([
      cloudStore.getPlayers(),
      cloudStore.getTeams(true),
      cloudStore.getSeasons(true),
      cloudStore.getTournaments(true),
      cloudStore.getAllPersonnel(),
      cloudStore.getGames(),
      cloudStore.getWarmupPlan(),
      cloudStore.getSettings(),
    ] as const);
    for (const result of settled) {
      if (result.status === 'rejected') throw result.reason;
    }
    const valueOf = <T,>(result: PromiseSettledResult<T>): T => (result as PromiseFulfilledResult<T>).value;
    const players = valueOf(settled[0]);
    const teams = valueOf(settled[1]);
    const seasons = valueOf(settled[2]);
    const tournaments = valueOf(settled[3]);
    const personnel = valueOf(settled[4]);
    const games = valueOf(settled[5]);
    const warmupPlan = valueOf(settled[6]);
    const settings = valueOf(settled[7]);
    logger.info('[ReverseMigrationService] Fetched cloud data', {
      players: players.length,
      teams: teams.length,
      seasons: seasons.length,
      tournaments: tournaments.length,
      personnel: personnel.length,
      games: Object.keys(games).length,
      hasWarmupPlan: !!warmupPlan,
      hasSettings: !!settings,
    });

    const cloudData = {
      players,
      teams,
      seasons,
      tournaments,
      personnel,
      games,
      warmupPlan,
      settings,
      teamRosters: new Map<string, TeamPlayer[]>(),
      playerAdjustments: new Map<string, PlayerStatAdjustment[]>(),
    };

    // Team rosters (need the teams) and player adjustments, in parallel. Both are
    // non-critical: a failed read is logged and skipped, as before. Rosters are added
    // to the map in team order once all have answered.
    const [rosterResults, adjustmentsResult] = await Promise.all([
      Promise.all(cloudData.teams.map((team) =>
        cloudStore!.getTeamRoster(team.id).then(
          (roster) => ({ teamId: team.id, roster }),
          (err: unknown) => {
            logger.warn('[ReverseMigrationService] Failed to fetch team roster, continuing', {
              teamId: team.id,
              error: err instanceof Error ? err.message : 'Unknown error',
            });
            return null; // Continue with other teams - don't abort entire hydration
          },
        ),
      )),
      // Batch method (1 API call) instead of a loop (N calls)
      cloudStore.getAllPlayerAdjustments().then(
        (allAdjustments) => allAdjustments,
        (err: unknown) => {
          logger.warn('[ReverseMigrationService] Failed to fetch player adjustments, continuing', {
            error: err instanceof Error ? err.message : 'Unknown error',
          });
          return null; // Continue without adjustments - don't abort entire hydration
        },
      ),
    ]);
    for (const result of rosterResults) {
      if (result) cloudData.teamRosters.set(result.teamId, result.roster);
    }
    if (adjustmentsResult) {
      for (const [playerId, adjustments] of adjustmentsResult) {
        if (adjustments.length > 0) {
          cloudData.playerAdjustments.set(playerId, adjustments);
        }
      }
    }

    // DIAGNOSTIC: Log what was downloaded from cloud
    logger.info('[ReverseMigrationService] Downloaded cloud data', {
      players: cloudData.players.length,
      teams: cloudData.teams.length,
      seasons: cloudData.seasons.length,
      tournaments: cloudData.tournaments.length,
      personnel: cloudData.personnel.length,
      games: Object.keys(cloudData.games).length,
      hasWarmupPlan: !!cloudData.warmupPlan,
      hasSettings: !!cloudData.settings,
    });

    safeProgress('Saving to local storage...', 40);

    // Save players (with timestamp-based conflict resolution)
    const existingPlayers = await localStore.getPlayers();
    const existingPlayerMap = new Map(existingPlayers.map(p => [p.id, p]));

    for (const player of cloudData.players) {
      try {
        if (isQueued(queued, 'player', player.id)) { skipped.players++; continue; }
        const existingPlayer = existingPlayerMap.get(player.id);
        if (shouldWriteBasedOnTimestamp(player.updatedAt, existingPlayer?.updatedAt)) {
          await localStore.upsertPlayer(player);
          counts.players++;
        } else {
          skipped.players++;
          logger.info('[ReverseMigrationService] Skipping player (local is newer)', {
            playerId: player.id,
            cloudUpdatedAt: player.updatedAt,
            localUpdatedAt: existingPlayer?.updatedAt,
          });
        }
      } catch (err) {
        const msg = `Failed to save player ${player.name}: ${err instanceof Error ? err.message : 'Unknown error'}`;
        logger.error('[ReverseMigrationService] ' + msg);
        errors.push(msg);
      }
    }
    safeProgress('Saving players...', 50);

    // Save teams (with timestamp-based conflict resolution)
    // Teams have updatedAt, so we only overwrite if cloud is newer
    const existingTeams = await localStore.getTeams(true);
    const existingTeamMap = new Map(existingTeams.map(t => [t.id, t]));

    for (const team of cloudData.teams) {
      try {
        if (isQueued(queued, 'team', team.id)) { skipped.teams++; continue; }
        const existingTeam = existingTeamMap.get(team.id);
        if (shouldWriteBasedOnTimestamp(team.updatedAt, existingTeam?.updatedAt)) {
          await localStore.upsertTeam(withRestorableAgeGroup(team, 'team'));
          counts.teams++;
        } else {
          skipped.teams++;
          logger.info('[ReverseMigrationService] Skipping team (local is newer)', {
            teamId: team.id,
            cloudUpdatedAt: team.updatedAt,
            localUpdatedAt: existingTeam?.updatedAt,
          });
        }
      } catch (err) {
        const msg = `Failed to save team ${team.name}: ${err instanceof Error ? err.message : 'Unknown error'}`;
        logger.error('[ReverseMigrationService] ' + msg);
        errors.push(msg);
      }
    }

    // Save team rosters. Rosters have no timestamp check, and a roster edited while this
    // pull runs is queued after the snapshot above: re-read the queue right before.
    // (Best effort: an unreadable queue falls back to that snapshot, and a few ms remain
    // between this read and each write - last-write-wins either way, see Rule 17.)
    const queuedBeforeRosters = (await readQueuedIds(userId)) ?? queued;
    for (const [teamId, roster] of cloudData.teamRosters) {
      try {
        if (isQueued(queued, 'teamRoster', teamId) || isQueued(queued, 'team', teamId)
          || isQueued(queuedBeforeRosters, 'teamRoster', teamId) || isQueued(queuedBeforeRosters, 'team', teamId)) {
          skipped.teamRosters += roster.length;
          continue;
        }
        await localStore.setTeamRoster(teamId, roster);
        counts.teamRosters += roster.length;
      } catch (err) {
        const msg = `Failed to save team roster for ${teamId}: ${err instanceof Error ? err.message : 'Unknown error'}`;
        logger.error('[ReverseMigrationService] ' + msg);
        errors.push(msg);
      }
    }
    safeProgress('Saving teams...', 55);

    // Save seasons (with timestamp-based conflict resolution)
    const existingSeasons = await localStore.getSeasons(true);
    const existingSeasonMap = new Map(existingSeasons.map(s => [s.id, s]));

    for (const season of cloudData.seasons) {
      try {
        if (isQueued(queued, 'season', season.id)) { skipped.seasons++; continue; }
        const existingSeason = existingSeasonMap.get(season.id);
        if (shouldWriteBasedOnTimestamp(season.updatedAt, existingSeason?.updatedAt)) {
          await localStore.upsertSeason(withRestorableAgeGroup(season, 'season'));
          counts.seasons++;
        } else {
          skipped.seasons++;
          logger.info('[ReverseMigrationService] Skipping season (local is newer)', {
            seasonId: season.id,
            cloudUpdatedAt: season.updatedAt,
            localUpdatedAt: existingSeason?.updatedAt,
          });
        }
      } catch (err) {
        const msg = `Failed to save season ${season.name}: ${err instanceof Error ? err.message : 'Unknown error'}`;
        logger.error('[ReverseMigrationService] ' + msg);
        errors.push(msg);
      }
    }

    // Save tournaments (with timestamp-based conflict resolution)
    const existingTournaments = await localStore.getTournaments(true);
    const existingTournamentMap = new Map(existingTournaments.map(t => [t.id, t]));

    for (const tournament of cloudData.tournaments) {
      try {
        if (isQueued(queued, 'tournament', tournament.id)) { skipped.tournaments++; continue; }
        const existingTournament = existingTournamentMap.get(tournament.id);
        if (shouldWriteBasedOnTimestamp(tournament.updatedAt, existingTournament?.updatedAt)) {
          await localStore.upsertTournament(withRestorableAgeGroup(tournament, 'tournament'));
          counts.tournaments++;
        } else {
          skipped.tournaments++;
          logger.info('[ReverseMigrationService] Skipping tournament (local is newer)', {
            tournamentId: tournament.id,
            cloudUpdatedAt: tournament.updatedAt,
            localUpdatedAt: existingTournament?.updatedAt,
          });
        }
      } catch (err) {
        const msg = `Failed to save tournament ${tournament.name}: ${err instanceof Error ? err.message : 'Unknown error'}`;
        logger.error('[ReverseMigrationService] ' + msg);
        errors.push(msg);
      }
    }
    safeProgress('Saving seasons and tournaments...', 60);

    // Save personnel (with timestamp-based conflict resolution)
    // Personnel have updatedAt, so we only overwrite if cloud is newer
    const existingPersonnel = await localStore.getAllPersonnel();
    const existingPersonnelMap = new Map(existingPersonnel.map(p => [p.id, p]));

    for (const person of cloudData.personnel) {
      try {
        if (isQueued(queued, 'personnel', person.id)) { skipped.personnel++; continue; }
        const existingPerson = existingPersonnelMap.get(person.id);
        if (shouldWriteBasedOnTimestamp(person.updatedAt, existingPerson?.updatedAt)) {
          await localStore.upsertPersonnelMember(person);
          counts.personnel++;
        } else {
          skipped.personnel++;
          logger.info('[ReverseMigrationService] Skipping personnel (local is newer)', {
            personnelId: person.id,
            cloudUpdatedAt: person.updatedAt,
            localUpdatedAt: existingPerson?.updatedAt,
          });
        }
      } catch (err) {
        const msg = `Failed to save personnel ${person.name}: ${err instanceof Error ? err.message : 'Unknown error'}`;
        logger.error('[ReverseMigrationService] ' + msg);
        errors.push(msg);
      }
    }
    safeProgress('Saving personnel...', 65);

    // Save games (with timestamp-based conflict resolution)
    const existingGames = await localStore.getGames();
    const gameEntries = Object.entries(cloudData.games);

    // DIAGNOSTIC: Log game counts to help debug hydration issues
    logger.info('[ReverseMigrationService] Game hydration starting', {
      cloudGamesCount: gameEntries.length,
      localGamesCount: Object.keys(existingGames).length,
    });

    for (let i = 0; i < gameEntries.length; i++) {
      const [gameId, game] = gameEntries[i];
      try {
        if (isQueued(queued, 'game', gameId)) { skipped.games++; continue; }
        const existingGame = existingGames[gameId];
        if (shouldWriteBasedOnTimestamp(game.updatedAt, existingGame?.updatedAt)) {
          await localStore.saveGame(gameId, withRestorableAgeGroup(game, 'game'));
          counts.games++;
          // This device's copy is now the cloud's: record the version it is based on,
          // so a later save made on an outdated copy is refused (review 3.7).
          const cloudVersion = cloudStore.getCachedGameVersion(gameId);
          // Exact: the local copy is now exactly this cloud version, even when it is lower
          // than a recorded one (cloud data cleared and re-uploaded restarts at 1).
          if (typeof cloudVersion === 'number') await setGameBaseVersion(userId, gameId, cloudVersion, { exact: true });
        } else {
          skipped.games++;
          // Seed the base for a device that had this game before the record existed
          // (review 3.7, else it would never be protected: the pull stamps what it writes,
          // so an unchanged local copy always looks newer). Sound here because nothing is
          // queued for it (checked above) and the cloud is not newer - had the cloud
          // changed since this copy was written, it would have been written instead.
          if (await getGameBaseVersion(userId, gameId) === undefined) {
            const cloudVersion = cloudStore.getCachedGameVersion(gameId);
            if (typeof cloudVersion === 'number') await setGameBaseVersion(userId, gameId, cloudVersion);
          }
          logger.info('[ReverseMigrationService] Skipping game (local is newer)', {
            gameId,
            cloudUpdatedAt: game.updatedAt,
            localUpdatedAt: existingGame?.updatedAt,
          });
        }
        // Progress updates for games (65-90%)
        const gameProgress = 65 + Math.floor((i / gameEntries.length) * 25);
        safeProgress(`Saving games... (${i + 1}/${gameEntries.length})`, gameProgress);
      } catch (err) {
        const msg = `Failed to save game ${gameId}: ${err instanceof Error ? err.message : 'Unknown error'}`;
        logger.error('[ReverseMigrationService] ' + msg);
        errors.push(msg);
      }
    }

    // Save player adjustments (no timestamp check either - same fresh queue read).
    const queuedBeforeAdjustments = (await readQueuedIds(userId)) ?? queued;
    for (const [playerId, adjustments] of cloudData.playerAdjustments) {
      for (const adj of adjustments) {
        try {
          if (isQueued(queued, 'playerAdjustment', adj.id) || isQueued(queuedBeforeAdjustments, 'playerAdjustment', adj.id)) {
            skipped.playerAdjustments++;
            continue;
          }
          await localStore.upsertPlayerAdjustment(adj);
          counts.playerAdjustments++;
        } catch (err) {
          const msg = `Failed to save adjustment for player ${playerId}: ${err instanceof Error ? err.message : 'Unknown error'}`;
          logger.error('[ReverseMigrationService] ' + msg);
          errors.push(msg);
        }
      }
    }
    safeProgress('Saving adjustments...', 92);

    // Save warmup plan
    // Settings and the warmup plan have no timestamp check, and the coach may edit them
    // while this pull runs: re-read the queue right before writing them.
    const queuedNow = (await readQueuedIds(userId)) ?? queued;
    if (cloudData.warmupPlan && !anyQueued(queued, 'warmupPlan') && !anyQueued(queuedNow, 'warmupPlan')) {
      try {
        await localStore.saveWarmupPlan(cloudData.warmupPlan);
        counts.warmupPlan = true;
      } catch (err) {
        const msg = `Failed to save warmup plan: ${err instanceof Error ? err.message : 'Unknown error'}`;
        logger.error('[ReverseMigrationService] ' + msg);
        errors.push(msg);
      }
    }

    // Save settings
    if (cloudData.settings && !anyQueued(queued, 'settings') && !anyQueued(queuedNow, 'settings')) {
      try {
        // Same rule as the other entities: the cloud copy only when it is newer. A device
        // without its own settings yet (no updatedAt) takes the cloud's.
        const localSettings = await localStore.getSettings();
        if (shouldWriteBasedOnTimestamp(cloudData.settings.updatedAt, localSettings.updatedAt)) {
          // The open game is this device's own: another device's last-opened game must
          // not replace it (the wrong game opened after reconnecting, and a running
          // clock for this device's game was discarded). Decided by whether this device
          // HAS an open game - not by its settings' updatedAt, which settings saved by
          // older versions lack. A device with no open game starts from the cloud's.
          // Final review S4: the practice results in the row are kept from both devices - a
          // practice finished here and not yet in the cloud copy is not dropped by the pull.
          const runs = mergeRunsAfterRefusedWrite(cloudData.settings.training, localSettings.training);
          await localStore.saveSettings({
            ...cloudData.settings,
            ...(runs.changed ? { training: runs.training as AppSettings['training'] } : {}),
            currentGameId: localSettings.currentGameId || cloudData.settings.currentGameId,
          });
          counts.settings = true;
        } else {
          // This device's settings are newer, but another device's practice results still come in.
          const runs = mergeRunsAfterRefusedWrite(localSettings.training, cloudData.settings.training);
          if (runs.changed) await localStore.saveSettings({ ...localSettings, training: runs.training as AppSettings['training'] });
          skipped.settings = true;
        }
      } catch (err) {
        const msg = `Failed to save settings: ${err instanceof Error ? err.message : 'Unknown error'}`;
        logger.error('[ReverseMigrationService] ' + msg);
        errors.push(msg);
      }
    }

    // Playing-time planner stores. Restore helpers preserve cloud timestamps
    // (a normal save would re-stamp updatedAt and defeat per-plan LWW) and let
    // newer local edits win. Planned subs exist only for plan-created games,
    // so the link keys are the complete sub universe.
    try {
      const [cloudPlans, cloudLinks] = await Promise.all([
        cloudStore.getPlaytimePlans(),
        cloudStore.getPlaytimePlanLinks(),
      ]);
      counts.playtimePlans = await localStore.restorePlaytimePlans(cloudPlans);
      counts.playtimePlanLinks = await localStore.restorePlaytimePlanLinks(cloudLinks);
      counts.playtimeGameSubs = await localStore.restorePlaytimeGameSubs(
        await cloudStore.getAllPlaytimeGameSubs(),
      );
    } catch (err) {
      const msg = `Failed to hydrate playtime plans: ${err instanceof Error ? err.message : 'Unknown error'}`;
      logger.error('[ReverseMigrationService] ' + msg);
      errors.push(msg);
    }
    // Playbook game themes: only for accounts with the playbook flag (PLAYBOOK_FEATURE) (as last
    // known on this device) - nobody else makes a request for them. The cloud's list wins for a
    // game with no change on its way from here (final review D3). Best effort:
    // NOT a hydration error (that would also hold back the deletion pass below
    // for a selection that is quick to redo); the next launch tries again.
    if (hasCachedAccountFeature(userId, PLAYBOOK_FEATURE)) {
      try {
        counts.gameThemes = await pullGameThemesFromCloud(localStore, cloudStore, {
          queued,
          startedAt,
          cloudGameIds: new Set(Object.keys(cloudData.games)),
        });
      } catch (err) {
        logger.warn('[ReverseMigrationService] Could not hydrate game themes', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }
    // Training planner (drills + sessions): always (never gated by the Treenit UI
    // switch, so a coach's practices reach every device). The newer copy wins (timestamps kept); a record with a change still queued
    // on this device is left alone - the queue pushes it. Best effort like the
    // themes: not a hydration error; the next launch tries again.
    try {
      // Final review S5: each type read and stored on its own (allSettled), so one failing
      // read (active-time records before 086, a transient error) never holds back the others.
      const [cloudDrills, cloudSessions, cloudMeasurements, cloudOwnConcepts] = await Promise.allSettled([
        cloudStore.getDrills(),
        cloudStore.getTrainingSessions(),
        cloudStore.getActiveTimeRecords(),
        cloudStore.getOwnConcepts(),
      ]);
      const failed: string[] = [];
      if (cloudDrills.status === 'fulfilled') {
        counts.drills = await localStore.restoreDrills(
          cloudDrills.value.filter((d) => !isQueued(queued, 'drill', d.id)),
        );
      } else failed.push('drills');
      if (cloudSessions.status === 'fulfilled') {
        counts.trainingSessions = await localStore.restoreTrainingSessions(
          cloudSessions.value.filter((t) => !isQueued(queued, 'trainingSession', t.id)),
        );
      } else failed.push('trainingSessions');
      if (cloudMeasurements.status === 'fulfilled') {
        counts.activeTimeRecords = await localStore.restoreActiveTimeRecords(
          cloudMeasurements.value.filter((r) => !isQueued(queued, 'activeTimeRecord', r.id)),
        );
      } else failed.push('activeTimeRecords');
      // Pelikirja own concepts (089): the same rule.
      if (cloudOwnConcepts.status === 'fulfilled') {
        counts.ownConcepts = await localStore.restoreOwnConcepts(
          cloudOwnConcepts.value.filter((r) => !isQueued(queued, 'ownConcept', r.id)),
        );
      } else failed.push('ownConcepts');
      if (failed.length > 0) {
        const reasons = [cloudDrills, cloudSessions, cloudMeasurements, cloudOwnConcepts]
          .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
          .map((r) => (r.reason instanceof Error ? r.reason.message : 'Unknown error'));
        logger.warn('[ReverseMigrationService] Could not hydrate some training data', { failed, error: reasons.join('; ') });
      }
    } catch (err) {
      logger.warn('[ReverseMigrationService] Could not hydrate training data', {
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
    // Deletions made on other devices: only after a fully clean pull, and never on an
    // uncertain picture (see removeItemsDeletedElsewhere). A failure here is not a
    // hydration failure - nothing was removed, and the next launch tries again.
    let removed = 0;
    if (errors.length === 0 && queued !== null) {
      try {
        removed = await removeItemsDeletedElsewhere(localStore, cloudStore, userId, startedAt, queued);
      } catch (err) {
        logger.warn('[ReverseMigrationService] Deletion pass skipped', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }
    safeProgress('Finalizing...', 98);

    const success = errors.length === 0;
    logger.info('[ReverseMigrationService] Hydration complete', {
      success,
      counts,
      skipped,
      errorCount: errors.length,
    });
    safeProgress('Complete', 100);

    return { success, counts, skipped, removed, errors };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : 'Unknown error';
    if (isTransientStorageError(error)) {
      // Local storage did not open in time (Android cold start / resume). Retried by
      // hydrateLocalFromCloudWithRetry, which reports once if every attempt fails.
      logger.warn('[ReverseMigrationService] Hydration failed: local storage temporarily unavailable', error);
    } else {
      logger.error('[ReverseMigrationService] Hydration failed:', error);
    }
    errors.push(`Hydration failed: ${errorMsg}`);
    return { success: false, counts, skipped, errors };
  } finally {
    // Clean up stores
    try {
      if (cloudStore) await cloudStore.close();
    } catch (e) {
      logger.warn('[ReverseMigrationService] Error closing cloudStore during hydration:', e);
    }
    // DELIBERATELY NOT closing localStore. `LocalDataStore.close()` calls
    // `closeUserStorageAdapter(userId)`, which closes the PROCESS-WIDE cached
    // IndexedDB adapter for that user - not just this instance's handle. That
    // is right for the factory, which closes the store on sign-out or a user
    // switch, and `closeUserStorageAdapter` says so about itself: "safe
    // because close() is called on sign-out and get() is called on sign-in -
    // these never overlap in a single-user PWA."
    //
    // A transient store created mid-session breaks that assumption. Closing it
    // pulled the connection out from under the app's own DataStore, which went
    // on holding a closed adapter for the rest of the page's life - every read
    // failing, the coach shown first-run onboarding over their own account,
    // and nothing fixing it short of reopening the app. The retries could not
    // win because each attempt re-broke it on the way out.
    //
    // The adapter is cached and shared by design and the factory owns its
    // lifecycle, so the correct cleanup here is none at all.
  }
}

/**
 * Is this failure the auth layer not being ready yet, rather than a real fault?
 *
 * Shared so the two callers cannot drift apart: `page.tsx` tests the string
 * from `hasCloudData()` and the array from `hydrateLocalFromCloud()`, and it
 * had grown its own copy of this list in both places.
 *
 * These are not failures at all - the Supabase client loads its session from
 * storage asynchronously, so a check that runs too early sees no session. The
 * caller's job is to wait and let the normal retry come round again, NOT to
 * tell the coach anything.
 */
export function isAuthNotReadyError(error: string | string[] | undefined): boolean {
  const texts = typeof error === 'string' ? [error] : error ?? [];
  return texts.some(
    (e) => e.includes('Not authenticated') || e.includes('auth') || e.includes('sign in'),
  );
}

/** Attempts, and the pause before each retry. Short: the first call blocks startup. */
const HYDRATION_RETRY_DELAYS_MS = [400, 1200];

/**
 * Whether a hydration changed anything on this device - any entity type, not only games,
 * players and teams (review 3.5: a pull that brought only seasons, tournaments, staff,
 * external games or settings left the Home lists stale until the next launch).
 */
export function hydrationChangedAnything(result: HydrationResult): boolean {
  const counted = Object.values(result.counts).some((v) => (typeof v === 'number' ? v > 0 : v === true));
  return counted || (result.removed ?? 0) > 0;
}

/**
 * `hydrateLocalFromCloud` with retries, which is what every caller wants.
 *
 * WHY THIS EXISTS. A first load on a new origin - a fresh preview URL, or a
 * coach signing in on a new phone - is the one case where local is empty and
 * everything has to come down from the cloud. It is also the case most exposed
 * to a race: the Supabase session is restored asynchronously, so the first
 * attempt can start before the token is reliably in place. The observed
 * symptom was an alarming "could not load your cloud data" over an app showing
 * none of the coach's games, which a reload then fixed - the worst possible
 * moment to imply that data is gone.
 *
 * RETRYING IS SAFE because hydration is merge-safe by construction: it skips
 * any entity whose local copy is newer, so running it twice imports nothing
 * twice. That is the same property that lets the background path re-run it on
 * every launch.
 *
 * Auth-not-ready is NOT retried here. It has its own, better handling in the
 * caller - stand down and let the next effect cycle try once auth has settled -
 * and burning the retries on it would only delay that by a couple of seconds.
 */
export async function hydrateLocalFromCloudWithRetry(
  userId: string,
  onProgress?: (message: string, progress: number) => void,
): Promise<HydrationResult> {
  let result = await hydrateLocalFromCloud(userId, onProgress);

  for (const delay of HYDRATION_RETRY_DELAYS_MS) {
    if (result.success || isAuthNotReadyError(result.errors)) return result;

    logger.warn('[ReverseMigrationService] Hydration failed, retrying', {
      delay,
      errors: result.errors,
    });
    await new Promise((resolve) => setTimeout(resolve, delay));
    result = await hydrateLocalFromCloud(userId, onProgress);
  }

  // Every attempt failed because local storage would not open: this is the one
  // Sentry error for the incident (the attempts only warned), with diagnostics.
  if (!result.success && result.errors.some((e) => e.includes(TRANSIENT_STORAGE_OPEN_MESSAGE))) {
    let storageDiagnostics: Record<string, unknown> | undefined;
    try {
      storageDiagnostics = await collectStorageDiagnostics();
    } catch {
      // Diagnostics are optional
    }
    logger.error(
      '[ReverseMigrationService] Hydration failed after retries: local storage unavailable',
      new Error(result.errors.join('; ')),
      { attempts: HYDRATION_RETRY_DELAYS_MS.length + 1, storageDiagnostics },
    );
  }

  return result;
}
