/**
 * User-facing messages for migration states.
 *
 * NOTE: These are hardcoded English strings intentionally. The migration service
 * runs at the data layer before React context is available, so i18n hooks cannot
 * be used here. MigrationWizard's translateMigrationMessage shows them in the app's
 * language (r33 T12): every value needs a line there (a test walks them all).
 * A module of its own, so the wizard reads them without loading the service.
 */
export const MIGRATION_MESSAGES = {
  PREPARING: 'Preparing migration...',
  EXPORTING: 'Exporting local data...',
  VALIDATING: 'Validating data integrity...',
  UPLOADING: 'Uploading to cloud...',
  VERIFYING: 'Verifying migration...',
  SUCCESS: 'Migration complete! Your data is now synced to the cloud.',
  PARTIAL_FAILURE: 'Migration was interrupted. Your local data is safe. Please try again.',
  VERIFICATION_FAILED: 'Migration completed but verification failed. Your local data is unchanged. ' +
    'You can safely retry - the migration uses upserts so duplicate data is handled correctly. ' +
    'If the issue persists, try using "Replace" mode which clears cloud data first.',
  NETWORK_ERROR: 'Network error during migration. Your local data is unchanged. ' +
    'Please check your connection and try again.',
  CLEAR_LOCAL_PROMPT: 'Would you like to clear local data? (Your cloud data is safe)',
  SESSION_EXPIRED: 'Your session expired during migration. Please sign in again and retry.',
} as const;
