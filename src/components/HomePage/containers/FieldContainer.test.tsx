import { render, screen, fireEvent, act } from '@testing-library/react';
// The assessment setting is on here: these tests assert the handlers are wired.
jest.mock('@/hooks/useAssessmentsEnabled', () => ({ useAssessmentsEnabled: () => true }));
// The account's layout (Onboarding v3); 'full' unless a test says otherwise.
let mockAppLayout: 'basic' | 'full' | undefined = 'full';
jest.mock('@/hooks/useAppLayout', () => ({ useAppLayout: () => mockAppLayout }));
// The ONE has-a-plan lookup (useGamePlan); no plan unless a test sets one.
let mockGamePlan: { state: 'loading' | 'none' | 'ready'; lookup: unknown } = { state: 'none', lookup: null };
jest.mock('@/hooks/useGamePlan', () => ({ useGamePlan: () => mockGamePlan }));
// The planned-sub schedule the timer sees; no plan unless a test sets one.
let mockPlannedPrompts: {
  current: unknown;
  overdueEarlier: number;
  hasPlan: boolean | null;
  nextAheadSeconds: number | null;
} = {
  current: null, overdueEarlier: 0, hasPlan: false, nextAheadSeconds: null,
};
jest.mock('@/hooks/usePlannedSubPrompts', () => ({
  ...jest.requireActual('@/hooks/usePlannedSubPrompts'),
  usePlannedSubPrompts: () => mockPlannedPrompts,
}));
const mockSetIsPlaytimePlannerOpen = jest.fn();
// The props the field was last drawn with, for asserting what each view shows.
const mockSoccerFieldRender = jest.fn();
const fieldProps = (): Record<string, unknown> => mockSoccerFieldRender.mock.calls.at(-1)?.[0] ?? {};
import type { ReactNode } from 'react';
import { FieldContainer } from './FieldContainer';
import type { PlanLayer } from '@/utils/playtimePlanner/planLayer';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';
import { initialGameSessionStatePlaceholder } from '@/hooks/useGameSessionReducer';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { TestFixtures } from '../../../../tests/fixtures';

jest.mock('@/components/TimerOverlay', () => {
  const TimerOverlay = ({
    showSubTimerReset, showSubTimer, hasPlan, subAlertLevel, onShowSubTimerChange, onOpenPlanner,
    plannedAlertLevel, plannedSubDone, onPlannedSubDone, onPlannedSubMake,
  }: {
    plannedAlertLevel?: string;
    plannedSubDone?: boolean;
    onPlannedSubDone?: () => void;
    onPlannedSubMake?: () => void;
    showSubTimerReset?: boolean;
    showSubTimer?: boolean;
    hasPlan?: boolean;
    subAlertLevel?: string;
    onShowSubTimerChange?: (show: boolean) => void;
    onOpenPlanner?: () => void;
  }) => (
    <div
      data-testid="timer-overlay"
      data-sub-timer-reset={String(showSubTimerReset)}
      data-show-sub-timer={String(showSubTimer)}
      data-has-plan={String(hasPlan)}
      data-sub-alert={subAlertLevel}
      data-planned-alert={plannedAlertLevel}
      data-planned-done={String(plannedSubDone)}
    >
      {onPlannedSubDone && <button type="button" onClick={onPlannedSubDone}>planned done</button>}
      {onPlannedSubMake && <button type="button" onClick={onPlannedSubMake}>planned make</button>}
      {onShowSubTimerChange && (
        <>
          <button type="button" onClick={() => onShowSubTimerChange(true)}>switch on</button>
          <button type="button" onClick={() => onShowSubTimerChange(false)}>switch off</button>
        </>
      )}
      {onOpenPlanner && <button type="button" onClick={onOpenPlanner}>make plan</button>}
    </div>
  );
  TimerOverlay.displayName = 'TimerOverlay';
  return { __esModule: true, default: TimerOverlay };
});
jest.mock('@/components/SoccerField', () => {
  const React = require('react');
  const SoccerField = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    const mockCanvas = React.useRef(null);
    mockSoccerFieldRender(props);

    React.useImperativeHandle(ref, () => ({
      getCanvas: () => mockCanvas.current,
      renderForExport: () => mockCanvas.current,
    }));

    return (
      <div data-testid="soccer-field">
        <canvas ref={mockCanvas} width={800} height={600} />
      </div>
    );
  });
  SoccerField.displayName = 'SoccerField';
  return { __esModule: true, default: SoccerField };
});
jest.mock('@/components/ErrorBoundary', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
    i18n: {
      language: 'en',
    },
  }),
}));

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({
  useToast: () => ({
    showToast: mockShowToast,
  }),
}));

const mockExportFieldAsImage = jest.fn();
const mockIsExportSupported = jest.fn(() => true);
jest.mock('@/utils/export', () => ({
  exportFieldAsImage: (...args: unknown[]) => mockExportFieldAsImage(...args),
  isExportSupported: () => mockIsExportSupported(),
}));

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  },
  createLogger: jest.fn(() => ({
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
    info: jest.fn(),
  })),
}));

// Mock AuthProvider context (required by useSyncStatus used in SyncStatusIndicator)
jest.mock('@/contexts/AuthProvider', () => ({
  useAuth: () => ({
    isAuthenticated: false,
    isLoading: false,
    mode: 'local' as const,
    user: null,
    isSigningOut: false,
    initTimedOut: false,
    retryAuthInit: jest.fn(),
    signIn: jest.fn(),
    signOut: jest.fn(),
    switchToLocalMode: jest.fn(),
    switchToCloudMode: jest.fn(),
  }),
}));

// Mock useSyncStatus hook (used by SyncStatusIndicator)
jest.mock('@/hooks/useSyncStatus', () => ({
  useSyncStatus: () => ({
    status: null,
    isInitialized: false,
  }),
}));

// Mock ModalProvider context (required by SyncStatusIndicator used in children)
jest.mock('@/contexts/ModalProvider', () => ({
  useModalContextOptional: () => ({ setIsPlaytimePlannerOpen: mockSetIsPlaytimePlannerOpen }),
  useModalContext: () => ({
    isGameSettingsModalOpen: false,
    setIsGameSettingsModalOpen: jest.fn(),
    isLoadGameModalOpen: false,
    setIsLoadGameModalOpen: jest.fn(),
    isRosterModalOpen: false,
    setIsRosterModalOpen: jest.fn(),
    isStatsModalOpen: false,
    setIsStatsModalOpen: jest.fn(),
    isNewGameSetupModalOpen: false,
    setIsNewGameSetupModalOpen: jest.fn(),
    isTeamModalOpen: false,
    setIsTeamModalOpen: jest.fn(),
    isSeasonTournamentModalOpen: false,
    setIsSeasonTournamentModalOpen: jest.fn(),
    isPersonnelModalOpen: false,
    setIsPersonnelModalOpen: jest.fn(),
    isSettingsModalOpen: false,
    setIsSettingsModalOpen: jest.fn(),
    openSettingsToTab: jest.fn(),
    settingsInitialTab: undefined,
    isPlayerAssessmentModalOpen: false,
    setIsPlayerAssessmentModalOpen: jest.fn(),
  }),
}));

const baseProps = () => ({
  gameSessionState: initialGameSessionStatePlaceholder,
  fieldVM: {
    playersOnField: [],
    opponents: [],
    drawings: [],
    isTacticsBoardView: false,
    tacticalDrawings: [],
    tacticalDiscs: [],
    tacticalBallPosition: { relX: 0.5, relY: 0.5 },
    draggingPlayerFromBarInfo: null,
    isDrawingEnabled: false,
  },
  timerVM: {
    timeElapsedInSeconds: 0,
    isTimerRunning: false,
    subAlertLevel: 'none' as const,
    lastSubConfirmationTimeSeconds: 0,
    showLargeTimerOverlay: false,
    initialLoadComplete: true,
  },
  currentGameId: DEFAULT_GAME_ID,
  availablePlayers: [],
  teams: [],
  seasons: [],
  tournaments: [],
  orphanedGameInfo: null,
  onOpenNewGameSetup: jest.fn(),
  onOpenRosterModal: jest.fn(),
  onOpenSeasonTournamentModal: jest.fn(),
  onOpenTeamManagerModal: jest.fn(),
  onOpenTeamReassignModal: jest.fn(),
  onTeamNameChange: jest.fn(),
  onOpponentNameChange: jest.fn(),
  interactions: {
      players: {
        move: jest.fn(),
        moveEnd: jest.fn(),
        remove: jest.fn(),
        drop: jest.fn(),
        swap: jest.fn(),
      },
    opponents: {
      move: jest.fn(),
      moveEnd: jest.fn(),
      remove: jest.fn(),
    },
    drawing: {
      start: jest.fn(),
      addPoint: jest.fn(),
      end: jest.fn(),
    },
    tactical: {
      drawingStart: jest.fn(),
      drawingAddPoint: jest.fn(),
      drawingEnd: jest.fn(),
      discMove: jest.fn(),
      discMoveEnd: jest.fn(),
      discRemove: jest.fn(),
      discToggleType: jest.fn(),
      ballMove: jest.fn(),
      ballMoveEnd: jest.fn(),
    },
    touch: {
      playerDrop: jest.fn(),
      playerDragCancel: jest.fn(),
    },
  },
  onTogglePositionLabels: jest.fn(),
  onWentToOvertimeChange: jest.fn(),
  onShootoutKicksChange: jest.fn(),
  onWentToPenaltiesChange: jest.fn(),
  timerInteractions: {
    toggleLargeOverlay: jest.fn(),
    quickGoal: jest.fn(),
    onOpenPlayerAssessmentModal: jest.fn(),
    logOpponentGoal: jest.fn(),
    substitutionMade: jest.fn(),
    setSubInterval: jest.fn(),
    startPauseTimer: jest.fn(),
    resetTimer: jest.fn(),
  },
});

describe('FieldContainer', () => {
  afterEach(() => {
    mockAppLayout = 'full';
    mockGamePlan = { state: 'none', lookup: null };
    mockPlannedPrompts = { current: null, overdueEarlier: 0, hasPlan: false, nextAheadSeconds: null };
    localStorage.clear();
  });

  describe('one sub mechanism by default, per game', () => {
    const liveGame = (gameId = 'game_1', subAlertLevel: 'none' | 'warning' | 'due' = 'due') => ({
      ...baseProps(),
      currentGameId: gameId,
      timerVM: { ...baseProps().timerVM, showLargeTimerOverlay: true, subAlertLevel },
    });
    const overlay = () => screen.getByTestId('timer-overlay');

    /**
     * The visibility matrix: plan / no plan x the per-game switch. The basic
     * layout only changes the reset button (D13), never which mechanism shows.
     * @critical
     */
    it.each([
      { layout: 'full' as const, plan: true, choice: undefined, shown: false },
      { layout: 'full' as const, plan: true, choice: true, shown: true },
      { layout: 'full' as const, plan: false, choice: undefined, shown: true },
      { layout: 'full' as const, plan: false, choice: false, shown: false },
      { layout: 'basic' as const, plan: true, choice: undefined, shown: false },
      { layout: 'basic' as const, plan: true, choice: true, shown: true },
      { layout: 'basic' as const, plan: false, choice: undefined, shown: true },
      { layout: 'basic' as const, plan: false, choice: false, shown: false },
    ])('$layout layout, plan $plan, switch $choice -> sub timer shown $shown', ({ layout, plan, choice, shown }) => {
      mockAppLayout = layout;
      mockPlannedPrompts = { current: null, overdueEarlier: 0, hasPlan: plan, nextAheadSeconds: null };
      if (choice !== undefined) {
        localStorage.setItem('matchops_sub_timer_visibility', JSON.stringify({ game_1: choice }));
      }
      render(<FieldContainer {...liveGame()} />);
      expect(overlay()).toHaveAttribute('data-show-sub-timer', String(shown));
      expect(overlay()).toHaveAttribute('data-has-plan', String(plan));
      expect(overlay()).toHaveAttribute('data-sub-timer-reset', String(layout === 'full'));
      // A hidden sub timer raises no sub alerts on the clock.
      expect(overlay()).toHaveAttribute('data-sub-alert', shown ? 'due' : 'none');
    });

    it('decides nothing while the schedule is still loading (no flash of either)', () => {
      mockPlannedPrompts = { current: null, overdueEarlier: 0, hasPlan: null, nextAheadSeconds: null };
      render(<FieldContainer {...liveGame()} />);
      expect(overlay()).toHaveAttribute('data-show-sub-timer', 'false');
      expect(overlay()).toHaveAttribute('data-has-plan', 'false');
    });

    /**
     * The switch is remembered with the game: a reload/resume (a fresh mount)
     * keeps it, and another game keeps its own default.
     * @critical
     */
    it('remembers the switch per game across a remount, and not for other games', () => {
      mockPlannedPrompts = { current: null, overdueEarlier: 0, hasPlan: true, nextAheadSeconds: null };
      const { unmount } = render(<FieldContainer {...liveGame()} />);
      expect(overlay()).toHaveAttribute('data-show-sub-timer', 'false');
      act(() => {
        fireEvent.click(screen.getByRole('button', { name: 'switch on' }));
      });
      expect(overlay()).toHaveAttribute('data-show-sub-timer', 'true');
      unmount();

      const { rerender } = render(<FieldContainer {...liveGame()} />);
      expect(overlay()).toHaveAttribute('data-show-sub-timer', 'true');
      rerender(<FieldContainer {...liveGame('game_2')} />);
      expect(overlay()).toHaveAttribute('data-show-sub-timer', 'false');
      rerender(<FieldContainer {...liveGame()} />);
      expect(overlay()).toHaveAttribute('data-show-sub-timer', 'true');
    });

    /**
     * Option B: the plan colours the clock; "Done" quiets it for that group in
     * this game only, in memory (a remount - a resume - starts fresh).
     * @critical
     */
    it('passes the plan\'s clock colour and lets "Done" quiet it for that group and game', () => {
      const due = {
        timeSeconds: 600, inNames: ['Eino'], outNames: [], inShortNames: ['Eino'], outShortNames: [],
        swapNames: [], swapShortNames: [], due: true,
      };
      mockPlannedPrompts = { current: due, overdueEarlier: 0, hasPlan: true, nextAheadSeconds: null };
      const game = (id: string) => ({
        ...liveGame(id),
        timerVM: { ...liveGame(id).timerVM, timeElapsedInSeconds: 610 },
      });
      const { rerender, unmount } = render(<FieldContainer {...game('game_1')} />);
      expect(overlay()).toHaveAttribute('data-planned-alert', 'due');
      expect(overlay()).toHaveAttribute('data-planned-done', 'false');
      act(() => {
        fireEvent.click(screen.getByRole('button', { name: 'planned done' }));
      });
      expect(overlay()).toHaveAttribute('data-planned-alert', 'none');
      expect(overlay()).toHaveAttribute('data-planned-done', 'true');
      // Another game has its own groups.
      rerender(<FieldContainer {...game('game_2')} />);
      expect(overlay()).toHaveAttribute('data-planned-alert', 'due');
      unmount();
      render(<FieldContainer {...game('game_1')} />);
      expect(overlay()).toHaveAttribute('data-planned-alert', 'due');
    });

    it('opens the planner from the timer, and offers no switch without a saved game', () => {
      const { unmount } = render(<FieldContainer {...liveGame()} />);
      fireEvent.click(screen.getByRole('button', { name: 'make plan' }));
      expect(mockSetIsPlaytimePlannerOpen).toHaveBeenCalledWith(true);
      unmount();
      render(<FieldContainer {...liveGame(DEFAULT_GAME_ID)} />);
      expect(screen.queryByRole('button', { name: 'switch on' })).not.toBeInTheDocument();
    });
  });

  /** Onboarding v3 (D13): the basic layout has no "Nollaa vaihtoajastin". */
  it('hides the sub-timer reset on the timer in the basic layout only', () => {
    const withOverlay = () => ({ ...baseProps(), timerVM: { ...baseProps().timerVM, showLargeTimerOverlay: true } });
    const { unmount } = render(<FieldContainer {...withOverlay()} />);
    expect(screen.getByTestId('timer-overlay')).toHaveAttribute('data-sub-timer-reset', 'true');
    unmount();
    mockAppLayout = 'basic';
    render(<FieldContainer {...withOverlay()} />);
    expect(screen.getByTestId('timer-overlay')).toHaveAttribute('data-sub-timer-reset', 'false');
  });

  it('suggests roster creation when no players exist', () => {
    render(<FieldContainer {...baseProps()} />);
    expect(screen.getByText('Add players')).toBeInTheDocument();
  });

  it('invokes roster callback when CTA is used without a roster', () => {
    const props = baseProps();
    render(<FieldContainer {...props} />);

    fireEvent.click(screen.getByRole('button', { name: /add players/i }));
    expect(props.onOpenRosterModal).toHaveBeenCalledTimes(1);
  });

  it('invokes new game callback when roster exists', () => {
    const props = {
      ...baseProps(),
      availablePlayers: [TestFixtures.players.fieldPlayer()],
    };
    render(<FieldContainer {...props} />);

    fireEvent.click(screen.getByRole('button', { name: /Create Match/i }));
    expect(props.onOpenNewGameSetup).toHaveBeenCalledTimes(1);
  });

  it('allows dismissing the setup overlay', () => {
    const props = {
      ...baseProps(),
      availablePlayers: [TestFixtures.players.fieldPlayer()],
    };
    render(<FieldContainer {...props} />);

    // Overlay should be visible
    expect(screen.getByText(/Ready to create your first match/i)).toBeInTheDocument();

    // Click dismiss button
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));

    // Overlay should be gone. The on-field "Create Game" pill was removed - a new
    // game is started from the hamburger menu instead.
    expect(screen.queryByText(/Ready to create your first match/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Create Game/i)).not.toBeInTheDocument();
  });

  /**
   * Select-and-place: a player tapped in the bar waits for a tap on the pitch.
   * The amber ring on the picked disc names who; the pitch outline says where.
   * There is no notice pill over the pitch any more.
   * @critical
   */
  it('shows the amber pitch outline but no notice while a player waits to be placed', () => {
    const base = baseProps();
    const props = {
      ...base,
      fieldVM: { ...base.fieldVM, draggingPlayerFromBarInfo: TestFixtures.players.fieldPlayer({ name: 'Leo' }) },
    };
    render(<FieldContainer {...props} />);

    expect(screen.getByTestId('placement-outline')).toBeInTheDocument();
    expect(screen.queryByTestId('placement-hint')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cancel selection/i })).not.toBeInTheDocument();
  });

  describe('"Make the sub" on the planned-sub card (C5)', () => {
    const pairs = [
      { inPlayerId: 'aino', outPlayerId: 'eetu' },
      { inPlayerId: 'veeti', outPlayerId: 'helmi' },
    ];
    const dueGroup = {
      timeSeconds: 450, inNames: ['Aino', 'Veeti'], outNames: ['Eetu', 'Helmi'],
      inShortNames: ['Aino', 'Veeti'], outShortNames: ['Eetu', 'Helmi'],
      swapNames: [], swapShortNames: [], pairs, due: true,
    };
    const withPlan = (applyPlannedSubs: jest.Mock) => {
      const props = baseProps();
      mockPlannedPrompts = { current: dueGroup, overdueEarlier: 0, hasPlan: true, nextAheadSeconds: null };
      return {
        ...props,
        currentGameId: 'game_1',
        timerVM: { ...props.timerVM, timeElapsedInSeconds: 450, showLargeTimerOverlay: true },
        interactions: { ...props.interactions, players: { ...props.interactions.players, applyPlannedSubs } },
      };
    };
    const overlay = () => screen.getByTestId('timer-overlay');

    /** @critical */
    it('carries out the group, marks it done and closes the timer sheet', () => {
      const applyPlannedSubs = jest.fn(() => true);
      const props = withPlan(applyPlannedSubs);
      render(<FieldContainer {...props} />);
      expect(overlay()).toHaveAttribute('data-planned-done', 'false');
      fireEvent.click(screen.getByRole('button', { name: 'planned make' }));
      expect(applyPlannedSubs).toHaveBeenCalledWith(pairs, expect.any(Function));
      expect(overlay()).toHaveAttribute('data-planned-done', 'true');
      expect(props.timerInteractions.toggleLargeOverlay).toHaveBeenCalledTimes(1);
    });

    /** @critical - Kumoa restores the card's state with the field. */
    it('the undo puts the group back to not done', () => {
      const applyPlannedSubs = jest.fn((_pairs: unknown, _onUndone?: () => void) => true);
      render(<FieldContainer {...withPlan(applyPlannedSubs)} />);
      fireEvent.click(screen.getByRole('button', { name: 'planned make' }));
      expect(overlay()).toHaveAttribute('data-planned-done', 'true');
      const onUndone = applyPlannedSubs.mock.calls[0][1] as () => void;
      act(() => onUndone());
      expect(overlay()).toHaveAttribute('data-planned-done', 'false');
    });

    it('marks the group done when every pair was skipped (nothing to move)', () => {
      const applyPlannedSubs = jest.fn(() => false);
      render(<FieldContainer {...withPlan(applyPlannedSubs)} />);
      fireEvent.click(screen.getByRole('button', { name: 'planned make' }));
      expect(overlay()).toHaveAttribute('data-planned-done', 'true');
    });
  });

  describe('manual-sub hint (C9)', () => {
    const field = [
      TestFixtures.players.fieldPlayer({ id: 'field', relX: 0.5, relY: 0.5 }),
      TestFixtures.players.fieldPlayer({ id: 'bench', relX: 0.96, relY: 0.3 }),
    ];
    const withField = () => {
      const props = baseProps();
      return { ...props, fieldVM: { ...props.fieldVM, playersOnField: field } };
    };
    const benchTap = () => act(() => (fieldProps().onBenchPlayerSelect as () => void)());

    /** @critical */
    it('shows once on the first bench tap and is gone for good after its close button', () => {
      const { unmount } = render(<FieldContainer {...withField()} />);
      expect(screen.queryByTestId('sub-hint')).not.toBeInTheDocument();
      benchTap();
      expect(screen.getByTestId('sub-hint')).toHaveTextContent(
        'Sub: press the bench player first, then the player on the field.',
      );
      fireEvent.click(screen.getByTestId('sub-hint-close'));
      expect(screen.queryByTestId('sub-hint')).not.toBeInTheDocument();
      unmount();
      render(<FieldContainer {...withField()} />);
      benchTap();
      expect(screen.queryByTestId('sub-hint')).not.toBeInTheDocument();
    });

    it('is gone for good after the first bench <-> field swap', () => {
      const props = withField();
      const { unmount } = render(<FieldContainer {...props} />);
      benchTap();
      act(() => (fieldProps().onPlayersSwap as (a: string, b: string) => void)('bench', 'field'));
      expect(props.interactions.players.swap).toHaveBeenCalledWith('bench', 'field');
      expect(screen.queryByTestId('sub-hint')).not.toBeInTheDocument();
      unmount();
      render(<FieldContainer {...withField()} />);
      benchTap();
      expect(screen.queryByTestId('sub-hint')).not.toBeInTheDocument();
    });

    it('stays after a position swap on the pitch', () => {
      const props = baseProps();
      const pitch = [
        TestFixtures.players.fieldPlayer({ id: 'a', relX: 0.3, relY: 0.5 }),
        TestFixtures.players.fieldPlayer({ id: 'b', relX: 0.6, relY: 0.5 }),
      ];
      render(<FieldContainer {...props} fieldVM={{ ...props.fieldVM, playersOnField: pitch }} />);
      benchTap();
      act(() => (fieldProps().onPlayersSwap as (a: string, b: string) => void)('a', 'b'));
      expect(screen.getByTestId('sub-hint')).toBeInTheDocument();
    });
  });

  describe('Export Button', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockIsExportSupported.mockReturnValue(true);
    });

    it('shows export button when game is active and export is supported', () => {
      render(
        <FieldContainer
          {...baseProps()}
          currentGameId="game-123"
        />,
      );

      expect(screen.getByRole('button', { name: /export field as image/i })).toBeInTheDocument();
    });

    it('shows export button even on default game ID (always visible)', () => {
      render(<FieldContainer {...baseProps()} />);

      // Buttons are now always visible regardless of game state
      expect(screen.getByRole('button', { name: /export field as image/i })).toBeInTheDocument();
    });

    it('hides export button when export is not supported', () => {
      mockIsExportSupported.mockReturnValue(false);

      render(
        <FieldContainer
          {...baseProps()}
          currentGameId="game-123"
        />,
      );

      expect(screen.queryByRole('button', { name: /export field as image/i })).not.toBeInTheDocument();
    });

    it('calls exportFieldAsImage when export button is clicked', async () => {
      mockExportFieldAsImage.mockResolvedValue(undefined);

      render(
        <FieldContainer
          {...baseProps()}
          currentGameId="game-123"
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /export field as image/i }));

      // Wait for async operation
      await screen.findByRole('button', { name: /export field as image/i });

      expect(mockExportFieldAsImage).toHaveBeenCalled();
    });

    it('shows error toast when export fails', async () => {
      mockExportFieldAsImage.mockRejectedValue(new Error('Export failed'));

      render(
        <FieldContainer
          {...baseProps()}
          currentGameId="game-123"
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /export field as image/i }));

      // Wait for async operation
      await screen.findByRole('button', { name: /export field as image/i });

      expect(mockShowToast).toHaveBeenCalledWith('Failed to export field', 'error');
    });
  });

  describe('Rules Button', () => {
    it('shows rules button when onOpenRulesModal is provided', () => {
      const onOpenRulesModal = jest.fn();
      render(
        <FieldContainer
          {...baseProps()}
          onOpenRulesModal={onOpenRulesModal}
        />,
      );

      expect(screen.getByRole('button', { name: /view rules/i })).toBeInTheDocument();
    });

    it('hides rules button when onOpenRulesModal is not provided', () => {
      render(
        <FieldContainer
          {...baseProps()}
          onOpenRulesModal={undefined}
        />,
      );

      expect(screen.queryByRole('button', { name: /view rules/i })).not.toBeInTheDocument();
    });

    it('calls onOpenRulesModal when rules button is clicked', () => {
      const onOpenRulesModal = jest.fn();
      render(
        <FieldContainer
          {...baseProps()}
          onOpenRulesModal={onOpenRulesModal}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /view rules/i }));
      expect(onOpenRulesModal).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * The plan on the field (plan-visible spec): a labelled two-way switch,
   * "Kokoonpano | Vaihdot", above the pitch whenever the match has a plan
   * (the ONE has-a-plan test, useGamePlan). The field opens on the plan view:
   * the same discs and sideline with the plan layer on top. Not persisted,
   * hidden on the tactics board and on a finished match.
   * @critical
   */
  describe('Plan view switch', () => {
    const SUB_SLOTS = [{ positionLabel: 'LM', relX: 0.96, relY: 0.5 }];
    const STARTER = TestFixtures.players.fieldPlayer({ id: 'leo', name: 'Leo', relX: 0.25, relY: 0.5 });
    const WAITING_SUB = TestFixtures.players.fieldPlayer({ id: 'tomas', name: 'Tomas', relX: 0.96, relY: 0.5 });
    const PLAN = {
      hasPlan: true,
      plan: null,
      planGameId: null,
      subs: [{ id: 'a', timeSeconds: 600, slotId: 's', positionLabel: 'LM', inPlayerId: 'tomas', outPlayerId: 'leo' }],
    };
    const withPlan = (session: Partial<typeof initialGameSessionStatePlaceholder> = {}) => {
      const base = baseProps();
      return {
        ...base,
        currentGameId: 'game-1',
        availablePlayers: [STARTER, WAITING_SUB],
        gameSessionState: {
          ...base.gameSessionState,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 15,
          selectedPlayerIds: ['leo', 'tomas'],
          ...session,
        },
        fieldVM: {
          ...base.fieldVM,
          playersOnField: [STARTER, WAITING_SUB],
          subSlots: SUB_SLOTS,
          formationSnapPoints: [{ relX: 0.25, relY: 0.5 }],
        },
      };
    };
    const layer = () => fieldProps().planLayer as PlanLayer | undefined;

    beforeEach(() => {
      mockGamePlan = { state: 'ready', lookup: { ...PLAN, plan: null } };
    });
    afterEach(() => {
      mockSoccerFieldRender.mockClear();
    });

    it('is not there when the match has no plan', () => {
      mockGamePlan = { state: 'none', lookup: null };
      render(<FieldContainer {...withPlan()} />);
      expect(screen.queryByTestId('plan-view-bar')).not.toBeInTheDocument();
      expect(layer()).toBeUndefined();
    });

    it('shows nothing while the plan lookup runs', () => {
      mockGamePlan = { state: 'loading', lookup: null };
      render(<FieldContainer {...withPlan()} />);
      expect(screen.queryByTestId('plan-view-bar')).not.toBeInTheDocument();
    });

    it('opens on the plan: the same discs and sideline, plus the layer and its legend', () => {
      render(<FieldContainer {...withPlan()} />);
      expect(screen.getByTestId('plan-view-plan')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('plan-view-plan')).toHaveTextContent('Substitutions');
      expect(screen.getByTestId('plan-view-lineup')).toHaveTextContent('Lineup');
      expect(fieldProps().players).toEqual([STARTER, WAITING_SUB]);
      expect(fieldProps().subSlots).toEqual(SUB_SLOTS);
      expect(layer()!.chips.get('leo')!.minutes).toBe(10);
      expect(layer()!.chips.get('tomas')!.minutes).toBe(20);
      expect(layer()!.positions[0].turns.map((t) => t.name)).toEqual(['Tomas']);
      expect(screen.getByTestId('plan-legend')).toHaveTextContent('planned playing time');
      expect(screen.getByTestId('plan-legend')).not.toHaveTextContent('in this match');
    });

    it('switches to the plain lineup and back', () => {
      render(<FieldContainer {...withPlan()} />);
      fireEvent.click(screen.getByTestId('plan-view-lineup'));
      expect(screen.getByTestId('plan-view-lineup')).toHaveAttribute('aria-pressed', 'true');
      expect(layer()).toBeUndefined();
      expect(screen.queryByTestId('plan-legend')).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('plan-view-plan'));
      expect(layer()).toBeDefined();
    });

    it('opens on the plan again after a remount (no memory)', () => {
      const { unmount } = render(<FieldContainer {...withPlan()} />);
      fireEvent.click(screen.getByTestId('plan-view-lineup'));
      unmount();
      render(<FieldContainer {...withPlan()} />);
      expect(screen.getByTestId('plan-view-plan')).toHaveAttribute('aria-pressed', 'true');
    });

    it('names this match on a day plan', () => {
      mockGamePlan = {
        state: 'ready',
        lookup: { ...PLAN, plan: { games: [{ id: 'g1' }, { id: 'g2' }] } as unknown as PlaytimePlan, planGameId: 'g2' },
      };
      render(<FieldContainer {...withPlan()} />);
      expect(screen.getByTestId('plan-legend')).toHaveTextContent('planned playing time in this match');
    });

    it('is hidden on the tactics board', () => {
      const props = withPlan();
      render(<FieldContainer {...props} fieldVM={{ ...props.fieldVM, isTacticsBoardView: true }} />);
      expect(screen.queryByTestId('plan-view-bar')).not.toBeInTheDocument();
      expect(layer()).toBeUndefined();
    });

    /** Planned minutes on a finished match would read as measured time. */
    it('is hidden on a finished match', () => {
      render(<FieldContainer {...withPlan({ gameStatus: 'gameEnd' })} />);
      expect(screen.queryByTestId('plan-view-bar')).not.toBeInTheDocument();
      expect(layer()).toBeUndefined();
    });

    /** @critical L4 - hand subs after kick-off never change the planned chips. */
    it('freezes the chips at kick-off', () => {
      const props = withPlan();
      const { rerender } = render(<FieldContainer {...props} />);
      expect(layer()!.chips.get('tomas')!.minutes).toBe(20);
      // Kick-off, then the coach swaps the two by hand.
      const swapped = [
        { ...STARTER, relX: 0.96, relY: 0.5 },
        { ...WAITING_SUB, relX: 0.25, relY: 0.5 },
      ];
      rerender(
        <FieldContainer
          {...props}
          gameSessionState={{ ...props.gameSessionState, gameStatus: 'inProgress' }}
          timerVM={{ ...props.timerVM, timeElapsedInSeconds: 120 }}
          fieldVM={{ ...props.fieldVM, playersOnField: swapped }}
        />,
      );
      expect(layer()!.chips.get('tomas')!.minutes).toBe(20);
      expect(layer()!.chips.get('leo')!.minutes).toBe(10);
      // Tomas is on: his turn has dropped off.
      expect(layer()!.positions[0].turns).toEqual([]);
    });
  });
});
