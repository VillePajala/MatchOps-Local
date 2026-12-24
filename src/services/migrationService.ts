/**
 * Migration Service - Local to Cloud Data Migration
 *
 * Handles one-way migration from IndexedDB (local mode) to Supabase (cloud mode).
 *
 * CRITICAL PRINCIPLES:
 * 1. Local data is READ-ONLY during migration - never modified, never deleted
 * 2. Cloud writes use upserts - safe to retry, handles duplicates
 * 3. Verification required - migration not "complete" until counts verified
 * 4. No auto-cleanup - user explicitly chooses to clear local data after success
 *
 * Part of Phase 4 Supabase implementation (PR #6).
 *
 * @see docs/03-active-plans/supabase-implementation-guide.md Section 8
 */

import { LocalDataStore } from '@/datastore/LocalDataStore';
import { SupabaseDataStore } from '@/datastore/SupabaseDataStore';
import type { PlaytimePlanCollection } from '@/utils/playtimePlanner/types';
import type { PlanLinksCollection } from '@/utils/playtimePlanner/planLinks';
import type { GameSubsCollection } from '@/utils/playtimePlanner/gameSubs';
import type { GameThemesCollection } from '@/playbook/gameThemeTypes';
import type { Drill, TrainingSession } from '@/training/types';
import type { ActiveTimeRecord } from '@/training/activeTime';
import type { OwnConcept } from '@/playbook/ownConcepts';
import { CRITICAL_RECORD_KINDS, type ContentEntityType, type SyncedEntityType } from '@/datastore/syncedEntities';
import { getAuthService } from '@/datastore/factory';
import { consumeAnonymousDataImportRequest, isMigrationOfferPostponed } from '@/config/backendConfig';
import { getSupabaseClient } from '@/datastore/supabase/client';
import type { AuthService } from '@/interfaces/AuthService';
import { NetworkError } from '@/interfaces/DataStoreErrors';
import { validateGame } from '@/datastore/validation';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import { AGE_GROUPS } from '@/config/gameOptions';
import type { Player, Team, TeamPlayer, Season, Tournament, Personnel, SavedGamesCollection, PlayerStatAdjustment, AppSettings } from '@/types';
import type { WarmupPlan } from '@/types/warmupPlan';
import logger from '@/utils/logger';
import * as Sentry from '@sentry/nextjs';

// =============================================================================
// MIGRATION CRASH RECOVERY
// =============================================================================

/**
 * SessionStorage key for tracking migration-in-progress state.
 * Persists across page reloads (same tab) but not tab close — prevents stale flags.
 * If the page reloads during migration, this flag signals the MigrationWizard
 * to show a "migration may be incomplete, retry?" message.
 */
const MIGRATION_IN_PROGRESS_KEY = 'matchops_cloud_migration_in_progress';

function setMigrationInProgress(): void {
  try {
    sessionStorage.setItem(MIGRATION_IN_PROGRESS_KEY, Date.now().toString());
  } catch {
    // sessionStorage unavailable (private browsing) — non-critical
  }
}

function clearMigrationInProgress(): void {
  try {
    sessionStorage.removeItem(MIGRATION_IN_PROGRESS_KEY);
  } catch {
    // sessionStorage unavailable — non-critical
  }
}

/**
 * Check if a previous migration was interrupted (page reload during migration).
 * Returns true if migration was in progress when the page last reloaded.
 */
export function wasMigrationInterrupted(): boolean {
  try {
    return sessionStorage.getItem(MIGRATION_IN_PROGRESS_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Clear the interrupted migration flag (call after user acknowledges or retries).
 */
export function clearInterruptedMigrationFlag(): void {
  clearMigrationInProgress();
}

// =============================================================================
// TYPES
// =============================================================================

/**
 * Migration progress stages.
 */
export type MigrationStage =
  | 'preparing'
  | 'exporting'
  | 'validating'
  | 'clearing'
  | 'uploading'
  | 'verifying'
  | 'complete'
  | 'error';

/**
 * Progress information during migration.
 */
export interface MigrationProgress {
  stage: MigrationStage;
  progress: number; // 0-100
  currentEntity?: string;
  message?: string;
  error?: string;
}

/**
 * Counts of migrated entities.
 */
export interface MigrationCounts {
  players: number;
  teams: number;
  teamRosters: number;
  seasons: number;
  tournaments: number;
  games: number;
  personnel: number;
  playerAdjustments: number;
  warmupPlan: boolean;
  settings: boolean;
  /** The training planner's drills and practices (counted by getLocalDataSummary). */
  drills?: number;
  trainingSessions?: number;
  /** Aktiivinen aika measurements (086). */
  activeTimeRecords?: number;
  /** Pelikirja own concepts (089). */
  ownConcepts?: number;
  /** Playing-time plans (counted by getLocalDataSummary). */
  playtimePlans?: number;
}

/**
 * Result of migration operation.
 */
export interface MigrationResult {
  success: boolean;
  migrated: MigrationCounts;
  errors: string[];
  warnings: string[];
}

/**
 * Progress callback type.
 */
export type MigrationProgressCallback = (progress: MigrationProgress) => void;

/**
 * Migration mode.
 * - 'merge': Add/update cloud data (upsert behavior, default)
 * - 'replace': Clear cloud data first, then upload fresh
 */
export type MigrationMode = 'merge' | 'replace';

/**
 * Result of checking if user has local data.
 * Distinguishes between "no data" and "check failed".
 */
export interface LocalDataCheckResult {
  /** Whether user has data locally (only valid if checkFailed is false) */
  hasData: boolean;
  /** Whether the check itself failed (IndexedDB error, etc.) */
  checkFailed: boolean;
  /** Error message if check failed */
  error?: string;
}

/**
 * Local data snapshot for migration.
 */
interface LocalDataSnapshot {
  players: Player[];
  teams: Team[];
  teamRosters: Map<string, TeamPlayer[]>; // teamId -> roster (full TeamPlayer objects)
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
  /** Playbook game themes (gameId -> themes). */
  gameThemes: GameThemesCollection;
  /** Training planner (071): the coach's drills (incl. own copies of starter drills) and sessions. */
  drills: Drill[];
  trainingSessions: TrainingSession[];
  /** Aktiivinen aika measurements (086). */
  activeTimeRecords: ActiveTimeRecord[];
  /** Pelikirja own concepts (089). */
  ownConcepts: OwnConcept[];
}

// The snapshot holds exactly the synced entity types (syncedEntities.ts): adding a type
// there without exporting it here - or the other way round - fails to compile.
type ExactKeys<A, B> = [Exclude<A, B>, Exclude<B, A>] extends [never, never] ? true : never;
const SNAPSHOT_HOLDS_EVERY_SYNCED_TYPE: ExactKeys<keyof LocalDataSnapshot, SyncedEntityType> = true;
void SNAPSHOT_HOLDS_EVERY_SYNCED_TYPE;

/**
 * How many records of each content type (syncedEntities.ts) a snapshot holds. A
 * Record over ContentEntityType: a new content type cannot be left out.
 */
const SNAPSHOT_CONTENT_COUNTS: Record<ContentEntityType, (s: LocalDataSnapshot) => number> = {
  games: (s) => Object.keys(s.games).length,
  players: (s) => s.players.length,
  teams: (s) => s.teams.length,
  seasons: (s) => s.seasons.length,
  tournaments: (s) => s.tournaments.length,
  personnel: (s) => s.personnel.length,
  drills: (s) => s.drills.length,
  trainingSessions: (s) => s.trainingSessions.length,
  activeTimeRecords: (s) => s.activeTimeRecords.length,
  ownConcepts: (s) => s.ownConcepts.length,
  playtimePlans: (s) => Object.keys(s.playtimePlans ?? {}).length,
  warmupPlan: (s) => (s.warmupPlan ? 1 : 0),
};

/** Whether the snapshot holds anything a coach made (and so anything to move). */
function snapshotHasContent(snapshot: LocalDataSnapshot): boolean {
  return Object.values(SNAPSHOT_CONTENT_COUNTS).some((count) => count(snapshot) > 0);
}

/**
 * Validation error with context.
 */
interface ValidationError {
  entity: string;
  id?: string;
  message: string;
}

interface SkippedGame {
  id: string;
  reason: string;
}

/**
 * Tracks an individual entity that failed to upload during migration.
 * Mirrors the EntitySaveFailure type from reverseMigrationService for consistency.
 */
export interface EntityUploadFailure {
  /** Type of entity that failed */
  entityType: 'player' | 'team' | 'teamRoster' | 'season' | 'tournament' | 'personnel' | 'game' | 'adjustment' | 'warmupPlan' | 'settings' | 'playtimePlan' | 'playtimePlanLink' | 'playtimeGameSubs' | 'gameThemes' | 'drill' | 'trainingSession' | 'activeTimeRecord' | 'ownConcept';
  /** ID of the entity (if available) */
  entityId?: string;
  /** Display name for the entity (for user-friendly error messages) */
  entityName?: string;
  /** Error message */
  error: string;
}

/**
 * Result of uploading data to cloud storage.
 */
interface UploadedEntityIds {
  players: Set<string>;
  teams: Set<string>;
  seasons: Set<string>;
  tournaments: Set<string>;
  games: Set<string>;
  personnel: Set<string>;
}

interface UploadToCloudResult {
  counts: MigrationCounts;
  failures: EntityUploadFailure[];
  warnings: string[];
  uploadedIds: UploadedEntityIds;
}

/**
 * Cloud entity counts for pre/post migration comparison.
 */
interface CloudCounts {
  players: number;
  teams: number;
  seasons: number;
  tournaments: number;
  games: number;
  personnel: number;
}

// =============================================================================
// CONSTANTS
// =============================================================================

// The fixed messages live in their own module (the wizard translates them without loading this service).
export { MIGRATION_MESSAGES } from './migrationMessages';
import { MIGRATION_MESSAGES } from './migrationMessages';

/**
 * Progress percentage ranges for each stage.
 * Exported for testing but not part of public API.
 */
export const PROGRESS_RANGES = {
  PREPARING: { start: 0, end: 5 },
  EXPORTING: { start: 5, end: 25 },
  VALIDATING: { start: 25, end: 30 },
  UPLOADING: { start: 30, end: 85 },
  VERIFYING: { start: 85, end: 100 },
} as const;

/**
 * In replace mode, the "clearing" step happens before uploading.
 * This offset shifts the uploading progress bar to account for clearing time,
 * so the progress bar doesn't appear to "jump" when clearing completes.
 * Value: 5% of total progress (allocates first 5% of UPLOADING range to clearing).
 */
export const CLEARING_STAGE_PROGRESS_OFFSET = 5;

// =============================================================================
// MIGRATION LOCK (Promise Deduplication Pattern)
// =============================================================================

/**
 * Prevents concurrent migrations using Promise deduplication.
 *
 * Pattern: Store the in-flight Promise so concurrent callers wait for the
 * same result instead of getting an error. This matches the pattern used
 * in SupabaseDataStore.initialize() and SupabaseAuthService.initialize().
 *
 * Why Promise > boolean flag:
 * - Boolean: Concurrent call #2 gets "already in progress" error, must retry
 * - Promise: Concurrent call #2 waits and gets the same result as call #1
 *
 * The promise is reset to null in finally block, so next call starts fresh.
 */
let migrationPromise: Promise<MigrationResult> | null = null;

/**
 * Check if a migration is currently in progress.
 */
export function isMigrationRunning(): boolean {
  return migrationPromise !== null;
}

// =============================================================================
// MAIN MIGRATION FUNCTION
// =============================================================================

/**
 * Migrate all local data to cloud.
 *
 * This is the main entry point for local → cloud migration.
 * Local data is NEVER modified - safe to retry on any failure.
 *
 * @param onProgress - Callback for progress updates
 * @returns Migration result with counts and any errors
 *
 * @example
 * ```typescript
 * const result = await migrateLocalToCloud((progress) => {
 *   console.log(`${progress.stage}: ${progress.progress}%`);
 * });
 *
 * if (result.success) {
 *   console.log('Migrated', result.migrated.games, 'games');
 * } else {
 *   console.error('Errors:', result.errors);
 * }
 * ```
 */
export async function migrateLocalToCloud(
  onProgress: MigrationProgressCallback,
  mode: MigrationMode = 'merge'
): Promise<MigrationResult> {
  // Promise deduplication: if migration is already in progress, wait for it
  // This is safer than returning an error because concurrent callers get the
  // actual result instead of having to implement retry logic
  //
  // NOTE: Concurrent callers will NOT receive progress callbacks - only the first
  // caller's onProgress function is used. Concurrent callers receive the final
  // result when the migration completes. This is acceptable because:
  // 1. Concurrent calls are rare (user double-clicking, navigation)
  // 2. The result is what matters, not the progress display
  if (migrationPromise) {
    logger.info('[MigrationService] Migration already in progress, waiting for completion (progress callbacks will not be received)');
    return migrationPromise;
  }

  // Set recovery flag so page reloads can detect interrupted migration
  setMigrationInProgress();

  // Start new migration and store the promise
  migrationPromise = performMigration(onProgress, mode);

  try {
    const result = await migrationPromise;
    // Clear recovery flag on successful completion
    clearMigrationInProgress();
    return result;
  } catch (error) {
    // Clear recovery flag on explicit error (not a page reload interruption)
    clearMigrationInProgress();
    throw error;
  } finally {
    // Reset promise so next call starts fresh
    migrationPromise = null;
  }
}

/**
 * Internal migration implementation.
 * Separated from migrateLocalToCloud to enable Promise deduplication pattern.
 */
async function performMigration(
  onProgress: MigrationProgressCallback,
  mode: MigrationMode
): Promise<MigrationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  const emptyResult: MigrationResult = {
    success: false,
    migrated: {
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
    },
    errors,
    warnings,
  };

  // Safe progress callback that won't crash migration if callback throws
  const safeProgress = (progress: MigrationProgress) => {
    try {
      onProgress(progress);
    } catch (err) {
      // Use warn level - callback failures don't stop migration, but should be investigated
      logger.warn('[MigrationService] Progress callback error:', err);
      // Track in Sentry - callback failures could indicate UI bugs
      // Wrap in nested try/catch so Sentry failure doesn't defeat purpose of safeProgress
      try {
        Sentry.captureException(err, {
          tags: { component: 'MigrationService', action: 'progressCallback' },
          level: 'warning',
          extra: { stage: progress.stage, progress: progress.progress },
        });
      } catch {
        // Sentry failure is acceptable - migration must continue
      }
    }
  };

  let localStore: LocalDataStore | null = null;
  let cloudStore: SupabaseDataStore | null = null;

  try {
    // Check network connectivity before starting
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      logger.warn('[MigrationService] Migration aborted: No network connectivity');
      return {
        ...emptyResult,
        errors: [MIGRATION_MESSAGES.NETWORK_ERROR],
      };
    }

    // Initialize data stores
    safeProgress({ stage: 'preparing', progress: 0, message: MIGRATION_MESSAGES.PREPARING });

    localStore = new LocalDataStore();
    cloudStore = new SupabaseDataStore();
    let movingUserId: string | undefined;

    await localStore.initialize();
    await cloudStore.initialize();

    // Refresh session before long operation to ensure we have a valid token.
    // Migrations can take minutes for large datasets - session might expire mid-operation.
    const authService = await getAuthService();
    try {
      const session = await authService.refreshSession();
      if (!session) {
        logger.warn('[MigrationService] Session refresh returned null - user may need to sign in again');
        return {
          ...emptyResult,
          errors: ['Session expired. Please sign in again and retry the migration.'],
        };
      }
      movingUserId = session.user?.id;
      logger.debug('[MigrationService] Session refreshed successfully before migration');
    } catch (refreshError) {
      // AuthError or NetworkError from refreshSession
      const errorMsg = refreshError instanceof Error ? refreshError.message : 'Unknown error';
      logger.warn('[MigrationService] Failed to refresh session before migration:', errorMsg);
      return {
        ...emptyResult,
        errors: [`Session refresh failed: ${errorMsg}. Please sign in again and retry.`],
      };
    }

    // Step 1: Export local data (read-only)
    safeProgress({ stage: 'exporting', progress: PROGRESS_RANGES.EXPORTING.start, message: MIGRATION_MESSAGES.EXPORTING });

    const localData = await exportAllLocalData(localStore, safeProgress);

    // Early return if no data to migrate. Derived from the shared content list (r31):
    // a coach with only drills and practices was told "No data" and nothing moved.
    if (!snapshotHasContent(localData)) {
      safeProgress({ stage: 'complete', progress: 100, message: 'No data to migrate.' });
      return {
        ...emptyResult,
        success: true, // Empty migration is still "successful"
        warnings: ['No local data found to migrate.'],
      };
    }

    // Step 2: Validate data integrity
    safeProgress({ stage: 'validating', progress: PROGRESS_RANGES.VALIDATING.start, message: MIGRATION_MESSAGES.VALIDATING });
    logger.info('[MigrationService] Step 2: Validating data integrity');

    const validationWarnings = validateLocalData(localData);
    if (validationWarnings.length > 0) {
      // Validation warnings are non-blocking - we proceed but inform the user
      validationWarnings.forEach((warning) => {
        warnings.push(`${warning.entity}${warning.id ? ` (${warning.id})` : ''}: ${warning.message}`);
      });
      logger.warn('[MigrationService] Validation warnings:', validationWarnings);
    }
    logger.info('[MigrationService] Validation complete, proceeding to sanitization');

    // Step 3: Sanitize orphaned references in games
    // Games may reference seasons/tournaments/teams that no longer exist
    // We clean these up by setting to empty string (becomes NULL in DB)
    const { sanitizedGames, warnings: sanitizeWarnings } = sanitizeGameReferences(localData);
    if (sanitizeWarnings.length > 0) {
      warnings.push(...sanitizeWarnings);
    }
    // Normalize game payloads to satisfy cloud validation/constraints
    const { sanitizedGames: normalizedGames, warnings: normalizeWarnings, skippedGames } = sanitizeGamesForMigration(sanitizedGames);
    if (normalizeWarnings.length > 0) {
      warnings.push(...normalizeWarnings);
    }
    // Update localData with sanitized games for upload
    const sanitizedLocalData = { ...localData, games: normalizedGames };

    if (skippedGames.length > 0) {
      const MAX_SKIPPED_TO_REPORT = 5;
      for (const skipped of skippedGames.slice(0, MAX_SKIPPED_TO_REPORT)) {
        errors.push(`Game ${skipped.id}: ${skipped.reason}`);
      }
      if (skippedGames.length > MAX_SKIPPED_TO_REPORT) {
        errors.push(`... and ${skippedGames.length - MAX_SKIPPED_TO_REPORT} more games skipped`);
      }
    }

    if (!snapshotHasContent(sanitizedLocalData)) {
      return {
        ...emptyResult,
        errors: [...errors, 'No valid local data remained after validation. Migration aborted to protect cloud data.'],
        warnings,
      };
    }

    if (mode === 'replace' && skippedGames.length > 0) {
      return {
        ...emptyResult,
        errors: [...errors, 'Replace migration aborted because some games were invalid. Please fix local data or use merge mode.'],
        warnings,
      };
    }

    // Step 4: Clear cloud data if mode is 'replace'
    // This must succeed before upload - if clear fails, abort migration to prevent
    // unexpected merge behavior when user expected replace
    if (mode === 'replace') {
      safeProgress({ stage: 'clearing', progress: PROGRESS_RANGES.UPLOADING.start, message: 'Clearing existing cloud data...' });
      logger.info('[MigrationService] Replace mode: clearing existing cloud data');
      try {
        await cloudStore.clearAllUserData();
        warnings.push('CLOUD_CLEARED'); // Translation key marker - handled in MigrationWizard
      } catch (clearError) {
        const errorMessage = clearError instanceof Error ? clearError.message : 'Unknown error';
        logger.error('[MigrationService] Failed to clear cloud data in replace mode:', clearError);
        return {
          ...emptyResult,
          errors: [`Failed to clear existing cloud data: ${errorMessage}. Migration aborted to prevent unexpected merge.`],
        };
      }
    }

    // Step 5: Get pre-migration cloud counts (for verification)
    // This allows us to detect partial upload failures by comparing (post - pre) vs expected
    safeProgress({ stage: 'uploading', progress: PROGRESS_RANGES.UPLOADING.start, message: 'Checking cloud status...' });
    logger.info('[MigrationService] Step 5: Getting pre-migration cloud counts');
    const preCounts = await getCloudCounts(cloudStore);
    logger.info('[MigrationService] Pre-migration cloud counts retrieved', preCounts);

    // Step 6: Upload to cloud (uses upserts - safe to retry)
    // In replace mode, add 5% offset to account for clearing step time
    const uploadStartProgress = PROGRESS_RANGES.UPLOADING.start + (mode === 'replace' ? CLEARING_STAGE_PROGRESS_OFFSET : 0);
    safeProgress({ stage: 'uploading', progress: uploadStartProgress, message: MIGRATION_MESSAGES.UPLOADING });

    const { counts: uploadedCounts, failures: uploadFailures, warnings: uploadWarnings, uploadedIds } = await uploadToCloud(
      sanitizedLocalData,
      cloudStore,
      authService,
      safeProgress,
      mode
    );
    if (uploadWarnings.length > 0) {
      warnings.push(...uploadWarnings);
    }

    // Report upload failures (similar to reverseMigrationService pattern)
    const MAX_FAILURES_TO_REPORT = 5;
    if (uploadFailures.length > 0) {
      const criticalFailures = uploadFailures.filter(f => CRITICAL_RECORD_KINDS.includes(f.entityType));
      const otherFailures = uploadFailures.filter(f => !CRITICAL_RECORD_KINDS.includes(f.entityType));

      // Report critical failures as errors
      for (const failure of criticalFailures.slice(0, MAX_FAILURES_TO_REPORT)) {
        errors.push(`Failed to upload ${failure.entityType} "${failure.entityName || failure.entityId}": ${failure.error}`);
      }
      if (criticalFailures.length > MAX_FAILURES_TO_REPORT) {
        errors.push(`... and ${criticalFailures.length - MAX_FAILURES_TO_REPORT} more critical failures`);
      }

      // Report other failures as warnings
      for (const failure of otherFailures.slice(0, MAX_FAILURES_TO_REPORT)) {
        warnings.push(`Failed to upload ${failure.entityType} "${failure.entityName || failure.entityId}": ${failure.error}`);
      }
      if (otherFailures.length > MAX_FAILURES_TO_REPORT) {
        warnings.push(`... and ${otherFailures.length - MAX_FAILURES_TO_REPORT} more non-critical failures`);
      }
    }

    // Check for critical upload failures
    const hasCriticalUploadFailures =
      uploadFailures.some(f => CRITICAL_RECORD_KINDS.includes(f.entityType)) || skippedGames.length > 0;

    // CRITICAL: In replace mode, cloud data was already cleared. If upload had critical failures,
    // some data may be permanently lost. Add explicit error so user knows to restore from backup.
    if (mode === 'replace' && hasCriticalUploadFailures) {
      const totalGames = Object.keys(sanitizedLocalData.games).length;
      const failedGames = uploadFailures.filter(f => f.entityType === 'game').length + skippedGames.length;
      errors.push(
        `CRITICAL DATA LOSS WARNING: Cloud data was cleared but upload failed for some entities. ` +
        `${uploadedCounts.games} of ${totalGames} games were uploaded successfully. ` +
        `The remaining ${failedGames} games may be lost unless you have a local backup. ` +
        `Do NOT clear local data until you verify all your data is in the cloud.`
      );
    }

    // Step 7: Verify counts match (compares actual uploads vs expected)
    safeProgress({ stage: 'verifying', progress: PROGRESS_RANGES.VERIFYING.start, message: MIGRATION_MESSAGES.VERIFYING });

    const verified = await verifyMigration(sanitizedLocalData, cloudStore, preCounts, uploadedIds);

    // Add verification warnings (e.g., pre-existing cloud data)
    if (verified.warnings.length > 0) {
      warnings.push(...verified.warnings);
    }

    if (!verified.success) {
      errors.push(...verified.errors);
      return {
        ...emptyResult,
        migrated: uploadedCounts,
        errors,
        warnings,
      };
    }

    // Step 8: SUCCESS (only if no critical failures)
    const overallSuccess = verified.success && !hasCriticalUploadFailures;
    const message = overallSuccess ? MIGRATION_MESSAGES.SUCCESS : MIGRATION_MESSAGES.PARTIAL_FAILURE;
    safeProgress({ stage: 'complete', progress: PROGRESS_RANGES.VERIFYING.end, message });

    logger.info('[MigrationService] Migration completed', { uploadedCounts, success: overallSuccess, failureCount: uploadFailures.length });

    // Record it now, not when the coach taps Done: closing the app on the completion
    // screen must not bring the question back (review 3.2). Only when NOTHING failed -
    // a non-critical failure (settings, a roster) still counts as success above, and
    // sealing then would mean those items are never offered again. Unsealed, the coach
    // is asked again and the retry is safe (newer cloud copies are kept).
    if (overallSuccess && uploadFailures.length === 0 && movingUserId) {
      await markAnonymousDataMoved(movingUserId);
    }

    return {
      success: overallSuccess,
      migrated: uploadedCounts,
      errors,
      warnings,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    logger.error('[MigrationService] Migration failed:', error);

    // Classify error type for better user feedback
    // Check NetworkError class first (thrown by SupabaseDataStore), then fallback to string matching
    // for third-party errors (Supabase client, fetch API)
    const isNetworkError =
      error instanceof NetworkError ||
      (error instanceof Error && error.name === 'TypeError' && errorMessage.includes('fetch')) ||
      errorMessage.toLowerCase().includes('network') ||
      errorMessage.toLowerCase().includes('offline') ||
      errorMessage.toLowerCase().includes('connection') ||
      (typeof navigator !== 'undefined' && !navigator.onLine);

    const userMessage = isNetworkError
      ? MIGRATION_MESSAGES.NETWORK_ERROR
      : MIGRATION_MESSAGES.PARTIAL_FAILURE;

    safeProgress({
      stage: 'error',
      progress: 0,
      error: errorMessage,
      message: userMessage,
    });

    return {
      ...emptyResult,
      errors: [isNetworkError ? MIGRATION_MESSAGES.NETWORK_ERROR : errorMessage],
      warnings,
    };
  } finally {
    // Clean up resources
    if (cloudStore) {
      try {
        await cloudStore.close();
      } catch (e) {
        logger.warn('[MigrationService] Error closing cloudStore:', e);
      }
    }
    // NOT closing localStore - see the same note in reverseMigrationService.
    // LocalDataStore.close() closes the PROCESS-WIDE cached adapter for the
    // user (or clears the global cache when there is no userId), not just this
    // instance's handle. That is right for the factory on sign-out, and wrong
    // for a transient store built mid-session: it pulls the connection out
    // from under the app's own DataStore, which then reads through a closed
    // adapter until the page is reloaded. The adapter is cached and shared by
    // design and the factory owns its lifecycle, so the right cleanup here is
    // none.
    // Note: Migration lock (migrationPromise) is reset in the wrapper function
  }
}

// =============================================================================
// EXPORT FUNCTIONS
// =============================================================================

/**
 * Export all local data for migration.
 *
 * This is a READ-ONLY operation - local data is never modified.
 */
async function exportAllLocalData(
  localStore: LocalDataStore,
  onProgress: MigrationProgressCallback
): Promise<LocalDataSnapshot> {
  // Calculate progress steps within the exporting range
  const { start, end } = PROGRESS_RANGES.EXPORTING;
  const range = end - start;
  const stepCount = 15; // 15 progress steps while exporting
  const stepSize = range / stepCount;

  const exportProgress = (step: number, entity: string) => {
    const progress = Math.round(start + step * stepSize);
    onProgress({ stage: 'exporting', progress, currentEntity: entity });
  };

  // Players
  exportProgress(1, 'players');
  const players = await localStore.getPlayers();

  // Teams
  exportProgress(2, 'teams');
  const teams = await localStore.getTeams(true);

  // Team rosters (keep full TeamPlayer objects for setTeamRoster)
  exportProgress(3, 'team rosters');
  const allRosters = await localStore.getAllTeamRosters();
  const teamRosters = new Map<string, TeamPlayer[]>();
  for (const [teamId, roster] of Object.entries(allRosters)) {
    teamRosters.set(teamId, roster);
  }

  // Seasons - use getSeasons(true) to apply runtime migrations:
  // - Rule 16: Computes clubSeason if missing (based on startDate)
  exportProgress(4, 'seasons');
  const seasons = await localStore.getSeasons(true);

  // Tournaments - use getTournaments(true) to apply runtime migrations:
  // - Rule 13: Converts legacy 'level' field to 'series[]' array
  exportProgress(5, 'tournaments');
  const tournaments = await localStore.getTournaments(true);

  // Personnel
  exportProgress(6, 'personnel');
  const personnelResult = await localStore.getAllPersonnel();
  const personnel = normalizePersonnelArray(personnelResult);

  // Games (the big one)
  exportProgress(7, 'games');
  const games = await localStore.getGames();

  // Player adjustments - use batch method for single IndexedDB read (avoids N+1 queries)
  exportProgress(8, 'player adjustments');
  const playerAdjustments = await localStore.getAllPlayerAdjustments();

  // Warmup plan
  exportProgress(9, 'warmup plan');
  const warmupPlan = await localStore.getWarmupPlan();

  // Settings
  exportProgress(10, 'settings');
  const settings = await localStore.getSettings();

  // Playtime planner stores (plans + real-game links + planned subs). Subs are
  // read per link key - planned subs exist only for plan-created games.
  exportProgress(11, 'playtime plans');
  const playtimePlans = await localStore.getPlaytimePlans();
  const playtimePlanLinks = await localStore.getPlaytimePlanLinks();
  // Whole collection - subs can outlive their link (plan deleted, game kept).
  const playtimeGameSubs = await localStore.getAllPlaytimeGameSubs();
  const gameThemes = await localStore.getAllGameThemes();
  // Training planner.
  exportProgress(12, 'drills');
  const drills = await localStore.getDrills();
  exportProgress(13, 'training sessions');
  const trainingSessions = await localStore.getTrainingSessions();
  exportProgress(14, 'active time records');
  const activeTimeRecords = await localStore.getActiveTimeRecords();
  exportProgress(15, 'own concepts');
  const ownConcepts = await localStore.getOwnConcepts();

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

// =============================================================================
// VALIDATION FUNCTIONS
// =============================================================================

/**
 * Validate local data integrity before migration.
 *
 * Checks for:
 * - Orphan references (e.g., team references non-existent season)
 * - Data consistency issues
 *
 * Returns warnings, not blockers - migration proceeds with valid data.
 */
function validateLocalData(data: LocalDataSnapshot): ValidationError[] {
  const errors: ValidationError[] = [];

  const playerIds = new Set(data.players.map((p) => p.id));
  const teamIds = new Set(data.teams.map((t) => t.id));
  const seasonIds = new Set(data.seasons.map((s) => s.id));
  const tournamentIds = new Set(data.tournaments.map((t) => t.id));

  // Check team references
  for (const team of data.teams) {
    if (team.boundSeasonId && !seasonIds.has(team.boundSeasonId)) {
      errors.push({
        entity: 'Team',
        id: team.id,
        message: `References non-existent season: ${team.boundSeasonId}`,
      });
    }
    if (team.boundTournamentId && !tournamentIds.has(team.boundTournamentId)) {
      errors.push({
        entity: 'Team',
        id: team.id,
        message: `References non-existent tournament: ${team.boundTournamentId}`,
      });
    }
  }

  // Check team roster references
  for (const [teamId, roster] of data.teamRosters) {
    if (!teamIds.has(teamId)) {
      errors.push({
        entity: 'TeamRoster',
        id: teamId,
        message: 'Roster for non-existent team',
      });
    }
    for (const rosterPlayer of roster) {
      if (!playerIds.has(rosterPlayer.id)) {
        errors.push({
          entity: 'TeamRoster',
          id: teamId,
          message: `References non-existent player: ${rosterPlayer.id}`,
        });
      }
    }
  }

  // Check game references
  for (const [gameId, game] of Object.entries(data.games)) {
    if (game.seasonId && !seasonIds.has(game.seasonId)) {
      errors.push({
        entity: 'Game',
        id: gameId,
        message: `References non-existent season: ${game.seasonId}`,
      });
    }
    if (game.tournamentId && !tournamentIds.has(game.tournamentId)) {
      errors.push({
        entity: 'Game',
        id: gameId,
        message: `References non-existent tournament: ${game.tournamentId}`,
      });
    }
    if (game.teamId && !teamIds.has(game.teamId)) {
      errors.push({
        entity: 'Game',
        id: gameId,
        message: `References non-existent team: ${game.teamId}`,
      });
    }
  }

  return errors;
}

const normalizeDateString = (value: unknown): string | null => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().split('T')[0];
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().split('T')[0];
};

const deriveGameDateFromId = (gameId: string): string | null => {
  const match = /^game_(\d+)_/.exec(gameId);
  if (!match) return null;
  const timestamp = Number(match[1]);
  if (!Number.isFinite(timestamp)) return null;
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().split('T')[0];
};

/**
 * Sanitize game foreign key references to handle orphaned data.
 *
 * Games may reference seasons, tournaments, or teams that no longer exist
 * (e.g., user deleted a season but game reference wasn't cleaned up).
 * This function sets orphaned references to empty string, which becomes NULL
 * in the database transform (per Rule 1 in CLAUDE.md).
 *
 * @param data - Local data snapshot
 * @returns Object with sanitized games and list of warnings for cleaned references
 */
function sanitizeGameReferences(data: LocalDataSnapshot): {
  sanitizedGames: SavedGamesCollection;
  warnings: string[];
} {
  const warnings: string[] = [];

  // Build sets of valid IDs
  const seasonIds = new Set(data.seasons.map(s => s.id));
  const tournamentIds = new Set(data.tournaments.map(t => t.id));
  const teamIds = new Set(data.teams.map(t => t.id));

  // Clone games and sanitize references
  const sanitizedGames: SavedGamesCollection = {};

  for (const [gameId, game] of Object.entries(data.games)) {
    let gameCopy = { ...game };
    let modified = false;

    // Check seasonId
    if (game.seasonId && game.seasonId !== '' && !seasonIds.has(game.seasonId)) {
      warnings.push(`Game ${gameId}: cleared orphaned season reference`);
      gameCopy = { ...gameCopy, seasonId: '' };
      modified = true;
    }

    // Check tournamentId
    if (game.tournamentId && game.tournamentId !== '' && !tournamentIds.has(game.tournamentId)) {
      warnings.push(`Game ${gameId}: cleared orphaned tournament reference`);
      gameCopy = {
        ...gameCopy,
        tournamentId: '',
        tournamentSeriesId: '',
        tournamentLevel: '',
      };
      modified = true;
    }

    // Check for orphaned series (tournamentSeriesId set without valid tournamentId)
    if (gameCopy.tournamentSeriesId && gameCopy.tournamentSeriesId !== '' &&
        (!gameCopy.tournamentId || gameCopy.tournamentId === '')) {
      warnings.push(`Game ${gameId}: cleared orphaned series reference`);
      gameCopy = { ...gameCopy, tournamentSeriesId: '', tournamentLevel: '' };
      modified = true;
    }

    // Check teamId
    if (game.teamId && game.teamId !== '' && !teamIds.has(game.teamId)) {
      warnings.push(`Game ${gameId}: cleared orphaned team reference`);
      gameCopy = { ...gameCopy, teamId: '' };
      modified = true;
    }

    sanitizedGames[gameId] = modified ? gameCopy : game;
  }

  if (warnings.length > 0) {
    logger.info(`[MigrationService] Sanitized ${warnings.length} orphaned references in games`);
  }

  return { sanitizedGames, warnings };
}

/**
 * Sanitize game payloads to satisfy validation and DB constraints before migration.
 *
 * This fixes common legacy data issues (missing period duration, invalid status, overly long notes)
 * and skips games that still fail validation after normalization.
 */
function sanitizeGamesForMigration(
  games: SavedGamesCollection
): { sanitizedGames: SavedGamesCollection; warnings: string[]; skippedGames: SkippedGame[] } {
  const warnings: string[] = [];
  const skippedGames: SkippedGame[] = [];
  const sanitizedGames: SavedGamesCollection = {};

  for (const [gameId, game] of Object.entries(games)) {
    if (!game || typeof game !== 'object') {
      skippedGames.push({ id: gameId, reason: 'skipped invalid game payload' });
      continue;
    }

    let updated = { ...game };
    let modified = false;

    const normalizedTeamName = typeof updated.teamName === 'string' ? updated.teamName.trim() : '';
    if (!normalizedTeamName) {
      updated = { ...updated, teamName: 'My Team' };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted team name to "My Team"`);
    } else if (normalizedTeamName !== updated.teamName) {
      updated = { ...updated, teamName: normalizedTeamName };
      modified = true;
      warnings.push(`Game ${gameId}: trimmed team name`);
    }

    const normalizedOpponentName = typeof updated.opponentName === 'string' ? updated.opponentName.trim() : '';
    if (!normalizedOpponentName) {
      updated = { ...updated, opponentName: 'Opponent' };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted opponent name to "Opponent"`);
    } else if (normalizedOpponentName !== updated.opponentName) {
      updated = { ...updated, opponentName: normalizedOpponentName };
      modified = true;
      warnings.push(`Game ${gameId}: trimmed opponent name`);
    }

    const normalizedGameDate = normalizeDateString(updated.gameDate);
    if (!normalizedGameDate) {
      const fallbackDate = deriveGameDateFromId(gameId) ?? new Date().toISOString().split('T')[0];
      updated = { ...updated, gameDate: fallbackDate };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted game date to ${fallbackDate}`);
    } else if (normalizedGameDate !== updated.gameDate) {
      updated = { ...updated, gameDate: normalizedGameDate };
      modified = true;
      warnings.push(`Game ${gameId}: normalized game date`);
    }

    // Normalize required scalar fields with safe defaults
    if (typeof updated.homeScore !== 'number' || !Number.isFinite(updated.homeScore)) {
      updated = { ...updated, homeScore: 0 };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted home score to 0`);
    }
    if (typeof updated.awayScore !== 'number' || !Number.isFinite(updated.awayScore)) {
      updated = { ...updated, awayScore: 0 };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted away score to 0`);
    }
    if (typeof updated.showPlayerNames !== 'boolean') {
      updated = { ...updated, showPlayerNames: true };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted showPlayerNames to true`);
    }
    if (typeof updated.gameNotes !== 'string') {
      updated = { ...updated, gameNotes: '' };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted game notes to empty string`);
    }

    // Fix invalid period duration (required in cloud)
    if (
      typeof updated.periodDurationMinutes !== 'number' ||
      !Number.isFinite(updated.periodDurationMinutes) ||
      updated.periodDurationMinutes <= 0
    ) {
      updated = { ...updated, periodDurationMinutes: 10 };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted period duration to 10 minutes`);
    }

    // Normalize number of periods
    if (updated.numberOfPeriods !== 1 && updated.numberOfPeriods !== 2) {
      updated = { ...updated, numberOfPeriods: 2 };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted number of periods to 2`);
    }

    // Normalize current period to safe range
    if (updated.currentPeriod !== 1 && updated.currentPeriod !== 2) {
      updated = { ...updated, currentPeriod: 1 };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted current period to 1`);
    }

    // Normalize game status
    const validStatuses = ['notStarted', 'inProgress', 'periodEnd', 'gameEnd'] as const;
    if (!validStatuses.includes(updated.gameStatus)) {
      updated = { ...updated, gameStatus: 'notStarted' };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted game status to notStarted`);
    }

    // Normalize home/away
    if (updated.homeOrAway !== 'home' && updated.homeOrAway !== 'away') {
      updated = { ...updated, homeOrAway: 'home' };
      modified = true;
      warnings.push(`Game ${gameId}: defaulted home/away to home`);
    }

    // Normalize age group
    if (updated.ageGroup && !AGE_GROUPS.includes(updated.ageGroup)) {
      updated = { ...updated, ageGroup: '' };
      modified = true;
      warnings.push(`Game ${gameId}: cleared invalid age group`);
    }

    // Trim overly long notes to avoid validation failure
    if (updated.gameNotes && updated.gameNotes.length > VALIDATION_LIMITS.GAME_NOTES_MAX) {
      updated = {
        ...updated,
        gameNotes: updated.gameNotes.slice(0, VALIDATION_LIMITS.GAME_NOTES_MAX),
      };
      modified = true;
      warnings.push(`Game ${gameId}: truncated notes to ${VALIDATION_LIMITS.GAME_NOTES_MAX} characters`);
    }

    // Normalize demand factor range
    if (
      updated.demandFactor != null &&
      (!Number.isFinite(updated.demandFactor) || updated.demandFactor < 0.1 || updated.demandFactor > 10)
    ) {
      updated = { ...updated, demandFactor: undefined };
      modified = true;
      warnings.push(`Game ${gameId}: cleared invalid demand factor`);
    }

    // Final validation pass
    try {
      validateGame(updated, gameId);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Validation failed';
      skippedGames.push({ id: gameId, reason: `skipped after normalization (${message})` });
      continue;
    }

    sanitizedGames[gameId] = modified ? updated : game;
  }

  return { sanitizedGames, warnings, skippedGames };
}

// =============================================================================
// UPLOAD FUNCTIONS
// =============================================================================

/**
 * Whether the cloud's copy of an item must be kept instead of uploading the local one
 * (review 3.2). The wizard uploads the anonymous (pre-sign-in) store, which can be
 * months old: unconditional upserts replaced newer cloud games, players and teams, and
 * the next hydration copied the old versions onto every device.
 *
 * Upload only what the cloud does not have, or where the local copy is STRICTLY newer.
 * When either date is missing the age cannot be compared, and the cloud copy wins.
 */
export function cloudCopyWins(inCloud: boolean, cloudUpdatedAt?: string, localUpdatedAt?: string): boolean {
  if (!inCloud) return false;
  const cloud = cloudUpdatedAt ? Date.parse(cloudUpdatedAt) : NaN;
  const local = localUpdatedAt ? Date.parse(localUpdatedAt) : NaN;
  if (Number.isNaN(cloud) || Number.isNaN(local)) return true;
  return cloud >= local;
}

interface CloudVersions {
  players: Map<string, string | undefined>;
  seasons: Map<string, string | undefined>;
  tournaments: Map<string, string | undefined>;
  teams: Map<string, string | undefined>;
  personnel: Map<string, string | undefined>;
  games: Map<string, string | undefined>;
  adjustments: Map<string, string | undefined>;
}

function emptyCloudVersions(): CloudVersions {
  return {
    players: new Map(), seasons: new Map(), tournaments: new Map(), teams: new Map(),
    personnel: new Map(), games: new Map(), adjustments: new Map(),
  };
}

/** The ids already in the cloud, with their last-updated times. Throws if unreadable:
 *  without it the upload cannot tell what it would overwrite, so it must not run. */
async function loadCloudVersions(cloudStore: SupabaseDataStore): Promise<CloudVersions> {
  const [players, seasons, tournaments, teams, personnel, games, adjustments, cloudIds] = await Promise.all([
    cloudStore.getPlayers(),
    cloudStore.getSeasons(true),
    cloudStore.getTournaments(true),
    cloudStore.getTeams(true),
    cloudStore.getAllPersonnel(),
    cloudStore.getGames(),
    cloudStore.getAllPlayerAdjustments(),
    // Complete or throws: also lists games that failed to load (review 3.17).
    cloudStore.getAllEntityIds(),
  ]);
  const byId = <T extends { id: string; updatedAt?: string }>(list: T[]) =>
    new Map(list.map((x) => [x.id, x.updatedAt] as [string, string | undefined]));
  return {
    players: byId(players),
    seasons: byId(seasons),
    tournaments: byId(tournaments),
    teams: byId(teams),
    personnel: byId(personnel),
    // A game the cloud has but that failed to load is still in the cloud: listed with
    // an unknown time, so the cloud copy is kept (never overwritten by this device's
    // possibly older one) - review 3.17.
    games: new Map([
      ...[...cloudIds.games].map((id) => [id, undefined] as [string, string | undefined]),
      ...Object.entries(games).map(([id, g]) => [id, g.updatedAt] as [string, string | undefined]),
    ]),
    adjustments: byId([...adjustments.values()].flat()),
  };
}

/**
 * Upload all data to cloud using upserts.
 *
 * Order matters due to foreign key constraints:
 * 1. Players (no dependencies)
 * 2. Seasons (no dependencies)
 * 3. Tournaments (no dependencies)
 * 4. Teams (may reference seasons/tournaments)
 * 5. Team rosters (references teams and players)
 * 6. Personnel (no dependencies)
 * 7. Games (references seasons/tournaments/teams, contains players)
 * 8. Player adjustments (references players)
 * 9. Warmup plan (no dependencies)
 * 10. Settings (no dependencies)
 *
 * Uses per-entity failure tracking (like reverseMigrationService) to:
 * - Continue migration even if some entities fail
 * - Report which specific entities failed
 * - Distinguish critical failures from non-critical ones
 */
async function uploadToCloud(
  data: LocalDataSnapshot,
  cloudStore: SupabaseDataStore,
  authService: AuthService,
  onProgress: MigrationProgressCallback,
  mode: MigrationMode
): Promise<UploadToCloudResult> {
  const counts: MigrationCounts = {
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
    drills: 0,
    trainingSessions: 0,
    activeTimeRecords: 0,
    ownConcepts: 0,
  };
  const failures: EntityUploadFailure[] = [];
  const warnings: string[] = [];
  // Track all successfully uploaded entity IDs for verification
  const uploadedIds: UploadedEntityIds = {
    players: new Set<string>(),
    teams: new Set<string>(),
    seasons: new Set<string>(),
    tournaments: new Set<string>(),
    games: new Set<string>(),
    personnel: new Set<string>(),
  };

  // Calculate progress within the uploading range
  const { start, end } = PROGRESS_RANGES.UPLOADING;
  const range = end - start;
  const totalSteps = 15;
  let currentStep = 0;

  const updateProgress = (entity: string) => {
    currentStep++;
    const progress = Math.round(start + (currentStep / totalSteps) * range);
    onProgress({ stage: 'uploading', progress, currentEntity: entity });
  };

  // What the cloud already has (merge mode: never overwrite a newer cloud copy).
  // In replace mode the cloud was cleared first, so nothing is skipped.
  const cloud = mode === 'merge' ? await loadCloudVersions(cloudStore) : emptyCloudVersions();
  let keptCloudCopies = 0;
  /** True when the cloud's copy is kept; its id still counts as present for references. */
  const keepCloud = (
    kind: keyof CloudVersions,
    id: string,
    localUpdatedAt: string | undefined,
    present?: Set<string>,
  ): boolean => {
    if (!cloudCopyWins(cloud[kind].has(id), cloud[kind].get(id), localUpdatedAt)) return false;
    keptCloudCopies++;
    present?.add(id);
    return true;
  };

  // 1. Players - upsert preserves original IDs (critical for references)
  updateProgress('players');
  for (const player of data.players) {
    if (keepCloud('players', player.id, player.updatedAt, uploadedIds.players)) continue;
    try {
      await cloudStore.upsertPlayer(player);
      counts.players++;
      uploadedIds.players.add(player.id);
    } catch (err) {
      failures.push({
        entityType: 'player',
        entityId: player.id,
        entityName: player.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload player ${player.id}:`, err);
    }
  }

  // 2. Seasons - upsert preserves original IDs
  updateProgress('seasons');
  for (const season of data.seasons) {
    if (keepCloud('seasons', season.id, season.updatedAt, uploadedIds.seasons)) continue;
    try {
      await cloudStore.upsertSeason(season);
      counts.seasons++;
      uploadedIds.seasons.add(season.id);
    } catch (err) {
      failures.push({
        entityType: 'season',
        entityId: season.id,
        entityName: season.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload season ${season.id}:`, err);
    }
  }

  // 3. Tournaments - upsert preserves original IDs
  updateProgress('tournaments');
  for (const tournament of data.tournaments) {
    if (keepCloud('tournaments', tournament.id, tournament.updatedAt, uploadedIds.tournaments)) continue;
    try {
      await cloudStore.upsertTournament(tournament);
      counts.tournaments++;
      uploadedIds.tournaments.add(tournament.id);
    } catch (err) {
      failures.push({
        entityType: 'tournament',
        entityId: tournament.id,
        entityName: tournament.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload tournament ${tournament.id}:`, err);
    }
  }

  // 4. Teams - upsert preserves original IDs (must come after seasons/tournaments for FK refs)
  updateProgress('teams');
  const teamsKeptInCloud = new Set<string>();
  for (const team of data.teams) {
    if (keepCloud('teams', team.id, team.updatedAt, uploadedIds.teams)) {
      teamsKeptInCloud.add(team.id);
      continue;
    }
    try {
      await cloudStore.upsertTeam(team);
      counts.teams++;
      uploadedIds.teams.add(team.id);
    } catch (err) {
      failures.push({
        entityType: 'team',
        entityId: team.id,
        entityName: team.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload team ${team.id}:`, err);
    }
  }

  // 5. Team rosters (must come after players and teams)
  updateProgress('team rosters');
  for (const [teamId, roster] of data.teamRosters) {
    // A team whose newer cloud copy was kept keeps its cloud roster too.
    if (teamsKeptInCloud.has(teamId)) continue;
    if (!uploadedIds.teams.has(teamId)) {
      warnings.push(`Team roster for ${teamId}: skipped because team failed to upload`);
      continue;
    }
    try {
      await cloudStore.setTeamRoster(teamId, roster);
      counts.teamRosters += roster.length;
    } catch (err) {
      failures.push({
        entityType: 'teamRoster',
        entityId: teamId,
        entityName: `Roster for team ${teamId}`,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload team roster ${teamId}:`, err);
    }
  }

  // 6. Personnel - upsert preserves original IDs
  updateProgress('personnel');
  for (const member of data.personnel) {
    if (keepCloud('personnel', member.id, member.updatedAt, uploadedIds.personnel)) continue;
    try {
      await cloudStore.upsertPersonnelMember(member);
      counts.personnel++;
      uploadedIds.personnel.add(member.id);
    } catch (err) {
      failures.push({
        entityType: 'personnel',
        entityId: member.id,
        entityName: member.name,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload personnel ${member.id}:`, err);
    }
  }

  // 7. Games (the big one - uses RPC for atomic 5-table writes)
  updateProgress('games');
  const gameIds = Object.keys(data.games);
  const SESSION_REFRESH_INTERVAL = 50; // Refresh session every 50 games to prevent expiry

  for (let i = 0; i < gameIds.length; i++) {
    // Periodic session refresh for large migrations (>50 games)
    // Prevents session expiry during long uploads
    if (i > 0 && i % SESSION_REFRESH_INTERVAL === 0) {
      try {
        const session = await authService.refreshSession();
        if (!session) {
          // Session expired and couldn't be refreshed - abort to prevent partial migration
          const errorMsg = `Session expired at game ${i + 1}/${gameIds.length}. Migration paused - please retry.`;
          logger.error(`[MigrationService] ${errorMsg}`);
          failures.push({
            entityType: 'game',
            entityId: 'session-refresh',
            entityName: 'Session Management',
            error: errorMsg,
          });
          // Return partial results - games already uploaded are safe
          return { counts, failures, warnings, uploadedIds };
        }
        logger.debug(`[MigrationService] Session refreshed at game ${i + 1}/${gameIds.length}`);
      } catch (refreshError) {
        // Session refresh threw an error - treat as session expiry and abort
        // Continuing would waste time on operations that will likely all fail
        const refreshErrorMsg = refreshError instanceof Error ? refreshError.message : 'Unknown error';
        const errorMsg = `Session refresh failed at game ${i + 1}/${gameIds.length}: ${refreshErrorMsg}. Please sign in again and retry.`;
        logger.error(`[MigrationService] ${errorMsg}`, refreshError);
        failures.push({
          entityType: 'game',
          entityId: 'session-refresh',
          entityName: 'Session Management',
          error: errorMsg,
        });
        // Return partial results - games already uploaded are safe
        return { counts, failures, warnings, uploadedIds };
      }
    }

    const gameId = gameIds[i];
    const game = data.games[gameId];
    if (keepCloud('games', gameId, game.updatedAt, uploadedIds.games)) continue;
    let gameToUpload = game;

    if (gameToUpload.seasonId && !uploadedIds.seasons.has(gameToUpload.seasonId)) {
      gameToUpload = { ...gameToUpload, seasonId: '' };
      warnings.push(`Game ${gameId}: cleared missing season reference (upload failed)`);
    }
    if (gameToUpload.tournamentId && !uploadedIds.tournaments.has(gameToUpload.tournamentId)) {
      gameToUpload = {
        ...gameToUpload,
        tournamentId: '',
        tournamentSeriesId: '',
        tournamentLevel: '',
      };
      warnings.push(`Game ${gameId}: cleared missing tournament reference (upload failed)`);
    }
    if (gameToUpload.teamId && !uploadedIds.teams.has(gameToUpload.teamId)) {
      gameToUpload = { ...gameToUpload, teamId: '' };
      warnings.push(`Game ${gameId}: cleared missing team reference (upload failed)`);
    }

    // Update progress more frequently for games (step 7 of 10)
    // For small datasets (< 10 games), update on first and every game to show activity
    // For larger datasets, update every 10 games to avoid excessive updates
    const updateEvery = gameIds.length < 10 ? 1 : 10;
    if (i % updateEvery === 0) {
      const gameStep = 6 + (i / gameIds.length); // Steps 6-7 for games
      const gamesProgress = Math.round(start + (gameStep / totalSteps) * range);
      onProgress({
        stage: 'uploading',
        progress: gamesProgress,
        currentEntity: `games (${i + 1}/${gameIds.length})`,
      });
    }

    try {
      await cloudStore.saveGame(gameId, gameToUpload);
      counts.games++;
      uploadedIds.games.add(gameId);
    } catch (err) {
      failures.push({
        entityType: 'game',
        entityId: gameId,
        entityName: `${game.teamName} vs ${game.opponentName}`,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload game ${gameId}:`, err);
    }
  }

  // 8. Player adjustments - upsert preserves original IDs (handles merge mode)
  updateProgress('player adjustments');
  for (const [playerId, adjustments] of data.playerAdjustments) {
    for (const adjustment of adjustments) {
      // Adjustments carry no updatedAt: one already in the cloud is kept.
      if (keepCloud('adjustments', adjustment.id, undefined)) continue;
      let adjustmentToUpload = adjustment;
      let adjustmentModified = false;
      if (adjustmentToUpload.seasonId && !uploadedIds.seasons.has(adjustmentToUpload.seasonId)) {
        adjustmentToUpload = { ...adjustmentToUpload, seasonId: undefined };
        adjustmentModified = true;
        warnings.push(`Adjustment ${adjustment.id}: cleared missing season reference (upload failed)`);
      }
      if (adjustmentToUpload.tournamentId && !uploadedIds.tournaments.has(adjustmentToUpload.tournamentId)) {
        adjustmentToUpload = { ...adjustmentToUpload, tournamentId: undefined };
        adjustmentModified = true;
        warnings.push(`Adjustment ${adjustment.id}: cleared missing tournament reference (upload failed)`);
      }

      try {
        await cloudStore.upsertPlayerAdjustment(adjustmentModified ? adjustmentToUpload : adjustment);
        counts.playerAdjustments++;
      } catch (err) {
        failures.push({
          entityType: 'adjustment',
          entityId: adjustment.id,
          entityName: `Adjustment for player ${playerId}`,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        logger.error(`[MigrationService] Failed to upload adjustment ${adjustment.id}:`, err);
      }
    }
  }

  // 9. Warmup plan
  updateProgress('warmup plan');
  if (data.warmupPlan) {
    try {
      await cloudStore.saveWarmupPlan(data.warmupPlan);
      counts.warmupPlan = true;
    } catch (err) {
      failures.push({
        entityType: 'warmupPlan',
        entityName: 'Warmup plan',
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error('[MigrationService] Failed to upload warmup plan:', err);
    }
  }

  // 9.5 Playtime planner stores. The plan is an opaque blob (savePlaytimePlan
  // preserves its edit-time updatedAt); links + planned subs ride per game.
  updateProgress('playtime plans');
  for (const plan of Object.values(data.playtimePlans)) {
    try {
      await cloudStore.savePlaytimePlan(plan);
    } catch (err) {
      failures.push({
        entityType: 'playtimePlan',
        entityId: plan.id,
        entityName: `Plan "${plan.name}"`,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload playtime plan ${plan.id}:`, err);
    }
  }
  for (const [gameId, link] of Object.entries(data.playtimePlanLinks)) {
    try {
      await cloudStore.setPlaytimePlanLink(gameId, link);
    } catch (err) {
      failures.push({
        entityType: 'playtimePlanLink',
        entityId: gameId,
        entityName: `Plan link for game ${gameId}`,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload playtime link for ${gameId}:`, err);
    }
  }
  for (const [gameId, subs] of Object.entries(data.playtimeGameSubs)) {
    try {
      if (subs.length > 0) await cloudStore.setPlaytimeGameSubs(gameId, subs);
    } catch (err) {
      failures.push({
        entityType: 'playtimeGameSubs',
        entityId: gameId,
        entityName: `Planned subs for game ${gameId}`,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload playtime subs for ${gameId}:`, err);
    }
  }
  // Playbook game themes, per game like the planned subs.
  for (const [gameId, themes] of Object.entries(data.gameThemes ?? {})) {
    try {
      if (themes.length > 0) await cloudStore.setGameThemes(gameId, themes);
    } catch (err) {
      failures.push({
        entityType: 'gameThemes',
        entityId: gameId,
        entityName: `Themes for game ${gameId}`,
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error(`[MigrationService] Failed to upload game themes for ${gameId}:`, err);
    }
  }

  // 9.6 Training planner (071): drills and sessions, self-contained records (team and
  // player ids are not FKs). The cloud is read only when there is something to upload
  // - nobody without the training flag has any. Merge mode keeps a newer cloud copy.
  const drills = data.drills ?? [];
  const trainingSessions = data.trainingSessions ?? [];
  updateProgress('drills');
  if (drills.length > 0 || trainingSessions.length > 0) {
    let cloudDrills = new Map<string, string>();
    let cloudSessions = new Map<string, string>();
    if (mode === 'merge') {
      const [d, t] = await Promise.all([cloudStore.getDrills(), cloudStore.getTrainingSessions()]);
      cloudDrills = new Map(d.map((x) => [x.id, x.updatedAt]));
      cloudSessions = new Map(t.map((x) => [x.id, x.updatedAt]));
    }
    for (const drill of drills) {
      if (cloudCopyWins(cloudDrills.has(drill.id), cloudDrills.get(drill.id), drill.updatedAt)) {
        keptCloudCopies++;
        continue;
      }
      try {
        await cloudStore.saveDrill(drill);
        counts.drills = (counts.drills ?? 0) + 1;
      } catch (err) {
        failures.push({
          entityType: 'drill',
          entityId: drill.id,
          entityName: drill.name,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        logger.error(`[MigrationService] Failed to upload drill ${drill.id}:`, err);
      }
    }
    updateProgress('training sessions');
    for (const session of trainingSessions) {
      if (cloudCopyWins(cloudSessions.has(session.id), cloudSessions.get(session.id), session.updatedAt)) {
        keptCloudCopies++;
        continue;
      }
      try {
        await cloudStore.saveTrainingSession(session);
        counts.trainingSessions = (counts.trainingSessions ?? 0) + 1;
      } catch (err) {
        failures.push({
          entityType: 'trainingSession',
          entityId: session.id,
          entityName: `Training ${session.date}`,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        logger.error(`[MigrationService] Failed to upload training session ${session.id}:`, err);
      }
    }
  }

  // 9.7 Aktiivinen aika measurements (086): self-contained records (session_id is
  // not a FK). Same merge rule: a newer cloud copy is kept.
  const activeTimeRecords = data.activeTimeRecords ?? [];
  updateProgress('active time records');
  if (activeTimeRecords.length > 0) {
    let cloudActive = new Map<string, string>();
    if (mode === 'merge') {
      cloudActive = new Map((await cloudStore.getActiveTimeRecords()).map((x) => [x.id, x.updatedAt]));
    }
    for (const record of activeTimeRecords) {
      if (cloudCopyWins(cloudActive.has(record.id), cloudActive.get(record.id), record.updatedAt)) {
        keptCloudCopies++;
        continue;
      }
      try {
        await cloudStore.saveActiveTimeRecord(record);
        counts.activeTimeRecords = (counts.activeTimeRecords ?? 0) + 1;
      } catch (err) {
        failures.push({
          entityType: 'activeTimeRecord',
          entityId: record.id,
          entityName: `Active time ${new Date(record.startedAt).toISOString().slice(0, 10)}`,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        logger.error(`[MigrationService] Failed to upload active time record ${record.id}:`, err);
      }
    }
  }

  // 9.8 Pelikirja own concepts (089): self-contained records. Same merge rule: a
  // newer cloud copy is kept.
  const ownConcepts = data.ownConcepts ?? [];
  updateProgress('own concepts');
  if (ownConcepts.length > 0) {
    let cloudOwn = new Map<string, string>();
    if (mode === 'merge') {
      cloudOwn = new Map((await cloudStore.getOwnConcepts()).map((x) => [x.id, x.updatedAt]));
    }
    for (const record of ownConcepts) {
      if (cloudCopyWins(cloudOwn.has(record.id), cloudOwn.get(record.id), record.updatedAt)) {
        keptCloudCopies++;
        continue;
      }
      try {
        await cloudStore.saveOwnConcept(record);
        counts.ownConcepts = (counts.ownConcepts ?? 0) + 1;
      } catch (err) {
        failures.push({
          entityType: 'ownConcept',
          entityId: record.id,
          entityName: record.concept.title,
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        logger.error(`[MigrationService] Failed to upload own concept ${record.id}:`, err);
      }
    }
  }

  // 10. Settings
  updateProgress('settings');
  if (data.settings) {
    try {
      await cloudStore.saveSettings(data.settings);
      counts.settings = true;
    } catch (err) {
      failures.push({
        entityType: 'settings',
        entityName: 'Settings',
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      logger.error('[MigrationService] Failed to upload settings:', err);
    }
  }

  if (keptCloudCopies > 0) {
    logger.info(`[MigrationService] Kept ${keptCloudCopies} newer cloud copies instead of uploading older local ones`);
    warnings.push(`${keptCloudCopies} item(s) already newer in the cloud were kept`);
  }
  return { counts, failures, warnings, uploadedIds };
}

// =============================================================================
// VERIFICATION FUNCTIONS
// =============================================================================

/**
 * Timeout wrapper for async operations.
 * Rejects with a TimeoutError if the operation takes longer than the specified time.
 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, operation: string): Promise<T> {
  let timeoutId: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`${operation} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    const result = await Promise.race([promise, timeoutPromise]);
    clearTimeout(timeoutId!);
    return result;
  } catch (error) {
    clearTimeout(timeoutId!);
    throw error;
  }
}

// Timeout for cloud count queries (30 seconds should be plenty)
const CLOUD_COUNT_TIMEOUT_MS = 30000;

/**
 * Get current cloud entity counts using efficient COUNT queries.
 * Used for pre/post migration comparison to detect partial upload failures.
 *
 * NOTE: Uses direct Supabase COUNT queries instead of DataStore.get*() methods
 * because the latter fetch ALL data which is extremely slow for large datasets.
 * For example, getGames() fetches all game data including related tables,
 * which can timeout with 80+ games.
 */
async function getCloudCounts(_cloudStore: SupabaseDataStore): Promise<CloudCounts> {
  // Use direct Supabase count queries - MUCH faster than fetching all data
  const fetchCounts = async () => {
    const client = getSupabaseClient();

    // Supabase count queries - returns {count: number} when using count: 'exact'
    const [
      playersResult,
      teamsResult,
      seasonsResult,
      tournamentsResult,
      gamesResult,
      personnelResult,
    ] = await Promise.all([
      client.from('players').select('*', { count: 'exact', head: true }),
      client.from('teams').select('*', { count: 'exact', head: true }),
      client.from('seasons').select('*', { count: 'exact', head: true }),
      client.from('tournaments').select('*', { count: 'exact', head: true }),
      client.from('games').select('*', { count: 'exact', head: true }),
      client.from('personnel').select('*', { count: 'exact', head: true }),
    ]);

    // Check for errors
    const results = [
      { name: 'players', result: playersResult },
      { name: 'teams', result: teamsResult },
      { name: 'seasons', result: seasonsResult },
      { name: 'tournaments', result: tournamentsResult },
      { name: 'games', result: gamesResult },
      { name: 'personnel', result: personnelResult },
    ];

    for (const { name, result } of results) {
      if (result.error) {
        logger.error(`[MigrationService] Error counting ${name}:`, result.error);
        throw new Error(`Failed to count ${name}: ${result.error.message}`);
      }
    }

    return {
      players: playersResult.count ?? 0,
      teams: teamsResult.count ?? 0,
      seasons: seasonsResult.count ?? 0,
      tournaments: tournamentsResult.count ?? 0,
      games: gamesResult.count ?? 0,
      personnel: personnelResult.count ?? 0,
    };
  };

  return withTimeout(fetchCounts(), CLOUD_COUNT_TIMEOUT_MS, 'getCloudCounts');
}

/**
 * Verify migration by comparing actual uploads against expected.
 *
 * Uses both count-based comparison AND ID-based verification for reliability:
 * - Count comparison catches bulk failures quickly
 * - ID verification catches individual entities that failed but counts might miss
 *
 * Why ID verification is important (merge mode edge case):
 * - Pre=10, Local=10 (different IDs), only 5 new uploaded → Post=15
 * - Count check passes (15 >= 10) but 5 local entities never made it to cloud
 * - ID check catches this: "These local IDs are missing from cloud: [...]"
 *
 * Returns warnings when cloud had pre-existing data (pre > 0).
 */
async function verifyMigration(
  localData: LocalDataSnapshot,
  cloudStore: SupabaseDataStore,
  preCounts: CloudCounts,
  uploadedIds: UploadedEntityIds
): Promise<{ success: boolean; errors: string[]; warnings: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Get post-migration counts
  const postCounts = await getCloudCounts(cloudStore);

  // Helper to verify counts (quick sanity check)
  const compareCount = (
    entity: string,
    localCount: number,
    preCount: number,
    postCount: number
  ) => {
    if (preCount === 0) {
      // Fresh migration: post should equal local
      if (postCount < localCount) {
        errors.push(`${entity}: expected ${localCount}, found ${postCount} (${localCount - postCount} failed to upload)`);
      } else if (postCount > localCount) {
        // Concurrent upload from another source? Log but don't fail.
        warnings.push(`${entity}: expected ${localCount}, found ${postCount} (concurrent changes?)`);
      }
    } else {
      // Merge migration: cloud had pre-existing data
      warnings.push(`${entity}: cloud had ${preCount} pre-existing (now ${postCount} total)`);

      // Post should be >= pre (no data was lost during migration)
      if (postCount < preCount) {
        errors.push(`${entity}: cloud lost data during migration (was ${preCount}, now ${postCount})`);
      }
    }
  };

  // Compare all entity counts (quick sanity check)
  compareCount('Players', localData.players.length, preCounts.players, postCounts.players);
  compareCount('Teams', localData.teams.length, preCounts.teams, postCounts.teams);
  compareCount('Seasons', localData.seasons.length, preCounts.seasons, postCounts.seasons);
  compareCount('Tournaments', localData.tournaments.length, preCounts.tournaments, postCounts.tournaments);
  compareCount('Games', Object.keys(localData.games).length, preCounts.games, postCounts.games);
  compareCount('Personnel', localData.personnel.length, preCounts.personnel, postCounts.personnel);

  // ID-based verification: Check that each local entity was successfully uploaded
  // This catches the edge case where counts match but specific entities are missing
  const verifyIds = (
    entityName: string,
    localIds: string[],
    uploadedIdSet: Set<string>
  ) => {
    const missingIds = localIds.filter(id => !uploadedIdSet.has(id));
    if (missingIds.length > 0) {
      // Limit error message to first 5 missing IDs to avoid overwhelming messages
      const displayIds = missingIds.slice(0, 5);
      const moreCount = missingIds.length - displayIds.length;
      const moreText = moreCount > 0 ? ` and ${moreCount} more` : '';
      errors.push(
        `${entityName}: ${missingIds.length} entities failed to upload ` +
        `(IDs: ${displayIds.join(', ')}${moreText})`
      );
    }
  };

  // Verify all entity types by ID
  verifyIds('Players', localData.players.map(p => p.id), uploadedIds.players);
  verifyIds('Teams', localData.teams.map(t => t.id), uploadedIds.teams);
  verifyIds('Seasons', localData.seasons.map(s => s.id), uploadedIds.seasons);
  verifyIds('Tournaments', localData.tournaments.map(t => t.id), uploadedIds.tournaments);
  verifyIds('Games', Object.keys(localData.games), uploadedIds.games);
  verifyIds('Personnel', localData.personnel.map(p => p.id), uploadedIds.personnel);
  // The training planner has no count query above: read back the ids the cloud holds
  // (complete or throws) so a drill or practice that never reached the cloud fails
  // the move instead of reporting it done (r31).
  if (localData.drills.length > 0 || localData.trainingSessions.length > 0 || localData.activeTimeRecords.length > 0 || localData.ownConcepts.length > 0) {
    const cloudTraining = await cloudStore.getTrainingEntityIds();
    verifyIds('Drills', localData.drills.map(d => d.id), cloudTraining.drills);
    verifyIds('Training sessions', localData.trainingSessions.map(s => s.id), cloudTraining.trainingSessions);
    verifyIds('Active time records', localData.activeTimeRecords.map(r => r.id), cloudTraining.activeTimeRecords);
    verifyIds('Own concepts', localData.ownConcepts.map(r => r.id), cloudTraining.ownConcepts);
  }

  return {
    success: errors.length === 0,
    errors,
    warnings,
  };
}

// =============================================================================
// INTERNAL HELPERS
// =============================================================================

/**
 * Normalize personnel data to always be an array.
 *
 * Historical context: Early versions of LocalDataStore stored personnel as
 * Record<string, Personnel> (keyed by ID), while the current interface returns
 * Personnel[]. This helper ensures backwards compatibility with any legacy data
 * that might still be in the old format during migration.
 */
function normalizePersonnelArray(
  personnel: Personnel[] | Record<string, Personnel>
): Personnel[] {
  if (!Array.isArray(personnel)) {
    // Log when legacy format is encountered to track if this code path is still used
    logger.warn('[MigrationService] Legacy personnel format detected (Record instead of Array)');
    return Object.values(personnel);
  }
  return personnel;
}

// =============================================================================
// PUBLIC HELPER FUNCTIONS
// =============================================================================

/**
 * Accounts that moved the anonymous (pre-sign-in) store to the cloud through the wizard,
 * kept IN the anonymous store so it survives sign-out (review 3.2). Signing out clears
 * the per-user "migration completed" flag, so without this the wizard was offered again
 * after every sign-in - and "Sync to Cloud" re-uploaded the months-old anonymous copy.
 */
const ANONYMOUS_DATA_MOVED_KEY = 'matchops_anonymous_data_moved_for';

async function anonymousAdapter() {
  const { createLegacyAdapter } = await import('@/utils/storageFactory');
  return createLegacyAdapter();
}

/** Placeholder for a damaged record: it still counts as "taken" (never offered on a guess). */
const CORRUPT_RECORD = '(unreadable record)';

/**
 * The accounts in the record. A damaged record reads as taken - the same direction as a
 * damaged claim - so the data is never offered to anyone on a guess.
 * Throws when unreadable: callers must not decide anything on a failed read.
 */
async function readMovedFor(): Promise<string[]> {
  const raw = await (await anonymousAdapter()).getItem(ANONYMOUS_DATA_MOVED_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    // fall through
  }
  logger.warn('[MigrationService] The moved-data record is unreadable - treating the data as taken');
  return [CORRUPT_RECORD];
}

/** One writer at a time, across tabs, for the record's read-modify-write. */
async function withMovedRecordLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks?.request ? locks.request('matchops-anonymous-data-moved', fn) : fn();
}

/**
 * Who has the anonymous (pre-sign-in) data on this browser, for this signing-in account:
 * - 'taken': an account already has it - moved it through the wizard, or received it
 *   through the earlier automatic copy. Never offered again: not to the same account
 *   after a sign-out, and not to a different account on this browser.
 * - 'resume': the earlier automatic copy started for THIS account and never finished.
 *   Offer it, so the rest can still be moved (merge mode keeps what is already there).
 * - 'unclaimed': nobody has taken it.
 * Throws when the records cannot be read.
 */
export async function anonymousDataStatus(userId: string): Promise<'taken' | 'resume' | 'unclaimed'> {
  if ((await readMovedFor()).length > 0) return 'taken';
  const { LEGACY_MIGRATION_CLAIM_KEY } = await import('@/services/legacyMigrationService');
  const raw = await (await anonymousAdapter()).getItem(LEGACY_MIGRATION_CLAIM_KEY);
  if (raw === null) return 'unclaimed';
  let claim: { userId?: unknown; state?: unknown } | null = null;
  try {
    claim = JSON.parse(raw) as { userId?: unknown; state?: unknown };
  } catch {
    return 'taken'; // unreadable claim: keep the data away from everyone rather than guess
  }
  if (claim?.userId === userId && claim.state === 'in_progress') return 'resume';
  return 'taken';
}

export type PreSignInDecision = 'offer' | 'none' | 'retry-quietly';

/** The checks behind {@link decidePreSignInOffer}; injectable for tests. */
export interface PreSignInChecks {
  migratableCount: () => Promise<number>;
  importRequested: (userId: string) => boolean;
  status: (userId: string) => Promise<'taken' | 'resume' | 'unclaimed'>;
  ownStoreHasData: (userId: string) => Promise<LocalDataCheckResult>;
  cloudHasData: () => Promise<{ hasData: boolean; checkFailed: boolean; error?: string }>;
  markTaken: (userId: string) => Promise<void>;
}

const defaultPreSignInChecks: PreSignInChecks = {
  migratableCount: async () => {
    const summary = await getLocalDataSummary();
    // Every count, plus the saved warmup plan (a content type of its own; settings are not).
    return Object.values(summary).reduce((acc: number, v) => acc + (typeof v === 'number' ? v : 0), 0)
      + (summary.warmupPlan ? 1 : 0);
  },
  // A request from Settings, or a failed move the coach closed (r32): both are a
  // question still open. The one-shot request is always consumed.
  importRequested: (userId) => {
    const requested = consumeAnonymousDataImportRequest(userId);
    return requested || isMigrationOfferPostponed(userId);
  },
  status: (userId) => anonymousDataStatus(userId),
  ownStoreHasData: (userId) => hasLocalDataToMigrate(userId),
  cloudHasData: async () => (await import('@/services/reverseMigrationService')).hasCloudData(),
  markTaken: (userId) => markAnonymousDataMoved(userId),
};

/**
 * Whether the migration wizard offers the anonymous (pre-sign-in) data to the account
 * signing in (review 3.2). The wizard is the only path into an account, and it asks first.
 * - 'offer': nobody has the data yet and the account is empty; or the coach asked for an
 *   import from Settings; or an interrupted automatic copy for this account can finish.
 * - 'none': nothing there, or an account already has it. An account that already has data
 *   most likely received it from the automatic copy before it left records - offering it
 *   again would bring back what was deleted since - so it is recorded as taken instead
 *   (Settings -> Cloud sync can still import it).
 * - 'retry-quietly': the cloud check could not run yet (session not ready, request
 *   aborted by an account switch); decide on the next pass.
 * Throws when a check fails otherwise: the caller must not decide anything then.
 */
export async function decidePreSignInOffer(
  userId: string,
  checks: PreSignInChecks = defaultPreSignInChecks,
): Promise<PreSignInDecision> {
  const count = await checks.migratableCount(); // a failure here keeps the request for the retry
  const importRequested = checks.importRequested(userId);
  if (count === 0) return 'none';
  if (importRequested) return 'offer';
  const status = await checks.status(userId);
  if (status === 'resume') return 'offer';
  if (status === 'taken') return 'none';

  const own = await checks.ownStoreHasData(userId);
  if (own.checkFailed) throw new Error(own.error ?? 'Could not check the account store');
  let accountHasData = own.hasData;
  if (!accountHasData) {
    const cloud = await checks.cloudHasData();
    if (cloud.checkFailed) {
      const { isAuthNotReadyError } = await import('@/services/reverseMigrationService');
      const e = cloud.error ?? '';
      if (isAuthNotReadyError(e) || e.includes('AbortError') || e.includes('signal is aborted')) {
        return 'retry-quietly';
      }
      throw new Error(e || 'Could not check the cloud');
    }
    accountHasData = cloud.hasData;
  }
  if (accountHasData) {
    await checks.markTaken(userId);
    // Silent by design: the coach can still bring it in explicitly from
    // Settings -> Cloud sync -> "Import local data" (requestAnonymousDataImport).
    logger.info('[MigrationService] Account already has data - pre-sign-in data recorded as taken, not offered');
    return 'none';
  }
  return 'offer';
}

/**
 * Record that this account moved (or discarded) the anonymous store. Never throws: a
 * failed write is logged and nothing else - the move itself already succeeded, and the
 * worst outcome is that the question is asked again on the next sign-in, where answering
 * again is safe (newer cloud copies are kept). The same holds for the release below.
 */
export async function markAnonymousDataMoved(userId: string): Promise<void> {
  try {
    await withMovedRecordLock(async () => {
      const list = await readMovedFor();
      if (!list.includes(userId)) {
        await (await anonymousAdapter()).setItem(ANONYMOUS_DATA_MOVED_KEY, JSON.stringify([...list, userId]));
      }
    });
  } catch (error) {
    logger.warn('[MigrationService] Could not record the moved anonymous data', { error });
  }
}

/** On account deletion: the anonymous data can be offered to a new account again. Never throws. */
export async function releaseAnonymousDataMoved(userId: string): Promise<void> {
  try {
    await withMovedRecordLock(async () => {
      const list = await readMovedFor();
      if (!list.includes(userId)) return;
      const rest = list.filter((id) => id !== userId);
      const adapter = await anonymousAdapter();
      if (rest.length > 0) await adapter.setItem(ANONYMOUS_DATA_MOVED_KEY, JSON.stringify(rest));
      else await adapter.removeItem(ANONYMOUS_DATA_MOVED_KEY);
    });
  } catch (error) {
    logger.warn('[MigrationService] Could not release the moved anonymous data', { error });
  }
}

/**
 * Whether the local store holds a record of each content type (syncedEntities.ts).
 * A Record over ContentEntityType: a new content type cannot be left out.
 */
const LOCAL_CONTENT_PRESENT: Record<ContentEntityType, (store: LocalDataStore) => Promise<boolean>> = {
  games: async (store) => Object.keys(await store.getGames()).length > 0,
  players: async (store) => (await store.getPlayers()).length > 0,
  teams: async (store) => (await store.getTeams(true)).length > 0,
  seasons: async (store) => (await store.getSeasons(true)).length > 0,
  tournaments: async (store) => (await store.getTournaments(true)).length > 0,
  personnel: async (store) => normalizePersonnelArray(await store.getAllPersonnel()).length > 0,
  drills: async (store) => (await store.getDrills()).length > 0,
  trainingSessions: async (store) => (await store.getTrainingSessions()).length > 0,
  activeTimeRecords: async (store) => (await store.getActiveTimeRecords()).length > 0,
  ownConcepts: async (store) => (await store.getOwnConcepts()).length > 0,
  playtimePlans: async (store) => Object.keys(await store.getPlaytimePlans()).length > 0,
  warmupPlan: async (store) => (await store.getWarmupPlan()) !== null,
};
const LOCAL_CONTENT_CHECK_ORDER = Object.keys(LOCAL_CONTENT_PRESENT) as ContentEntityType[];

/**
 * Check if user has local data that can be migrated.
 *
 * Returns a discriminated result to distinguish between:
 * - No data exists (hasData: false, checkFailed: false)
 * - Data exists (hasData: true, checkFailed: false)
 * - Check failed due to error (checkFailed: true)
 *
 * This prevents silent failures where storage errors are mistaken for "no data".
 *
 * @param userId - Optional user ID for user-scoped storage. If not provided,
 *                 checks global/legacy storage. For cloud mode hydration checks,
 *                 always pass the authenticated user's ID.
 */
export async function hasLocalDataToMigrate(userId?: string): Promise<LocalDataCheckResult> {
  const localStore = new LocalDataStore(userId);
  try {
    await localStore.initialize();

    // Any record of any content type (syncedEntities.ts), checked one type at a time
    // in this order and stopping at the first hit: most devices stop at games.
    for (const type of LOCAL_CONTENT_CHECK_ORDER) {
      if (await LOCAL_CONTENT_PRESENT[type](localStore)) return { hasData: true, checkFailed: false };
    }
    return { hasData: false, checkFailed: false };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Unknown error';
    logger.error('[MigrationService] Failed to check local data:', err);
    // Track in Sentry - local data check failure could indicate IndexedDB issues
    try {
      Sentry.captureException(err, {
        tags: { component: 'MigrationService', action: 'hasLocalDataToMigrate' },
        level: 'error',
      });
    } catch {
      // Sentry failure is acceptable - error is already logged
    }
    return { hasData: false, checkFailed: true, error: errorMsg };
  } finally {
    // Not closed. This is a READ-ONLY check that runs on every sign-in
    // (page.tsx), from CloudSyncSection and from clearLocalData - closing the
    // user's shared adapter from a check is the worst version of the bug
    // described in reverseMigrationService, because nothing here was even
    // writing.
  }
}

/**
 * Get summary of local data for migration preview.
 */
export async function getLocalDataSummary(): Promise<MigrationCounts> {
  const localStore = new LocalDataStore();
  try {
    await localStore.initialize();

    // Fetch all data in parallel for better performance
    const [players, teams, seasons, tournaments, personnel, games, warmupPlan, settings, allRosters, drills, trainingSessions, playtimePlans, activeTimeRecords, ownConcepts] =
      await Promise.all([
        localStore.getPlayers(),
        localStore.getTeams(true),
        localStore.getSeasons(true),
        localStore.getTournaments(true),
        localStore.getAllPersonnel(),
        localStore.getGames(),
        localStore.getWarmupPlan(),
        localStore.getSettings(),
        localStore.getAllTeamRosters(),
        localStore.getDrills(),
        localStore.getTrainingSessions(),
        localStore.getPlaytimePlans(),
        localStore.getActiveTimeRecords(),
        localStore.getOwnConcepts(),
      ]);

    // Count team roster entries
    let teamRosterCount = 0;
    for (const roster of Object.values(allRosters)) {
      teamRosterCount += roster.length;
    }

    // Count player adjustments (use batch method for single IndexedDB read)
    const allAdjustments = await localStore.getAllPlayerAdjustments();
    let adjustmentCount = 0;
    for (const adjustments of allAdjustments.values()) {
      adjustmentCount += adjustments.length;
    }

    const personnelArray = normalizePersonnelArray(personnel);

    return {
      players: players.length,
      teams: teams.length,
      teamRosters: teamRosterCount,
      seasons: seasons.length,
      tournaments: tournaments.length,
      games: Object.keys(games).length,
      personnel: personnelArray.length,
      playerAdjustments: adjustmentCount,
      warmupPlan: warmupPlan !== null,
      settings: settings !== null,
      drills: drills.length,
      trainingSessions: trainingSessions.length,
      activeTimeRecords: activeTimeRecords.length,
      ownConcepts: ownConcepts.length,
      playtimePlans: Object.keys(playtimePlans).length,
    };
  } catch (err) {
    // Log with context for debugging - callers get the error but we have a record
    const errorMsg = err instanceof Error ? err.message : 'Unknown error';
    logger.error('[MigrationService] Failed to get local data summary:', errorMsg);
    throw err;
  } finally {
    // Not closed. Built WITHOUT a userId, so close() took the other branch -
    // clearAdapterCacheWithCleanup(), which closes and clears the GLOBAL
    // adapter cache that local-mode users run on. Another read-only summary
    // with no business ending anyone's connection.
  }
}
