'use client';

/**
 * Simplified Migration Wizard
 *
 * Shows when cloud mode is enabled and local data needs to be synced.
 * Philosophy: Data is always local, cloud is just a sync mirror.
 *
 * Flow:
 * 1. Preview - Show local data counts, 2 buttons: "Sync to Cloud" / "Not Now"
 * 2. Syncing - Progress bar during migration
 * 3. Complete - Success message with "Done" button
 * 4. Error - Error message with "Retry" / "Cancel" buttons
 *
 * @see docs/03-active-plans/wizard-simplification-plan.md
 */

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiOutlineCloudArrowUp,
  HiOutlineCheckCircle,
  HiOutlineExclamationTriangle,
  HiOutlineArrowPath,
  HiOutlineXMark,
} from 'react-icons/hi2';
import {
  primaryButtonStyle,
  secondaryButtonStyle,
  dangerConfirmButtonStyle,
  WizardBackdrop,
  wizardModalStyle,
  wizardHeaderStyle,
  wizardTitleStyle,
  wizardContentStyle,
  wizardFooterStyle,
  wizardCloseButtonStyle,
  dataSummaryBoxStyle,
  dataSummaryTitleStyle,
  localDataDotStyle,
  progressBarContainerStyle,
  progressBarFillStyle,
  warningBoxStyle,
} from '@/styles/modalStyles';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import {
  migrateLocalToCloud,
  getLocalDataSummary,
  wasMigrationInterrupted,
  clearInterruptedMigrationFlag,
  type MigrationCounts,
  type MigrationProgress,
} from '@/services/migrationService';
import { MIGRATION_MESSAGES } from '@/services/migrationMessages';
import logger from '@/utils/logger';
import { formatAppPercent } from '@/utils/localeFormat';

type TranslateFn = (key: string, fallback: string) => string;

/**
 * migrationService's progress and result messages (fixed English) in the app's language (r33 T12:
 * "Migration complete! ..." showed in English at 100 %). Keyed by MIGRATION_MESSAGES itself, so a
 * message added there without a line here fails the test that walks them all. A message this does
 * not know shows as nothing, never as English.
 */
export function translateMigrationMessage(message: string, t: TranslateFn): string {
  const messageMap: Record<string, string> = {
    [MIGRATION_MESSAGES.PREPARING]: t('migration.preparing', 'Preparing migration...'),
    [MIGRATION_MESSAGES.EXPORTING]: t('migration.exporting', 'Exporting local data...'),
    [MIGRATION_MESSAGES.VALIDATING]: t('migration.validating', 'Validating data integrity...'),
    [MIGRATION_MESSAGES.UPLOADING]: t('migration.uploading', 'Uploading to cloud...'),
    [MIGRATION_MESSAGES.VERIFYING]: t('migration.verifying', 'Verifying migration...'),
    [MIGRATION_MESSAGES.SUCCESS]: `${t('migration.success', 'Migration complete!')} ${t('migration.successDescription', 'Your data is now synced to the cloud.')}`,
    [MIGRATION_MESSAGES.PARTIAL_FAILURE]: t('migration.partialFailure', 'Migration was interrupted. Your local data is safe. Please try again.'),
    [MIGRATION_MESSAGES.VERIFICATION_FAILED]: t('migration.verificationFailed', 'Migration completed but verification failed. Please retry.'),
    [MIGRATION_MESSAGES.NETWORK_ERROR]: t('migration.networkError', 'Network error during migration. Your local data is unchanged.'),
    [MIGRATION_MESSAGES.CLEAR_LOCAL_PROMPT]: t('migration.clearLocalPrompt', 'Would you like to clear local data? (Your cloud data is safe)'),
    [MIGRATION_MESSAGES.SESSION_EXPIRED]: t('migration.errors.sessionExpired', 'Session expired. Please sign in again.'),
    // The stage messages migrationService writes inline.
    'Checking cloud status...': t('migration.uploading', 'Uploading to cloud...'),
    'Clearing existing cloud data...': t('migration.clearing', 'Clearing existing cloud data...'),
    'No data to migrate.': t('migration.noData', 'No data found to migrate.'),
  };
  return messageMap[message] ?? '';
}

/**
 * Sanitize error string to prevent information leakage.
 */
function sanitizeErrorString(message: string, t: (key: string, fallback: string) => string): string {
  const lowerMessage = message.toLowerCase();

  // The service answered with an error (5xx) - not the connection (r32). Checked
  // before "network": an exhausted retry of a 5xx still reads "network error".
  if (lowerMessage.includes('server error')) {
    return t('migration.errors.server', "The service didn't respond correctly. Please try again shortly.");
  }

  if (lowerMessage.includes('network') || lowerMessage.includes('fetch') || lowerMessage.includes('offline')) {
    return t('migration.errors.network', 'Network error. Please check your connection and try again.');
  }

  if (lowerMessage.includes('not authenticated') || lowerMessage.includes('session') || lowerMessage.includes('unauthorized')) {
    return t('migration.errors.sessionExpired', 'Session expired. Please sign in again.');
  }

  if (lowerMessage.includes('too many requests') || lowerMessage.includes('rate limit')) {
    return t('migration.errors.rateLimit', 'Too many attempts. Please wait a moment and try again.');
  }

  if (lowerMessage.includes('database') || lowerMessage.includes('storage') || lowerMessage.includes('quota')) {
    return t('migration.errors.storage', 'Storage error. Please try again or contact support.');
  }

  if (lowerMessage.includes('timeout') || lowerMessage.includes('timed out')) {
    return t('migration.errors.timeout', 'Request timed out. Please try again with a stable connection.');
  }

  if (lowerMessage.includes('policy') || lowerMessage.includes('permission') || lowerMessage.includes('denied')) {
    return t('migration.errors.permission', 'Permission error. Please try signing out and back in.');
  }

  if (lowerMessage.includes('validation') || lowerMessage.includes('invalid')) {
    return t('migration.errors.validation', 'Data validation failed. Please check your data and try again.');
  }

  return t('migration.errors.syncFailed', 'Sync failed. Please try again.');
}

/**
 * Sanitize error messages to prevent information leakage.
 */
function sanitizeErrorMessage(error: unknown, t: (key: string, fallback: string) => string): string {
  if (!(error instanceof Error)) {
    return t('migration.errors.unexpected', 'An unexpected error occurred. Please try again.');
  }

  return sanitizeErrorString(error.message, t);
}

type WizardStep = 'preview' | 'syncing' | 'complete' | 'error' | 'confirmDiscard';

export interface MigrationWizardProps {
  /** Called when migration completes successfully */
  onComplete: () => void;
  /** Called when user skips migration permanently (clicks "Not Now") */
  onSkip: () => void;
  /**
   * Called when the user closes the wizard after a failure (r32): the counts could
   * not be read or the move failed. Not an answer - the offer comes back later.
   * Without it, those exits fall back to onSkip.
   */
  onPostpone?: () => void;
  /** Called when user discards local data */
  onDiscard: () => void;
  /** @deprecated Use onSkip instead */
  onCancel?: () => void;
}

/**
 * Simplified Migration Wizard Component
 *
 * Two buttons: "Sync to Cloud" and "Not Now"
 * Always uses merge mode (last-write-wins).
 */
const MigrationWizard: React.FC<MigrationWizardProps> = ({
  onComplete,
  onSkip,
  onPostpone,
  onDiscard,
}) => {
  const { t } = useTranslation();
  const modalRef = useRef<HTMLDivElement>(null);

  // Ref-based lock for synchronous double-click protection
  // State updates are async, so isSyncing alone can't prevent race conditions
  const syncLockRef = useRef(false);

  // Wizard state
  const [step, setStep] = useState<WizardStep>('preview');
  const [localCounts, setLocalCounts] = useState<MigrationCounts | null>(null);
  const [isLoadingCounts, setIsLoadingCounts] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [progress, setProgress] = useState<MigrationProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [_isSyncing, setIsSyncing] = useState(false);

  // Detect if a previous migration was interrupted by a page reload
  const [wasInterrupted] = useState(() => {
    const interrupted = wasMigrationInterrupted();
    if (interrupted) {
      clearInterruptedMigrationFlag();
      logger.warn('[MigrationWizard] Previous migration was interrupted by page reload');
    }
    return interrupted;
  });

  // Focus trap
  useFocusTrap(modalRef, true);

  // Load local data summary on mount
  useEffect(() => {
    let isMounted = true;

    const loadSummary = async () => {
      setIsLoadingCounts(true);
      setLoadError(null);
      try {
        const summary = await getLocalDataSummary();
        if (isMounted) {
          setLocalCounts(summary);
        }
      } catch (error) {
        logger.error('[MigrationWizard] Failed to load data summary:', error);
        if (isMounted) {
          // Set a flag instead of translated string - we'll translate when rendering
          setLoadError('LOAD_FAILED');
        }
      } finally {
        if (isMounted) {
          setIsLoadingCounts(false);
        }
      }
    };

    loadSummary();

    return () => {
      isMounted = false;
    };
  }, []);

  // Retry loading data after error
  const handleRetryLoad = useCallback(async () => {
    setLocalCounts(null); // Reset stale data before retry
    setIsLoadingCounts(true);
    setLoadError(null);
    try {
      const summary = await getLocalDataSummary();
      setLocalCounts(summary);
    } catch (error) {
      logger.error('[MigrationWizard] Failed to load data summary (retry):', error);
      setLoadError('LOAD_FAILED');
    } finally {
      setIsLoadingCounts(false);
    }
  }, []);

  // Progress callback
  const handleProgress = useCallback((progressUpdate: MigrationProgress) => {
    setProgress(progressUpdate);
  }, []);

  // Start sync (always merge mode)
  const handleStartSync = useCallback(async () => {
    // Synchronous lock check to prevent double-clicks (state updates are async)
    if (syncLockRef.current) return;
    syncLockRef.current = true;

    setIsSyncing(true);
    setStep('syncing');
    setProgress({ stage: 'preparing', progress: 0, message: t('migration.preparing', 'Preparing migration...') });
    setErrorMessage(null);

    try {
      const result = await migrateLocalToCloud(handleProgress, 'merge');

      if (result.success) {
        setStep('complete');
      } else {
        // Log the error details for debugging but show sanitized message to user
        if (result.errors.length === 0) {
          logger.warn('[MigrationWizard] Migration returned failure with no error details');
        } else {
          logger.warn('[MigrationWizard] Migration failed:', result.errors);
        }
        // Sanitize error message to prevent information leakage
        const errorMsg = result.errors[0]
          ? sanitizeErrorString(result.errors[0], t)
          : t('migration.syncFailedUnknown', 'Sync failed due to an unknown error. Please try again.');
        setErrorMessage(errorMsg);
        setStep('error');
      }
    } catch (error) {
      logger.error('[MigrationWizard] Sync failed:', error);
      setErrorMessage(sanitizeErrorMessage(error, t));
      setStep('error');
    } finally {
      syncLockRef.current = false;
      setIsSyncing(false);
    }
  }, [handleProgress, t]);

  // Retry after error - always reload data to ensure fresh state
  const handleRetry = useCallback(() => {
    setStep('preview');
    setErrorMessage(null);
    setProgress(null);
    // Always reload data on retry to avoid stale data issues
    handleRetryLoad();
  }, [handleRetryLoad]);

  // Accessibility
  const titleId = 'migration-wizard-title';

  // Translate entity names for display
  // Handles both plain names ("games") and names with counts ("games (3/78)")
  // Progress names come from migrationService in English ("team rosters",
  // "games (3/78)"); every one has a translation here - an unmapped name used to
  // show through ("Siirretään playtime plans...", r32).
  const translateEntity = (entity: string): string => {
    const translationMap: Record<string, string> = {
      players: t('migration.summary.players', 'Players'),
      teams: t('migration.summary.teams', 'Teams'),
      teamrosters: t('migration.summary.teamRosters', 'Team Roster Assignments'),
      seasons: t('migration.summary.seasons', 'Leagues'),
      tournaments: t('migration.summary.tournaments', 'Tournaments'),
      games: t('migration.summary.games', 'Games'),
      personnel: t('migration.summary.personnel', 'Personnel'),
      playeradjustments: t('migration.summary.playerAdjustments', 'Player Adjustments'),
      warmupplan: t('migration.summary.warmupPlan', 'Warmup Plan'),
      settings: t('migration.summary.settings', 'Settings'),
      playtimeplans: t('migration.summary.playtimePlans', 'Playing-time plans'),
      // count: 2 picks the plural label ("Harjoitteet"): the step names a kind, not a number.
      drills: t('migration.summary.drills', { count: 2, defaultValue: 'Drills' }),
      trainingsessions: t('migration.summary.trainingSessions', { count: 2, defaultValue: 'Practice sessions' }),
      activetimerecords: t('migration.summary.activeTimeRecords', { count: 2, defaultValue: 'Active-time measurements' }),
      ownconcepts: t('migration.summary.ownConcepts', { count: 2, defaultValue: 'Own game concepts' }),
    };
    const translate = (name: string) => translationMap[name.replace(/\s+/g, '').toLowerCase()] || name;
    // Handle "games (3/78)" format — extract base name and preserve count suffix
    const match = entity.match(/^([a-z ]+?)\s*(\(.+\))$/i);
    if (match) {
      return `${translate(match[1])} ${match[2]}`;
    }
    return translate(entity);
  };

  // Render data summary grid
  const renderDataSummary = (counts: MigrationCounts) => {
    const items = [
      { key: 'games', label: translateEntity('games'), count: counts.games },
      { key: 'players', label: translateEntity('players'), count: counts.players },
      { key: 'teams', label: translateEntity('teams'), count: counts.teams },
      { key: 'seasons', label: translateEntity('seasons'), count: counts.seasons },
      { key: 'tournaments', label: translateEntity('tournaments'), count: counts.tournaments },
      { key: 'personnel', label: translateEntity('personnel'), count: counts.personnel },
      // The training planner (r31): a coach who uses only Treenit saw "No data found".
      { key: 'drills', label: t('migration.summary.drills', 'Drills', { count: counts.drills ?? 0 }), count: counts.drills ?? 0 },
      {
        key: 'trainingSessions',
        label: t('migration.summary.trainingSessions', 'Practice sessions', { count: counts.trainingSessions ?? 0 }),
        count: counts.trainingSessions ?? 0,
      },
      {
        key: 'ownConcepts',
        label: t('migration.summary.ownConcepts', 'Own game concepts', { count: counts.ownConcepts ?? 0 }),
        count: counts.ownConcepts ?? 0,
      },
      {
        key: 'playtimePlans',
        label: t('migration.summary.playtimePlans', 'Playing-time plans'),
        count: counts.playtimePlans ?? 0,
      },
      { key: 'warmupPlan', label: translateEntity('warmupPlan'), count: counts.warmupPlan ? 1 : 0 },
    ].filter(item => item.count > 0);
    const measurements = counts.activeTimeRecords ?? 0;

    if (items.length === 0 && measurements === 0) {
      return (
        <p className="text-ink-3 text-sm text-center">
          {t('migration.noData', 'No data found to migrate.')}
        </p>
      );
    }

    return (
      <div className="grid grid-cols-2 gap-2 text-sm">
        {items.map(({ key, label, count }) => (
          <div key={key} className="flex justify-between text-ink-2">
            <span>{label}</span>
            <span className="text-ink-3">{count}</span>
          </div>
        ))}
        {/* Aktiivinen aika (r33 T17): one phrase across the row, "Aktiivinen aika: 3 mittausta". */}
        {measurements > 0 && (
          <div className="col-span-2 text-ink-2" data-testid="migration-summary-active-time">
            {t('common.activeTimeCount', { count: measurements, defaultValue_one: 'Active time: {{count}} measurement', defaultValue_other: 'Active time: {{count}} measurements' })}
          </div>
        )}
      </div>
    );
  };

  // Render progress bar
  const renderProgress = () => {
    if (!progress) return null;

    const { progress: percent, message, currentEntity } = progress;

    return (
      <div className="space-y-4">
        {/* Progress bar */}
        <div className="relative">
          <div className={progressBarContainerStyle}>
            <div
              className={`${progressBarFillStyle} bg-action`}
              style={{ width: `${Math.max(percent, 5)}%` }}
            />
          </div>
          <div className="absolute right-0 top-4 text-xs text-ink-3" data-testid="migration-percent">
            {formatAppPercent(percent, 0)}
          </div>
        </div>

        {/* Status message */}
        <div className="text-center">
          <HiOutlineArrowPath className="h-8 w-8 text-ink-2 mx-auto animate-spin mb-2" />
          <p className="text-ink-2">{message ? translateMigrationMessage(message, t) : ''}</p>
          {currentEntity && (
            <p className="text-sm text-ink-3 mt-1">
              {t('migration.progress.entity', 'Migrating {{entity}}...', { entity: translateEntity(currentEntity) })}
            </p>
          )}
        </div>
      </div>
    );
  };

  // Render step content
  const renderContent = () => {
    switch (step) {
      case 'preview':
        if (isLoadingCounts) {
          return (
            <div className="flex flex-col items-center justify-center py-8">
              <HiOutlineArrowPath className="h-8 w-8 text-ink-2 animate-spin mb-3" />
              <p className="text-ink-2">
                {t('migration.loadingData', 'Loading data summary...')}
              </p>
            </div>
          );
        }

        // Show error state if data loading failed
        if (loadError) {
          return (
            <div className="text-center py-4">
              <HiOutlineExclamationTriangle className="h-12 w-12 text-action mx-auto mb-3" />
              <p className="text-ink-2 mb-3">
                {t('migration.loadDataFailed', 'Failed to load your data. Please try again.')}
              </p>
              <p className="text-sm text-ink-3">
                {t('migration.canRetryOrCancel', 'You can retry or close this dialog.')}
              </p>
            </div>
          );
        }

        return (
          <>
            {/* Warning if previous migration was interrupted */}
            {wasInterrupted && (
              <div className={`${warningBoxStyle} mb-4`}>
                <p className="text-ink-2 text-sm">
                  {t('migration.previousInterrupted', 'A previous sync may not have completed. Tap "Sync to Cloud" to retry — your data is safe.')}
                </p>
              </div>
            )}

            {/* Icon and description */}
            <div className="text-center mb-5">
              <HiOutlineCloudArrowUp className="h-12 w-12 text-ink-2 mx-auto mb-3" />
              <p className="text-ink-2">
                {t('migration.syncDescription', 'Your local data will be synced to the cloud for backup and access from other devices.')}
              </p>
            </div>

            {/* Local data summary */}
            <div className={dataSummaryBoxStyle}>
              <h4 className={dataSummaryTitleStyle}>
                <span className={localDataDotStyle}></span>
                {t('migration.localData', 'Local Data')}
              </h4>
              {localCounts && renderDataSummary(localCounts)}
            </div>
          </>
        );

      case 'confirmDiscard':
        return (
          <div className="text-center py-4">
            <HiOutlineExclamationTriangle className="h-12 w-12 text-action mx-auto mb-3" />
            <p className="text-lg font-medium text-ink-2 mb-2">
              {t('migration.discardConfirmTitle', 'Discard local data?')}
            </p>
            <p className="text-ink-2 mb-3">
              {t('migration.discardConfirmDescription', 'This will permanently delete all local data from this device. This cannot be undone.')}
            </p>
          </div>
        );

      case 'syncing':
        return renderProgress();

      case 'complete':
        return (
          <div className="text-center py-4">
            <HiOutlineCheckCircle className="h-12 w-12 text-win mx-auto mb-3" />
            <p className="text-lg font-medium text-win mb-2">
              {t('migration.success', 'Migration complete!')}
            </p>
            <p className="text-ink-2">
              {t('migration.successDescription', 'Your data is now synced to the cloud.')}
            </p>
          </div>
        );

      case 'error':
        return (
          <div className="text-center py-4">
            <HiOutlineExclamationTriangle className="h-12 w-12 text-loss mx-auto mb-3" />
            <p className="text-lg font-medium text-loss mb-2">
              {t('migration.failed', 'Migration Failed')}
            </p>
            <p className="text-ink-2 mb-3">
              {errorMessage || t('migration.errorGeneric', 'Something went wrong. Please try again.')}
            </p>
            <p className="text-sm text-ink-3">
              {t('migration.dataIsSafe', 'Your local data is safe.')}
            </p>
          </div>
        );

      default:
        return null;
    }
  };

  // Leaving after a failure is no answer to the offer (r32): it comes back later.
  const leaveAfterFailure = onPostpone ?? onSkip;
  const failed = step === 'error' || (step === 'preview' && loadError !== null);

  // Render footer actions
  const renderActions = () => {
    switch (step) {
      case 'preview':
        // Show Retry/Cancel if data loading failed
        if (loadError) {
          return (
            <>
              <button
                onClick={leaveAfterFailure}
                className={secondaryButtonStyle}
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                onClick={handleRetryLoad}
                className={primaryButtonStyle}
              >
                {t('common.retry', 'Retry')}
              </button>
            </>
          );
        }
        return (
          <div className="flex flex-col w-full gap-3">
            <div className="flex gap-3">
              <button
                onClick={onSkip}
                className={`${secondaryButtonStyle} flex-1`}
              >
                {t('migration.notNow', 'Not Now')}
              </button>
              <button
                onClick={handleStartSync}
                disabled={isLoadingCounts || !localCounts}
                className={`${primaryButtonStyle} flex-1`}
              >
                {t('migration.syncToCloud', 'Sync to Cloud')}
              </button>
            </div>
            <button
              onClick={() => setStep('confirmDiscard')}
              className="inline-flex min-h-11 items-center justify-center rounded-full px-3 font-ui text-sm text-ink-3 hover:text-loss transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              {t('migration.discardLocalData', 'Discard local data')}
            </button>
            <p className="text-sm text-ink-3 text-center">
              {t('migration.canImportLater', 'You can import local data later from Settings → Cloud Sync.')}
            </p>
          </div>
        );

      case 'confirmDiscard':
        return (
          <>
            <button
              onClick={() => setStep('preview')}
              className={secondaryButtonStyle}
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              onClick={onDiscard}
              className={dangerConfirmButtonStyle}
            >
              {t('migration.discardConfirm', 'Discard')}
            </button>
          </>
        );

      case 'syncing':
        return null; // No actions during sync

      case 'complete':
        return (
          <button
            onClick={onComplete}
            className={primaryButtonStyle}
          >
            {t('common.done', 'Done')}
          </button>
        );

      case 'error':
        return (
          <>
            <button
              onClick={leaveAfterFailure}
              className={secondaryButtonStyle}
            >
              {t('common.cancel', 'Cancel')}
            </button>
            <button
              onClick={handleRetry}
              className={primaryButtonStyle}
            >
              {t('common.retry', 'Retry')}
            </button>
          </>
        );

      default:
        return null;
    }
  };

  return (
    <WizardBackdrop>
      <div
        ref={modalRef}
        className={`${wizardModalStyle} font-ui`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        {/* Header */}
        <div className={wizardHeaderStyle}>
          <h2 id={titleId} className={wizardTitleStyle}>
            {t('migration.title', 'Migrate to Cloud')}
          </h2>
          {step !== 'syncing' && (
            <button
              onClick={step === 'complete' ? onComplete : failed ? leaveAfterFailure : onSkip}
              className={wizardCloseButtonStyle}
              aria-label={t('common.close', 'Close')}
            >
              <HiOutlineXMark className="h-6 w-6" />
            </button>
          )}
        </div>

        {/* Content */}
        <div className={wizardContentStyle}>
          {renderContent()}
        </div>

        {/* Actions */}
        {(() => {
          const actions = renderActions();
          return actions && (
            <div className={wizardFooterStyle}>
              {actions}
            </div>
          );
        })()}
      </div>
    </WizardBackdrop>
  );
};

export default MigrationWizard;
