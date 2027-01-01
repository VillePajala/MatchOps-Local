import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom';

import SettingsModal from './SettingsModal';
import { ToastProvider } from '@/contexts/ToastProvider';
import { PremiumProvider } from '@/contexts/PremiumContext';
import { AuthProvider } from '@/contexts/AuthProvider';
import { allowConsoleMessagesInThisFile } from '../../tests/utils/allowConsole';
import { APP_VERSION } from '@/config/constants';
import { isLabsEnabled, resetLabsForTests, setLabsEnabled } from '@/utils/labs';
import { getAppSettings, updateAppSettings } from '@/utils/appSettings';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@/types/settings';
import { checkForUpdateNow, type UpdateCheckOutcome } from './ServiceWorkerRegistration';

// Reads give the default settings; writes are the real ones, observable (the
// arrival-buffer tests). A real read needs storage, which jsdom has not: every render
// failed once more, and on a slow machine the third failure logged an error into
// whichever test was running.
jest.mock('@/utils/appSettings', () => {
  const actual = jest.requireActual('@/utils/appSettings');
  const { DEFAULT_APP_SETTINGS: defaults } = jest.requireActual('@/types/settings');
  return {
    ...actual,
    getAppSettings: jest.fn(async () => defaults),
    updateAppSettings: jest.fn(actual.updateAppSettings),
  };
});

// The manual update check (T19): the real one by default; the outcome table
// test below sets each outcome directly.
jest.mock('./ServiceWorkerRegistration', () => {
  const actual = jest.requireActual('./ServiceWorkerRegistration');
  return {
    ...actual,
    checkForUpdateNow: jest.fn(actual.checkForUpdateNow),
  };
});

// This file drives these error paths on purpose (review 9.5: allowed here only).
allowConsoleMessagesInThisFile(['Failed to save']);

// Data Safety - Layer 1: the restore-points UI lazily imports this module.
jest.mock('@/utils/backupSnapshots', () => ({
  listSnapshots: jest.fn().mockResolvedValue([]),
  getSnapshotJson: jest.fn().mockResolvedValue(null),
}));

// The same for the backup built ahead of time when the modal opens.
jest.mock('@/utils/fullBackup', () => ({
  ...jest.requireActual('@/utils/fullBackup'),
  prewarmBackup: jest.fn(),
}));

// Create test query client
const createTestQueryClient = () => new QueryClient({
  defaultOptions: {
    queries: { retry: false },
    mutations: { retry: false }
  },
});

// Test wrapper with providers
const TestWrapper = ({ children }: { children: React.ReactNode }) => {
  const queryClient = createTestQueryClient();
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <PremiumProvider>
          <ToastProvider>
            {children}
          </ToastProvider>
        </PremiumProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
};

jest.mock('react-i18next', () => ({
  Trans: ({ defaults }: { defaults?: string }) => defaults ?? null,
  useTranslation: () => ({
    t: (key: string, fallbackOrOpts?: unknown, maybeOpts?: { version?: string }) => {
      // Return English translations for common keys
      const translations: Record<string, string> = {
        'settingsModal.title': 'App Settings',
        'settingsModal.tabs.general': 'General',
        'settingsModal.tabs.season': 'Season',
        'settingsModal.tabs.data': 'Data',
        'settingsModal.tabs.premium': 'Premium',
        'settingsModal.tabs.about': 'About',
        'settingsModal.languageLabel': 'Language',
        'settingsModal.defaultTeamNameLabel': 'Default Team Name',
        'settingsModal.storageUsageLabel': 'Storage Usage',
        'settingsModal.storageUsageUnavailable': 'Unavailable',
        'settingsModal.doneButton': 'Done',
        'settingsModal.dangerZoneTitle': 'Danger Zone',
        'settingsModal.hardResetButton': 'Hard Reset App',
        'settingsModal.resetButton': 'Reset',
        'settingsModal.confirmResetLabel': 'Type RESET to confirm',
        'settingsModal.backupButton': 'Backup All Data',
        'settingsModal.restoreButton': 'Restore from Backup',
        'settingsModal.checkForUpdates': 'Check for Updates',
        'settingsModal.checkingUpdates': 'Checking...',
        'settingsModal.sendFeedback': 'Send Feedback',
        'settingsModal.sendFeedbackDesc': 'Share feedback, questions, or ideas.',
        'settingsModal.sendFeedbackPrivacy': 'No game, roster, or player data is attached automatically.',
        'settingsModal.feedbackEmailSubject': 'MatchOps feedback',
        'settingsModal.feedbackEmailBody': 'Hi, I wanted to share feedback about MatchOps:\n\n\n\nApp version: {{version}}',
        'settingsModal.emailButton': 'Email',
        'settingsModal.copyAppInfo': 'Copy app info',
        'settingsModal.copyAppInfoDesc': 'Copy version and device details you can paste into feedback.',
        'settingsModal.copyAppInfoButton': 'Copy',
        'settingsModal.copyAppInfoSuccess': 'App info copied',
        'settingsModal.copyAppInfoFailed': 'Could not copy app info',
        'settingsModal.appInfoTitle': 'MatchOps app info',
        'settingsModal.appInfoVersion': 'Version',
        'settingsModal.appInfoLanguage': 'Language',
        'settingsModal.appInfoMode': 'Mode',
        'settingsModal.appInfoModeLocal': 'Local',
        'settingsModal.appInfoModeCloud': 'Cloud',
        'settingsModal.appInfoDisplayMode': 'Display mode',
        'settingsModal.appInfoDisplayStandalone': 'Standalone',
        'settingsModal.appInfoDisplayBrowser': 'Browser',
        'settingsModal.appInfoDisplayUnknown': 'Unknown',
        'settingsModal.appInfoPlatform': 'Platform',
        'settingsModal.appInfoBrowser': 'Browser',
        'settingsModal.appInfoUnknown': 'Unknown',
        'settingsModal.updateAvailableTitle': 'Update Available',
        'settingsModal.updateAvailableConfirmSafe': 'Update available! Click Install to prepare the update. You can reload when convenient to apply it.',
        'settingsModal.installUpdate': 'Install',
        'settingsModal.updateReadyReload': 'Update installed! Reload the app when ready to apply.',
        'settingsModal.upToDate': 'The app is up to date.',
        'common.reset': 'Reset',
      };
      // Check translations map first
      if (translations[key]) return translations[key].replace('{{version}}', maybeOpts?.version ?? '');
      // Handle interpolation objects (e.g., storageUsageDetails)
      if (key === 'settingsModal.storageUsageDetails' && fallbackOrOpts && typeof fallbackOrOpts === 'object') {
        const opts = fallbackOrOpts as Record<string, string>;
        return `${opts.used} of ${opts.quota} used`;
      }
      // Fall back to string fallback or key
      if (typeof fallbackOrOpts === 'string') return fallbackOrOpts;
      // { count, defaultValue } (plural keys): the fallback with its count.
      const plural = fallbackOrOpts as { count?: number; defaultValue?: string } | undefined;
      if (plural?.defaultValue) return plural.defaultValue.replace('{{count}}', String(plural.count));
      return key;
    },
  }),
}));

const defaultProps = {
  isOpen: true,
  onClose: jest.fn(),
  language: 'en',
  onLanguageChange: jest.fn(),
  defaultTeamName: 'My Team',
  onDefaultTeamNameChange: jest.fn(),
  onHardResetApp: jest.fn(),
  onCreateBackup: jest.fn(),
};

// Helper to navigate to a specific tab
// Note: Season settings are now in General tab, Premium renamed to Account
const navigateToTab = (tabName: 'General' | 'Data' | 'Account' | 'About') => {
  const tab = screen.getByRole('button', { name: tabName });
  fireEvent.click(tab);
};

describe('<SettingsModal />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setLabsEnabled(false);
    resetLabsForTests();
    // Ensure navigator.storage is undefined by default for clean test state
    if ('storage' in navigator) {
      delete (navigator as any).storage;
    }
  });

  /**
   * @critical - owner decision 2026-11: player assessments are removed for
   * now, so Settings offers no switch and none of its options.
   */
  test('offers no player-assessment settings', async () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    await waitFor(() => expect(document.getElementById('team-name-input')).toBeInTheDocument());
    expect(document.getElementById('assessments-enabled-toggle')).not.toBeInTheDocument();
    expect(document.getElementById('assessment-rating-style-select')).not.toBeInTheDocument();
    expect(document.getElementById('assessment-template-select')).not.toBeInTheDocument();
  });

  /**
   * The version row on a narrow phone: the label keeps its own width and the
   * (long preview) value may wrap below it, so the two can never be drawn on
   * top of each other (owner report 2026-12-10, 360px).
   * @edge-case
   */
  test('lays the version row out so the label is never squeezed under the value', async () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    await waitFor(() => expect(document.getElementById('team-name-input')).toBeInTheDocument());
    navigateToTab('About');
    const row = await screen.findByTestId('app-version-row');
    expect(row).toHaveClass('flex-wrap');
    const label = within(row).getByText('App Version');
    expect(label).toHaveClass('shrink-0', 'whitespace-nowrap');
    const value = screen.getByTestId('app-version');
    expect(label.contains(value)).toBe(false);
    const valueGroup = value.parentElement as HTMLElement;
    expect(valueGroup).toHaveClass('ml-auto', 'min-w-0', 'flex-wrap', 'justify-end');
  });

  /**
   * r28 O1 @critical: the legal pages open in the same view - in the installed app a new window had no way back.
   * r33 T9: as a full-screen sheet over the settings (no navigation); back returns to the settings.
   */
  test('the About tab opens the privacy policy and the terms in the same view', async () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    await waitFor(() => expect(document.getElementById('team-name-input')).toBeInTheDocument());
    navigateToTab('About');
    const privacy = await screen.findByTestId('settings-privacy-link');
    const terms = screen.getByTestId('settings-terms-link');
    expect(privacy).toHaveAttribute('href', '/privacy-policy');
    expect(terms).toHaveAttribute('href', '/terms');
    for (const link of [privacy, terms]) {
      expect(link).not.toHaveAttribute('target');
      expect(link).not.toHaveAttribute('rel');
    }
    fireEvent.click(privacy);
    expect(await screen.findByTestId('legal-sheet')).toHaveAttribute('data-doc', 'privacy');
    fireEvent.click(screen.getByTestId('legal-sheet-back'));
    expect(screen.queryByTestId('legal-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('settings-terms-link')).toBeInTheDocument();
    fireEvent.click(terms);
    expect(await screen.findByTestId('legal-sheet')).toHaveAttribute('data-doc', 'terms');
    fireEvent.click(screen.getByTestId('legal-sheet-back'));
  });

  /**
   * @critical - the AI (Kirjuri) is experimental and hidden unless the device's
   * labs switch is on: seven taps on the version line turn it on and off.
   */
  test('hides the AI card until the version line is tapped seven times, and toggles back', async () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    await waitFor(() => expect(document.getElementById('team-name-input')).toBeInTheDocument());
    expect(screen.queryByTestId('ai-settings-card')).not.toBeInTheDocument();

    navigateToTab('About');
    const version = await screen.findByTestId('app-version');
    expect(version).toHaveTextContent(APP_VERSION);
    // Six taps are not enough.
    for (let i = 0; i < 6; i++) fireEvent.click(version);
    expect(isLabsEnabled()).toBe(false);
    fireEvent.click(version);
    expect(isLabsEnabled()).toBe(true);
    expect(await screen.findByText('Experimental features on')).toBeInTheDocument();

    navigateToTab('General');
    expect(await screen.findByTestId('ai-settings-card')).toBeInTheDocument();

    navigateToTab('About');
    const versionAgain = await screen.findByTestId('app-version');
    for (let i = 0; i < 7; i++) fireEvent.click(versionAgain);
    expect(isLabsEnabled()).toBe(false);
    expect(await screen.findByText('Experimental features off')).toBeInTheDocument();
    navigateToTab('General');
    await waitFor(() => expect(screen.queryByTestId('ai-settings-card')).not.toBeInTheDocument());
  });

  /**
   * Review 4.17: a default team name typed and closed with back (no blur) is applied
   * when the modal closes; an untouched name writes nothing.
   * @critical
   */
  test('applies a typed default team name when the modal closes without leaving the field', async () => {
    const onDefaultTeamNameChange = jest.fn();
    const { rerender } = render(
      <TestWrapper><SettingsModal {...defaultProps} onDefaultTeamNameChange={onDefaultTeamNameChange} /></TestWrapper>
    );
    await waitFor(() => expect(document.getElementById('team-name-input')).toBeInTheDocument());
    fireEvent.change(document.getElementById('team-name-input') as HTMLInputElement, { target: { value: 'FC Typed' } });
    rerender(<TestWrapper><SettingsModal {...defaultProps} isOpen={false} onDefaultTeamNameChange={onDefaultTeamNameChange} /></TestWrapper>);
    expect(onDefaultTeamNameChange).toHaveBeenCalledWith('FC Typed');
  });

  /**
   * Owner screenshot 2026-12-07: emptying "Be at the ground before kick-off"
   * turned it into 0 at once, so typing 45 showed "045". The field keeps an
   * empty draft while typing and never saves the 0.
   * @critical
   */
  test('the arrival-buffer field can be emptied and retyped without a leading zero', async () => {
    const saveSpy = updateAppSettings as jest.Mock;
    const actualSave = saveSpy.getMockImplementation();
    // No settings storage in this environment: the write itself is what's checked.
    saveSpy.mockImplementation(async (update: object) => update);
    try {
      render(<TestWrapper><SettingsModal {...defaultProps} /></TestWrapper>);
      const field = await waitFor(() => {
        const el = document.getElementById('arrival-buffer') as HTMLInputElement | null;
        expect(el).toBeInTheDocument();
        return el as HTMLInputElement;
      });
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: '' } });
      expect(field).toHaveValue('');
      fireEvent.change(field, { target: { value: '4' } });
      fireEvent.change(field, { target: { value: '45' } });
      expect(field).toHaveValue('45');
      fireEvent.blur(field);
      expect(field).toHaveValue('45');
      await waitFor(() =>
        expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({ arrivalBufferMinutes: 45 }), undefined),
      );
      const savedBuffers = saveSpy.mock.calls
        .map(([update]) => (update as { arrivalBufferMinutes?: number }).arrivalBufferMinutes)
        .filter((v) => v !== undefined);
      expect(savedBuffers).not.toContain(0);
    } finally {
      saveSpy.mockImplementation(actualSave);
    }
  });

  /**
   * Settings -> Player names in statistics: full name by default, nickname on
   * tap, saved at once and shown as chosen.
   * @critical
   */
  test('the stats name style defaults to full name and saves nickname on tap', async () => {
    const readSpy = getAppSettings as jest.Mock;
    const saveSpy = updateAppSettings as jest.Mock;
    const actualRead = readSpy.getMockImplementation();
    const actualSave = saveSpy.getMockImplementation();
    let stored: Partial<AppSettings> = {};
    readSpy.mockImplementation(async () => ({ ...DEFAULT_APP_SETTINGS, ...stored }));
    saveSpy.mockImplementation(async (update: Partial<AppSettings>) => {
      stored = { ...stored, ...update };
      return { ...DEFAULT_APP_SETTINGS, ...stored };
    });
    try {
      render(<TestWrapper><SettingsModal {...defaultProps} /></TestWrapper>);
      const full = await screen.findByTestId('stats-name-style-full');
      const nickname = screen.getByTestId('stats-name-style-nickname');
      expect(screen.getByText('Player names in statistics')).toBeInTheDocument();
      await waitFor(() => expect(full).toHaveAttribute('aria-pressed', 'true'));
      expect(nickname).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(nickname);

      await waitFor(() =>
        expect(saveSpy).toHaveBeenCalledWith({ statsNameStyle: 'nickname' }, undefined),
      );
      await waitFor(() => expect(nickname).toHaveAttribute('aria-pressed', 'true'));
      expect(full).toHaveAttribute('aria-pressed', 'false');
    } finally {
      readSpy.mockImplementation(actualRead);
      saveSpy.mockImplementation(actualSave);
    }
  });

  test('an arrival-buffer field left empty returns to its previous value', async () => {
    render(<TestWrapper><SettingsModal {...defaultProps} /></TestWrapper>);
    const field = await waitFor(() => {
      const el = document.getElementById('arrival-buffer') as HTMLInputElement | null;
      expect(el).toBeInTheDocument();
      return el as HTMLInputElement;
    });
    const before = field.value;
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect(field).toHaveValue(before);
  });

  test('closing with an untouched default team name changes nothing', async () => {
    const onDefaultTeamNameChange = jest.fn();
    const { rerender } = render(
      <TestWrapper><SettingsModal {...defaultProps} onDefaultTeamNameChange={onDefaultTeamNameChange} /></TestWrapper>
    );
    await waitFor(() => expect(document.getElementById('team-name-input')).toBeInTheDocument());
    rerender(<TestWrapper><SettingsModal {...defaultProps} isOpen={false} onDefaultTeamNameChange={onDefaultTeamNameChange} /></TestWrapper>);
    expect(onDefaultTeamNameChange).not.toHaveBeenCalled();
  });

  test('renders when open', () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    expect(screen.getByText('App Settings')).toBeInTheDocument();
    // Language label is a <p> element, select has id="language-select"
    expect(screen.getByText('Language')).toBeInTheDocument();
    expect(document.getElementById('language-select')).toBeInTheDocument();
    // Default Team Name is a text input: its <label> sits above it and names it
    expect(screen.getByLabelText('Default Team Name')).toBe(document.getElementById('team-name-input'));
  });

  test('displays storage unavailable message when navigator.storage is not supported', () => {
    // Don't mock navigator.storage - let it be undefined
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );

    navigateToTab('About');

    expect(screen.getByText('Storage Usage')).toBeInTheDocument();
    // Component uses t('settingsModal.storageUsageUnavailable', 'Unavailable')
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
  });

  test('displays storage usage when available', async () => {
    // Mock navigator.storage.estimate before rendering
    const estimateMock = jest.fn().mockResolvedValue({ usage: 1048576, quota: 5242880 });
    Object.defineProperty(global.navigator, 'storage', {
      value: { estimate: estimateMock },
      configurable: true,
      writable: true,
    });

    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );

    navigateToTab('About');

    // Wait for the storage section to appear
    expect(await screen.findByText('Storage Usage')).toBeInTheDocument();

    // Wait for the storage estimate to resolve and display
    await waitFor(() => {
      expect(estimateMock).toHaveBeenCalled();
    });

    expect(await screen.findByText(/1\.0 MB of 5\.0 MB used/)).toBeInTheDocument();
  });

  test('renders friendly feedback email link without attaching private data', () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );

    navigateToTab('About');

    expect(screen.getByText('Send Feedback')).toBeInTheDocument();
    expect(screen.getByText('Share feedback, questions, or ideas.')).toBeInTheDocument();
    expect(screen.getByText('No game, roster, or player data is attached automatically.')).toBeInTheDocument();

    const emailLink = screen.getByRole('link', { name: /email/i });
    const href = emailLink.getAttribute('href');

    expect(href).toContain('mailto:support@match-ops.com');
    expect(decodeURIComponent(href ?? '')).toContain('subject=MatchOps feedback');
    expect(decodeURIComponent(href ?? '')).toContain('Hi, I wanted to share feedback about MatchOps:');
    expect(decodeURIComponent(href ?? '')).toContain(`App version: ${APP_VERSION}`);
  });

  test('copies app info without including match data', async () => {
    const writeTextMock = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(global.navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
    });
    Object.defineProperty(window, 'matchMedia', {
      value: jest.fn().mockReturnValue({ matches: true }),
      configurable: true,
    });

    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );

    navigateToTab('About');

    expect(screen.getByText('Copy app info')).toBeInTheDocument();
    expect(screen.getByText('Copy version and device details you can paste into feedback.')).toBeInTheDocument();

    const copyLabel = screen.getByText('Copy app info');
    const card = copyLabel.closest('.flex.items-center')!;
    fireEvent.click(within(card as HTMLElement).getByRole('button', { name: /copy/i }));

    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
    });

    const copiedText = writeTextMock.mock.calls[0][0] as string;
    expect(copiedText).toContain('MatchOps app info');
    expect(copiedText).toContain(`Version: ${APP_VERSION}`);
    expect(copiedText).toContain('Language: en');
    expect(copiedText).toContain('Mode: Local');
    expect(copiedText).toContain('Display mode: Standalone');
    expect(copiedText).not.toMatch(/player|roster|match notes|goal/i);
    expect(await screen.findByText('App info copied')).toBeInTheDocument();
  });

  test('displays usage in KB when below 1 MB', async () => {
    // Mock navigator.storage.estimate with smaller usage
    const estimateMock = jest.fn().mockResolvedValue({
      usage: 512 * 1024, // 512 KB
      quota: 5 * 1024 * 1024, // 5 MB to match test expectation
    });
    Object.defineProperty(global.navigator, 'storage', {
      value: { estimate: estimateMock },
      configurable: true,
      writable: true,
    });

    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );

    navigateToTab('About');

    // Wait for the storage section to appear
    expect(await screen.findByText('Storage Usage')).toBeInTheDocument();

    // Wait for the storage estimate to resolve and display
    await waitFor(() => {
      expect(estimateMock).toHaveBeenCalled();
    });

    // Wait for the text to appear, using a more flexible matcher
    await waitFor(() => {
      const text = screen.queryByText(/512\.0 KB of 5\.0 MB used/);
      expect(text).toBeInTheDocument();
    });
  });

  /** @critical the key belongs to the guide on top, not to Settings under it */
  test('Escape over the iPhone guide closes the guide only; the next one closes Settings', async () => {
    // An iPhone in Safari: the guide is offered there only.
    const iphone = jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
    );
    // In a browser tab, not opened from the Home Screen.
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      value: jest.fn().mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }),
      configurable: true,
    });
    const onClose = jest.fn();
    try {
      render(
        <TestWrapper>
          <SettingsModal {...defaultProps} onClose={onClose} />
        </TestWrapper>
      );
      navigateToTab('About');
      fireEvent.click(await screen.findByTestId('settings-ios-install'));
      expect(screen.getByTestId('ios-install-guide-close')).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByTestId('ios-install-guide-close')).not.toBeInTheDocument());
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'matchMedia', { value: originalMatchMedia, configurable: true });
      iphone.mockRestore();
    }
  });

  test('calls onClose when Done clicked', () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    fireEvent.click(screen.getByRole('button', { name: /Done/i }));
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  test('requires typing RESET before Delete All Data', () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    // Delete All Data (local mode) is in the Data tab (Danger Zone section)
    navigateToTab('Data');
    const resetBtn = screen.getByRole('button', { name: /Delete All Data/i });
    expect(resetBtn).toBeDisabled();
    fireEvent.change(
      screen.getByLabelText('Type RESET to confirm'),
      { target: { value: 'RESET' } }
    );
    fireEvent.click(resetBtn);
    expect(defaultProps.onHardResetApp).toHaveBeenCalled();
  });

  test('backup button triggers callback', () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    // Backup buttons are in the Data tab, each a labelled button (icon + text)
    navigateToTab('Data');
    const backupLabel = screen.getByText('Backup All Data');
    const card = backupLabel.closest('.flex.flex-col')!;
    // The card now has a Share button (onCreateBackup) and a Download button.
    const shareButton = within(card as HTMLElement).getByRole('button', { name: 'Share backup' });
    fireEvent.click(shareButton);
    expect(defaultProps.onCreateBackup).toHaveBeenCalled();
  });

  test('lists automatic restore points and restores a selected one', async () => {
    const backup = jest.requireMock('@/utils/backupSnapshots') as {
      listSnapshots: jest.Mock;
      getSnapshotJson: jest.Mock;
    };
    backup.listSnapshots.mockResolvedValueOnce([
      {
        id: 'snap-1',
        createdAt: '2026-06-25T10:00:00.000Z',
        reason: 'auto',
        summary: { games: 3, players: 11, seasons: 1, tournaments: 0 },
        sizeBytes: 1234,
      },
    ]);
    backup.getSnapshotJson.mockResolvedValueOnce(
      JSON.stringify({ meta: { schema: 1, exportedAt: '' }, localStorage: {} })
    );

    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    navigateToTab('Data');

    // The restore-points section + the loaded snapshot row render. The Restore
    // button's accessible name is its aria-label ("Restore backup from ...").
    await screen.findByText('Automatic Restore Points');
    const restoreBtn = await screen.findByRole('button', { name: /Restore backup from/ });

    fireEvent.click(restoreBtn);

    // Clicking routes the chosen snapshot through the restore pipeline.
    await waitFor(() => expect(backup.getSnapshotJson).toHaveBeenCalled());
    expect(backup.getSnapshotJson.mock.calls[0][1]).toBe('snap-1');
  });

  /** r32: a Treenit-only point read "0 games, 0 players". */
  test('names drills and practices in a restore point summary', async () => {
    const backup = jest.requireMock('@/utils/backupSnapshots') as { listSnapshots: jest.Mock };
    backup.listSnapshots.mockResolvedValueOnce([
      {
        id: 'snap-t', createdAt: '2026-12-18T10:00:00.000Z', reason: 'auto',
        summary: { games: 0, players: 0, seasons: 0, tournaments: 0, drills: 3, trainingSessions: 1 }, sizeBytes: 10,
      },
      {
        id: 'snap-m', createdAt: '2026-12-17T10:00:00.000Z', reason: 'auto',
        summary: { games: 3, players: 11, seasons: 1, tournaments: 0, drills: 2, trainingSessions: 0 }, sizeBytes: 10,
      },
      {
        id: 'snap-old', createdAt: '2026-06-25T10:00:00.000Z', reason: 'auto',
        summary: { games: 0, players: 0, seasons: 0, tournaments: 0 }, sizeBytes: 10,
      },
    ]);
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    navigateToTab('Data');
    expect(await screen.findByText('3 drills, 1 practices')).toBeInTheDocument();
    expect(screen.getByText('3 games, 11 players, 2 drills')).toBeInTheDocument();
    expect(screen.getByText('0 games, 0 players')).toBeInTheDocument();
  });

  test('does not auto focus team name input on open', () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );
    // Input has id="team-name-input", named by its <label>
    const input = document.getElementById('team-name-input')!;
    expect(input).not.toHaveFocus();
  });

  /**
   * Tests club season date selectors rendering
   * @critical
   */
  /**
   * The club season is ONE boundary, set with the same date picker a match
   * date uses. It used to be two dropdowns plus a read-only end date - and the
   * end was derived anyway, so the second date was a field with no input
   * behind it whose shipped default left a 26-day 'off-season' hole.
   */
  test('offers a single date picker for the season boundary', () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );

    navigateToTab('General');

    const picker = screen.getByLabelText(/New season starts/i);
    expect(picker).toHaveAttribute('type', 'date');
  });

  test('no longer asks for an end date, because it is always derived', () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );

    navigateToTab('General');

    expect(screen.queryByText(/Season ends/i)).toBeNull();
    expect(screen.queryByText(/auto-calculated/i)).toBeNull();
    expect(screen.queryByLabelText(/Month/i)).toBeNull();
    expect(screen.queryByLabelText(/Day/i)).toBeNull();
  });

  /** The boundary recurs yearly, so the preview says what it produces. */
  test('shows the season the boundary produces', async () => {
    render(
      <TestWrapper>
        <SettingsModal {...defaultProps} />
      </TestWrapper>
    );

    navigateToTab('General');

    await waitFor(() => {
      expect(screen.getByText(/This season/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Next season/i)).toBeInTheDocument();
  });

  /**
   * Service Worker Update Flow Tests
   * @critical - Tests the state machine for SW updates to prevent regressions
   */
  describe('Service Worker Update Flow', () => {
    let mockRegistration: {
      active: { scriptURL: string } | null;
      waiting: { scriptURL: string; postMessage: jest.Mock } | null;
      installing: {
        scriptURL: string;
        state: string;
        addEventListener: jest.Mock;
        removeEventListener: jest.Mock;
      } | null;
      update: jest.Mock;
    };

    let originalServiceWorker: ServiceWorkerContainer;
    let originalFetch: typeof global.fetch;

    beforeEach(() => {
      // Store originals
      originalServiceWorker = navigator.serviceWorker;
      originalFetch = global.fetch;

      // Create mock registration
      mockRegistration = {
        active: { scriptURL: '/sw.js' },
        waiting: null,
        installing: null,
        update: jest.fn().mockResolvedValue(undefined),
      };

      // Mock navigator.serviceWorker
      Object.defineProperty(navigator, 'serviceWorker', {
        value: {
          getRegistration: jest.fn().mockResolvedValue(mockRegistration),
        },
        configurable: true,
      });

      // Mock fetch for sw.js
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        text: () => Promise.resolve('// Build Timestamp: 2026-01-02T12:00:00Z'),
      });
    });

    afterEach(() => {
      // Restore originals
      Object.defineProperty(navigator, 'serviceWorker', {
        value: originalServiceWorker,
        configurable: true,
      });
      global.fetch = originalFetch;
    });

    // Helper to find the "Check for Updates" icon-only button via its card label
    const getCheckForUpdatesButton = () => {
      const label = screen.getByText('Check for Updates');
      const card = label.closest('.flex.items-center')!;
      return within(card as HTMLElement).getByRole('button');
    };

    /**
     * Tests that update check triggers registration.update()
     * @critical
     */
    test('should call registration.update() when checking for updates', async () => {
      mockRegistration.waiting = null;
      mockRegistration.installing = null;

      render(
        <TestWrapper>
          <SettingsModal {...defaultProps} />
        </TestWrapper>
      );

      navigateToTab('About');

      // Find and click the "Check for Updates" button (icon-only button in card)
      const checkButton = getCheckForUpdatesButton();
      fireEvent.click(checkButton);

      // Wait for registration.update() to be called
      await waitFor(() => {
        expect(mockRegistration.update).toHaveBeenCalled();
      });
    });

    /**
     * Tests that button shows loading state during update check
     * @edge-case
     */
    test('should disable button while checking for updates', async () => {
      // Make update() take time to resolve
      let resolveUpdate: () => void;
      mockRegistration.update.mockImplementation(() => new Promise<void>(r => { resolveUpdate = r; }));

      render(
        <TestWrapper>
          <SettingsModal {...defaultProps} />
        </TestWrapper>
      );

      navigateToTab('About');

      const checkButton = getCheckForUpdatesButton();

      // Button should be enabled initially
      expect(checkButton).not.toBeDisabled();

      fireEvent.click(checkButton);

      // Button should be disabled while checking (icon changes to spinning)
      await waitFor(() => {
        expect(getCheckForUpdatesButton()).toBeDisabled();
      });

      // Resolve the update promise
      resolveUpdate!();

      // Button should be enabled again after check completes
      await waitFor(() => {
        expect(getCheckForUpdatesButton()).not.toBeDisabled();
      });
    });

    /**
     * Tests that check for updates shows up-to-date toast when no update available
     * @critical - User feedback when app is current
     */
    test('should show up-to-date toast when no waiting worker exists', async () => {
      // Setup: no waiting worker (app is up to date)
      mockRegistration.waiting = null;
      mockRegistration.installing = null;

      render(
        <TestWrapper>
          <SettingsModal {...defaultProps} />
        </TestWrapper>
      );

      navigateToTab('About');

      // Click "Check for Updates" (icon-only button)
      const checkButton = getCheckForUpdatesButton();
      fireEvent.click(checkButton);

      // Wait for registration.update() to be called
      await waitFor(() => {
        expect(mockRegistration.update).toHaveBeenCalled();
      });

      // Should show "up to date" toast (UpdateBanner handles the update UI, not SettingsModal)
      await waitFor(() => {
        expect(screen.getByText('The app is up to date.')).toBeInTheDocument();
      });
    });

    /**
     * Tests that check for updates does NOT show toast when update is available
     * @edge-case - UpdateBanner (separate component) handles update UI
     */
    test('should not show up-to-date toast when waiting worker exists', async () => {
      // Setup: waiting worker exists (update available)
      mockRegistration.waiting = { scriptURL: '/sw.js?v=new', postMessage: jest.fn() };
      mockRegistration.installing = null;

      render(
        <TestWrapper>
          <SettingsModal {...defaultProps} />
        </TestWrapper>
      );

      navigateToTab('About');

      const checkButton = getCheckForUpdatesButton();
      fireEvent.click(checkButton);

      // Wait for registration.update() to be called
      await waitFor(() => {
        expect(mockRegistration.update).toHaveBeenCalled();
      });

      // Says the update is ready on Home - never "up to date".
      await waitFor(() => {
        expect(screen.getByText('An update is ready. Update it on Home with Update now.')).toBeInTheDocument();
      });
      expect(screen.queryByText(/up to date/i)).not.toBeInTheDocument();
    });

    /**
     * T19 (r35 rule 30): one toast per outcome of checkForUpdateNow, with its type.
     * @critical - the owner saw "Päivitys on ladattu" when nothing was waiting
     */
    test.each<[UpdateCheckOutcome, string, 'success' | 'info' | 'error']>([
      ['unsupported', "Updates can't be checked in this browser.", 'info'],
      ['no-registration', "Couldn't check for updates. Close the app and open it again.", 'error'],
      ['check-failed', "Couldn't check for updates. Check your connection and try again.", 'error'],
      ['up-to-date', 'The app is up to date.', 'success'],
      ['update-ready', 'An update is ready. Update it on Home with Update now.', 'info'],
      ['internal-update', 'A small fix has been downloaded. It is applied the next time you open the app.', 'info'],
      ['install-failed', "The update couldn't be downloaded. Try again later.", 'error'],
      ['still-installing', "The update is downloading. The update card appears on Home when it's ready.", 'info'],
    ])('outcome %s shows its toast', async (outcome, message, type) => {
      (checkForUpdateNow as jest.Mock).mockResolvedValueOnce(outcome);
      render(
        <TestWrapper>
          <SettingsModal {...defaultProps} />
        </TestWrapper>
      );
      navigateToTab('About');
      fireEvent.click(getCheckForUpdatesButton());
      const toast = await screen.findByText(message);
      // The toast's type: errors are alerts; success and info differ by their icon.
      const box = toast.closest('[role="alert"], [role="status"]') as HTMLElement;
      expect(box).toHaveAttribute('role', type === 'error' ? 'alert' : 'status');
      const icon = { error: 'text-loss', success: 'text-win', info: 'text-ink-2' }[type];
      expect(box.querySelector(`svg.${icon}`)).not.toBeNull();
      await waitFor(() => expect(getCheckForUpdatesButton()).not.toBeDisabled());
    });
  });

});
