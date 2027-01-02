import { PLAYBOOK_FEATURE } from '@/playbook/feature';
import { TRAINING_FEATURE } from '@/training/feature';
import { CLUB_LAYER_FEATURE } from '@/club/feature';
import React from 'react';
import { render, screen, fireEvent, within, cleanup, waitFor, act } from '@testing-library/react';
import { TREENIT_INTRO_KEY, resetTreenitIntroForTests } from '@/training/treenitIntro';
import { TREENIT_INTRO_CHECK_MS } from '@/training/TreenitIntroSheet';
import '@testing-library/jest-dom';
import { FEATURE_VIDEOS, featureVideoEmbedUrl } from '@/config/featureVideos';

jest.mock('@/i18n', () => ({
  __esModule: true,
  default: {
    language: 'en',
    changeLanguage: jest.fn(),
    isInitialized: true,
    on: jest.fn(),
    off: jest.fn(),
  },
  saveLanguagePreference: jest.fn(),
}));

jest.mock('@/utils/appSettings', () => ({
  __esModule: true,
  updateAppSettings: jest.fn().mockResolvedValue({}),
}));

jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
// The Training panel's data hooks (tested on their own in src/training/__tests__).
let mockTrainingSessions: unknown[] = [];
jest.mock('@/training/useTrainingSessions', () => ({
  useTrainingSessions: () => ({ sessions: mockTrainingSessions, isLoading: false, isError: false, save: jest.fn(), remove: jest.fn() }),
}));
jest.mock('@/training/useTrainingSettings', () => ({
  useTrainingSettings: () => ({ attendanceEnabled: false, levels: [], playerLevels: {}, schedule: { slots: [], daysOff: [] }, update: jest.fn() }),
  useTrainingRoster: () => [],
}));
jest.mock('@/training/useCalendarGames', () => ({ useCalendarGames: () => [] }));
jest.mock('@/hooks/useTeamQueries', () => ({ useTeamsQuery: () => ({ data: [] }) }));
const mockHasFeature = jest.fn((_feature: string) => false);
// Treenit is released to everyone (TRAINING_FOR_EVERYONE). A test can turn the switch off
// to check the rollback: then only the account flag shows the UI.
let mockTrainingForEveryone = true;
jest.mock('@/training/feature', () => ({
  ...jest.requireActual<typeof import('@/training/feature')>('@/training/feature'),
  isTrainingVisible: (hasTrainingFlag: boolean) => mockTrainingForEveryone || hasTrainingFlag,
}));
// "Uutta: Treenit" (r25): the calm-moment check is ServiceWorkerRegistration's own (tested there).
const mockCalm = jest.fn(() => true);
jest.mock('@/components/ServiceWorkerRegistration', () => ({ isSafeToApplyUpdate: () => mockCalm(), isUpdatePromptActive: () => false }));
jest.mock('@/hooks/useAccountFeatures', () => ({
  useAccountFeatures: () => ({ hasFeature: mockHasFeature }),
}));
jest.mock('@/playbook/PlaybookLibrary', () => ({
  __esModule: true,
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="playbook-stub">
      <button onClick={onClose}>close-playbook</button>
    </div>
  ),
}));
// The club layer's entry reads through React Query; its own suite covers that.
// Here: which rows the Seura tab draws from the items it hands over.
const mockClubAdminOpen = jest.fn();
let mockClubAdminItems: Array<{ club: { id: string; name: string }; paused: boolean; open: () => void }> = [];
jest.mock('@/club/ClubAdminEntry', () => ({
  __esModule: true,
  default: ({ children }: { children: (items: typeof mockClubAdminItems) => React.ReactNode }) =>
    mockClubAdminItems.length > 0 ? <>{children(mockClubAdminItems)}</> : null,
}));
// StartScreen asks whether the account is a club user (Seura tab in the basic layout).
jest.mock('@/club/useClubAccess', () => ({
  useAdminClubs: () => mockClubAdminItems.map((i) => i.club),
}));
// Club layer part 3: own tests in src/club/__tests__; here only where they render.
const mockOpenClubJoin = jest.fn();
jest.mock('@/club/ClubInvitationsCard', () => ({ __esModule: true, default: () => <div data-testid="club-invitations-mock" /> }));
jest.mock('@/club/ClubFixturesCard', () => ({ __esModule: true, default: () => <div data-testid="club-fixtures-mock" /> }));
jest.mock('@/club/ClubJoinEntry', () => ({
  __esModule: true,
  default: ({ children }: { children: (open: () => void) => React.ReactNode }) => <>{children(mockOpenClubJoin)}</>,
}));
// Club layer part 5: the entry renders its row only for a coach of a club team (own tests).
const mockOpenClubLink = jest.fn();
jest.mock('@/club/ClubLinkTeamEntry', () => ({
  __esModule: true,
  default: ({ children }: { children: (open: () => void) => React.ReactNode }) => <>{children(mockOpenClubLink)}</>,
}));
jest.mock('@/utils/playtimePlanner/planLinks', () => ({ getPlanLink: jest.fn().mockResolvedValue(null) }));
// The game's planned subs (the other half of the one has-a-plan test): none.
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({ getGameSubs: jest.fn().mockResolvedValue([]) }));
// The day-report prompts read plans, links and games; they have their own
// suites (useDayReportPrompt / dayReportPrompts / dayReportEntryPoints).
const mockDayReportPrompt = jest.fn((): { planId: string; planName: string; lastGameDate: string } | null => null);
jest.mock('@/hooks/useDayReportPrompt', () => ({
  useDayReportPrompt: () => mockDayReportPrompt(),
  useLastDayGamePlan: () => null,
}));
jest.mock('@/components/PlanDayReportLauncher', () => ({
  __esModule: true,
  default: ({ planId }: { planId: string }) => <div data-testid="day-report-launcher">{planId}</div>,
}));
// The season's planned playing times have their own suites (plannedMinutes, PlannedMinutesModal).
const mockPlannedCount = jest.fn((): { teamId: string; matchCount: number; season: { label: string; current: boolean } } | null => null);
jest.mock('@/hooks/usePlannedMinutes', () => ({ usePlannedMinutesCount: () => mockPlannedCount() }));
jest.mock('@/components/PlannedMinutesModal', () => ({
  __esModule: true,
  plannedGamesText: ({ matchCount }: { matchCount: number }) => `${matchCount} games this season`,
  default: ({ teamId, onClose }: { teamId?: string; onClose: () => void }) => (
    <button type="button" data-testid="planned-minutes-page" onClick={onClose}>{teamId ?? 'any team'}</button>
  ),
}));
jest.mock('@/utils/playtimePlanner/storage', () => ({
  ...jest.requireActual('@/utils/playtimePlanner/storage'),
  getPlan: jest.fn().mockResolvedValue(null),
}));

jest.mock('@/utils/fullBackup', () => ({
  __esModule: true,
  exportFullBackup: jest.fn().mockResolvedValue('{}'),
}));

const mockSignOut = jest.fn();
jest.mock('@/contexts/AuthProvider', () => ({
  useAuth: jest.fn(() => ({
    user: null,
    mode: 'local',
    signOut: mockSignOut,
  })),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    // Interpolates {{vars}} like the real t does. Without this the mock
    // returned "{{count}} players" verbatim, so no assertion in this file
    // could ever see an interpolated string - which made a pluralised count
    // look like a regression when it was the mock that could not read it.
    t: (key: string, fallback?: string, options?: Record<string, unknown>) => {
      const text = fallback || key;
      if (!options) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) =>
        String(options[name] ?? ''),
      );
    },
  }),
}));

import i18n, { saveLanguagePreference } from '@/i18n';
import StartScreen from './StartScreen';
import { getPlanLink } from '@/utils/playtimePlanner/planLinks';
import { getPlan } from '@/utils/playtimePlanner/storage';
import { buildFirstPlan } from '@/services/nextGamePair';
import { APP_VERSION } from '@/config/constants';
import { AndroidBackHistory } from '../../tests/utils/androidBackHistory';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

// The shared sheet under either choice of the X (SHEET_CLOSE_BUTTON), whichever is live.
let mockCloseRule: 'always' | 'asToday' | undefined;
jest.mock('@/components/BottomSheet', () => {
  const actual = jest.requireActual<typeof import('@/components/BottomSheet')>('@/components/BottomSheet');
  const R = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    __esModule: true,
    default: (props: import('@/components/BottomSheet').BottomSheetProps) => R.createElement(actual.default, { ...props, closeButtonRule: mockCloseRule }),
  };
});

// The Aktiivinen aika clock as the back stack sees it (the real one is tested in activeClockUi).
jest.mock('@/training/ActiveClock', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  const { coverRunRoot } = jest.requireActual<typeof import('@/training/practiceRun')>('@/training/practiceRun');
  const back = jest.requireActual<typeof import('@/hooks/useModalHardwareBack')>('@/hooks/useModalHardwareBack');
  function MockActiveClock({ onClose }: { onClose: () => void }) {
    R.useEffect(() => coverRunRoot(), []);
    back.useHardwareBackReserve();
    back.useModalHardwareBack(true, onClose);
    return R.createElement('div', { 'data-testid': 'active-clock' });
  }
  return { __esModule: true, default: MockActiveClock };
});

describe('StartScreen', () => {
  /** Phase 3 entry point: "Add to player stats" is the last row of the Stats tab, live even before the first match. */
  it('offers Add to player stats on the Stats tab and hides it without a handler', () => {
    const onAddExternalGame = jest.fn();
    const base = { onLoadGame: jest.fn(), onGetStarted: jest.fn(), onViewStats: jest.fn(), onOpenSettings: jest.fn(), canResume: false, hasSavedGames: false, isFirstTimeUser: false };
    const { rerender } = render(<StartScreen {...base} onAddExternalGame={onAddExternalGame} />);
    expect(screen.queryByTestId('home-add-external-game')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(screen.getByTestId('home-add-external-game')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('home-add-external-game'));
    expect(onAddExternalGame).toHaveBeenCalled();
    rerender(<StartScreen {...base} />);
    expect(screen.queryByTestId('home-add-external-game')).not.toBeInTheDocument();
  });

  it('renders experienced user interface with all action buttons', () => {
    const handlers = {
      onLoadGame: jest.fn(),
      onResumeGame: jest.fn(),
      onGetStarted: jest.fn(),
      onViewStats: jest.fn(),
      onOpenSettings: jest.fn(),
    };

    render(
      <StartScreen
        onLoadGame={handlers.onLoadGame}
        onResumeGame={handlers.onResumeGame}
        onGetStarted={handlers.onGetStarted}
        onViewStats={handlers.onViewStats}
        onOpenSettings={handlers.onOpenSettings}
        canResume={true}
        hasSavedGames={true}
        isFirstTimeUser={false} // Experienced user interface
      />
    );

    // The Pelit front page (restructure PR 1.3): resume card, one pinned
    // primary, entry rows. The old Load Game / Statistics grid is GONE - the
    // tab bar and rows cover both.
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New Game' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Saved games' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load Game' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Statistics' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'EN' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'FI' })).toBeInTheDocument();

    // The guide link moved into the gear sheet (PR 1.4) - open it to check.
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const guideLink = screen.getByRole('link', { name: 'User Guide' });
    expect(guideLink).toHaveAttribute('href', 'https://www.match-ops.com/guide');
    expect(guideLink).toHaveAttribute('target', '_blank');
    fireEvent.click(screen.getByTestId('gear-sheet-backdrop'));

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(handlers.onResumeGame).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'New Game' }));
    expect(handlers.onGetStarted).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Saved games' }));
    expect(handlers.onLoadGame).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const gearSheet = screen.getByRole('dialog', { name: 'App & account' });
    fireEvent.click(within(gearSheet).getByRole('button', { name: 'Settings' }));
    expect(handlers.onOpenSettings).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'FI' }));
    expect(i18n.changeLanguage).toHaveBeenCalledWith('fi');
  });

  /**
   * @critical - owner-reported: switching language on Home made the screen
   * flicker and reload forever.
   *
   * Mounting used to change the language. `language` starts at 'fi' (the
   * SSR-safe default), and an effect keyed on it fired changeLanguage with
   * that pre-adopt value still in its closure - so every mount reverted the
   * coach's choice and emitted `languageChanged`. That event rebuilds `t`,
   * which rebuilt applyTeamScope -> checkAppState in page.tsx, which re-ran
   * the app-state check behind a loading gate, which unmounted this screen.
   * Remounting fired the effect again.
   *
   * This asserts the half that lives here: mounting is not a language change.
   * The i18n mock reports 'en' while the initial state is 'fi', which is
   * exactly the mismatch that used to trigger the revert.
   */
  it('does not change the language just by mounting', () => {
    render(
      <StartScreen
        onLoadGame={jest.fn()}
        onGetStarted={jest.fn()}
        onViewStats={jest.fn()}
        onOpenSettings={jest.fn()}
        hasSavedGames
        isFirstTimeUser={false}
      />,
    );
    expect(i18n.changeLanguage).not.toHaveBeenCalled();
    expect(saveLanguagePreference).not.toHaveBeenCalled();

    // A real click still does the work - this must not be fixed by making the
    // switcher inert.
    fireEvent.click(screen.getByRole('button', { name: 'FI' }));
    expect(i18n.changeLanguage).toHaveBeenCalledWith('fi');
    expect(saveLanguagePreference).toHaveBeenCalledWith('fi');
  });

  it('front page: no resume card without a resumable game; planner row only when wired', () => {
    const onOpenPlanner = jest.fn();
    const base = {
      onLoadGame: jest.fn(),
      onGetStarted: jest.fn(),
      onViewStats: jest.fn(),
      onOpenSettings: jest.fn(),
      hasSavedGames: true,
      isFirstTimeUser: false,
    };
    const { unmount } = render(<StartScreen {...base} canResume={false} onOpenPlanner={onOpenPlanner} />);
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Match planner' }));
    expect(onOpenPlanner).toHaveBeenCalledTimes(1);
    unmount();

    render(<StartScreen {...base} canResume={false} />);
    expect(screen.queryByRole('button', { name: 'Match planner' })).not.toBeInTheDocument();
  });

  it('a brand-new coach lands on the real Home hub with New Game as the primary action', () => {
    const handlers = {
      onLoadGame: jest.fn(),
      onResumeGame: jest.fn(),
      onGetStarted: jest.fn(),
      onNewGame: jest.fn(),
      onManageRoster: jest.fn(),
      onViewStats: jest.fn(),
      onOpenSettings: jest.fn(),
    };

    render(
      <StartScreen
        onLoadGame={handlers.onLoadGame}
        onResumeGame={handlers.onResumeGame}
        onGetStarted={handlers.onGetStarted}
        onNewGame={handlers.onNewGame}
        onManageRoster={handlers.onManageRoster}
        onViewStats={handlers.onViewStats}
        onOpenSettings={handlers.onOpenSettings}
        canResume={false}
        hasSavedGames={false}
        isFirstTimeUser={true}
      />
    );

    // The old separate first-run mode (two-step panel) is gone.
    expect(screen.queryByRole('button', { name: /Add your players/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create your first game/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Just explore first' })).not.toBeInTheDocument();

    // A new coach sees the real Home hub - the tab bar is present from the start.
    expect(screen.getAllByRole('tab')).toHaveLength(5);

    // New Game is the day-one primary action (players are added inside that flow).
    fireEvent.click(screen.getByRole('button', { name: 'New Game' }));
    expect(handlers.onNewGame).toHaveBeenCalled();

    // Nothing to load yet, so Saved games is hidden.
    expect(screen.queryByRole('button', { name: 'Saved games' })).not.toBeInTheDocument();

    // The gear is still reachable, and the simple launcher shows the tagline.
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByText('Plan · Track · Discover')).toBeInTheDocument();
  });

  // With games, the dashboard replaces the launcher (compact view retired), so the
  // tagline is for a returning coach who has no games yet.
  it('shows the brand tagline for a returning coach (not a first-timer) without games', () => {
    render(
      <StartScreen
        onLoadGame={jest.fn()}
        onResumeGame={jest.fn()}
        onGetStarted={jest.fn()}
        onNewGame={jest.fn()}
        onManageRoster={jest.fn()}
        onViewStats={jest.fn()}
        onOpenSettings={jest.fn()}
        canResume={false}
        hasSavedGames={false}
        isFirstTimeUser={false}
      />
    );

    expect(screen.getByText('Plan · Track · Discover')).toBeInTheDocument();
  });

  it('the primary New Game falls back to onGetStarted when onNewGame is unwired', () => {
    const onGetStarted = jest.fn();
    render(
      <StartScreen
        onLoadGame={jest.fn()}
        onResumeGame={jest.fn()}
        onGetStarted={onGetStarted}
        onViewStats={jest.fn()}
        onOpenSettings={jest.fn()}
        canResume={false}
        hasSavedGames={false}
        isFirstTimeUser={true}
        // onNewGame intentionally omitted
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'New Game' }));
    expect(onGetStarted).toHaveBeenCalledTimes(1);
  });

  it('cloud mode: the gear sheet shows the account entry with the email (footer is gone)', () => {
    const { useAuth } = jest.requireMock('@/contexts/AuthProvider');
    useAuth.mockReturnValue({
      user: { email: 'test@example.com' },
      mode: 'cloud',
      signOut: mockSignOut,
    });
    const onOpenAccount = jest.fn();
    render(
      <StartScreen
        onLoadGame={jest.fn()}
        onResumeGame={jest.fn()}
        onGetStarted={jest.fn()}
        onViewStats={jest.fn()}
        onOpenSettings={jest.fn()}
        onOpenAccount={onOpenAccount}
        canResume={false}
        hasSavedGames={true}
        isFirstTimeUser={false}
      />
    );

    // No footer any more - sign-out lives in Settings -> Account.
    expect(screen.queryByText('Signed in as')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByText('test@example.com')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Cloud account/ }));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);
  });

  it('cloud mode: the gear sheet has a DIRECT sign out (3.1b - no longer buried in Settings)', () => {
    const { useAuth } = jest.requireMock('@/contexts/AuthProvider');
    useAuth.mockReturnValue({
      user: { email: 'test@example.com' },
      mode: 'cloud',
      signOut: mockSignOut,
    });
    const onSignOut = jest.fn();
    render(
      <StartScreen
        onLoadGame={jest.fn()}
        onResumeGame={jest.fn()}
        onGetStarted={jest.fn()}
        onViewStats={jest.fn()}
        onOpenSettings={jest.fn()}
        onSignOut={onSignOut}
        canResume={false}
        hasSavedGames={true}
        isFirstTimeUser={false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    // The sheet closes after routing.
    expect(screen.queryByRole('dialog', { name: 'App & account' })).not.toBeInTheDocument();
  });

  it('does not show Sign Out footer when in local mode', () => {
    const { useAuth } = jest.requireMock('@/contexts/AuthProvider');
    useAuth.mockReturnValue({
      user: null,
      mode: 'local',
      signOut: mockSignOut,
    });

    const handlers = {
      onLoadGame: jest.fn(),
      onResumeGame: jest.fn(),
      onGetStarted: jest.fn(),
      onViewStats: jest.fn(),
      onOpenSettings: jest.fn(),
    };

    render(
      <StartScreen
        onLoadGame={handlers.onLoadGame}
        onResumeGame={handlers.onResumeGame}
        onGetStarted={handlers.onGetStarted}
        onViewStats={handlers.onViewStats}
        onOpenSettings={handlers.onOpenSettings}
        canResume={false}
        hasSavedGames={true}
        isFirstTimeUser={false}
      />
    );

    expect(screen.queryByText('Signed in as')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign Out' })).not.toBeInTheDocument();
  });

  describe('Setup tracker (gear-sheet entry)', () => {
    const baseHandlers = () => ({
      onLoadGame: jest.fn(),
      onResumeGame: jest.fn(),
      onGetStarted: jest.fn(),
      onViewStats: jest.fn(),
      onOpenSettings: jest.fn(),
    });

    beforeEach(() => localStorage.clear());

    const openGear = () => fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    it('the home-surface getting-started banner is GONE (superseded by the composed start screen)', async () => {
      render(
        <StartScreen
          {...baseHandlers()}
          canResume={true}
          hasSavedGames={true}
          isFirstTimeUser={false}
          setupProgress={{ players: true, competition: false, team: false, teamLinkedGame: false }}
        />
      );
      // The gear entry (previous test) remains the post-game setup path.
      await screen.findByRole('button', { name: 'Settings' });
      expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument();
    });

    it('has no getting-started banner for first-time users', () => {
      render(
        <StartScreen
          {...baseHandlers()}
          canResume={false}
          hasSavedGames={false}
          isFirstTimeUser={true}
          setupProgress={{ players: false, competition: false, team: false, teamLinkedGame: false }}
        />
      );
      expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument();
    });

    it('has no getting-started guide entry (first-use help removed, Onboarding v3 C11)', () => {
      render(
        <StartScreen
          {...baseHandlers()}
          canResume={false}
          hasSavedGames={false}
          isFirstTimeUser={false}
          setupProgress={{ players: true, competition: true, team: true, teamLinkedGame: true }}
        />
      );
      openGear();
      expect(screen.queryByTestId('gear-restart-tour')).not.toBeInTheDocument();
      expect(screen.queryByText('Getting started guide')).not.toBeInTheDocument();
    });

    it('has no setup checklist entry in the gear sheet (first-use help removed, R8)', async () => {
      render(
        <StartScreen
          {...baseHandlers()}
          canResume={true}
          hasSavedGames={true}
          isFirstTimeUser={false}
          setupProgress={{ players: true, competition: false, team: false, teamLinkedGame: false }}
        />
      );
      openGear();
      const sheet = await screen.findByRole('dialog', { name: 'App & account' });
      expect(within(sheet).queryByRole('button', { name: /Setup checklist/ })).not.toBeInTheDocument();
    });

    it('has no getting-started banner once setup is complete', async () => {
      render(
        <StartScreen
          {...baseHandlers()}
          canResume={true}
          hasSavedGames={true}
          isFirstTimeUser={false}
          setupProgress={{ players: true, competition: true, team: true, teamLinkedGame: true }}
        />
      );
      // Allow the post-hydration effect to run, then assert the banner never appears.
      await screen.findByRole('button', { name: 'Settings' });
      expect(screen.queryByTestId('setup-banner')).not.toBeInTheDocument();
    });

  });
});

describe('Home shell tab bar (two-level restructure PR 1.2)', () => {
  const shellProps = () => ({
    onLoadGame: jest.fn(),
    onResumeGame: jest.fn(),
    onGetStarted: jest.fn(),
    onViewStats: jest.fn(),
    onOpenSettings: jest.fn(),
    onManageRoster: jest.fn(),
    onManageSeasons: jest.fn(),
    onManageTournaments: jest.fn(),
    canResume: true,
    hasSavedGames: true,
    isFirstTimeUser: false,
  });

  describe('Onboarding v2 composition (pre-first-game)', () => {
    beforeEach(() => localStorage.clear());

    const composeProps = (progress: { players: boolean; team: boolean }) => ({
      onLoadGame: jest.fn(),
      onResumeGame: jest.fn(),
      onGetStarted: jest.fn(),
      onViewStats: jest.fn(),
      onOpenSettings: jest.fn(),
      onManageRoster: jest.fn(),
      onManageTeams: jest.fn(),
      onNewGame: jest.fn(),
      canResume: false,
      hasSavedGames: false,
      isFirstTimeUser: !progress.players,
      setupProgress: { ...progress, competition: false, teamLinkedGame: false },
    });

    /**
     * @critical - The screen itself is the checklist: no players -> the hero
     * is Add players, and the later steps stay VISIBLE as ordered rows
     * (reorder, never hide).
     */
    it('empty account: Add players is the hero, team and game are visible ordered rows', () => {
      const props = composeProps({ players: false, team: false });
      render(<StartScreen {...props} />);

      // No welcome strip any more (Onboarding v3, C11): the hero names the step.
      expect(screen.queryByTestId('welcome-strip')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('hero-add-players'));
      expect(props.onManageRoster).toHaveBeenCalledTimes(1);

      const steps = screen.getByTestId('onboarding-steps');
      expect(within(steps).getByText('Create your team')).toBeInTheDocument();
      // New Game stays reachable (and keeps the tour anchor).
      fireEvent.click(within(steps).getByTestId('tour-new-game'));
      expect(props.onNewGame).toHaveBeenCalledTimes(1);
    });

    /** @critical a read that failed is not an empty account: no first steps, no new game */
    it('the read failed: the Games tab says so instead of the first steps; the side rows stay', () => {
      const props = composeProps({ players: false, team: false });
      const { rerender } = render(<StartScreen {...props} onOpenPlanner={jest.fn()} homeDataStatus="failed" />);
      expect(screen.getByTestId('home-load-error')).toHaveTextContent('Could not load your data');
      for (const id of ['hero-add-players', 'onboarding-steps', 'onboarding-optional-steps', 'tour-new-game']) {
        expect(screen.queryByTestId(id)).not.toBeInTheDocument();
      }
      expect(screen.getByTestId('home-planner-row')).toBeInTheDocument();
      // Read again, and really empty: a new coach gets the steps.
      rerender(<StartScreen {...props} onOpenPlanner={jest.fn()} homeDataStatus="ready" />);
      expect(screen.queryByTestId('home-load-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('hero-add-players')).toBeInTheDocument();
    });

    /** @edge-case games already on screen are kept */
    it('a failed status never covers games that are known', () => {
      render(<StartScreen {...composeProps({ players: true, team: true })} hasSavedGames canResume homeDataStatus="failed" />);
      expect(screen.queryByTestId('home-load-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('tour-new-game')).toBeInTheDocument();
    });

    it('players done: Create your team is the hero, players row shows a check', () => {
      const props = composeProps({ players: true, team: false });
      render(<StartScreen {...props} />);

      fireEvent.click(screen.getByTestId('hero-create-team'));
      expect(props.onManageTeams).toHaveBeenCalledTimes(1);

      // Done steps collapse into the one-line summary (owner round 4).
      const summary = screen.getByTestId('onboarding-done-summary');
      expect(within(summary).getByText('✓')).toBeInTheDocument();
      expect(within(summary).getByText('Add players')).toBeInTheDocument();
    });

    it('compose mode defers Taso until the first game exists', () => {
      const props = { ...composeProps({ players: true, team: true }), onOpenPlanner: jest.fn() };
      render(<StartScreen {...props} />);
      expect(screen.queryByText(/Taso/)).not.toBeInTheDocument();

      cleanup();
      // With a game saved, composition ends and the rows return.
      render(<StartScreen {...props} hasSavedGames={true} />);
      expect(screen.getByText('Match planner')).toBeInTheDocument();
      expect(screen.getByText(/Taso/)).toBeInTheDocument();
    });

    /**
     * @critical setup audit: the match planner is on the full Home before any
     * game exists - as the optional plan step until a plan exists, then as its
     * own row. Never both, never neither.
     */
    it('the match planner is reachable before the first game: plan step, then its own row', () => {
      const props = { ...composeProps({ players: true, team: true }), onOpenPlanner: jest.fn() };
      render(<StartScreen {...props} />);
      fireEvent.click(screen.getByTestId('onboarding-step-plan'));
      expect(props.onOpenPlanner).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('home-planner-row')).not.toBeInTheDocument();

      cleanup();
      render(
        <StartScreen
          {...props}
          setupProgress={{ players: true, team: true, competition: false, teamLinkedGame: false, plan: true }}
        />,
      );
      expect(screen.queryByTestId('onboarding-step-plan')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('home-planner-row'));
      expect(props.onOpenPlanner).toHaveBeenCalledTimes(2);
      expect(within(screen.getByTestId('onboarding-done-summary')).getByText('Match plan')).toBeInTheDocument();
    });

    /**
     * @critical setup audit: a league / tournament and a plan are OPTIONAL
     * steps - marked so, routed to their own windows, never blocking the
     * checklist's end (the first game).
     */
    it('offers a league, a tournament and a plan as optional steps that open the right windows', () => {
      const props = {
        ...composeProps({ players: false, team: false }),
        onOpenPlanner: jest.fn(),
        onAddCompetition: jest.fn(),
      };
      render(<StartScreen {...props} />);
      const optional = screen.getByTestId('onboarding-optional-steps');
      expect(within(optional).getAllByText('Optional')).toHaveLength(3);
      fireEvent.click(within(optional).getByTestId('onboarding-step-season'));
      expect(props.onAddCompetition).toHaveBeenLastCalledWith('season');
      fireEvent.click(within(optional).getByTestId('onboarding-step-tournament'));
      expect(props.onAddCompetition).toHaveBeenLastCalledWith('tournament');
      fireEvent.click(within(optional).getByTestId('onboarding-step-plan'));
      expect(props.onOpenPlanner).toHaveBeenCalledTimes(1);
      // The hero is still the next REQUIRED step.
      expect(screen.getByTestId('hero-add-players')).toBeInTheDocument();

      cleanup();
      // A competition done: it joins the done line; the checklist is still not over.
      render(
        <StartScreen
          {...props}
          setupProgress={{ players: true, team: true, competition: true, teamLinkedGame: false }}
        />,
      );
      expect(screen.queryByTestId('onboarding-step-season')).not.toBeInTheDocument();
      expect(within(screen.getByTestId('onboarding-done-summary')).getByText('League or tournament')).toBeInTheDocument();
      expect(screen.getByTestId('onboarding-step-plan')).toBeInTheDocument();
      expect(screen.getAllByTestId('tour-new-game')).toHaveLength(1);

      cleanup();
      // Both optional steps skipped: the first game still ends the checklist.
      render(<StartScreen {...props} hasSavedGames={true} setupProgress={{ players: true, team: true, competition: false, teamLinkedGame: true }} />);
      expect(screen.queryByTestId('onboarding-optional-steps')).not.toBeInTheDocument();
      expect(screen.queryByTestId('onboarding-steps')).not.toBeInTheDocument();
    });

    /**
     * @critical - Wizard graduates here: team + players exist, no games ->
     * the stock amber New Game hero takes over (no duplicate custom hero).
     */
    it('team ready: the stock New Game hero leads', () => {
      const props = composeProps({ players: true, team: true });
      render(<StartScreen {...props} />);

      expect(screen.queryByTestId('hero-add-players')).not.toBeInTheDocument();
      expect(screen.queryByTestId('hero-create-team')).not.toBeInTheDocument();
      // Exactly ONE tour-new-game element (the stock hero), no step duplicate.
      expect(screen.getAllByTestId('tour-new-game')).toHaveLength(1);
      fireEvent.click(screen.getByTestId('tour-new-game'));
      expect(props.onNewGame).toHaveBeenCalledTimes(1);
    });

    it('once a game exists the composition and strip are gone', () => {
      const props = { ...composeProps({ players: true, team: true }), hasSavedGames: true };
      render(<StartScreen {...props} />);
      expect(screen.queryByTestId('welcome-strip')).not.toBeInTheDocument();
      expect(screen.queryByTestId('onboarding-steps')).not.toBeInTheDocument();
    });
  });

  it('renders the five club-level tabs with Games active', () => {
    localStorage.setItem('matchops.training.tabSeen', '1');
    render(<StartScreen {...shellProps()} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Games', 'Training', 'Club', 'Competitions', 'Stats']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  });

  /** Treenit review U14: the scroll offset of one tab never hides the top of the next. */
  it('a tab switch opens the new tab at its top', () => {
    render(<StartScreen {...shellProps()} />);
    const content = screen.getByTestId('home-tab-content');
    content.scrollTop = 240;
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(content.scrollTop).toBe(0);
    content.scrollTop = 120;
    fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
    expect(content.scrollTop).toBe(0);
  });

  it('Team tab switches to the club panel; its rows open the existing modals', () => {
    const props = { ...shellProps(), onManageTeams: jest.fn(), onManagePersonnel: jest.fn(), onOpenTraining: jest.fn() };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    // Real tab semantics: selection moves, the body becomes the club rows.
    expect(screen.getByRole('tab', { name: 'Club' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'false');
    // Owner decision (2026-07-15, screenshot feedback): Jatka and New Game
    // live ONLY on the Pelit panel - other tabs show just their own rows.
    expect(screen.queryByRole('button', { name: 'New Game' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Saved games' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Players' }));
    expect(props.onManageRoster).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Teams' }));
    expect(props.onManageTeams).toHaveBeenCalledTimes(1);
    // r29 O14: the tile says "Personnel" (FI "Taustahenkilöt"), not the unclear "Staff" / "Taustat".
    fireEvent.click(screen.getByRole('button', { name: 'Personnel' }));
    expect(props.onManagePersonnel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /^Warmup Plan/ }));
    expect(props.onOpenTraining).toHaveBeenCalledTimes(1);

    // Back to Games restores the front page.
    fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
    expect(screen.getByRole('button', { name: 'New Game' })).toBeInTheDocument();
  });

  /**
   * Playbook is hidden behind a server-controlled account flag: without it the
   * club panel is exactly as before.
   * @critical
   */
  it('Club panel: no Playbook row without the account flag', () => {
    mockHasFeature.mockReturnValue(false);
    render(<StartScreen {...shellProps()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.queryByTestId('club-playbook')).not.toBeInTheDocument();
    expect(mockHasFeature).toHaveBeenCalledWith(PLAYBOOK_FEATURE);
  });

  it('Club panel: with the flag, "Playbook" opens the library', async () => {
    mockHasFeature.mockReturnValue(true);
    render(<StartScreen {...shellProps()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.queryByTestId('playbook-stub')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-playbook'));
    });
    expect(await screen.findByTestId('playbook-stub')).toBeInTheDocument();
    fireEvent.click(screen.getByText('close-playbook'));
    await waitFor(() => expect(screen.queryByTestId('playbook-stub')).not.toBeInTheDocument());
    mockHasFeature.mockReturnValue(false);
  });

  /**
   * Club layer: "Seuran hallinta" on the Seura tab, only with the club_layer
   * flag and only for a club user (the entry hands over no items otherwise).
   * @critical
   */
  it('Club panel: no club management row without the club_layer flag', () => {
    mockHasFeature.mockImplementation(() => false);
    mockClubAdminItems = [{ club: { id: 'club_1', name: 'Esimerkkiseura FC' }, paused: false, open: mockClubAdminOpen }];
    try {
      render(<StartScreen {...shellProps()} />);
      fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
      expect(screen.queryByTestId('club-admin-row')).not.toBeInTheDocument();
      expect(mockHasFeature).toHaveBeenCalledWith(CLUB_LAYER_FEATURE);
    } finally {
      mockClubAdminItems = [];
    }
  });

  it('Club panel: with the club_layer flag a club user gets one row per club; a paused club says so', () => {
    mockHasFeature.mockImplementation((feature: string) => feature === CLUB_LAYER_FEATURE);
    mockClubAdminItems = [
      { club: { id: 'club_1', name: 'Esimerkkiseura FC' }, paused: false, open: mockClubAdminOpen },
      { club: { id: 'club_2', name: 'Paused FC' }, paused: true, open: mockClubAdminOpen },
    ];
    try {
      render(<StartScreen {...shellProps()} />);
      fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
      const rows = screen.getAllByTestId('club-admin-row');
      expect(rows.map((r) => r.textContent)).toEqual([
        'Club managementEsimerkkiseura FC',
        'Club managementPaused FC · paused',
      ]);
      fireEvent.click(rows[0]);
      expect(mockClubAdminOpen).toHaveBeenCalledTimes(1);
    } finally {
      mockHasFeature.mockImplementation(() => false);
      mockClubAdminItems = [];
    }
  });

  it('Club panel: with the flag but not a club user, no club management row', () => {
    mockHasFeature.mockImplementation((feature: string) => feature === CLUB_LAYER_FEATURE);
    try {
      render(<StartScreen {...shellProps()} />);
      fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
      expect(screen.queryByTestId('club-admin-row')).not.toBeInTheDocument();
      expect(screen.queryByText('Club user')).not.toBeInTheDocument();
    } finally {
      mockHasFeature.mockImplementation(() => false);
    }
  });

  /** Club layer parts 3-4: invitations and club fixtures on Home, "Join a club team" in the Club tab, flag only. */
  it('Club layer: invitations show on Home and the Club tab offers "Join a club team", only with the flag', () => {
    mockHasFeature.mockImplementation(() => false);
    const { unmount } = render(<StartScreen {...shellProps()} />);
    expect(screen.queryByTestId('club-invitations-mock')).not.toBeInTheDocument();
    expect(screen.queryByTestId('club-fixtures-mock')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.queryByTestId('club-join-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('club-link-row')).not.toBeInTheDocument();
    unmount();

    mockHasFeature.mockImplementation((feature: string) => feature === CLUB_LAYER_FEATURE);
    try {
      render(<StartScreen {...shellProps()} />);
      expect(screen.getByTestId('club-invitations-mock')).toBeInTheDocument();
      // Part 4: the coach's club fixtures on the Games tab.
      expect(screen.getByTestId('club-fixtures-mock')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
      fireEvent.click(screen.getByTestId('club-join-row'));
      expect(mockOpenClubJoin).toHaveBeenCalledTimes(1);
      // Part 5: "Link your own team to the club team".
      fireEvent.click(screen.getByTestId('club-link-row'));
      expect(mockOpenClubLink).toHaveBeenCalledTimes(1);
    } finally {
      mockHasFeature.mockImplementation(() => false);
    }
  });

  /**
   * Rollback (TRAINING_FOR_EVERYONE = false): only the `training` account flag shows
   * Treenit; without it Home is the four tabs of before.
   * @critical
   */
  it('switch off: no Training tab without the training flag', () => {
    mockTrainingForEveryone = false;
    mockHasFeature.mockReturnValue(false);
    try {
      render(<StartScreen {...shellProps()} />);
      expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Games', 'Club', 'Competitions', 'Stats']);
      expect(screen.queryByTestId('home-tab-training')).not.toBeInTheDocument();
      expect(screen.queryByTestId('home-training-panel')).not.toBeInTheDocument();
      // Nor the "This week" strip on Games.
      expect(screen.queryByTestId('training-week-strip')).not.toBeInTheDocument();
      expect(mockHasFeature).toHaveBeenCalledWith(TRAINING_FEATURE);
    } finally {
      mockTrainingForEveryone = true;
    }
  });

  /**
   * Release (owner 2026-12-09): a coach with NO account flag, in local mode (the
   * default auth mock), sees Treenit - the code switch, no SQL grant.
   * @critical
   */
  it('released: a local-mode coach without the training flag has the Treenit tab and panel', () => {
    mockHasFeature.mockReturnValue(false);
    render(<StartScreen {...shellProps()} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.replace(/, New$/, ''))).toEqual(['Games', 'Training', 'Club', 'Competitions', 'Stats']);
    fireEvent.click(screen.getByTestId('home-tab-training'));
    expect(screen.getByTestId('home-training-panel')).toBeInTheDocument();
  });

  it('"New" on the Treenit tab until Treenit is first opened, then never again (this device)', () => {
    localStorage.removeItem('matchops.training.tabSeen');
    const { unmount } = render(<StartScreen {...shellProps()} />);
    expect(screen.getByTestId('home-tab-training-badge')).toHaveTextContent('New');
    fireEvent.click(screen.getByTestId('home-tab-training'));
    expect(screen.queryByTestId('home-tab-training-badge')).not.toBeInTheDocument();
    expect(localStorage.getItem('matchops.training.tabSeen')).toBe('1');
    unmount();
    render(<StartScreen {...shellProps()} />);
    expect(screen.queryByTestId('home-tab-training-badge')).not.toBeInTheDocument();
  });

  /** r25: only the label fades on an inactive tab; the "New" badge stays at full colour. */
  it('the "New" badge is not faded with the inactive Treenit tab', () => {
    localStorage.removeItem('matchops.training.tabSeen');
    render(<StartScreen {...shellProps()} />);
    const tab = screen.getByTestId('home-tab-training');
    expect(tab).toHaveAttribute('aria-selected', 'false');
    expect(tab.className).not.toMatch(/\bopacity-/);
    let el: HTMLElement | null = screen.getByTestId('home-tab-training-badge');
    for (; el && el !== tab; el = el.parentElement) expect(el.className).not.toMatch(/(^|\s)opacity-/);
  });

  describe('"Uutta: Treenit" on Home (r25)', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      mockCalm.mockReturnValue(true);
      resetTreenitIntroForTests();
      localStorage.setItem(TREENIT_INTRO_KEY, 'due');
    });
    afterEach(() => {
      jest.useRealTimers();
      localStorage.removeItem(TREENIT_INTRO_KEY);
    });
    const tick = () => act(() => jest.advanceTimersByTime(TREENIT_INTRO_CHECK_MS));

    /** @critical */
    it('"Open Training" goes to the Treenit tab and the intro never comes back', () => {
      const { unmount } = render(<StartScreen {...shellProps()} />);
      tick();
      fireEvent.click(screen.getByTestId('treenit-intro-open'));
      expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
      expect(screen.getByTestId('home-tab-training')).toHaveAttribute('aria-selected', 'true');
      unmount();
      render(<StartScreen {...shellProps()} />);
      tick();
      expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
    });

    it('the basic layout: "Open Training" opens its Treenit panel', () => {
      render(<StartScreen {...shellProps()} appLayout="basic" />);
      tick();
      fireEvent.click(screen.getByTestId('treenit-intro-open'));
      expect(screen.getByTestId('training-panel-modal')).toBeInTheDocument();
    });

    it('waits while another dialog, a match or typing is going on', () => {
      mockCalm.mockReturnValue(false);
      render(<StartScreen {...shellProps()} />);
      tick();
      expect(screen.queryByTestId('treenit-intro')).not.toBeInTheDocument();
      mockCalm.mockReturnValue(true);
      tick();
      expect(screen.getByTestId('treenit-intro')).toBeInTheDocument();
    });
  });

  /** Phase 1 S: a swipe to Treenit counts as opening it (it used to leave "New" on). */
  it('a swipe to Treenit retires "New" too', () => {
    localStorage.removeItem('matchops.training.tabSeen');
    render(<StartScreen {...shellProps()} />);
    expect(screen.getByTestId('home-tab-training-badge')).toBeInTheDocument();
    const content = screen.getByTestId('home-tab-content');
    fireEvent.touchStart(content, { touches: [{ clientX: 300, clientY: 300 }] });
    fireEvent.touchMove(content, { touches: [{ clientX: 225, clientY: 300 }] });
    fireEvent.touchEnd(content, { changedTouches: [{ clientX: 150, clientY: 300 }] });
    expect(screen.getByTestId('home-tab-training')).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByTestId('home-tab-training-badge')).not.toBeInTheDocument();
    expect(localStorage.getItem('matchops.training.tabSeen')).toBe('1');
  });

  /** Owner 2026-12-09 (release review U5): the Pelit row only for a coach who uses Treenit. */
  it('no training row on Games for a coach with no practice and no slot', () => {
    mockTrainingSessions = [];
    render(<StartScreen {...shellProps()} />);
    expect(screen.queryByTestId('week-training-row')).not.toBeInTheDocument();
  });

  it('a coach with a practice: the Games tab has one slim training row (no game: no game row, no tiles)', () => {
    // A past practice only: nothing upcoming, so the row offers to plan the next one.
    mockTrainingSessions = [
      { id: 'ts_old', teamId: 'team_1', date: '2026-01-10', startTime: '17:30', status: 'planned', theme: 'Syötöt', blocks: [], attendance: [], coachIds: [] },
    ];
    try {
      const onOpenTraining = jest.fn();
      render(<StartScreen {...shellProps()} onOpenTraining={onOpenTraining} />);
      expect(screen.getByTestId('training-week-strip')).toBeInTheDocument();
      // Owner 2026-12-07: never the two-tile strip; never an empty "no game" tile.
      expect(screen.getByTestId('week-training-row')).toHaveTextContent('Plan a practice session');
      expect(screen.queryByTestId('week-no-training')).not.toBeInTheDocument();
      expect(screen.queryByTestId('week-no-game')).not.toBeInTheDocument();
      expect(screen.queryByTestId('week-next-game')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('home-tab-training'));
      expect(screen.getByTestId('home-tab-training')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('home-training-panel')).toBeInTheDocument();
      // Lämmittely opens the one warm-up plan, the same as Seura > Valmennus.
      fireEvent.click(screen.getByTestId('training-warmup-row'));
      expect(onOpenTraining).toHaveBeenCalledTimes(1);
    } finally {
      mockTrainingSessions = [];
    }
  });

  it('a fifth tab after Games that shows the training panel', () => {
    localStorage.setItem('matchops.training.tabSeen', '1');
    {
      render(<StartScreen {...shellProps()} />);
      // Order decided 2026-12-04 (plan Q1): Pelit · Treenit · Seura · Kilpailut · Tilastot.
      expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Games', 'Training', 'Club', 'Competitions', 'Stats']);
      // r23: equal columns that never cut a label ("Competitions" was "Comp..." at 360px).
      expect(screen.getByRole('tablist')).toHaveClass('grid-cols-[repeat(5,minmax(min-content,1fr))]');

      fireEvent.click(screen.getByRole('tab', { name: 'Training' }));
      expect(screen.getByRole('tab', { name: 'Training' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('home-training-panel')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Practice sessions' })).toBeInTheDocument();
      // r5: the round "+" beside the segment opens the new-session sheet.
      expect(screen.getByTestId('training-new-session')).toBeInTheDocument();
      // Phase 1 S: Tapahtumat | Harjoitteet at the top of Treenit (the drill library is the second part, not a row).
      expect(screen.getByTestId('training-segment-sessions')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('training-segment-drills')).toBeInTheDocument();
      expect(screen.queryByTestId('training-drills-row')).not.toBeInTheDocument();
      // Only the training panel: the Games front page is not shown under it.
      expect(screen.queryByRole('button', { name: 'New Game' })).not.toBeInTheDocument();
    }
  });

  it('switch off: a training flag withdrawn while its tab is open falls back to Games', async () => {
    mockTrainingForEveryone = false;
    mockHasFeature.mockImplementation((feature: string) => feature === TRAINING_FEATURE);
    try {
      const { rerender } = render(<StartScreen {...shellProps()} />);
      fireEvent.click(screen.getByTestId('home-tab-training'));
      expect(screen.getByTestId('home-training-panel')).toBeInTheDocument();

      mockHasFeature.mockImplementation(() => false);
      rerender(<StartScreen {...shellProps()} />);

      await waitFor(() => expect(screen.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'true'));
      expect(screen.queryByTestId('home-training-panel')).not.toBeInTheDocument();
      expect(screen.getAllByRole('tab')).toHaveLength(4);
    } finally {
      mockTrainingForEveryone = true;
      mockHasFeature.mockImplementation(() => false);
    }
  });

  it('Seasons and Stats are REAL panels: tabs switch, the rows open the surfaces (3.1b)', () => {
    const props = { ...shellProps(), onViewStatsTab: jest.fn() };
    render(<StartScreen {...props} />);
    // Competitions tab -> two entry rows (Seasons, Tournaments); the tab opens nothing.
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    expect(props.onManageSeasons).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Leagues' }));
    expect(props.onManageSeasons).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Tournaments' }));
    expect(props.onManageTournaments).toHaveBeenCalledTimes(1);
    // Stats tab -> one row PER aggregate stats tab (W8).
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(props.onViewStatsTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'League stats' }));
    expect(props.onViewStatsTab).toHaveBeenCalledWith('season');
    fireEvent.click(screen.getByRole('button', { name: 'Player stats' }));
    expect(props.onViewStatsTab).toHaveBeenCalledWith('player');
  });

  it('disables the Stats tab without saved games; the gear opens the app sheet', () => {
    const props = { ...shellProps(), hasSavedGames: false, onOpenBackup: jest.fn(), onOpenRules: jest.fn() };
    render(<StartScreen {...props} />);
    // 3.1b: the tab always switches; without saved games one card says what
    // will be here, instead of rows that lead nowhere.
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(screen.getByTestId('home-stats-empty')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'League stats' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    // The sheet holds the whole device/account bucket.
    const sheet = screen.getByRole('dialog', { name: 'App & account' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Settings' }));
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
    // The sheet closes after routing.
    expect(screen.queryByRole('dialog', { name: 'App & account' })).not.toBeInTheDocument();
  });

  /** Visual step 11: a tap outside closes it, Escape does not (as before), and an X only if the owner chooses one. */
  it.each(['asToday', 'always'] as const)('the gear sheet closes from a tap outside, not from Escape; X rule %s', (rule) => {
    mockCloseRule = rule;
    try {
      render(<StartScreen {...shellProps()} />);
      const open = () => fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      const gear = () => screen.queryByRole('dialog', { name: 'App & account' });
      open();
      fireEvent.keyDown(document, { key: 'Escape' });
      fireEvent.click(gear()!);
      expect(gear()).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('gear-sheet-backdrop'));
      expect(gear()).not.toBeInTheDocument();
      open();
      const x = within(gear()!).queryByRole('button', { name: 'Close' });
      expect(!!x).toBe(rule === 'always');
      if (x) {
        fireEvent.click(x);
        expect(gear()).not.toBeInTheDocument();
      }
    } finally {
      mockCloseRule = undefined;
    }
  });

  /**
   * Final review S1 / D6: the phone's back on the gear sheet closes the sheet; it used to leave the app.
   * @critical
   */
  it('the phone\'s back closes the gear sheet instead of leaving the app', async () => {
    const h = new AndroidBackHistory().install();
    __resetModalHardwareBackForTests();
    try {
      render(<StartScreen {...shellProps()} />);
      await h.tap(screen.getByRole('button', { name: 'Settings' }));
      expect(screen.getByRole('dialog', { name: 'App & account' })).toBeInTheDocument();
      await h.userBack();
      expect(h.exited).toBe(false);
      expect(screen.queryByRole('dialog', { name: 'App & account' })).not.toBeInTheDocument();
      // Nothing of ours is left above the page.
      expect(h.depth).toBe(0);
    } finally {
      cleanup();
      h.uninstall();
      __resetModalHardwareBackForTests();
    }
  });

  /**
   * Owner D2 (final review S3, third verifier): while the Aktiivinen aika clock runs, back at ANY
   * root reopens it (on the Treenit tab) instead of leaving the app; with nothing running, back is
   * the page's own as before.
   * @critical
   */
  describe('back while the clock runs', () => {
    const CLOCK_KEY = 'matchops.training.activeTime.clock';
    const startClock = () =>
      window.localStorage.setItem(
        CLOCK_KEY,
        JSON.stringify({ id: 'active_clock', source: 'clock', startedAt: Date.now() - 60_000, plannedMinutes: 75, pauses: [] }),
      );
    let h: AndroidBackHistory;
    beforeEach(() => {
      h = new AndroidBackHistory().install();
      __resetModalHardwareBackForTests();
    });
    afterEach(() => {
      cleanup();
      h.uninstall();
      __resetModalHardwareBackForTests();
      window.localStorage.removeItem(CLOCK_KEY);
    });

    it.each([
      ['Pelit', null],
      ['Seura', 'tour-tab-club'],
      ['Kilpailut', 'Competitions'],
      ['Tilastot', 'Stats'],
    ])('tab layout, %s: back opens the clock on the Treenit tab; back closes it; back opens it again', async (_name, tab) => {
      startClock();
      render(<StartScreen {...shellProps()} />);
      // A tap first (as when the coach started the clock): the back stack's spares are filled after taps.
      if (tab === 'tour-tab-club') await h.tap(screen.getByTestId(tab));
      else if (tab) await h.tap(screen.getByRole('tab', { name: tab }));
      else await h.tap(screen.getByTestId('tour-tab-games'));
      await h.userBack();
      expect(h.exited).toBe(false);
      expect(await screen.findByTestId('active-clock')).toBeInTheDocument();
      expect(screen.getByTestId('home-tab-training')).toHaveAttribute('aria-selected', 'true');
      await h.userBack();
      await waitFor(() => expect(screen.queryByTestId('active-clock')).not.toBeInTheDocument());
      await h.userBack();
      expect(h.exited).toBe(false);
      expect(await screen.findByTestId('active-clock')).toBeInTheDocument();
    });

    it('basic layout: back on Home opens the panel with the clock; back closes the clock, then the panel; back opens them again', async () => {
      startClock();
      render(<StartScreen {...shellProps()} appLayout="basic" />);
      await h.tap(screen.getByTestId('home-tab-content'));
      await h.userBack();
      expect(h.exited).toBe(false);
      expect(await screen.findByTestId('active-clock')).toBeInTheDocument();
      expect(screen.getByTestId('training-panel-modal')).toBeInTheDocument();
      await h.userBack();
      await waitFor(() => expect(screen.queryByTestId('active-clock')).not.toBeInTheDocument());
      expect(screen.getByTestId('training-panel-modal')).toBeInTheDocument();
      await h.userBack();
      await waitFor(() => expect(screen.queryByTestId('training-panel-modal')).not.toBeInTheDocument());
      await h.userBack();
      expect(h.exited).toBe(false);
      expect(await screen.findByTestId('active-clock')).toBeInTheDocument();
    });

    it.each([
      ['tab layout', undefined],
      ['basic layout', 'basic' as const],
    ])('%s, nothing running: no guard - back is the page\'s own', async (_name, appLayout) => {
      render(<StartScreen {...shellProps()} {...(appLayout ? { appLayout } : {})} />);
      expect(h.depth).toBe(0);
      expect(screen.queryByTestId('active-clock')).not.toBeInTheDocument();
    });
  });

  it('gear sheet routes backup to its opener', () => {
    const props = { ...shellProps(), onOpenBackup: jest.fn() };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Backup & Restore' }));
    expect(props.onOpenBackup).toHaveBeenCalledTimes(1);
  });

  /**
   * Rules is reference material a coach consults, not app configuration, so it
   * sits with the Coaching Materials link rather than under the gear - where
   * someone scanning the tabs would never have met it.
   */
  it('Rules sits on the Club panel and opens the directory', () => {
    const props = { ...shellProps(), onOpenRules: jest.fn() };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    fireEvent.click(screen.getByTestId('club-rules'));
    expect(props.onOpenRules).toHaveBeenCalledTimes(1);
  });

  it('hides the Rules row when no opener is wired', () => {
    render(<StartScreen {...shellProps()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.queryByTestId('club-rules')).not.toBeInTheDocument();
  });

  /**
   * @critical - one modal, one entry point per screen. A leftover gear entry
   * would drift from the Club row the moment either changed.
   */
  it('does not also offer Rules in the gear sheet', () => {
    render(<StartScreen {...shellProps()} onOpenRules={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const sheet = screen.getByRole('dialog', { name: 'App & account' });
    expect(within(sheet).queryByRole('button', { name: 'Rules' })).not.toBeInTheDocument();
  });

  /**
   * The URL is asserted as a LITERAL, deliberately, and not as the TASO_URL
   * constant it now comes from. Importing the constant would make both sides of
   * the assertion move together, so a typo in it would still pass; spelling the
   * address out means the test fails if the value ever changes by accident.
   */
  it('the Taso link sits on the games front page (game-day workflow tool)', () => {
    render(<StartScreen {...shellProps()} />);
    const taso = screen.getByRole('link', { name: /Taso/ });
    expect(taso).toHaveTextContent('lineups & results');
    expect(taso).toHaveAttribute('href', 'https://taso.palloliitto.fi');
    expect(taso).toHaveAttribute('target', '_blank');
  });

  /** D4 (owner 2026-12-21): the Pelit tab ends with the Ottelupäivä video, like Treenit ends with its own. */
  it('the Match day video link sits at the end of the games front page and plays in the app', () => {
    render(<StartScreen {...shellProps()} />);
    // This suite's i18n mock has no app language, so the link takes the default (Finnish) upload.
    const link = screen.getByTestId('home-match-video');
    expect(link).toHaveAttribute('href', FEATURE_VIDEOS.ottelupaiva.fi.url);
    expect(link).toHaveTextContent(`Watch the Match day video (${FEATURE_VIDEOS.ottelupaiva.fi.length})`);
    fireEvent.click(link);
    expect(screen.getByTestId('video-player-frame')).toHaveAttribute('src', featureVideoEmbedUrl(FEATURE_VIDEOS.ottelupaiva.fi));
  });

  it('the Coaching Materials link sits on the Team panel (training scope)', () => {
    render(<StartScreen {...shellProps()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    const coaching = screen.getByRole('link', { name: /Coaching Materials/ });
    expect(coaching).toHaveAttribute('href', 'https://www.palloliitto.fi/valmentajien-materiaalit-jalkapallo');
    expect(coaching).toHaveAttribute('target', '_blank');
  });

  it('unwired Team-panel rows render DISABLED - never silently dead-clickable', () => {
    const props = { ...shellProps(), onManageRoster: undefined };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.getByRole('button', { name: 'Players' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Teams' })).toBeDisabled(); // onManageTeams not passed
  });

  it('an unwired Competitions panel renders its rows DISABLED - never silently dead-clickable', () => {
    // (All four tabs switch local panels now; each ROW needs its handler.)
    const props = { ...shellProps(), onManageSeasons: undefined, onManageTournaments: undefined };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    expect(screen.getByRole('button', { name: 'Leagues' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Tournaments' })).toBeDisabled();
  });

  it('exactly one Settings control exists after the footer link folded into the gear', () => {
    render(<StartScreen {...shellProps()} />);
    expect(screen.getAllByRole('button', { name: 'Settings' })).toHaveLength(1);
  });

  it('shows the tab bar to first-time users too (they learn the real Home from the start)', () => {
    render(<StartScreen {...shellProps()} isFirstTimeUser={true} />);
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    // No separate first-run panel any more.
    expect(screen.queryByRole('button', { name: /Add your players/ })).not.toBeInTheDocument();
  });
});

describe('Home dashboard view (opt-in)', () => {
  const summary = {
    resume: { id: 'g1', teamName: 'Kotkat', opponent: 'FC Inter', ourScore: 2, theirScore: 1, homeOrAway: 'home' as const, isPlayed: false, mapsUrl: null },
    vuosi: { label: '24/25', gamesPlayed: 8, wins: 5, ties: 2, losses: 1, goalsFor: 18, goalsAgainst: 9, goalDifference: 9, form: ['W' as const, 'D' as const, 'W' as const, 'L' as const, 'W' as const] },
    recent: [
      { id: 'g2', opponent: 'HJK', ourScore: 3, theirScore: 1, homeOrAway: 'home' as const, result: 'W' as const, date: '2024-07-10', isFriendly: false },
    ],
    upcoming: null,
    lastPlayed: null,
    upcomingList: [],
    counts: { players: 18, teams: 3, personnel: 2, seasons: 3, tournaments: 2 },
    countsReady: true,
    teamRecords: [
      // Deliberately out of order: the card sorts (most games, then name).
      { teamId: 'tB', fallbackName: 'Kotkat T11', gamesPlayed: 3, wins: 1, ties: 1, losses: 1, goalsFor: 4, goalsAgainst: 6, goalDifference: -2, form: ['L' as const, 'D' as const, 'W' as const] },
      { teamId: 'tA', fallbackName: 'Kotkat P12', gamesPlayed: 5, wins: 4, ties: 1, losses: 0, goalsFor: 14, goalsAgainst: 3, goalDifference: 11, form: ['W' as const, 'W' as const, 'D' as const, 'W' as const, 'W' as const] },
      { teamId: 'tC', fallbackName: 'Ahmat', gamesPlayed: 3, wins: 0, ties: 0, losses: 3, goalsFor: 0, goalsAgainst: 0, goalDifference: 0, form: ['L' as const, 'L' as const, 'L' as const] },
    ],
    homeAway: {
      home: { gamesPlayed: 5, wins: 4, ties: 1, losses: 0, goalsFor: 12, goalsAgainst: 4, goalDifference: 8 },
      away: { gamesPlayed: 3, wins: 1, ties: 1, losses: 1, goalsFor: 6, goalsAgainst: 5, goalDifference: 1 },
    },
  };
  const dashProps = (over = {}) => ({
    onLoadGame: jest.fn(), onResumeGame: jest.fn(), onGetStarted: jest.fn(),
    onViewStats: jest.fn(), onViewStatsTab: jest.fn(), onOpenSettings: jest.fn(),
    onOpenGameById: jest.fn(),
    canResume: true, hasSavedGames: true, isFirstTimeUser: false,
    homeSummary: summary,
    ...over,
  });

  it('renders the resume card and recent strip; the season record is not on the Pelit list header', () => {
    render(<StartScreen {...dashProps()} />);
    expect(screen.getByText('Kotkat – FC Inter')).toBeInTheDocument();       // resume card
    expect(screen.getByText('2–1')).toBeInTheDocument();
    // The season record moved to Kilpailut / Tilastot (owner 2026-11-19).
    expect(screen.queryByText(/24\/25/)).not.toBeInTheDocument();
    expect(screen.getByText('HJK')).toBeInTheDocument();             // recent strip
    // The plain Continue button is replaced by the card.
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
  });

  /**
   * The compact launcher was retired (2026-11-19): with games, the full layout
   * always shows the dashboard and the gear sheet has no view toggle.
   * @critical
   */
  it('always shows the dashboard with games, and the gear has no compact-view toggle', () => {
    render(<StartScreen {...dashProps()} />);
    expect(screen.getByText('Kotkat – FC Inter')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const sheet = screen.getByRole('dialog', { name: 'App & account' });
    expect(within(sheet).queryByRole('button', { name: /Compact home cards/ })).not.toBeInTheDocument();
  });

  it('never shows the dashboard for a first-time user, even if toggled on', () => {
    render(<StartScreen {...dashProps({ isFirstTimeUser: true })} />);
    expect(screen.queryByText('Kotkat – FC Inter')).not.toBeInTheDocument();
  });

  it('recent card opens that game; resume resumes', () => {
    const props = dashProps();
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByText('HJK'));
    expect(props.onOpenGameById).toHaveBeenCalledWith('g2');
    fireEvent.click(screen.getByText('Kotkat – FC Inter'));
    expect(props.onResumeGame).toHaveBeenCalled();
  });

  /**
   * Owner call: Pelit is the club as one block. The team choice belongs to
   * Tilastot, and only narrows what Tilastot shows.
   */
  it('offers the team choice on Stats only, and Stats reads the team-scoped summary', () => {
    const teams = [{ id: 'a', label: 'PePo Lila (Aluesarja)' }, { id: 'b', label: 'PePo Lila (Futsal)' }];
    const scoped = {
      ...summary,
      vuosi: { ...summary.vuosi, gamesPlayed: 3, goalsFor: 4 },
      teamRecords: [{ ...summary.teamRecords[0], teamId: 'a' }],
    };
    render(<StartScreen {...dashProps({ teamScopeOptions: teams, teamScope: 'a', homeStatsSummary: scoped })} />);
    expect(screen.queryByTestId('home-team-scope')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(screen.getByTestId('home-team-scope')).toBeInTheDocument();
    expect(within(screen.getByTestId('stats-hero')).getByText('3')).toBeInTheDocument();
    // One team in scope: the club-wide team rows must not leak in.
    expect(screen.queryByTestId('home-teams')).not.toBeInTheDocument();
    expect(screen.getByTestId('home-away')).toBeInTheDocument();
  });

  /**
   * Seura club card (owner's pick "A · Seurakortti"): each count is the entry
   * to its manager, so the number and the modal it opens must stay paired.
   * @critical
   */
  it('Club card counts show the numbers and open the players / teams / personnel managers', () => {
    const props = { ...dashProps(), onManageRoster: jest.fn(), onManageTeams: jest.fn(), onManagePersonnel: jest.fn() };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    fireEvent.click(screen.getByRole('button', { name: /18\s*Players/ }));
    expect(props.onManageRoster).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /3\s*Teams/ }));
    expect(props.onManageTeams).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /2\s*Personnel/ }));
    expect(props.onManagePersonnel).toHaveBeenCalledTimes(1);
    expect(props.onManageRoster).toHaveBeenCalledTimes(1);
    expect(props.onManageTeams).toHaveBeenCalledTimes(1);
  });

  /**
   * Owner, 2026-11-21: Home is about teams - no top scorer on the club card.
   * A bar split by result in proportion (green / grey / red), then each number over its word
   * (owner, 2027-01-02); labelled, read out as one sentence.
   */
  it('Club card shows the season record as a bar and in words, and no top scorer', () => {
    render(<StartScreen {...dashProps()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    const season = screen.getByTestId('club-card-season');
    expect(season).toHaveTextContent('Season record · all teams');
    expect(['games', 'wins', 'draws', 'losses'].map((key) => screen.getByTestId(`club-record-${key}`).textContent)).toEqual([
      '8 games', '5 wins', '2 draws', expect.stringMatching(/^1 loss/), // the i18n mock has no singular forms
    ]);
    // The bar's parts grow by their share: 5 : 2 : 1.
    expect(screen.getByTestId('club-record-bar-wins')).toHaveStyle({ flexGrow: '5' });
    expect(screen.getByTestId('club-record-bar-draws')).toHaveStyle({ flexGrow: '2' });
    expect(screen.getByTestId('club-record-bar-losses')).toHaveStyle({ flexGrow: '1' });
    // Read out in words (the test's i18n mock skips plural forms; the locale test checks them).
    expect(season).toHaveAccessibleName(/^Season record · all teams: 8 games, 5 wins, 2 draws, 1 loss/);
    expect(season).not.toHaveTextContent(/scorer/i);
    expect(within(screen.getByTestId('club-card')).getByText('Season 24/25')).toBeInTheDocument();
  });

  /**
   * r29 O14 (owner: scope A): the club card's record is the WHOLE club's - every team - never the
   * Pelit / Tilastot team choice; tapping it opens Tilastot.
   * @critical
   */
  it('Club card record is the whole club (not the chosen team) and opens Tilastot', () => {
    const scoped = { ...summary, vuosi: { ...summary.vuosi, gamesPlayed: 3, wins: 3, ties: 0, losses: 0 } };
    const onViewStatsTab = jest.fn();
    render(<StartScreen {...dashProps({ homeStatsSummary: scoped, teamScope: 'a', onViewStatsTab })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    const season = screen.getByTestId('club-card-season');
    expect(season).toHaveTextContent('8 games');
    expect(season).not.toHaveTextContent('3 games');
    fireEvent.click(season);
    expect(onViewStatsTab).toHaveBeenCalledWith('overall');
  });

  it('Club card shows no bar before a game is played, only a quiet "no games" line', () => {
    const noGames = { ...summary, vuosi: { ...summary.vuosi, gamesPlayed: 0, wins: 0, ties: 0, losses: 0, goalDifference: 0 } };
    render(<StartScreen {...dashProps({ homeSummary: noGames })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.getByTestId('club-card')).toBeInTheDocument();
    expect(screen.queryByTestId('club-card-season')).not.toBeInTheDocument();
    expect(screen.queryByTestId('club-record-bar')).not.toBeInTheDocument();
    expect(screen.getByTestId('club-card-no-games')).toHaveTextContent('No games this season');
  });

  it('Club card bar leaves out a result with none (no zero-width sliver)', () => {
    const allWins = { ...summary, vuosi: { ...summary.vuosi, gamesPlayed: 3, wins: 3, ties: 0, losses: 0 } };
    render(<StartScreen {...dashProps({ homeSummary: allWins })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.getByTestId('club-record-bar-wins')).toBeInTheDocument();
    expect(screen.queryByTestId('club-record-bar-draws')).not.toBeInTheDocument();
    expect(screen.queryByTestId('club-record-bar-losses')).not.toBeInTheDocument();
  });

  it('Club card wears the teams\' kit colours: each once, at most four, none without colours', () => {
    const team = (id: string, color?: string) => ({ id, label: `Kotkat ${id}`, color });
    const colored = [team('a', '#1d4ed8'), team('b'), team('c', '#1d4ed8'), team('d', '#ffffff'), team('e', '#dc2626'), team('f', '#16a34a'), team('g', '#facc15')];
    const { unmount } = render(<StartScreen {...dashProps({ teamScopeOptions: colored })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    const stripes = screen.getByTestId('club-stripes').firstElementChild as HTMLElement;
    expect(stripes.children).toHaveLength(4);
    expect(stripes.children[0]).toHaveStyle({ backgroundColor: '#1d4ed8' });
    expect(stripes.children[1]).toHaveStyle({ backgroundColor: '#ffffff' });
    unmount();
    render(<StartScreen {...dashProps({ teamScopeOptions: [team('a'), team('b')] })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.queryByTestId('club-stripes')).not.toBeInTheDocument();
  });

  it('Club card title is the club name every team shares, otherwise the neutral "Club"', () => {
    const shared = [{ id: 'a', label: 'Kotkat P12 Musta' }, { id: 'b', label: 'Kotkat T11' }];
    const { unmount } = render(<StartScreen {...dashProps({ teamScopeOptions: shared })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(within(screen.getByTestId('club-card')).getByRole('heading', { name: 'Kotkat' })).toBeInTheDocument();
    unmount();

    render(<StartScreen {...dashProps({ teamScopeOptions: [{ id: 'a', label: 'PePo Lila' }] })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(within(screen.getByTestId('club-card')).getByRole('heading', { name: 'Club' })).toBeInTheDocument();
  });

  it('Club card counts read 0 with no players and still open the add flow', () => {
    const empty = { ...summary, counts: { players: 0, teams: 0, personnel: 0, seasons: 0, tournaments: 0 } };
    const props = { ...dashProps({ homeSummary: empty }), onManageRoster: jest.fn() };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    fireEvent.click(screen.getByRole('button', { name: /0\s*Players/ }));
    expect(props.onManageRoster).toHaveBeenCalledTimes(1);
  });

  it('Kilpailut tab shows the club-season card; it opens OVERALL stats (not a Kausi)', () => {
    const props = { ...dashProps(), onManageSeasons: jest.fn(), onManageTournaments: jest.fn() };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    const hero = screen.getByTestId('competitions-hero');
    expect(within(hero).getByText('Season 24/25')).toBeInTheDocument();
    // The full record lives here, each figure in its result colour.
    const record = within(hero).getByTitle('Wins - draws - losses');
    expect(record).toHaveTextContent('5-2-1');
    expect(within(record).getByText('5')).toHaveClass('s1-numeral-win');
    expect(within(record).getByText('2')).toHaveClass('s1-numeral-draw');
    expect(within(record).getByText('1')).toHaveClass('s1-numeral-loss');
    // "8 games · 18–9" - played games and goals for and against.
    expect(screen.getByTestId('competitions-hero-line')).toHaveTextContent('8 games·18–9');
    expect(screen.getByTestId('home-seasons-row')).toHaveTextContent(/Leagues\s*3/);
    expect(screen.getByTestId('home-tournaments-row')).toHaveTextContent(/Tournaments\s*2/);
    // The card shows the club-season (Vuosi) record, so it must open OVERALL
    // stats - NOT the 'season' tab (a user Kausi). Guards the #688 fix.
    (props.onViewStatsTab as jest.Mock).mockClear();
    fireEvent.click(screen.getByText('Season 24/25'));
    expect(props.onViewStatsTab).toHaveBeenCalledWith('overall');
  });

  it('Tilastot tab shows one empty message, not zero tiles, before any game is played', () => {
    const empty = { ...summary, vuosi: { ...summary.vuosi!, gamesPlayed: 0, wins: 0, ties: 0, losses: 0, goalDifference: 0 }, teamRecords: [], homeAway: null };
    render(<StartScreen {...dashProps({ homeSummary: empty })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(screen.getByTestId('home-stats-empty')).toBeInTheDocument();
    expect(screen.queryByText('Goal diff')).not.toBeInTheDocument();
  });

  /** Owner, 2027-01-02: the games as a ring split by result, beside the record and the goal difference. */
  it('Tilastot hero shows the games as a ring, the record and the goal difference, and no scorer', () => {
    render(<StartScreen {...dashProps()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    const hero = screen.getByTestId('stats-hero');
    expect(screen.getByTestId('stats-games')).toHaveTextContent('8 games');
    expect(['wins', 'draws', 'losses'].map((key) => screen.getByTestId(`stats-ring-${key}`).getAttribute('data-n'))).toEqual(['5', '2', '1']);
    expect(within(hero).getByText('W–D–L')).toBeInTheDocument();
    expect(within(hero).getByTitle('Wins - draws - losses')).toHaveTextContent('5-2-1');
    expect(within(hero).getByText('Goal diff')).toBeInTheDocument();
    expect(screen.getByTestId('stats-goal-diff')).toHaveTextContent('+9');
    expect(screen.getByTestId('stats-goal-diff')).toHaveClass('text-win');
    expect(screen.queryByTestId('stats-tile-scorer')).not.toBeInTheDocument();
  });

  it('Tilastot ring: one kind of result is a whole ring', () => {
    const allWins = { ...summary, vuosi: { ...summary.vuosi, gamesPlayed: 3, wins: 3, ties: 0, losses: 0 } };
    render(<StartScreen {...dashProps({ homeSummary: allWins })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    const [length, whole] = screen.getByTestId('stats-ring-wins').getAttribute('stroke-dasharray')!.split(' ').map(Number);
    expect(length).toBeCloseTo(whole);
    expect(screen.queryByTestId('stats-ring-losses')).not.toBeInTheDocument();
  });

  /** @critical The hero is a way in to overall stats. */
  it('Tilastot hero opens overall stats', () => {
    const props = dashProps();
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    fireEvent.click(screen.getByTestId('stats-hero'));
    expect(props.onViewStatsTab).toHaveBeenLastCalledWith('overall');
    expect(props.onViewStatsTab).toHaveBeenCalledTimes(1);
  });

  /**
   * Owner, 2026-11-21: the scorers card is replaced by one row per team -
   * record in the result colours, coloured goal difference, last five results.
   * @critical
   */
  it('Tilastot "Teams" card: one row per team, most games first then name, each opening that team', () => {
    const teams = [
      { id: 'tA', label: 'Kotkat P12', color: '#1d4ed8' },
      { id: 'tB', label: 'Kotkat T11' },
      { id: 'tC', label: 'Ahmat' },
    ];
    const props = { ...dashProps({ teamScopeOptions: teams }), onViewTeamStats: jest.fn() };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    const card = screen.getByTestId('home-teams');
    expect(within(card).getByText('Teams')).toBeInTheDocument();
    const rows = within(card).getAllByRole('button');
    expect(rows.map((r) => within(r).getByTestId('team-row-name').textContent)).toEqual(['Kotkat P12', 'Ahmat', 'Kotkat T11']);

    const [a, , b] = rows;
    const record = within(a).getByTitle('Wins - draws - losses');
    expect(record).toHaveTextContent('4-1-0');
    expect(within(record).getByText('4')).toHaveClass('text-win');
    expect(within(record).getByText('0')).toHaveClass('text-loss');
    expect(within(within(a).getByTestId('team-row-goal-diff')).getByText('+11')).toHaveClass('text-win');
    expect(within(within(b).getByTestId('team-row-goal-diff')).getByText('-2')).toHaveClass('text-loss');
    expect(within(within(rows[1]).getByTestId('team-row-goal-diff')).getByText('0')).toHaveClass('text-ink-2');
    // Last five, newest first, in the shared result disc colours.
    const discs = within(a).getByTestId('team-row-form').querySelectorAll('[data-result]');
    expect(Array.from(discs).map((d) => d.getAttribute('data-result'))).toEqual(['W', 'W', 'D', 'W', 'W']);
    // The team's kit colour on its swatch; none -> the empty outline.
    expect(within(a).getByTestId('team-row-swatch')).toHaveStyle({ backgroundColor: '#1d4ed8' });
    expect(within(b).getByTestId('team-row-swatch').getAttribute('style')).toBeNull();

    fireEvent.click(b);
    expect(props.onViewTeamStats).toHaveBeenCalledWith('tB');
  });

  it('Tilastot "Teams" rows fall back to the name on the games, and are not tappable without a handler', () => {
    render(<StartScreen {...dashProps()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    const card = screen.getByTestId('home-teams');
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
    expect(within(card).getAllByTestId('team-row-name').map((n) => n.textContent)).toEqual(['Kotkat P12', 'Ahmat', 'Kotkat T11']);
  });

  /** One team row would only repeat the hero: show its home / away split. */
  it('Tilastot shows the home / away split instead when only one team has games', () => {
    const one = { ...summary, teamRecords: [summary.teamRecords[1]] };
    render(<StartScreen {...dashProps({ homeSummary: one, onViewTeamStats: jest.fn() })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(screen.queryByTestId('home-teams')).not.toBeInTheDocument();
    const card = screen.getByTestId('home-away');
    expect(within(card).getByText('Home and away')).toBeInTheDocument();
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
    const home = screen.getByTestId('home-away-home');
    expect(home).toHaveTextContent('Home');
    expect(within(home).getByTitle('Wins - draws - losses')).toHaveTextContent('4-1-0');
    expect(within(home).getByText('+8')).toHaveClass('text-win');
    const away = screen.getByTestId('home-away-away');
    expect(away).toHaveTextContent('Away');
    expect(within(away).getByTitle('Wins - draws - losses')).toHaveTextContent('1-1-1');
    expect(within(away).getByText('+1')).toHaveClass('text-win');
  });

  it('Tilastot home / away: a side with no games says so', () => {
    const one = {
      ...summary,
      teamRecords: [summary.teamRecords[1]],
      homeAway: { ...summary.homeAway, away: { gamesPlayed: 0, wins: 0, ties: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0 } },
    };
    render(<StartScreen {...dashProps({ homeSummary: one })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(screen.getByTestId('home-away-away')).toHaveTextContent('No games');
  });

  /** Owner, 2026-11-21: no top scorer anywhere on Home. */
  it('no Home tab shows a top scorer', () => {
    render(<StartScreen {...dashProps({ teamScopeOptions: [{ id: 'tA', label: 'Kotkat P12' }] })} />);
    for (const tab of ['Games', 'Club', 'Competitions', 'Stats']) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(screen.queryByTestId('top-scorers')).not.toBeInTheDocument();
      expect(screen.queryByTestId('club-card-scorer')).not.toBeInTheDocument();
      expect(screen.queryByText(/top scorer/i)).not.toBeInTheDocument();
    }
  });

  /** Owner, 2027-01-02: hero, the team card, the four stats views two by two, then the other rows. */
  it('Tilastot stats views are four tiles, with planned playing time and the add-to-stats row under them', () => {
    const props = { ...dashProps(), onAddExternalGame: jest.fn() };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    const grid = screen.getByTestId('home-stats-grid');
    expect(within(grid).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'League stats', 'Tournament stats', 'Overall stats', 'Player stats',
    ]);
    const group = screen.getByTestId('home-add-external-game').parentElement as HTMLElement;
    expect(within(group).getAllByRole('button').map((b) => b.textContent)).toEqual(['Planned playing time', 'Add to player stats']);
    fireEvent.click(screen.getByTestId('home-stats-tournament'));
    expect(props.onViewStatsTab).toHaveBeenCalledWith('tournament');
    fireEvent.click(screen.getByTestId('home-add-external-game'));
    expect(props.onAddExternalGame).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('stats-hero').compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(grid.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /** Coaches looked for playing time on Tilastot first. */
  it('opens the planned playing times from Tilastot, for the chosen team', () => {
    mockPlannedCount.mockReturnValue({ teamId: 't2', matchCount: 3, season: { label: '26/27', current: true } });
    const teams = [{ id: 't1', label: 'Sininen' }, { id: 't2', label: 'Punainen' }];
    const { rerender } = render(<StartScreen {...dashProps()} teamScopeOptions={teams} teamScope="t2" />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(screen.getByTestId('home-planned-minutes')).toHaveTextContent(/^Planned playing time3 games this season$/);
    fireEvent.click(screen.getByTestId('home-planned-minutes'));
    expect(screen.getByTestId('planned-minutes-page')).toHaveTextContent('t2');
    fireEvent.click(screen.getByTestId('planned-minutes-page'));
    expect(screen.queryByTestId('planned-minutes-page')).not.toBeInTheDocument();
    // "All teams" opens on one team, so the row says which.
    rerender(<StartScreen {...dashProps()} teamScopeOptions={teams} teamScope="all" />);
    expect(screen.getByTestId('home-planned-minutes')).toHaveTextContent('Punainen · 3 games this season');
    mockPlannedCount.mockReturnValue(null);
  });

  const noGames = { gamesPlayed: 0, wins: 0, ties: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0 };
  const league = { id: 's1', name: 'P12 Harrastesarja 2026', clubSeason: '25/26', gender: 'boys' as const, games: 7, goals: 13, ahead: true, record: { ...noGames, gamesPlayed: 6, wins: 3, ties: 2, losses: 1 } };
  const nextCup = { id: 't1', name: 'IPS Talviturnaus', startDate: '2027-02-28', series: [{ id: 'x', level: 'Elite' }], games: 0, goals: 0, ahead: true, record: noGames };
  const lastCup = { ...nextCup, id: 't2', name: 'Syyscup', startDate: '2026-09-12', ahead: false, record: { ...noGames, gamesPlayed: 2, wins: 1, losses: 1 } };
  const undatedCup = { ...nextCup, id: 't3', name: 'Joskus-cup', startDate: undefined, ahead: false };
  const shown = {
    seasons: [league], tournaments: [nextCup, lastCup],
    shownSeasons: [league, { ...league, id: 's2', name: 'T11 Syyssarja', record: noGames }],
    shownTournaments: [nextCup, lastCup],
  };

  /**
   * Owner, 2027-01-02: a card each for leagues and tournaments. The header has
   * how many there are and opens the manager; under it the few that matter now
   * with their results, each opening its own stats.
   * @critical
   */
  it('Kilpailut shows leagues and tournaments with their results; headers open the managers', () => {
    const props = {
      ...dashProps({ homeSummary: { ...summary, competitions: shown } }),
      onManageSeasons: jest.fn(), onManageTournaments: jest.fn(), onAddCompetition: jest.fn(), onViewCompetitionStats: jest.fn(),
    };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    // All of them in the header's count, also those not shown.
    expect(screen.getByTestId('home-seasons-row')).toHaveTextContent(/Leagues\s*3/);
    const [played, unplayed] = screen.getAllByTestId('home-seasons-row-item');
    expect(played).toHaveTextContent('P12 Harrastesarja 2026');
    expect(within(played).getByTitle('Wins - draws - losses')).toHaveTextContent('3-2-1');
    // Nothing played in it: no 0-0-0.
    expect(within(unplayed).queryByTitle('Wins - draws - losses')).not.toBeInTheDocument();
    const [next, last] = screen.getAllByTestId('home-tournaments-row-item');
    expect(next).toHaveTextContent('IPS Talviturnaus');
    expect(within(next).getByTestId('date-leaf')).toHaveTextContent('Feb 28');
    expect(within(next).getByTestId('date-leaf')).toHaveAttribute('data-ahead', 'true');
    expect(within(last).getByTestId('date-leaf')).toHaveAttribute('data-ahead', 'false');
    expect(within(last).getByTitle('Wins - draws - losses')).toHaveTextContent('1-0-1');

    fireEvent.click(played);
    expect(props.onViewCompetitionStats).toHaveBeenLastCalledWith('season', 's1');
    fireEvent.click(last);
    expect(props.onViewCompetitionStats).toHaveBeenLastCalledWith('tournament', 't2');
    expect(props.onManageSeasons).not.toHaveBeenCalled();
    // No results yet: no stats to open, so the manager.
    fireEvent.click(unplayed);
    expect(props.onManageSeasons).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('home-seasons-row'));
    expect(props.onManageSeasons).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId('home-tournaments-row'));
    expect(props.onManageTournaments).toHaveBeenCalledTimes(1);
    expect(props.onViewCompetitionStats).toHaveBeenCalledTimes(2);
    expect(props.onAddCompetition).not.toHaveBeenCalled();
  });

  it('Kilpailut: a tournament without a date has no calendar leaf', () => {
    render(<StartScreen {...dashProps({ homeSummary: { ...summary, competitions: { ...shown, shownTournaments: [undatedCup] } } })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    expect(screen.getByTestId('home-tournaments-row-item')).toHaveTextContent('Joskus-cup');
    expect(screen.queryByTestId('date-leaf')).not.toBeInTheDocument();
  });

  it('Kilpailut rows offer adding when there is none, instead of a dead zero', () => {
    const none = { ...summary, counts: { ...summary.counts, seasons: 0, tournaments: 0 }, competitions: { seasons: [], tournaments: [], shownSeasons: [], shownTournaments: [] } };
    const props = {
      ...dashProps({ homeSummary: none }),
      onManageSeasons: jest.fn(), onAddCompetition: jest.fn(),
    };
    render(<StartScreen {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    const leagues = screen.getByTestId('home-seasons-row');
    expect(leagues).toHaveTextContent('Add League');
    expect(leagues).not.toHaveTextContent('0');
    fireEvent.click(leagues);
    expect(props.onAddCompetition).toHaveBeenCalledWith('season');
    expect(props.onManageSeasons).not.toHaveBeenCalled();
    const tournaments = screen.getByTestId('home-tournaments-row');
    expect(tournaments).toHaveTextContent('Add Tournament');
    fireEvent.click(tournaments);
    expect(props.onAddCompetition).toHaveBeenLastCalledWith('tournament');
  });

  /** The record's own last five (friendlies and a match under way are in `recent`, not here), newest first. */
  it('Kilpailut hero shows the season\'s last five results: wins above the line, losses under it', () => {
    const withForm = { ...summary, vuosi: { ...summary.vuosi, form: ['L', 'W', 'D', 'W', 'W'] as const } };
    render(<StartScreen {...dashProps({ homeSummary: withForm })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    const form = screen.getByTestId('competitions-form');
    const blocks = Array.from(form.querySelectorAll<HTMLElement>('[data-result]'));
    expect(blocks.map((c) => c.getAttribute('data-result'))).toEqual(['L', 'W', 'D', 'W', 'W']);
    expect(blocks.slice(0, 3).map((c) => c.style.top)).toEqual(['42px', '0px', '28px']);
    expect(form).toHaveAccessibleName('Recent form: L W D W W');
  });

  it('Kilpailut hero has no results strip before any result', () => {
    const none = { ...summary, vuosi: { ...summary.vuosi, gamesPlayed: 0, form: [] } };
    render(<StartScreen {...dashProps({ homeSummary: none })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    expect(screen.getByTestId('competitions-hero-line')).toHaveTextContent('No games played yet');
    expect(screen.queryByTestId('competitions-form')).not.toBeInTheDocument();
  });

  it('the full season record is on Kilpailut and Tilastot only, not on Pelit', () => {
    render(<StartScreen {...dashProps()} />);
    expect(screen.queryByTitle('Wins - draws - losses')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    expect(screen.getByTitle('Wins - draws - losses')).toHaveTextContent('5-2-1');
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    // The hero's record; the team rows below carry their own.
    expect(within(screen.getByTestId('stats-hero')).getByTitle('Wins - draws - losses')).toHaveTextContent('5-2-1');
  });

  /**
   * Swiping the tab content moves between tabs (owner, 2026-11-19) - and the
   * tab bar's selection follows, so it is the same state, not a second one.
   * @critical
   */
  it('a horizontal swipe on the content switches tabs and aria-selected follows', () => {
    render(<StartScreen {...dashProps()} />);
    const content = screen.getByTestId('home-tab-content');
    const swipe = (fromX: number, toX: number, dy = 0) => {
      fireEvent.touchStart(content, { touches: [{ clientX: fromX, clientY: 300 }] });
      fireEvent.touchMove(content, { touches: [{ clientX: (fromX + toX) / 2, clientY: 300 + dy / 2 }] });
      fireEvent.touchEnd(content, { changedTouches: [{ clientX: toX, clientY: 300 + dy }] });
    };
    expect(screen.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'true');
    swipe(300, 150);
    expect(screen.getByTestId('home-tab-training')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'false');
    swipe(300, 150);
    expect(screen.getByRole('tab', { name: 'Club' })).toHaveAttribute('aria-selected', 'true');
    swipe(300, 150);
    swipe(300, 150);
    expect(screen.getByRole('tab', { name: 'Stats' })).toHaveAttribute('aria-selected', 'true');
    // The last tab does not wrap round.
    swipe(300, 150);
    expect(screen.getByRole('tab', { name: 'Stats' })).toHaveAttribute('aria-selected', 'true');
    swipe(150, 300);
    expect(screen.getByRole('tab', { name: 'Competitions' })).toHaveAttribute('aria-selected', 'true');
    // A vertical drag is a scroll, never a tab change.
    swipe(200, 180, 200);
    expect(screen.getByRole('tab', { name: 'Competitions' })).toHaveAttribute('aria-selected', 'true');
    // Nor does a swipe from the screen edge (Android's back gesture).
    swipe(10, 200);
    expect(screen.getByRole('tab', { name: 'Competitions' })).toHaveAttribute('aria-selected', 'true');
  });

  it('a swipe starting on the tab bar does nothing', () => {
    render(<StartScreen {...dashProps()} />);
    const bar = screen.getByRole('tablist', { name: 'Home sections' });
    fireEvent.touchStart(bar, { touches: [{ clientX: 300, clientY: 700 }] });
    fireEvent.touchEnd(bar, { changedTouches: [{ clientX: 100, clientY: 700 }] });
    expect(screen.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'true');
  });

  /**
   * Owner, 2026-11-19: the selected tab's amber line spans the whole tab
   * block and sits on the bar's top edge (it was a short centred dash).
   */
  it('marks only the selected tab, with a full-width indicator on the bar edge', () => {
    render(<StartScreen {...dashProps()} />);
    const indicators = screen.getAllByTestId('home-tab-indicator');
    expect(indicators).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'Games' })).toContainElement(indicators[0]);
    expect(indicators[0]).toHaveClass('inset-x-0', '-top-0.5', 'bg-action');
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(screen.getAllByTestId('home-tab-indicator')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'Stats' })).toContainElement(screen.getByTestId('home-tab-indicator'));
  });

  it('puts the outline New Game directly under the hero, with a neutral "+"', () => {
    render(<StartScreen {...dashProps()} />);
    const newGame = screen.getByTestId('tour-new-game');
    const listRow = screen.getByText('HJK');
    expect(newGame.compareDocumentPosition(listRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(newGame.querySelector('svg')).not.toHaveClass('text-action');
  });

  it('gear sheet rows carry line icons and the footer names the version', () => {
    render(<StartScreen {...dashProps()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const sheet = screen.getByRole('dialog', { name: 'App & account' });
    const settingsRow = within(sheet).getByRole('button', { name: 'Settings' });
    expect(settingsRow.querySelector('svg')).not.toBeNull();
    expect(within(sheet).getByRole('link', { name: 'User Guide' }).querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('gear-footer')).toHaveTextContent(`MatchOps ${APP_VERSION}·match-ops.com`);
    expect(within(sheet).getByRole('link', { name: 'match-ops.com' })).toHaveAttribute('href', 'https://www.match-ops.com');
  });
});

describe('Home guide + empty-state guidance', () => {
  const props = (over = {}) => ({
    onLoadGame: jest.fn(), onResumeGame: jest.fn(), onGetStarted: jest.fn(),
    onViewStats: jest.fn(), onViewStatsTab: jest.fn(), onOpenSettings: jest.fn(),
    onManageRoster: jest.fn(), onManageSeasons: jest.fn(), onManageTournaments: jest.fn(),
    onManageTeams: jest.fn(), onManagePersonnel: jest.fn(),
    onOpenGuide: jest.fn(),
    canResume: true, hasSavedGames: true, isFirstTimeUser: false,
    ...over,
  });

  it('gear sheet has an in-app "How it works" entry that calls onOpenGuide', () => {
    const p = props();
    render(<StartScreen {...p} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' })); // opens gear
    const sheet = screen.getByRole('dialog', { name: 'App & account' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'How it works' }));
    expect(p.onOpenGuide).toHaveBeenCalledTimes(1);
  });

  const emptySummary = (over = {}) => ({
    // The full HomeSummary shape: since the compact launcher was retired the
    // dashboard renders for any coach with games, so a partial fixture crashes.
    resume: null, lastPlayed: null, vuosi: null, recent: [], upcoming: null, upcomingList: [],
    counts: { players: 0, teams: 0, personnel: 0, seasons: 0, tournaments: 0 },
    countsReady: true, playedCount: 0, ...over,
  });

  it('Team tab shows the add-players hint when the roster is empty', () => {
    render(<StartScreen {...props({ homeSummary: emptySummary() })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.getByText('Start by adding your players.')).toBeInTheDocument();
  });

  it('Team hint is hidden once players exist', () => {
    render(<StartScreen {...props({ homeSummary: emptySummary({ counts: { players: 5, teams: 0, personnel: 0, seasons: 0, tournaments: 0 } }) })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.queryByText('Start by adding your players.')).not.toBeInTheDocument();
  });

  it('Team hint is suppressed until counts are ready (no flash for existing users)', () => {
    render(<StartScreen {...props({ homeSummary: emptySummary({ countsReady: false }) })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
    expect(screen.queryByText('Start by adding your players.')).not.toBeInTheDocument();
  });

  it('Competitions tab shows the create-competition hint when none exist', () => {
    render(<StartScreen {...props({ homeSummary: emptySummary() })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Competitions' }));
    const card = screen.getByTestId('home-competitions-empty');
    expect(within(card).getByText('No leagues or tournaments yet')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Add League' })).toBeEnabled();
    expect(within(card).getByRole('button', { name: 'Add Tournament' })).toBeEnabled();
  });

  it('Stats tab explains stats are empty when there are no games', () => {
    render(<StartScreen {...props({ hasSavedGames: false })} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Stats' }));
    expect(screen.getByTestId('home-stats-empty')).toHaveTextContent('No games played yet');
    expect(screen.queryByTestId('home-stats-season')).not.toBeInTheDocument();
  });

  /** @edge-case Home never says "nothing yet" about data it has not been able to read. */
  it.each(['loading', 'unknown', 'failed'] as const)('data %s: no empty card on Stats or Competitions', (homeDataStatus) => {
    render(<StartScreen {...props({ hasSavedGames: false, homeSummary: emptySummary(), homeDataStatus })} />);
    for (const tab of ['Stats', 'Competitions']) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(screen.queryByTestId('home-stats-empty')).not.toBeInTheDocument();
      expect(screen.queryByTestId('home-competitions-empty')).not.toBeInTheDocument();
      expect(screen.queryAllByTestId('home-load-error')).toHaveLength(homeDataStatus === 'failed' ? 1 : 0);
      expect(screen.queryAllByText('Loading...')).toHaveLength(homeDataStatus === 'loading' ? 1 : 0);
    }
  });

  /**
   * Onboarding v3 layouts: the basic layout is its own Home with no tab bar,
   * and while the account's layout is not known yet neither layout renders.
   * @critical
   */
  describe('layouts', () => {
    const summary = {
      resume: null,
      lastPlayed: null,
      vuosi: null,
      recent: [],
      upcoming: null,
      upcomingList: [],
      counts: { players: 9, teams: 1, personnel: 0, seasons: 0, tournaments: 0 },
      countsReady: true,
      playedCount: 0,
    };
    const shellProps = () => ({
      onLoadGame: jest.fn(),
      onResumeGame: jest.fn(),
      onGetStarted: jest.fn(),
      onViewStats: jest.fn(),
      onOpenSettings: jest.fn(),
      canResume: false,
      hasSavedGames: true,
      isFirstTimeUser: false,
    });

    it('basic: the basic Home, no tablist, no simplified-view switch in the gear', () => {
      render(<StartScreen {...shellProps()} appLayout="basic" homeSummary={summary} />);
      expect(screen.getByTestId('home-basic')).toBeInTheDocument();
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      expect(screen.getByTestId('all-features')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
      expect(screen.queryByText('Compact home cards')).not.toBeInTheDocument();
    });

    /**
     * Training light version (plan Q2, A6): with the flag, the basic Home shows
     * the next training; without it, nothing of the training planner.
     * @critical
     */
    it('basic: the next training on Home (released); none with the switch off and no flag', () => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      const tomorrow = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      mockTrainingSessions = [
        { id: 'ts_1', teamId: 'team_1', date: tomorrow, startTime: '17:30', status: 'planned', theme: 'Syötöt', blocks: [], attendance: [], coachIds: [] },
      ];
      try {
        mockTrainingForEveryone = false;
        const { unmount } = render(<StartScreen {...shellProps()} appLayout="basic" homeSummary={summary} />);
        expect(screen.queryByTestId('basic-next-training')).not.toBeInTheDocument();
        expect(screen.queryByTestId('basic-training-row')).not.toBeInTheDocument();
        unmount();

        mockTrainingForEveryone = true;
        render(<StartScreen {...shellProps()} appLayout="basic" homeSummary={summary} />);
        expect(screen.getByTestId('basic-next-training')).toHaveTextContent('Syötöt');
        // The panel itself is behind the Treenit row (a modal), not on the basic Home.
        expect(screen.queryByTestId('training-new-session')).not.toBeInTheDocument();
        expect(screen.queryByTestId('training-week-strip')).not.toBeInTheDocument();
      } finally {
        mockTrainingForEveryone = true;
        mockTrainingSessions = [];
      }
    });

    /**
     * Release review U1: the basic layout has no tab bar, so its "Treenit" row opens
     * the whole planner in a full-screen modal; closing it returns to the basic Home.
     * @critical
     */
    it('basic: the Treenit row opens the training planner; close returns to Home', () => {
      localStorage.removeItem('matchops.training.tabSeen');
      render(<StartScreen {...shellProps()} appLayout="basic" homeSummary={summary} />);
      // No tab bar here: "New" sits on the Treenit row until Treenit is first opened.
      expect(screen.getByTestId('basic-training-row-badge')).toHaveTextContent('New');
      fireEvent.click(screen.getByTestId('basic-training-row'));
      const modal = screen.getByTestId('training-panel-modal');
      expect(within(modal).getByTestId('home-training-panel')).toBeInTheDocument();
      expect(within(modal).getByTestId('training-new-session')).toBeInTheDocument();
      // Opening Treenit here retires the full layout's "New" badge too.
      expect(localStorage.getItem('matchops.training.tabSeen')).toBe('1');
      fireEvent.click(screen.getByTestId('training-panel-modal-close'));
      expect(screen.queryByTestId('training-panel-modal')).not.toBeInTheDocument();
      expect(screen.getByTestId('basic-training-row')).toBeInTheDocument();
      expect(screen.queryByTestId('basic-training-row-badge')).not.toBeInTheDocument();
    });

    /**
     * Owner decision 2026-12-04: club users ALWAYS get the Seura tab, also in
     * the basic layout; ordinary coaches' basic layout is unchanged.
     * @critical
     */
    it('basic + club user: a Pelit · Seura tab bar; Seura shows the club panel with Seuran hallinta', () => {
      mockHasFeature.mockImplementation((feature: string) => feature === CLUB_LAYER_FEATURE);
      mockClubAdminItems = [{ club: { id: 'club_1', name: 'Esimerkkiseura FC' }, paused: false, open: mockClubAdminOpen }];
      try {
        render(<StartScreen {...shellProps()} appLayout="basic" homeSummary={summary} />);
        expect(screen.getByTestId('home-basic')).toBeInTheDocument();
        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Games', 'Club']);
        expect(screen.getByRole('tab', { name: 'Games' })).toHaveAttribute('aria-selected', 'true');

        fireEvent.click(screen.getByRole('tab', { name: 'Club' }));
        expect(screen.queryByTestId('home-basic')).not.toBeInTheDocument();
        expect(screen.getByTestId('club-admin-row')).toHaveTextContent('Esimerkkiseura FC');

        fireEvent.click(screen.getByRole('tab', { name: 'Games' }));
        expect(screen.getByTestId('home-basic')).toBeInTheDocument();
      } finally {
        mockHasFeature.mockImplementation(() => false);
        mockClubAdminItems = [];
      }
    });

    it('basic + club_layer flag but no club user: unchanged, no tab bar', () => {
      mockHasFeature.mockImplementation((feature: string) => feature === CLUB_LAYER_FEATURE);
      try {
        render(<StartScreen {...shellProps()} appLayout="basic" homeSummary={summary} />);
        expect(screen.getByTestId('home-basic')).toBeInTheDocument();
        expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      } finally {
        mockHasFeature.mockImplementation(() => false);
      }
    });

    it('full (the default): the tabbed Home as before', () => {
      render(<StartScreen {...shellProps()} homeSummary={summary} />);
      expect(screen.queryByTestId('home-basic')).not.toBeInTheDocument();
      expect(screen.getByRole('tablist')).toBeInTheDocument();
    });

    /** Home entry for the day report: a played plan day with no report yet (rule: dayReportPrompts.test). */
    it.each([['full', undefined], ['basic', 'basic' as const]])(
      '%s: shows "<plan> done · Write the summary" while a day is waiting, and opens the day report',
      async (_name, appLayout) => {
        mockDayReportPrompt.mockReturnValue({ planId: 'plan1', planName: 'Joulufutis 12.12.', lastGameDate: '2026-12-12' });
        render(<StartScreen {...shellProps()} appLayout={appLayout} homeSummary={summary} />);
        const row = screen.getByTestId('home-day-report-prompt');
        expect(row).toHaveTextContent('Joulufutis 12.12. done · Write the summary');
        await act(async () => {
          fireEvent.click(row);
        });
        expect(screen.getByTestId('day-report-launcher')).toHaveTextContent('plan1');
        mockDayReportPrompt.mockReturnValue(null);
      },
    );

    it('shows no day-report row when no day is waiting', () => {
      mockDayReportPrompt.mockReturnValue(null);
      render(<StartScreen {...shellProps()} homeSummary={summary} />);
      expect(screen.queryByTestId('home-day-report-prompt')).not.toBeInTheDocument();
    });

    it('loading: neither layout renders (no flash of the wrong one)', () => {
      render(<StartScreen {...shellProps()} appLayout="loading" homeSummary={summary} />);
      expect(screen.queryByTestId('home-basic')).not.toBeInTheDocument();
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      expect(screen.queryByText('New Game')).not.toBeInTheDocument();
    });
  });
});

/**
 * The full layout's next-match card shows and shares the game's plan like the
 * basic card - through the same lookup and actions (useNextGamePlan).
 * @critical
 */
describe('Full layout next-match card: the game\'s plan', () => {
  const plan = buildFirstPlan({
    team: { id: 'team-1', name: 'MePa P12' },
    players: Array.from({ length: 10 }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}` })),
    fieldSize: '8v8',
    gameType: 'soccer',
    ageGroup: 'U12',
    numberOfPeriods: 2,
    periodMinutes: 25,
    gameDate: '2026-11-22',
    opponentName: 'Rantakylän FC',
  });
  const summary = {
    resume: null,
    vuosi: null,
    recent: [],
    upcoming: { id: 'game-1', opponent: 'Rantakylän FC', date: '2026-11-22', time: '10:00', mapsUrl: null, daysAway: 3, travel: null, teamName: 'MePa P12' },
    basicCard: {
      kind: 'next' as const,
      game: { id: 'game-1', opponent: 'Rantakylän FC', date: '2026-11-22', time: '10:00', mapsUrl: null, daysAway: 3, travel: null, teamName: 'MePa P12' },
    },
    lastPlayed: null,
    upcomingList: [],
    counts: { players: 10, teams: 1, personnel: 0, seasons: 0, tournaments: 0 },
    countsReady: true,
  };
  const props = (over = {}) => ({
    onLoadGame: jest.fn(), onResumeGame: jest.fn(), onGetStarted: jest.fn(),
    onViewStats: jest.fn(), onOpenSettings: jest.fn(), onOpenGameById: jest.fn(),
    onShowPlan: jest.fn(), onOpenPlannerAt: jest.fn(),
    canResume: false, hasSavedGames: true, isFirstTimeUser: false,
    appLayout: 'full' as const,
    homeSummary: summary,
    ...over,
  });

  afterEach(() => {
    (getPlanLink as jest.Mock).mockResolvedValue(null);
    (getPlan as jest.Mock).mockResolvedValue(null);
  });

  it('without a plan the card has no plan actions', async () => {
    render(<StartScreen {...props()} />);
    await waitFor(() => expect(getPlanLink).toHaveBeenCalledWith('game-1'));
    expect(screen.getByText('Rantakylän FC')).toBeInTheDocument();
    expect(screen.queryByTestId('next-match-show-plan')).not.toBeInTheDocument();
    expect(screen.queryByTestId('next-match-share')).not.toBeInTheDocument();
  });

  it('with a plan: Show rotation opens the plan view, Share opens the share sheet', async () => {
    (getPlanLink as jest.Mock).mockResolvedValue({ planId: plan.id, planGameId: plan.games[0].id });
    (getPlan as jest.Mock).mockResolvedValue(plan);
    const share = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const p = props();
    try {
      render(<StartScreen {...p} />);
      await waitFor(() => expect(screen.getByTestId('next-match-show-plan')).toBeInTheDocument());

      fireEvent.click(screen.getByTestId('next-match-show-plan'));
      expect(p.onShowPlan).toHaveBeenCalledWith(plan.id, 'game-1');

      await act(async () => {
        fireEvent.click(screen.getByTestId('next-match-share'));
      });
      await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
      expect(share.mock.calls[0][0].text).toContain('MePa P12 – Rantakylän FC');
    } finally {
      delete (navigator as unknown as { share?: unknown }).share;
    }
  });

  it('the basic layout leaves the lookup to its own card (no second lookup)', async () => {
    render(<StartScreen {...props({ appLayout: 'basic' as const })} />);
    await waitFor(() => expect(getPlanLink).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('next-match-show-plan')).not.toBeInTheDocument();
  });
});
