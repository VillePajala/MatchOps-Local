/**
 * Tests for simplified MigrationWizard component
 *
 * Tests the simplified migration wizard flow:
 * - Preview: Shows local data, "Sync to Cloud", "Not Now", and "Discard local data" options
 * - ConfirmDiscard: Confirmation step for discarding local data
 * - Syncing: Progress during migration
 * - Complete: Success message with "Done" button
 * - Error: Error message with "Retry" and "Cancel" buttons
 *
 * @see docs/03-active-plans/wizard-simplification-plan.md
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import MigrationWizard from '../MigrationWizard';
import { getLocalDataSummary, migrateLocalToCloud } from '@/services/migrationService';

// Mock i18next
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    // Fallback text with {{name}} values filled in; options may come second
    // ({ defaultValue, count }) or third.
    t: (key: string, a?: string | Record<string, unknown>, b?: Record<string, unknown>) => {
      const opts = typeof a === 'object' ? a : b;
      const text = (typeof a === 'string' ? a : (a?.defaultValue as string | undefined)) || key;
      return text.replace(/\{\{(\w+)\}\}/g, (m, name: string) => (opts && name in opts ? String(opts[name]) : m));
    },
    i18n: { language: 'en' },
  }),
}));

// Mock the migration service
jest.mock('@/services/migrationService', () => ({
  getLocalDataSummary: jest.fn(),
  migrateLocalToCloud: jest.fn(),
  wasMigrationInterrupted: jest.fn().mockReturnValue(false),
  clearInterruptedMigrationFlag: jest.fn(),
}));

// Mock logger
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    log: jest.fn(),
    debug: jest.fn(),
  },
}));

// Mock useFocusTrap
jest.mock('@/hooks/useFocusTrap', () => ({
  useFocusTrap: jest.fn(),
}));

const mockDataSummary = {
  players: 10,
  teams: 2,
  teamRosters: 20,
  seasons: 3,
  tournaments: 5,
  games: 50,
  personnel: 4,
  playerAdjustments: 8,
  warmupPlan: true,
  settings: true,
};

const mockMigrationResult = {
  success: true,
  errors: [],
  warnings: [],
  migrated: mockDataSummary,
};

/**
 * Helper to wait for data to load (loading state to complete)
 */
async function waitForDataLoaded() {
  await waitFor(() => {
    expect(screen.getByText('Local Data')).toBeInTheDocument();
  });
}

describe('MigrationWizard', () => {
  const mockOnComplete = jest.fn();
  const mockOnSkip = jest.fn();
  const mockOnDiscard = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (getLocalDataSummary as jest.Mock).mockResolvedValue(mockDataSummary);
    (migrateLocalToCloud as jest.Mock).mockResolvedValue(mockMigrationResult);
  });

  // ============================================================================
  // Loading State Tests
  // ============================================================================

  it('renders loading state initially', async () => {
    // Create a manually resolvable promise to control when data loads
    let resolvePromise: (value: typeof mockDataSummary) => void;
    const delayedPromise = new Promise<typeof mockDataSummary>(resolve => {
      resolvePromise = resolve;
    });
    (getLocalDataSummary as jest.Mock).mockReturnValue(delayedPromise);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    // Should show loading initially
    expect(screen.getByText('Loading data summary...')).toBeInTheDocument();

    // Resolve the promise
    await act(async () => {
      resolvePromise!(mockDataSummary);
    });

    // After loading, should show preview with Local Data
    await waitForDataLoaded();
  });

  // ============================================================================
  // Preview Step Tests
  // ============================================================================

  it('renders the preview step with local data summary after loading', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    // Wait for loading to complete
    await waitForDataLoaded();

    // Should show data counts
    expect(screen.getByText('Games')).toBeInTheDocument();
    expect(screen.getByText('Players')).toBeInTheDocument();

    // Should have the two action buttons
    expect(screen.getByRole('button', { name: 'Sync to Cloud' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Not Now' })).toBeInTheDocument();
  });

  it('calls onSkip when "Not Now" is clicked', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Not Now' }));
    });

    expect(mockOnSkip).toHaveBeenCalledTimes(1);
  });

  it('calls onSkip when close button is clicked in preview step', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    // Click the close button (X)
    const closeButton = screen.getByLabelText('Close');
    await act(async () => {
      fireEvent.click(closeButton);
    });

    expect(mockOnSkip).toHaveBeenCalledTimes(1);
  });

  // ============================================================================
  // Syncing Step Tests
  // ============================================================================

  it('starts migration when "Sync to Cloud" is clicked', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    // Migration should be called with merge mode
    expect(migrateLocalToCloud).toHaveBeenCalledWith(expect.any(Function), 'merge');
  });

  it('shows progress state during migration', async () => {
    // Make migration take time
    let resolveMigration: (result: typeof mockMigrationResult) => void;
    const migrationPromise = new Promise<typeof mockMigrationResult>(resolve => {
      resolveMigration = resolve;
    });
    (migrateLocalToCloud as jest.Mock).mockReturnValue(migrationPromise);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    // Should show preparing message
    await waitFor(() => {
      expect(screen.getByText('Preparing migration...')).toBeInTheDocument();
    });

    // Close button should not be visible during sync
    expect(screen.queryByLabelText('Close')).not.toBeInTheDocument();

    // Resolve migration
    await act(async () => {
      resolveMigration!(mockMigrationResult);
    });
  });

  // ============================================================================
  // Complete Step Tests
  // ============================================================================

  it('shows complete step after successful migration', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration complete!')).toBeInTheDocument();
    });

    // Should show Done button
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('calls onComplete when Done is clicked', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    });

    expect(mockOnComplete).toHaveBeenCalledTimes(1);
  });

  it('calls onComplete when close button is clicked in complete step', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration complete!')).toBeInTheDocument();
    });

    // Click close button in complete step
    const closeButton = screen.getByLabelText('Close');
    await act(async () => {
      fireEvent.click(closeButton);
    });

    // Should call onComplete (not onSkip) in complete step
    expect(mockOnComplete).toHaveBeenCalledTimes(1);
  });

  // ============================================================================
  // Error Step Tests
  // ============================================================================

  it('shows error step when migration fails', async () => {
    const failedResult = {
      success: false,
      errors: ['Network error occurred'],
      warnings: [],
      migrated: { players: 0, teams: 0, games: 0, seasons: 0, tournaments: 0, personnel: 0, teamRosters: 0 },
    };
    (migrateLocalToCloud as jest.Mock).mockResolvedValue(failedResult);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    // Should show sanitized error message (not raw error from service)
    expect(screen.getByText('Network error. Please check your connection and try again.')).toBeInTheDocument();

    // Should show Retry and Cancel buttons
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('allows retry from error step', async () => {
    const failedResult = {
      success: false,
      errors: ['First attempt failed'],
      warnings: [],
      migrated: { players: 0, teams: 0, games: 0, seasons: 0, tournaments: 0, personnel: 0, teamRosters: 0 },
    };
    (migrateLocalToCloud as jest.Mock)
      .mockResolvedValueOnce(failedResult)
      .mockResolvedValueOnce(mockMigrationResult);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    // First attempt fails
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    // Click Retry - goes back to preview
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });

    // Should go back to preview step
    await waitFor(() => {
      expect(screen.getByText('Local Data')).toBeInTheDocument();
    });

    // Second attempt succeeds
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration complete!')).toBeInTheDocument();
    });
  });

  it('calls onSkip when Cancel is clicked in error step', async () => {
    const failedResult = {
      success: false,
      errors: ['Migration failed'],
      warnings: [],
      migrated: { players: 0, teams: 0, games: 0, seasons: 0, tournaments: 0, personnel: 0, teamRosters: 0 },
    };
    (migrateLocalToCloud as jest.Mock).mockResolvedValue(failedResult);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });

    expect(mockOnSkip).toHaveBeenCalledTimes(1);
  });

  /**
   * r32: leaving after a failure is no answer - "Cancel" (and the close button) on
   * the error screen postpone the offer; they must not mark it skipped for good.
   * @critical
   */
  it('postpones instead of skipping when Cancel or close is used after a failed move', async () => {
    (migrateLocalToCloud as jest.Mock).mockResolvedValue({
      success: false,
      errors: ['Migration failed'],
      warnings: [],
      migrated: { players: 0, teams: 0, games: 0, seasons: 0, tournaments: 0, personnel: 0, teamRosters: 0 },
    });
    const onPostpone = jest.fn();
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onPostpone={onPostpone} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });
    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    });

    expect(onPostpone).toHaveBeenCalledTimes(2);
    expect(mockOnSkip).not.toHaveBeenCalled();
  });

  it('postpones instead of skipping when Cancel is used after the counts failed to load', async () => {
    (getLocalDataSummary as jest.Mock).mockRejectedValue(new Error('IndexedDB error'));
    const onPostpone = jest.fn();
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onPostpone={onPostpone} onDiscard={mockOnDiscard} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(onPostpone).toHaveBeenCalledTimes(1);
    expect(mockOnSkip).not.toHaveBeenCalled();
  });

  it('keeps "Not Now" on the first screen as a skip, even with onPostpone given', async () => {
    const onPostpone = jest.fn();
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onPostpone={onPostpone} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Not Now' }));
    });
    expect(mockOnSkip).toHaveBeenCalledTimes(1);
    expect(onPostpone).not.toHaveBeenCalled();
  });

  it('names drills and practices in the progress text (r32)', async () => {
    let report: ((p: { stage: string; progress: number; currentEntity?: string }) => void) | undefined;
    (migrateLocalToCloud as jest.Mock).mockImplementation((onProgress) => {
      report = onProgress;
      return new Promise(() => undefined);
    });
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });
    await act(async () => {
      report!({ stage: 'uploading', progress: 50, currentEntity: 'training sessions' });
    });
    expect(screen.getByText('Migrating Practice sessions...')).toBeInTheDocument();
    await act(async () => {
      report!({ stage: 'uploading', progress: 50, currentEntity: 'playtime plans' });
    });
    expect(screen.getByText('Migrating Playing-time plans...')).toBeInTheDocument();
  });

  it('shows the percent rounded and the service messages translated (r33 T12/T14)', async () => {
    let report: ((p: { stage: string; progress: number; message?: string }) => void) | undefined;
    (migrateLocalToCloud as jest.Mock).mockImplementation((onProgress) => {
      report = onProgress;
      return new Promise(() => undefined);
    });
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });
    await act(async () => {
      report!({ stage: 'uploading', progress: 8.75, message: 'Uploading to cloud...' });
    });
    // Rounded and in the app's number format (en here: "9%"; fi gives "9 %").
    expect(screen.getByTestId('migration-percent').textContent?.replace(/\s/g, ' ')).toMatch(/^9\s?%$/);
    await act(async () => {
      report!({ stage: 'complete', progress: 100, message: 'Migration complete! Your data is now synced to the cloud.' });
    });
    // The wizard's own (translated) words, never the service's English line as such.
    expect(screen.getByText('Migration complete! Your data is now synced to the cloud.')).toBeInTheDocument();
  });

  // ============================================================================
  // Error Message Sanitization Tests
  // ============================================================================

  it('sanitizes network error messages', async () => {
    const networkError = new Error('fetch failed: network error');
    (migrateLocalToCloud as jest.Mock).mockRejectedValue(networkError);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    // Should show sanitized message, not raw error
    expect(screen.getByText('Network error. Please check your connection and try again.')).toBeInTheDocument();
    expect(screen.queryByText('fetch failed')).not.toBeInTheDocument();
  });

  /** r32: a 5xx is the service failing, not the connection; no internals shown. */
  it('tells a server error apart from a network error', async () => {
    (migrateLocalToCloud as jest.Mock).mockResolvedValue({
      success: false,
      errors: ['Failed to upload drill "Rondo": Network error after retries (server error 500): internal secret detail xyz'],
      warnings: [],
      migrated: { players: 0, teams: 0, games: 0, seasons: 0, tournaments: 0, personnel: 0, teamRosters: 0 },
    });
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });
    await waitFor(() => {
      expect(screen.getByText("The service didn't respond correctly. Please try again shortly.")).toBeInTheDocument();
    });
    expect(screen.queryByText(/Network error/)).not.toBeInTheDocument();
    expect(screen.queryByText(/secret/)).not.toBeInTheDocument();
  });

  it('sanitizes authentication error messages', async () => {
    const authError = new Error('not authenticated: session expired at server');
    (migrateLocalToCloud as jest.Mock).mockRejectedValue(authError);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    // Should show sanitized message
    expect(screen.getByText('Session expired. Please sign in again.')).toBeInTheDocument();
  });

  it('sanitizes rate limit error messages', async () => {
    const rateLimitError = new Error('too many requests: rate limit exceeded');
    (migrateLocalToCloud as jest.Mock).mockRejectedValue(rateLimitError);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    // Should show sanitized message
    expect(screen.getByText('Too many attempts. Please wait a moment and try again.')).toBeInTheDocument();
  });

  it('sanitizes storage/quota error messages', async () => {
    const quotaError = new Error('quota exceeded: storage limit reached');
    (migrateLocalToCloud as jest.Mock).mockRejectedValue(quotaError);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    // Should show sanitized message
    expect(screen.getByText('Storage error. Please try again or contact support.')).toBeInTheDocument();
  });

  it('sanitizes non-Error objects', async () => {
    // When a string or other non-Error is thrown
    (migrateLocalToCloud as jest.Mock).mockRejectedValue('string error message');

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    // Should show generic sanitized message
    expect(screen.getByText('An unexpected error occurred. Please try again.')).toBeInTheDocument();
    // Should NOT show the raw string
    expect(screen.queryByText('string error message')).not.toBeInTheDocument();
  });

  // ============================================================================
  // Data Loading Error Tests
  // ============================================================================

  it('handles data loading errors gracefully', async () => {
    (getLocalDataSummary as jest.Mock).mockRejectedValue(new Error('IndexedDB error'));

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    // Should show error state after loading fails
    await waitFor(() => {
      expect(screen.queryByText('Loading data summary...')).not.toBeInTheDocument();
    });

    // Should show error message
    expect(screen.getByText('Failed to load your data. Please try again.')).toBeInTheDocument();

    // Should have Retry and Cancel buttons
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('allows retry after data loading error', async () => {
    // First call fails, second succeeds
    (getLocalDataSummary as jest.Mock)
      .mockRejectedValueOnce(new Error('IndexedDB error'))
      .mockResolvedValueOnce(mockDataSummary);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    // Wait for error state
    await waitFor(() => {
      expect(screen.getByText('Failed to load your data. Please try again.')).toBeInTheDocument();
    });

    // Click Retry
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });

    // Should show data after retry succeeds
    await waitFor(() => {
      expect(screen.getByText('Local Data')).toBeInTheDocument();
    });

    // Sync button should now be enabled
    expect(screen.getByRole('button', { name: 'Sync to Cloud' })).toBeEnabled();
  });

  // ============================================================================
  // Empty Data Tests
  // ============================================================================

  it('shows "No data found to migrate." when local data is empty', async () => {
    (getLocalDataSummary as jest.Mock).mockResolvedValue({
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
    });

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitFor(() => {
      expect(screen.getByText('No data found to migrate.')).toBeInTheDocument();
    });
  });

  it('lists the drills and practices of a Treenit-only device instead of "No data found" (r31)', async () => {
    (getLocalDataSummary as jest.Mock).mockResolvedValue({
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
      drills: 3,
      trainingSessions: 1,
    });

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitFor(() => {
      expect(screen.getByText('Drills')).toBeInTheDocument();
    });
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('Practice sessions')).toBeInTheDocument();
    expect(screen.queryByText('No data found to migrate.')).not.toBeInTheDocument();
  });

  // ============================================================================
  // Deprecated Props Tests
  // ============================================================================

  it('accepts deprecated onCancel prop without error', async () => {
    // Old code might still pass onCancel — ensure it doesn't cause errors
    const mockOnCancel = jest.fn();

    render(
      <MigrationWizard
        onComplete={mockOnComplete}
        onSkip={mockOnSkip}
        onDiscard={mockOnDiscard}
        onCancel={mockOnCancel}
      />
    );

    // Wait for data to load
    await waitForDataLoaded();

    // Should render normally - deprecated prop is accepted but not used
    expect(screen.getByRole('button', { name: 'Sync to Cloud' })).toBeInTheDocument();
  });

  // ============================================================================
  // Double-Click Protection Tests
  // ============================================================================

  it('prevents double-click on Sync to Cloud button', async () => {
    let migrationCallCount = 0;
    let resolveMigration: () => void;
    const migrationPromise = new Promise<typeof mockMigrationResult>(resolve => {
      resolveMigration = () => resolve(mockMigrationResult);
    });
    (migrateLocalToCloud as jest.Mock).mockImplementation(() => {
      migrationCallCount++;
      return migrationPromise;
    });

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();

    const syncButton = screen.getByRole('button', { name: 'Sync to Cloud' });

    // Rapid double-click
    await act(async () => {
      fireEvent.click(syncButton);
      fireEvent.click(syncButton);
    });

    // Should only call migration once due to syncLockRef
    expect(migrationCallCount).toBe(1);

    // Cleanup
    await act(async () => {
      resolveMigration!();
    });

    await waitFor(() => {
      expect(screen.getByText('Migration complete!')).toBeInTheDocument();
    });
  });

  // ============================================================================
  // Additional Error Sanitization Tests
  // ============================================================================

  it('sanitizes timeout error messages', async () => {
    const timeoutError = new Error('request timed out after 30000ms');
    (migrateLocalToCloud as jest.Mock).mockRejectedValue(timeoutError);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    expect(screen.getByText('Request timed out. Please try again with a stable connection.')).toBeInTheDocument();
  });

  it('sanitizes permission error messages', async () => {
    const permissionError = new Error('row level security policy violation');
    (migrateLocalToCloud as jest.Mock).mockRejectedValue(permissionError);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    expect(screen.getByText('Permission error. Please try signing out and back in.')).toBeInTheDocument();
  });

  it('sanitizes validation error messages', async () => {
    const validationError = new Error('validation failed: invalid email format');
    (migrateLocalToCloud as jest.Mock).mockRejectedValue(validationError);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    expect(screen.getByText('Data validation failed. Please check your data and try again.')).toBeInTheDocument();
  });

  it('sanitizes result.errors array (not just thrown exceptions)', async () => {
    // When migration returns failure with errors array (not thrown exception)
    const failedResult = {
      success: false,
      errors: ['RLS policy denied: insufficient permissions'],
      warnings: [],
      migrated: { players: 0, teams: 0, games: 0, seasons: 0, tournaments: 0, personnel: 0, teamRosters: 0 },
    };
    (migrateLocalToCloud as jest.Mock).mockResolvedValue(failedResult);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);
    await waitForDataLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    // Should show sanitized message (matches 'policy' pattern)
    expect(screen.getByText('Permission error. Please try signing out and back in.')).toBeInTheDocument();
    // Should NOT show raw error
    expect(screen.queryByText('RLS policy denied')).not.toBeInTheDocument();
  });

  // ============================================================================
  // Discard Flow Tests
  // ============================================================================

  it('shows confirmDiscard step when "Discard local data" is clicked', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    // Click "Discard local data" link
    await act(async () => {
      fireEvent.click(screen.getByText('Discard local data'));
    });

    // Should show confirmation step
    expect(screen.getByText('Discard local data?')).toBeInTheDocument();
    expect(screen.getByText(/permanently delete all local data/)).toBeInTheDocument();

    // Should have Cancel and Discard buttons
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument();
  });

  it('calls onDiscard when Discard is confirmed', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    // Click "Discard local data" link
    await act(async () => {
      fireEvent.click(screen.getByText('Discard local data'));
    });

    // Click "Discard" confirmation button
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    });

    expect(mockOnDiscard).toHaveBeenCalledTimes(1);
  });

  it('returns to preview when Cancel is clicked in confirmDiscard step', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    // Click "Discard local data" link
    await act(async () => {
      fireEvent.click(screen.getByText('Discard local data'));
    });

    // Should be on confirmDiscard step
    expect(screen.getByText('Discard local data?')).toBeInTheDocument();

    // Click Cancel
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });

    // Should return to preview step
    expect(screen.getByText('Local Data')).toBeInTheDocument();
    expect(mockOnDiscard).not.toHaveBeenCalled();
  });

  it('shows "can import later" hint in preview step', async () => {
    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();

    expect(screen.getByText(/You can import local data later from Settings/)).toBeInTheDocument();
  });

  // ============================================================================
  // Retry Data Reload Tests
  // ============================================================================

  it('reloads data on retry after sync failure', async () => {
    let loadCallCount = 0;
    (getLocalDataSummary as jest.Mock).mockImplementation(() => {
      loadCallCount++;
      return Promise.resolve(mockDataSummary);
    });

    const failedResult = {
      success: false,
      errors: ['Sync failed'],
      warnings: [],
      migrated: { players: 0, teams: 0, games: 0, seasons: 0, tournaments: 0, personnel: 0, teamRosters: 0 },
    };
    (migrateLocalToCloud as jest.Mock)
      .mockResolvedValueOnce(failedResult)
      .mockResolvedValueOnce(mockMigrationResult);

    render(<MigrationWizard onComplete={mockOnComplete} onSkip={mockOnSkip} onDiscard={mockOnDiscard} />);

    await waitForDataLoaded();
    expect(loadCallCount).toBe(1); // Initial load

    // Sync fails
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync to Cloud' }));
    });

    await waitFor(() => {
      expect(screen.getByText('Migration Failed')).toBeInTheDocument();
    });

    // Retry
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });

    // Should reload data on retry
    await waitFor(() => {
      expect(loadCallCount).toBe(2);
    });
  });
});
