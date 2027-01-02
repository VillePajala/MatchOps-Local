import { render, screen, fireEvent, act } from '@testing-library/react';
// The assessment setting is on here: these tests assert the handlers are wired.
jest.mock('@/hooks/useAssessmentsEnabled', () => ({ useAssessmentsEnabled: () => true }));
// The ONE has-a-plan lookup (useGamePlan); no plan unless a test sets one.
const NO_PLAN = {
  state: 'none' as const,
  lookup: { hasPlan: false, plan: null, planGameId: null, subs: [] as unknown[], incomplete: false },
};
let mockGamePlan: { state: 'loading' | 'none' | 'ready'; lookup: unknown } = NO_PLAN;
jest.mock('@/hooks/useGamePlan', () => ({ useGamePlan: () => mockGamePlan }));
const mockPlanned = (subs: unknown[]) => ({
  state: 'ready' as const,
  lookup: { hasPlan: true, plan: null, planGameId: null, subs, incomplete: false },
});
const mockSetIsPlaytimePlannerOpen = jest.fn();
// The props the field was last drawn with, for asserting what each view shows.
const mockSoccerFieldRender = jest.fn();
const fieldProps = (): Record<string, unknown> => mockSoccerFieldRender.mock.calls.at(-1)?.[0] ?? {};
import { useState, type ReactNode } from 'react';
import { FieldContainer } from './FieldContainer';
import { setMatchOffline } from '@/components/noticeStore';
import type { PlanLayer } from '@/utils/playtimePlanner/planLayer';
import { initialGameSessionStatePlaceholder } from '@/hooks/useGameSessionReducer';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { TestFixtures } from '../../../../tests/fixtures';

jest.mock('@/components/TimerOverlay', () => {
  const TimerOverlay = ({
    onSubstitutionMade, showSubTimer, hasPlan, subAlertLevel, onShowSubTimerChange, onOpenPlanner,
    plannedAlertLevel, plannedSubGroup, plannedSubsEarlier, onPlannedSubSkip, onPlannedSubMake,
  }: {
    plannedAlertLevel?: string;
    plannedSubGroup?: { timeSeconds: number; status: string } | null;
    plannedSubsEarlier?: number;
    onPlannedSubSkip?: () => void;
    onPlannedSubMake?: () => void;
    onSubstitutionMade?: () => void;
    showSubTimer?: boolean;
    hasPlan?: boolean;
    subAlertLevel?: string;
    onShowSubTimerChange?: (show: boolean) => void;
    onOpenPlanner?: () => void;
  }) => (
    <div
      data-testid="timer-overlay"
      data-show-sub-timer={String(showSubTimer)}
      data-has-plan={String(hasPlan)}
      data-sub-alert={subAlertLevel}
      data-planned-alert={plannedAlertLevel}
      data-planned={plannedSubGroup ? `${plannedSubGroup.timeSeconds} ${plannedSubGroup.status}` : 'none'}
      data-planned-earlier={plannedSubsEarlier}
    >
      {onPlannedSubSkip && <button type="button" onClick={onPlannedSubSkip}>planned skip</button>}
      <button type="button" onClick={onSubstitutionMade}>mark sub</button>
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
const mockDismissToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({
  useToast: () => ({
    showToast: mockShowToast,
    dismissToast: mockDismissToast,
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
  onWentToOvertimeChange: jest.fn(),
  onShootoutKicksChange: jest.fn(),
  onWentToPenaltiesChange: jest.fn(),
  timerInteractions: {
    toggleLargeOverlay: jest.fn(),
    quickGoal: jest.fn(),
    onOpenPlayerAssessmentModal: jest.fn(),
    logOpponentGoal: jest.fn(),
    substitutionMade: jest.fn((): (() => void) => () => {}),
    setSubInterval: jest.fn(),
    startPauseTimer: jest.fn(),
    resetTimer: jest.fn(),
  },
});

describe('FieldContainer', () => {
  afterEach(() => {
    mockGamePlan = NO_PLAN;
    localStorage.clear();
  });

  describe('offline in the match', () => {
    afterEach(() => act(() => setMatchOffline(false)));

    /** The line comes and goes over the match: nothing else changes. @critical */
    it.each([
      ['the field', false, 'field'],
      ['the big clock', true, 'clock'],
    ])('on %s the line shows without changing anything else', (_name, showLargeTimerOverlay, place) => {
      const base = baseProps();
      const { container } = render(
        <FieldContainer {...base} timerVM={{ ...base.timerVM, showLargeTimerOverlay }} />,
      );
      const before = container.innerHTML;
      expect(screen.queryByTestId('offline-grace-banner')).toBeNull();

      act(() => setMatchOffline(true));
      const line = screen.getByTestId('offline-grace-banner');
      expect(line).toHaveAttribute('data-place', place);
      expect(line).toHaveClass('pointer-events-none');
      expect(container.innerHTML.replace(line.outerHTML, '')).toBe(before);

      act(() => setMatchOffline(false));
      expect(container.innerHTML).toBe(before);
    });
  });

  describe('one sub mechanism by default, per game', () => {
    const liveGame = (gameId = 'game_1', subAlertLevel: 'none' | 'warning' | 'due' = 'due') => ({
      ...baseProps(),
      currentGameId: gameId,
      timerVM: { ...baseProps().timerVM, showLargeTimerOverlay: true, subAlertLevel },
    });
    const overlay = () => screen.getByTestId('timer-overlay');
    const ANY_CHANGE = { id: 'a', timeSeconds: 600, slotId: 's', positionLabel: 'LM', inPlayerId: 'noel', outPlayerId: 'leo' };

    /**
     * The visibility matrix: plan / no plan x the per-game switch, the same in
     * both layouts.
     * @critical
     */
    it.each([
      { plan: true, choice: undefined, shown: false },
      { plan: true, choice: true, shown: true },
      { plan: false, choice: undefined, shown: true },
      { plan: false, choice: false, shown: false },
    ])('plan $plan, switch $choice -> sub reminder on $shown', ({ plan, choice, shown }) => {
      mockGamePlan = plan ? mockPlanned([ANY_CHANGE]) : NO_PLAN;
      if (choice !== undefined) {
        localStorage.setItem('matchops_sub_timer_visibility', JSON.stringify({ game_1: choice }));
      }
      render(<FieldContainer {...liveGame()} />);
      expect(overlay()).toHaveAttribute('data-show-sub-timer', String(shown));
      expect(overlay()).toHaveAttribute('data-has-plan', String(plan));
      // A hidden sub timer raises no sub alerts on the clock.
      expect(overlay()).toHaveAttribute('data-sub-alert', shown ? 'due' : 'none');
    });

    it('decides nothing while the schedule is still loading (no flash of either)', () => {
      mockGamePlan = { state: 'loading', lookup: null };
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
      mockGamePlan = mockPlanned([ANY_CHANGE]);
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

    it('opens the planner from the timer, and offers no switch without a saved game', () => {
      const { unmount } = render(<FieldContainer {...liveGame()} />);
      fireEvent.click(screen.getByRole('button', { name: 'make plan' }));
      expect(mockSetIsPlaytimePlannerOpen).toHaveBeenCalledWith(true);
      unmount();
      render(<FieldContainer {...liveGame(DEFAULT_GAME_ID)} />);
      expect(screen.queryByRole('button', { name: 'switch on' })).not.toBeInTheDocument();
    });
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

  /**
   * The timer's card and the clock's colour (r4): the same state as the field's,
   * from the real planLayer - nothing of the plan is mocked but the stored subs.
   * @critical
   */
  describe('the planned change in the timer (C5)', () => {
    const disc = (id: string, relX: number) =>
      TestFixtures.players.fieldPlayer({ id, name: id, nickname: undefined, relX, relY: 0.5 });
    const start = [disc('Leo', 0.25), disc('Eemi', 0.75), disc('Noel', 0.96), disc('Aino', 0.97)];
    const change = (id: string, timeSeconds: number, positionLabel: string, inPlayerId: string, outPlayerId: string) => ({
      id, timeSeconds, slotId: `slot-${positionLabel}`, positionLabel, inPlayerId, outPlayerId,
    });
    const LM_10 = change('a', 600, 'LM', 'Noel', 'Leo');
    const RM_12 = change('b', 720, 'RM', 'Aino', 'Eemi');
    const live = (elapsed: number, over: { applyPlannedSubs?: jest.Mock; discs?: typeof start; gameId?: string; isGameApplied?: boolean } = {}) => {
      const base = baseProps();
      return {
        ...base,
        currentGameId: over.gameId ?? 'game_1',
        isGameApplied: over.isGameApplied,
        availablePlayers: start,
        gameSessionState: {
          ...base.gameSessionState,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 15,
          gameStatus: 'inProgress' as const,
          selectedPlayerIds: start.map((d) => d.id),
        },
        timerVM: { ...base.timerVM, timeElapsedInSeconds: elapsed, showLargeTimerOverlay: true },
        fieldVM: {
          ...base.fieldVM,
          playersOnField: over.discs ?? start,
          formationSnapPoints: [{ relX: 0.25, relY: 0.5 }, { relX: 0.75, relY: 0.5 }],
        },
        interactions: {
          ...base.interactions,
          players: { ...base.interactions.players, applyPlannedSubs: over.applyPlannedSubs ?? jest.fn(() => true) },
        },
      };
    };
    const card = () => screen.getByTestId('timer-overlay').getAttribute('data-planned');
    const alert = () => screen.getByTestId('timer-overlay').getAttribute('data-planned-alert');
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    /** The match screen with discs that really move, as "Make the sub" moves them. */
    const Played = ({ elapsed, apply }: { elapsed: number; apply: jest.Mock }) => {
      const [discs, setDiscs] = useState(start);
      const applyPlannedSubs = jest.fn((pairs: Array<{ inPlayerId: string; outPlayerId: string }>, onUndone?: () => void) => {
        setDiscs((now) => pairs.reduce((list, { inPlayerId, outPlayerId }) => {
          const x = (id: string) => list.find((d) => d.id === id)!.relX;
          return list.map((d) => (d.id === inPlayerId ? { ...d, relX: x(outPlayerId) } : d.id === outPlayerId ? { ...d, relX: x(inPlayerId) } : d));
        }, now));
        apply(pairs, () => { setDiscs(start); onUndone?.(); });
        return true;
      });
      return <FieldContainer {...live(elapsed, { applyPlannedSubs, discs })} timerInteractions={timerInteractions} />;
    };
    const timerInteractions = baseProps().timerInteractions;
    let now = 0;

    beforeEach(() => {
      now = 1_000_000;
      mockShowToast.mockReset();
      mockDismissToast.mockReset();
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      mockGamePlan = mockPlanned([LM_10, RM_12]);
    });
    afterEach(() => {
      jest.mocked(Date.now).mockRestore();
    });

    it('is quiet until the last minute, orange in it and red from the exact second on', () => {
      const { rerender } = render(<FieldContainer {...live(539)} />);
      expect([card(), alert()]).toEqual(['600 planned', 'none']);
      rerender(<FieldContainer {...live(540)} />);
      expect([card(), alert()]).toEqual(['600 next', 'warning']);
      rerender(<FieldContainer {...live(600)} />);
      expect([card(), alert()]).toEqual(['600 late', 'due']);
      // Not made: it stays, a minute later and more.
      rerender(<FieldContainer {...live(700)} />);
      expect([card(), alert()]).toEqual(['600 late', 'due']);
    });

    it('"Make the sub" moves the open pairs, keeps the timer open and goes on to the next change', () => {
      const apply = jest.fn();
      render(<Played elapsed={600} apply={apply} />);
      press('planned make');
      expect(apply).toHaveBeenCalledWith(
        [expect.objectContaining({ inPlayerId: 'Noel', outPlayerId: 'Leo' })], expect.any(Function),
      );
      expect([card(), alert()]).toEqual(['720 planned', 'none']);
      expect(timerInteractions.toggleLargeOverlay).not.toHaveBeenCalled();
    });

    it('the undo opens the change again', () => {
      const apply = jest.fn();
      render(<Played elapsed={600} apply={apply} />);
      press('planned make');
      expect(card()).toBe('720 planned');
      act(() => (apply.mock.calls[0][1] as () => void)());
      expect([card(), alert()]).toEqual(['600 late', 'due']);
    });

    /** Tapping on must not make the change after it as well; a press on what the coach has read must. */
    it.each([
      ['a double tap', [80]],
      ['a second tap a little later', [850]],
      ['five quick taps', [250, 250, 250, 250]],
      ['ten quick taps', Array.from({ length: 9 }, () => 250)],
    ])('%s makes one change, and the next one can be made after reading it', (_what, gaps) => {
      mockGamePlan = mockPlanned([LM_10, { ...RM_12, timeSeconds: 630 }]);
      const apply = jest.fn();
      render(<Played elapsed={600} apply={apply} />);
      press('planned make');
      expect(card()).toBe('630 next');
      gaps.forEach((gap) => {
        now += gap;
        press('planned make');
      });
      expect(apply).toHaveBeenCalledTimes(1);
      now += 1200;
      press('planned make');
      expect(apply).toHaveBeenCalledTimes(2);
    });

    it('a press meant for a change that has just given way to the next one does nothing', () => {
      mockGamePlan = mockPlanned([LM_10, RM_12]);
      const apply = jest.fn();
      const { rerender } = render(<Played elapsed={719} apply={apply} />);
      expect(card()).toBe('600 late');
      rerender(<Played elapsed={720} apply={apply} />);
      expect(card()).toBe('720 late');
      now += 300;
      press('planned make');
      expect(apply).not.toHaveBeenCalled();
      now += 1000;
      press('planned make');
      expect(apply).toHaveBeenCalledTimes(1);
    });

    /** The newest notice with these words: its undo, as the coach would press it. */
    const undoOf = (message: string) => {
      const call = mockShowToast.mock.calls.filter(([text]) => text === message).at(-1);
      return () => act(() => (call?.[2] as { action: { onClick: () => void } }).action.onClick());
    };

    it('"Skip" goes on to the next change, also after a reload, and its undo brings it back', () => {
      const first = render(<FieldContainer {...live(600)} />);
      press('planned skip');
      expect(card()).toBe('720 planned');
      expect(mockShowToast).toHaveBeenLastCalledWith('Sub skipped', 'info', expect.objectContaining({ durationMs: 5000 }));
      undoOf('Sub skipped')();
      expect([card(), alert()]).toEqual(['600 late', 'due']);
      now += 1300;
      press('planned skip');
      first.unmount();
      render(<FieldContainer {...live(605)} />);
      expect(card()).toBe('720 planned');
      expect(timerInteractions.substitutionMade).not.toHaveBeenCalled();
    });

    it('"Make the sub" with nobody to move is openly a skip', () => {
      render(<FieldContainer {...live(600, { applyPlannedSubs: jest.fn(() => false) })} />);
      press('planned make');
      expect(card()).toBe('720 planned');
      undoOf('Sub skipped')();
      expect(card()).toBe('600 late');
    });

    /** The row under the clock: only the time restarts, and each notice undoes its own press. */
    it('"Restart sub timer" restarts the time, leaves the plan alone, and has its own undo', () => {
      const undoSub = jest.fn();
      const props = live(600);
      props.timerInteractions.substitutionMade.mockReturnValue(undoSub);
      render(<FieldContainer {...props} />);
      press('mark sub');
      expect(props.timerInteractions.substitutionMade).toHaveBeenCalledTimes(1);
      expect(card()).toBe('600 late');
      press('planned skip');
      undoOf('Sub timer restarted')();
      expect(undoSub).toHaveBeenCalledTimes(1);
      expect(card()).toBe('720 planned');
    });

    it('a double tap on "Restart sub timer" marks one', () => {
      const props = live(600);
      render(<FieldContainer {...props} />);
      press('mark sub');
      now += 300;
      press('mark sub');
      expect(props.timerInteractions.substitutionMade).toHaveBeenCalledTimes(1);
      now += 700;
      press('mark sub');
      expect(props.timerInteractions.substitutionMade).toHaveBeenCalledTimes(2);
    });

    it('takes its notices down when the match closes or changes', () => {
      mockShowToast.mockReturnValueOnce('t1').mockReturnValueOnce('t2');
      const { rerender, unmount } = render(<FieldContainer {...live(600)} />);
      press('mark sub');
      rerender(<FieldContainer {...live(600, { gameId: 'game_2' })} />);
      expect(mockDismissToast).toHaveBeenCalledWith('t1');
      now += 1000;
      press('mark sub');
      unmount();
      expect(mockDismissToast).toHaveBeenCalledWith('t2');
    });

    it('a change made by hand on the field is made in the timer too', () => {
      const { rerender } = render(<FieldContainer {...live(590)} />);
      const byHand = [{ ...start[0], relX: 0.96 }, start[1], { ...start[2], relX: 0.25 }, start[3]];
      rerender(<FieldContainer {...live(591, { discs: byHand })} />);
      expect([card(), alert()]).toEqual(['720 planned', 'none']);
    });

    it('shows the latest late change first and counts the older ones', () => {
      render(<FieldContainer {...live(730)} />);
      expect([card(), alert()]).toEqual(['720 late', 'due']);
      expect(screen.getByTestId('timer-overlay')).toHaveAttribute('data-planned-earlier', '1');
    });

    it('keeps going when the field layer is switched off', () => {
      render(<FieldContainer {...live(600)} />);
      fireEvent.click(screen.getByRole('switch', { name: 'Substitutions' }));
      expect([card(), alert()]).toEqual(['600 late', 'due']);
    });

    /**
     * While a match loads, the id is already the new game's but the clock and the
     * discs are the old one's: nothing may be read or remembered from that mix.
     */
    it('reads nothing until the match on screen is the one the plan is for', () => {
      const played = [{ ...start[0], relX: 0.96 }, start[1], { ...start[2], relX: 0.25 }, start[3]];
      const { rerender } = render(<FieldContainer {...live(900, { discs: played, gameId: 'game_2', isGameApplied: false })} />);
      expect(card()).toBe('none');
      rerender(<FieldContainer {...live(0, { gameId: 'game_2', isGameApplied: true })} />);
      expect([card(), alert()]).toEqual(['600 planned', 'none']);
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
      // Dragged: the bench player already stands on the pitch, their starting place says it is a sub.
      const origin = { relX: 0.96, relY: 0.3 };
      act(() => (fieldProps().onPlayersSwap as (a: string, b: string, o: unknown) => void)('bench', 'field', origin));
      expect(props.interactions.players.swap).toHaveBeenCalledWith('bench', 'field', origin);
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
   * The plan's changes on the field and their switch ("Plan on the field",
   * round 3): one round button, first in the tool row, on by default while the
   * match has changes left to show.
   * @critical
   */
  describe('Plan switch', () => {
    const LEO = TestFixtures.players.fieldPlayer({ id: 'leo', name: 'Leo', nickname: undefined, relX: 0.25, relY: 0.5 });
    const NOEL = TestFixtures.players.fieldPlayer({ id: 'noel', name: 'Noel', nickname: undefined, relX: 0.96, relY: 0.5 });
    const CHANGE = { id: 'a', timeSeconds: 600, slotId: 's', positionLabel: 'LM', inPlayerId: 'noel', outPlayerId: 'leo' };
    type Session = Partial<typeof initialGameSessionStatePlaceholder>;
    const withPlan = (session: Session = {}, elapsed = 0, gameId = 'game-1') => {
      const base = baseProps();
      return {
        ...base,
        currentGameId: gameId,
        onOpenRulesModal: jest.fn(),
        availablePlayers: [LEO, NOEL],
        gameSessionState: {
          ...base.gameSessionState,
          numberOfPeriods: 2 as const,
          periodDurationMinutes: 15,
          selectedPlayerIds: ['leo', 'noel'],
          ...session,
        },
        timerVM: { ...base.timerVM, timeElapsedInSeconds: elapsed },
        fieldVM: {
          ...base.fieldVM,
          playersOnField: [LEO, NOEL],
          formationSnapPoints: [{ relX: 0.25, relY: 0.5 }],
        },
      };
    };
    const layer = () => fieldProps().planLayer as PlanLayer | undefined;
    const theSwitch = () => screen.queryByRole('switch', { name: 'Substitutions' });

    beforeEach(() => {
      mockGamePlan = mockPlanned([CHANGE]);
    });
    afterEach(() => {
      mockSoccerFieldRender.mockClear();
    });

    it('opens on, first of the tools, with the changes on the field', () => {
      render(<FieldContainer {...withPlan()} />);
      expect(theSwitch()).toHaveAttribute('aria-checked', 'true');
      const tools = theSwitch()!.parentElement!.querySelectorAll('button');
      expect(tools[0]).toBe(theSwitch());
      expect(tools.length).toBeGreaterThan(2);
      expect(layer()!.positions[0].turns.map((t) => t.name)).toEqual(['Noel']);
    });

    it('switches off and on again; the position names have no button of their own', () => {
      render(<FieldContainer {...withPlan()} />);
      expect(screen.queryByRole('button', { name: /position labels/i })).not.toBeInTheDocument();
      fireEvent.click(theSwitch()!);
      expect(theSwitch()).toHaveAttribute('aria-checked', 'false');
      expect(layer()).toBeUndefined();
      fireEvent.click(theSwitch()!);
      expect(theSwitch()).toHaveAttribute('aria-checked', 'true');
      expect(layer()).toBeDefined();
    });

    it('stays off for that match, also after leaving the match screen, and only for that one', () => {
      const { unmount } = render(<FieldContainer {...withPlan()} />);
      fireEvent.click(theSwitch()!);
      unmount();
      const { rerender } = render(<FieldContainer {...withPlan()} />);
      expect(theSwitch()).toHaveAttribute('aria-checked', 'false');
      rerender(<FieldContainer {...withPlan({}, 0, 'game-2')} />);
      expect(theSwitch()).toHaveAttribute('aria-checked', 'true');
      rerender(<FieldContainer {...withPlan()} />);
      expect(theSwitch()).toHaveAttribute('aria-checked', 'false');
    });

    it.each<[string, () => ReturnType<typeof withPlan>]>([
      ['no plan', () => { mockGamePlan = NO_PLAN; return withPlan(); }],
      ['the plan still loading', () => { mockGamePlan = { state: 'loading', lookup: null }; return withPlan(); }],
      ['a plan without changes', () => { mockGamePlan = mockPlanned([]); return withPlan(); }],
      ['a finished match', () => withPlan({ gameStatus: 'gameEnd' }, 1800)],
      ['extra time', () => withPlan({ gameStatus: 'inProgress', currentPeriod: 3, extraTimePeriods: 1, extraTimeMinutes: 5 }, 1810)],
      ['the tactics board', () => { const props = withPlan(); return { ...props, fieldVM: { ...props.fieldVM, isTacticsBoardView: true } }; }],
      ['a change only for a player outside the squad', () => withPlan({ selectedPlayerIds: ['leo'] })],
    ])('is not there with %s: the normal field', (_case, props) => {
      render(<FieldContainer {...props()} />);
      expect(theSwitch()).not.toBeInTheDocument();
      expect(layer()).toBeUndefined();
    });

    it('goes when the last change is made', () => {
      const props = withPlan({ gameStatus: 'inProgress' }, 605);
      const { rerender } = render(<FieldContainer {...props} />);
      expect(layer()!.positions[0].turns[0].status).toBe('late');
      const swapped = [{ ...LEO, relX: 0.96 }, { ...NOEL, relX: 0.25 }];
      rerender(<FieldContainer {...props} fieldVM={{ ...props.fieldVM, playersOnField: swapped }} />);
      expect(theSwitch()).not.toBeInTheDocument();
    });

    /** @critical a late change can always be cleared in the timer view. */
    it('lets go of a late change the coach confirms in the timer view, also after a reload', () => {
      const live = withPlan({ gameStatus: 'inProgress' }, 630);
      const props = { ...live, timerVM: { ...live.timerVM, showLargeTimerOverlay: true } };
      const { unmount } = render(<FieldContainer {...props} />);
      expect(theSwitch()).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'planned skip' }));
      expect(theSwitch()).not.toBeInTheDocument();
      unmount();
      render(<FieldContainer {...withPlan({ gameStatus: 'inProgress' }, 700)} />);
      expect(theSwitch()).not.toBeInTheDocument();
    });
  });
});
