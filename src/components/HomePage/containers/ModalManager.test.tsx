import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ModalManager } from './ModalManager';
import { useModalHardwareBack, __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import { PremiumProvider } from '@/contexts/PremiumContext';
import { initialGameSessionStatePlaceholder } from '@/hooks/useGameSessionReducer';
import type { Season, Tournament, Team, PlayerAssessment } from '@/types';
import type { ModalManagerProps } from './ModalManager';

// L.1: this suite previously targeted SeasonTournamentManagementModal, which
// lifted to ClubModalsHost - GameStats is a dynamic ModalManager modal that
// exercises the same open/closed render gating.
function StatsModalMock() {
  return <div data-testid="stats-modal" />;
}

jest.mock('@/hooks/useStatsNameStyle', () => ({ useStatsNameStyle: () => 'full' }));
jest.mock('@/components/GameStatsModal', () => ({
  __esModule: true,
  default: StatsModalMock,
}));

jest.mock('@/contexts/ToastProvider', () => ({
  useToast: () => ({ showToast: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

jest.mock('@/contexts/ModalProvider', () => ({
  useModalContext: () => ({
    isGameStatsModalOpen: false,
    isNewGameSetupModalOpen: false,
    isGameSettingsModalOpen: false,
    isSettingsModalOpen: false,
    isPlayerAssessmentModalOpen: false,
    setIsGameStatsModalOpen: jest.fn(),
    setIsTrainingResourcesOpen: jest.fn(),
    setIsLoadGameModalOpen: jest.fn(),
    setIsRosterModalOpen: jest.fn(),
    setIsSeasonTournamentModalOpen: jest.fn(),
    setIsGameSettingsModalOpen: jest.fn(),
    setIsSettingsModalOpen: jest.fn(),
    setIsPlayerAssessmentModalOpen: jest.fn(),
  }),
}));

jest.mock('@/contexts/AuthProvider', () => ({
  useAuth: () => ({
    user: null,
    session: null,
    mode: 'local',
    isAuthenticated: false,
    isLoading: false,
    signIn: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
    resetPassword: jest.fn(),
  }),
}));

const noop = () => {};



const createProps = (): ModalManagerProps => ({
  state: {
    isGameStatsModalOpen: false,
    isGameSettingsModalOpen: false,
    isPlayerAssessmentModalOpen: false,
    isTeamReassignModalOpen: false,
    showNoPlayersConfirm: false,
    showResetFieldConfirm: false,
  },
  data: {
    gameSessionState: initialGameSessionStatePlaceholder,
    availablePlayers: [],
    playersForCurrentGame: [],
    savedGames: {},
    currentGameId: null,
    canReapplyPlan: false,
    teams: [] as Team[],
    seasons: [] as Season[],
    tournaments: [] as Tournament[],
    masterRoster: [],
    personnel: [],
    playerAssessments: {} as Record<string, PlayerAssessment>,
    availableTeams: [],
    orphanedGameInfo: null,
    isPlayed: false,
  },
  handlers: {
    fieldNumberChange: noop,
    locationCoordsChange: noop,
    goalCardActions: { clock: () => ({ seconds: null, ended: false }), add: jest.fn(), amend: noop, undoAdd: noop, restore: noop, recalculateScore: noop },
    updateGameEvent: noop,
    deleteGameEvent: async () => true,
    toggleGameStatsModal: noop,
    exportOneExcel: noop,
    exportOneJson: noop,
    closeGameSettingsModal: jest.fn(),
    teamNameChange: noop,
    opponentNameChange: noop,
    gameDateChange: noop,
    gameLocationChange: noop,
    gameTimeChange: noop,
    gameNotesChange: noop,
    playerPositionsChange: noop,
    setMatchNumbers: noop,
    ageGroupChange: noop,
    tournamentLevelChange: noop,
    tournamentSeriesIdChange: noop,
    teamIdChange: noop,
    awardFairPlayCard: noop,
    setNumberOfPeriods: noop,
    setPeriodDuration: noop,
    setDemandFactor: noop,
    setSeasonId: noop,
    setTournamentId: noop,
    setLeagueId: noop,
    setCustomLeagueName: noop,
    setGameType: noop,
    setGender: noop,
    setWentToOvertime: noop,
    setWentToPenalties: noop,
    setShootoutKicks: noop,
    setHomeOrAway: noop,
    setIsPlayed: noop,
    updateSelectedPlayers: noop,
    addPlayerToClubRoster: async () => null,
    wrapUpToGameSettings: noop,
    wrapUpToAssessments: noop,
    wrapUpToAppSettings: jest.fn(),
    reapplyPlan: noop,
    setGamePersonnel: noop,
    closePlayerAssessmentModal: noop,
    savePlayerAssessment: noop,
    deletePlayerAssessment: noop,
    teamReassignment: noop,
    setIsTeamReassignModalOpen: noop,
    confirmNoPlayers: noop,
    setShowNoPlayersConfirm: noop,
    setShowResetFieldConfirm: noop,
    resetFieldConfirmed: noop,
    openSettingsModal: noop,
  },
});

describe('ModalManager', () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  let backSpy: jest.SpyInstance;

  beforeEach(() => {
    queryClient.clear();
    __resetModalHardwareBackForTests();
    // No-op implementation: jsdom's real back() fires an ASYNC popstate that
    // races the next test's assertions (a tracked modal unmounting in RTL
    // cleanup calls it) - same guard as ClubModalsHost.test.tsx.
    backSpy = jest.spyOn(window.history, 'back').mockImplementation(() => {});
  });

  afterEach(() => {
    backSpy.mockRestore();
  });

  const renderWithProvider = (component: React.ReactElement) => {
    return render(
      <QueryClientProvider client={queryClient}>
        <PremiumProvider>
          {component}
        </PremiumProvider>
      </QueryClientProvider>
    );
  };

  it('does not render stats modal when closed', () => {
    renderWithProvider(<ModalManager {...createProps()} />);
    expect(screen.queryByTestId('stats-modal')).toBeNull();
  });

  it('renders stats modal when open', async () => {
    const props = createProps();
    props.state.isGameStatsModalOpen = true;

    renderWithProvider(<ModalManager {...props} />);

    expect(await screen.findByTestId('stats-modal')).toBeInTheDocument();
  });

  /**
   * Quick goal entry (D16): the sheet names the just-logged goal's scorer from
   * the game's whole squad - through nameQuickGoal, which keeps the name in the
   * goal's own undo step (not the goal form's separate-step update).
   * @integration
   */
  it('renders the quick goal sheet for the logged goal with the whole squad', () => {
    const props = createProps();
    const updateGameEvent = jest.fn();
    const nameQuickGoal = jest.fn();
    const closeQuickGoal = jest.fn();
    const goal = { id: 'g1', type: 'goal' as const, time: 60 };
    props.state.quickGoalEventId = 'g1';
    props.data.gameSessionState = { ...initialGameSessionStatePlaceholder, gameEvents: [goal] };
    props.data.playersForCurrentGame = [
      { id: 'p1', name: 'Onni' },
      { id: 'p2', name: 'Toivo' },
      { id: 'p3', name: 'Leo' },
    ];
    props.handlers.updateGameEvent = updateGameEvent;
    props.handlers.nameQuickGoal = nameQuickGoal;
    props.handlers.closeQuickGoal = closeQuickGoal;

    renderWithProvider(<ModalManager {...props} />);

    expect(screen.getByTestId('quick-goal-sheet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leo' })).toBeInTheDocument();
    // Half a second later: a tap right after the sheet opened is the rest of a double tap.
    const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 500);
    act(() => {
      screen.getByRole('button', { name: 'Toivo' }).click();
    });
    now.mockRestore();
    expect(nameQuickGoal).toHaveBeenCalledWith({ ...goal, scorerId: 'p2' });
    expect(updateGameEvent).not.toHaveBeenCalled();
  });

  it('renders no quick goal sheet when none is open', () => {
    renderWithProvider(<ModalManager {...createProps()} />);
    expect(screen.queryByTestId('quick-goal-sheet')).not.toBeInTheDocument();
  });

  /**
   * 3.1 hardware-back contract: with the page-level "back exits to Home"
   * entry at the BOTTOM of the stack, an open MATCH-scope modal must
   * consume the back press - back closes the modal, it never exits the
   * match while one is open. Regression test for the 3.1 review Bug.
   * @critical
   */
  it('hardware back closes an open match-scope modal INSTEAD of exiting the match', async () => {
    const goHome = jest.fn();
    // Simulate page.tsx's match-level registration (bottom of the stack).
    const { result: _pageEntry } = renderHook(() => useModalHardwareBack(true, goHome));

    const props = createProps();
    props.state.isGameSettingsModalOpen = true;
    renderWithProvider(<ModalManager {...props} />);

    // Back press #1: the OPEN modal (registered above the match entry)
    // closes; the match stays. Flush the macrotask that re-arms the sentinel
    // (setTimeout(0)) so the next back is guarded.
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(props.handlers.closeGameSettingsModal).toHaveBeenCalledTimes(1);
    expect(goHome).not.toHaveBeenCalled();

    // Back press #2 (no modal left): NOW back exits to Home.
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(goHome).toHaveBeenCalledTimes(1);
  });

  /**
   * Visual step 11: the goal sheets are the shared BottomSheet with `phoneBack="host"`: this host
   * registers their back. It must close the sheet, never the match under it.
   * @critical
   */
  it('hardware back closes the quick goal sheet INSTEAD of exiting the match', async () => {
    const goHome = jest.fn();
    renderHook(() => useModalHardwareBack(true, goHome));
    const props = createProps();
    const close = jest.fn();
    props.state.quickGoalEventId = 'g1';
    props.data.gameSessionState = { ...initialGameSessionStatePlaceholder, gameEvents: [{ id: 'g1', type: 'goal' as const, time: 60 }] };
    props.data.playersForCurrentGame = [{ id: 'p1', name: 'Onni' }];
    props.handlers.closeQuickGoal = close;
    renderWithProvider(<ModalManager {...props} />);
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(goHome).not.toHaveBeenCalled();
  });

  /**
   * The goals opened from the clock's score: a wrong scorer is corrected during play, and the phone's
   * back goes one step at a time - the edit sheet, the list, and only then the match.
   * @critical
   */
  describe('the goals behind the clock\'s score', () => {
    const goal = { id: 'g1', type: 'goal' as const, time: 60, scorerId: 'p1' };
    const open = () => {
      const props = createProps();
      props.state.isClockGoalsOpen = true;
      props.handlers.closeClockGoals = jest.fn();
      props.handlers.updateGameEvent = jest.fn();
      props.data.gameSessionState = { ...initialGameSessionStatePlaceholder, gameEvents: [goal], homeScore: 1 };
      props.data.playersForCurrentGame = [{ id: 'p1', name: 'Onni' }, { id: 'p2', name: 'Toivo' }];
      renderWithProvider(<ModalManager {...props} />);
      return props;
    };
    /** Each tap half a second after the one before: not the rest of a double tap. */
    const tapper = () => {
      let now = Date.now();
      const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
      return { tap: (el: HTMLElement) => act(() => { now += 500; el.click(); }), end: () => clock.mockRestore() };
    };

    it('changes the scorer', () => {
      const props = open();
      const sheet = screen.getByTestId('clock-goals-sheet');
      expect(within(sheet).queryByTestId('goals-add')).not.toBeInTheDocument();
      const { tap, end } = tapper();
      tap(within(screen.getByTestId('goal-row')).getAllByRole('button')[0]);
      tap(screen.getByTestId('goal-pick-scorer'));
      tap(screen.getByRole('button', { name: 'Toivo' }));
      tap(screen.getByTestId('goal-save'));
      end();
      expect(props.handlers.updateGameEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'g1', time: 60, scorerId: 'p2' }));
      expect(screen.getByTestId('clock-goals-sheet')).toBeInTheDocument();
      expect(props.handlers.closeClockGoals).not.toHaveBeenCalled();
    });

    it('Escape closes the edit sheet first, then the list', () => {
      const props = open();
      const { tap, end } = tapper();
      tap(within(screen.getByTestId('goal-row')).getAllByRole('button')[0]);
      end();
      act(() => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
      expect(screen.queryByTestId('goal-pick-scorer')).not.toBeInTheDocument();
      expect(props.handlers.closeClockGoals).not.toHaveBeenCalled();
      act(() => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
      expect(props.handlers.closeClockGoals).toHaveBeenCalledTimes(1);
    });

    it('the phone\'s back closes the list INSTEAD of exiting the match', async () => {
      const goHome = jest.fn();
      renderHook(() => useModalHardwareBack(true, goHome));
      const props = open();
      await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
      expect(props.handlers.closeClockGoals).toHaveBeenCalledTimes(1);
      expect(goHome).not.toHaveBeenCalled();
    });
  });
});
