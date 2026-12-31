/**
 * Tests for useGameTimer.ts - Game timer management hook
 * @critical - Controls game timing, period transitions, substitution alerts
 *
 * Tests cover:
 * - Timer start/pause/reset functionality
 * - Period transitions (start period, end period, end game)
 * - Substitution interval acknowledgment
 * - Timer persistence and restore
 * - Edge cases (already running, not started, etc.)
 */

import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { useGameTimer } from '../useGameTimer';
import { GameSessionState, GameSessionAction, gameSessionReducer } from '../useGameSessionReducer';
import { setRecordingSessionActive } from '@/utils/recordingSessionSignal';
import { readTimerAnchor, writeTimerAnchor } from '@/utils/timerAnchor';
import { isMatchLive } from '@/utils/matchTimerSignal';

// Mock storage module
jest.mock('@/utils/storage', () => ({
  setStorageJSON: jest.fn().mockResolvedValue(undefined),
  getStorageJSON: jest.fn().mockResolvedValue(null),
  removeStorageItem: jest.fn().mockResolvedValue(undefined),
}));

// Mock timerStateManager (now uses DataStore internally)
jest.mock('@/utils/timerStateManager', () => ({
  saveTimerState: jest.fn().mockResolvedValue(undefined),
  loadTimerState: jest.fn().mockResolvedValue(null),
  clearTimerState: jest.fn().mockResolvedValue(undefined),
}));

// Mock useWakeLock (shared spy so the hold/release policy is assertable)
const mockSyncWakeLock = jest.fn();
jest.mock('../useWakeLock', () => ({
  useWakeLock: () => ({
    syncWakeLock: mockSyncWakeLock,
    isSupported: true,
    isActive: false,
    error: null,
  }),
}));

// Mock usePrecisionTimer
const mockGetCurrentTime = jest.fn().mockReturnValue(0);
jest.mock('../usePrecisionTimer', () => ({
  usePrecisionTimer: ({ onTick, isRunning, startTime }: {
    onTick: (elapsed: number) => void;
    isRunning: boolean;
    startTime: number;
  }) => {
    // Simulate timer ticks when running
    const intervalRef = React.useRef<NodeJS.Timeout | null>(null);
    const timeRef = React.useRef(startTime);

    React.useEffect(() => {
      if (isRunning) {
        timeRef.current = startTime;
        intervalRef.current = setInterval(() => {
          timeRef.current += 1;
          onTick(timeRef.current);
        }, 100);
      } else {
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
          intervalRef.current = null;
        }
      }
      return () => {
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
        }
      };
    }, [isRunning, startTime, onTick]);

    return {
      getCurrentTime: () => timeRef.current,
      // Mirror the real reanchor: snap to the given elapsed and fire onTick so
      // the reducer clock updates (or the period ends) immediately.
      reanchor: (newElapsed: number) => {
        timeRef.current = newElapsed;
        onTick(Math.floor(newElapsed));
      },
    };
  },
}));

// Mock logger
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    log: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

describe('useGameTimer', () => {
  // Helper to create initial state
  const createInitialState = (overrides: Partial<GameSessionState> = {}): GameSessionState => ({
    teamName: 'Test Team',
    opponentName: 'Opponent',
    gameDate: '2025-01-15',
    homeScore: 0,
    awayScore: 0,
    gameNotes: '',
    homeOrAway: 'home',
    numberOfPeriods: 2,
    periodDurationMinutes: 15,
    currentPeriod: 1,
    gameStatus: 'notStarted',
    selectedPlayerIds: [],
    gamePersonnel: [],
    seasonId: '',
    tournamentId: '',
    gameLocation: '',
    gameTime: '',
    demandFactor: 1,
    gameEvents: [],
    timeElapsedInSeconds: 0,
    startTimestamp: null,
    isTimerRunning: false,
    subIntervalMinutes: 5,
    nextSubDueTimeSeconds: 300,
    subAlertLevel: 'none',
    lastSubConfirmationTimeSeconds: 0,
    completedIntervalDurations: [],
    showPlayerNames: true,
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockGetCurrentTime.mockReturnValue(0);
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: false,
    });
  });

  afterEach(() => {
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: false,
    });
    jest.useRealTimers();
  });

  // ============================================
  // Basic initialization
  // ============================================
  describe('initialization', () => {
    it('should return initial timer state', () => {
      const initialState = createInitialState();

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      expect(result.current.timeElapsedInSeconds).toBe(0);
      expect(result.current.isTimerRunning).toBe(false);
      expect(result.current.nextSubDueTimeSeconds).toBe(300);
      expect(result.current.subAlertLevel).toBe('none');
      expect(result.current.lastSubConfirmationTimeSeconds).toBe(0);
    });

    it('should expose timer control functions', () => {
      const initialState = createInitialState();

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      expect(typeof result.current.startPause).toBe('function');
      expect(typeof result.current.reset).toBe('function');
      expect(typeof result.current.ackSubstitution).toBe('function');
      expect(typeof result.current.setSubInterval).toBe('function');
    });
  });

  // ============================================
  // Screen wake lock policy (Kirjuri PR 0)
  // ============================================
  describe('screen wake lock', () => {
    afterEach(() => {
      setRecordingSessionActive(false);
    });

    const renderWith = (overrides: Partial<GameSessionState>) =>
      renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, createInitialState(overrides));
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

    it('is released before the game starts', () => {
      renderWith({ gameStatus: 'notStarted' });
      expect(mockSyncWakeLock).toHaveBeenLastCalledWith(false);
    });

    /**
     * @critical - Half-time is when the coach dictates; the old policy
     * (running clock only) dropped the lock exactly then.
     */
    it('is held at half-time (periodEnd) even though the clock is stopped', () => {
      renderWith({ gameStatus: 'periodEnd', currentPeriod: 1, timeElapsedInSeconds: 900 });
      expect(mockSyncWakeLock).toHaveBeenLastCalledWith(true);
    });

    it('is held during an in-play pause', () => {
      renderWith({ gameStatus: 'inProgress', isTimerRunning: false, timeElapsedInSeconds: 100 });
      expect(mockSyncWakeLock).toHaveBeenLastCalledWith(true);
    });

    it('is released after full time', () => {
      renderWith({ gameStatus: 'gameEnd', timeElapsedInSeconds: 1800 });
      expect(mockSyncWakeLock).toHaveBeenLastCalledWith(false);
    });

    it('is held while a recording session is armed, whatever the game status', () => {
      renderWith({ gameStatus: 'notStarted' });
      expect(mockSyncWakeLock).toHaveBeenLastCalledWith(false);
      act(() => {
        setRecordingSessionActive(true);
      });
      expect(mockSyncWakeLock).toHaveBeenLastCalledWith(true);
      act(() => {
        setRecordingSessionActive(false);
      });
      expect(mockSyncWakeLock).toHaveBeenLastCalledWith(false);
    });
  });

  // ============================================
  // startPause functionality
  // ============================================
  describe('startPause', () => {
    /**
     * Review 4.31: ending a period early moves the clock to the period end (the next
     * period starts there anyway), stops the clock and drops the recovery anchor; on
     * the last period it is full time. Nothing happens outside play.
     * @critical
     */
    describe('endPeriodNow (review 4.31)', () => {
      beforeEach(() => window.localStorage.clear());
      const render = (overrides: Partial<GameSessionState>) => renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, createInitialState(overrides));
        return { timer: useGameTimer({ state, dispatch, currentGameId: 'game-1' }), state };
      });

      it('ends period 1 at its end, stopped, anchor cleared', () => {
        writeTimerAnchor('game-1', 522);
        const { result } = render({ gameStatus: 'inProgress', isTimerRunning: true, startTimestamp: Date.now(), currentPeriod: 1, numberOfPeriods: 2, periodDurationMinutes: 20, timeElapsedInSeconds: 522 });
        act(() => { result.current.timer.endPeriodNow(); });
        expect(result.current.state.gameStatus).toBe('periodEnd');
        expect(result.current.state.timeElapsedInSeconds).toBe(1200);
        expect(result.current.state.isTimerRunning).toBe(false);
        expect(result.current.state.periodEndedManually).toBe(true); // a length edit keeps it ended
        expect(readTimerAnchor('game-1')).toBeNull();
      });

      it('on the last period it is full time', () => {
        const { result } = render({ gameStatus: 'inProgress', isTimerRunning: false, currentPeriod: 2, numberOfPeriods: 2, periodDurationMinutes: 20, timeElapsedInSeconds: 2300 });
        act(() => { result.current.timer.endPeriodNow(); });
        expect(result.current.state.gameStatus).toBe('gameEnd');
        expect(result.current.state.timeElapsedInSeconds).toBe(2400);
      });

      it('does nothing outside play (before kick-off)', () => {
        const { result } = render({ gameStatus: 'notStarted', currentPeriod: 1, numberOfPeriods: 2, periodDurationMinutes: 20, timeElapsedInSeconds: 0 });
        act(() => { result.current.timer.endPeriodNow(); });
        expect(result.current.state.gameStatus).toBe('notStarted');
        expect(result.current.state.timeElapsedInSeconds).toBe(0);
      });
    });

    /**
     * Review 4.24: a live match - started and not finished, clock running or not - is
     * published so the long-background reload leaves it alone.
     * @critical
     */
    it.each([
      ['half-time', { gameStatus: 'periodEnd', currentPeriod: 1, timeElapsedInSeconds: 900 }, true],
      ['paused mid-period', { gameStatus: 'inProgress', isTimerRunning: false, timeElapsedInSeconds: 300 }, true],
      ['reloaded paused game', { gameStatus: 'notStarted', timeElapsedInSeconds: 300 }, true],
      ['not started', { gameStatus: 'notStarted', timeElapsedInSeconds: 0 }, false],
      ['finished', { gameStatus: 'gameEnd', timeElapsedInSeconds: 1800 }, false],
    ] as const)('publishes a %s match as live=%s, and not live after unmount', (_label, overrides, live) => {
      const view = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, createInitialState(overrides as Partial<GameSessionState>));
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });
      expect(isMatchLive()).toBe(live);
      view.unmount();
      expect(isMatchLive()).toBe(false);
    });

    /**
     * Review 4.22: the recovery anchor is written the moment the clock starts - a lock,
     * kill or reload in the first second otherwise had nothing to recover from - and a
     * pause removes only this game's anchor.
     * @critical
     */
    describe('recovery anchor (review 4.22)', () => {
      beforeEach(() => window.localStorage.clear());
      const render = (overrides: Partial<GameSessionState>) => renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, createInitialState(overrides));
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      it('kick-off writes the anchor at 0 before any tick', () => {
        const { result } = render({ gameStatus: 'notStarted' });
        act(() => { result.current.startPause(); });
        expect(readTimerAnchor('game-1')?.elapsedSeconds).toBe(0);
      });

      it('resuming a loaded game writes the anchor at its saved clock', () => {
        const { result } = render({ gameStatus: 'notStarted', currentPeriod: 2, timeElapsedInSeconds: 1600 });
        act(() => { result.current.startPause(); });
        expect(readTimerAnchor('game-1')?.elapsedSeconds).toBe(1600);
      });

      it('Start Period 2 writes the anchor at the period start', () => {
        const { result } = render({ gameStatus: 'periodEnd', currentPeriod: 1, timeElapsedInSeconds: 900, periodDurationMinutes: 15, numberOfPeriods: 2 });
        act(() => { result.current.startPause(); });
        expect(readTimerAnchor('game-1')?.elapsedSeconds).toBe(900);
      });

      it('pause removes this game\'s anchor and keeps another game\'s', () => {
        writeTimerAnchor('game-other', 300);
        const { result } = render({ gameStatus: 'inProgress', isTimerRunning: false, timeElapsedInSeconds: 120 });
        act(() => { result.current.startPause(); }); // START_TIMER
        expect(readTimerAnchor('game-1')?.elapsedSeconds).toBe(120);
        act(() => { jest.setSystemTime(Date.now() + 2000); }); // a real pause, not a double-tap
        act(() => { result.current.startPause(); }); // PAUSE_TIMER
        expect(readTimerAnchor('game-1')).toBeNull();
        expect(readTimerAnchor('game-other')?.elapsedSeconds).toBe(300);
      });
    });

    it('should start first period when game not started', () => {
      const initialState = createInitialState({ gameStatus: 'notStarted' });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      expect(result.current.isTimerRunning).toBe(false);

      act(() => {
        result.current.startPause();
      });

      expect(result.current.isTimerRunning).toBe(true);
    });

    it('should resume a loaded in-progress game at its saved clock, not reset it (CR-C1)', () => {
      // After a reload, LOAD_PERSISTED_GAME_DATA coerces 'inProgress' to
      // 'notStarted' but preserves the clock. Start must resume mid-game,
      // not dispatch START_PERIOD(1) (which wipes elapsed time, period and
      // substitution tracking).
      const initialState = createInitialState({
        gameStatus: 'notStarted',
        currentPeriod: 2,
        timeElapsedInSeconds: 1600, // 26:40 into a 2x15 game
        lastSubConfirmationTimeSeconds: 1500,
        nextSubDueTimeSeconds: 1800,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      act(() => {
        result.current.startPause();
      });

      expect(result.current.isTimerRunning).toBe(true);
      expect(result.current.timeElapsedInSeconds).toBe(1600);
      expect(result.current.lastSubConfirmationTimeSeconds).toBe(1500);
      expect(result.current.nextSubDueTimeSeconds).toBe(1800);
    });

    it('should start next period when at periodEnd', () => {
      const initialState = createInitialState({
        gameStatus: 'periodEnd',
        currentPeriod: 1,
        timeElapsedInSeconds: 900, // End of first period
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      act(() => {
        result.current.startPause();
      });

      expect(result.current.isTimerRunning).toBe(true);
    });

    /** Review 1.11: full time came early; the structure was corrected afterwards. */
    it('continues a finished game from its clock when the corrected structure leaves time', () => {
      const initialState = createInitialState({
        gameStatus: 'gameEnd',
        currentPeriod: 2,
        periodDurationMinutes: 25, // was 2 x 20: full time came at 40:00
        timeElapsedInSeconds: 2400,
      });
      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return { timer: useGameTimer({ state, dispatch, currentGameId: 'game-1' }), state };
      });

      act(() => {
        result.current.timer.startPause();
      });

      expect(result.current.state.gameStatus).toBe('inProgress');
      expect(result.current.timer.isTimerRunning).toBe(true);
      expect(result.current.state.timeElapsedInSeconds).toBe(2400);
      expect(result.current.state.currentPeriod).toBe(2);
    });

    it('starts period 2 of a finished one-period game corrected to two periods', () => {
      const initialState = createInitialState({
        gameStatus: 'gameEnd',
        numberOfPeriods: 2,
        currentPeriod: 1,
        periodDurationMinutes: 15,
        timeElapsedInSeconds: 900,
      });
      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return { timer: useGameTimer({ state, dispatch, currentGameId: 'game-1' }), state };
      });

      act(() => {
        result.current.timer.startPause();
      });

      expect(result.current.state.gameStatus).toBe('inProgress');
      expect(result.current.state.currentPeriod).toBe(2);
      expect(result.current.state.timeElapsedInSeconds).toBe(900);
    });

    it('does nothing for a game that really is over', () => {
      const initialState = createInitialState({ gameStatus: 'gameEnd', currentPeriod: 2, timeElapsedInSeconds: 1800 });
      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return { timer: useGameTimer({ state, dispatch, currentGameId: 'game-1' }), state };
      });

      act(() => {
        result.current.timer.startPause();
      });

      expect(result.current.state.gameStatus).toBe('gameEnd');
      expect(result.current.timer.isTimerRunning).toBe(false);
    });

    it('should pause timer when running', () => {
      const initialState = createInitialState({
        gameStatus: 'inProgress',
        isTimerRunning: true,
        startTimestamp: Date.now() - 5000, // running for a while (not a double-tap)
        timeElapsedInSeconds: 100,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      act(() => {
        result.current.startPause();
      });

      expect(result.current.isTimerRunning).toBe(false);
    });

    /**
     * Review 4.33: a double-tap on Start - the button turns into Pause under the
     * finger - must not pause the clock it just started; a later pause still works.
     * @critical
     */
    it('ignores a pause within the double-tap window after starting', () => {
      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, createInitialState({ gameStatus: 'periodEnd', currentPeriod: 1, numberOfPeriods: 2, periodDurationMinutes: 15, timeElapsedInSeconds: 900 }));
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });
      act(() => { result.current.startPause(); }); // Start Period 2
      act(() => { jest.setSystemTime(Date.now() + 200); });
      act(() => { result.current.startPause(); }); // the second tap of a double-tap
      expect(result.current.isTimerRunning).toBe(true);
      act(() => { jest.setSystemTime(Date.now() + 2000); });
      act(() => { result.current.startPause(); }); // a deliberate pause
      expect(result.current.isTimerRunning).toBe(false);
    });

    it('a wall clock stepped backwards does not swallow a pause', () => {
      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, createInitialState({ gameStatus: 'inProgress', isTimerRunning: true, startTimestamp: Date.now() + 3_600_000, timeElapsedInSeconds: 300 }));
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });
      act(() => { result.current.startPause(); });
      expect(result.current.isTimerRunning).toBe(false);
    });

    it('Reset resets at once, before the timer record is cleared', () => {
      let resolveClear: () => void = () => {};
      const { clearTimerState } = jest.requireMock('@/utils/timerStateManager');
      (clearTimerState as jest.Mock).mockImplementationOnce(() => new Promise<void>((r) => { resolveClear = r; }));
      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, createInitialState({ gameStatus: 'inProgress', isTimerRunning: true, startTimestamp: Date.now() - 5000, timeElapsedInSeconds: 300 }));
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });
      act(() => { void result.current.reset(); });
      expect(result.current.isTimerRunning).toBe(false); // IndexedDB has not answered yet
      expect(result.current.timeElapsedInSeconds).toBe(0);
      act(() => { resolveClear(); });
    });

    it('should resume timer when paused during inProgress', () => {
      const initialState = createInitialState({
        gameStatus: 'inProgress',
        isTimerRunning: false,
        startTimestamp: null,
        timeElapsedInSeconds: 100,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      act(() => {
        result.current.startPause();
      });

      expect(result.current.isTimerRunning).toBe(true);
    });
  });

  // ============================================
  // reset functionality
  // ============================================
  describe('reset', () => {
    it('should reset timer to initial state', async () => {
      const initialState = createInitialState({
        gameStatus: 'inProgress',
        isTimerRunning: true,
        timeElapsedInSeconds: 500,
        currentPeriod: 2,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      await act(async () => {
        await result.current.reset();
      });

      expect(result.current.timeElapsedInSeconds).toBe(0);
      expect(result.current.isTimerRunning).toBe(false);
    });

    it('should clear timer state from storage', async () => {
      const { clearTimerState } = jest.requireMock('@/utils/timerStateManager');
      const initialState = createInitialState({ timeElapsedInSeconds: 300 });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      await act(async () => {
        await result.current.reset();
      });

      expect(clearTimerState).toHaveBeenCalled();
    });
  });

  // ============================================
  // ackSubstitution functionality
  // ============================================
  describe('ackSubstitution', () => {
    it('should acknowledge substitution and update tracking', () => {
      const initialState = createInitialState({
        gameStatus: 'inProgress',
        isTimerRunning: true,
        timeElapsedInSeconds: 350,
        lastSubConfirmationTimeSeconds: 100,
        subIntervalMinutes: 5,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      let undo = () => {};
      act(() => {
        undo = result.current.ackSubstitution();
      });

      expect(result.current.lastSubConfirmationTimeSeconds).toBe(350);
      expect(result.current.nextSubDueTimeSeconds).toBe(650); // 350 + 300

      // It hands back the undo of just this press.
      act(() => undo());
      expect(result.current.lastSubConfirmationTimeSeconds).toBe(100);
      expect(result.current.nextSubDueTimeSeconds).toBe(400);
    });
  });

  // ============================================
  // setSubInterval functionality
  // ============================================
  describe('setSubInterval', () => {
    it('should update substitution interval', () => {
      const initialState = createInitialState({
        subIntervalMinutes: 5,
        timeElapsedInSeconds: 0,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      act(() => {
        result.current.setSubInterval(10);
      });

      expect(result.current.nextSubDueTimeSeconds).toBe(600); // 10 * 60
    });

    it('should enforce minimum interval of 1 minute', () => {
      const initialState = createInitialState({ subIntervalMinutes: 5 });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      act(() => {
        result.current.setSubInterval(0);
      });

      // The reducer enforces minimum of 1, so nextSubDueTimeSeconds should be based on 1 minute
      expect(result.current.nextSubDueTimeSeconds).toBe(60);
    });
  });

  describe('visibility handling (timer keeps running across background)', () => {
    const hide = () => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    };
    const show = () => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    };

    /**
     * The reported incident: backgrounding must NOT pause the match clock.
     * @critical
     */
    it('does NOT pause the timer when the app is backgrounded', () => {
      const { saveTimerState } = jest.requireMock('@/utils/timerStateManager');
      const elapsed = 100;
      const initialState = createInitialState({
        gameStatus: 'inProgress',
        isTimerRunning: true,
        startTimestamp: Date.now() - elapsed * 1000,
        timeElapsedInSeconds: elapsed,
        periodDurationMinutes: 40,
        numberOfPeriods: 1,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      hide();

      // Timer stays running; a wasRunning marker is persisted for reload recovery.
      expect(result.current.isTimerRunning).toBe(true);
      expect(saveTimerState).toHaveBeenCalledWith(expect.objectContaining({
        gameId: 'game-1',
        wasRunning: true,
      }));
    });

    /**
     * On return, the clock is re-anchored to wall-clock truth and keeps running —
     * the background duration is counted, not lost.
     * @critical
     */
    it('re-anchors the clock to wall-clock time on return and keeps running', () => {
      const elapsed = 100;
      const initialState = createInitialState({
        gameStatus: 'inProgress',
        isTimerRunning: true,
        startTimestamp: Date.now() - elapsed * 1000,
        timeElapsedInSeconds: elapsed,
        periodDurationMinutes: 40, // periodEnd = 2400s, far above
        numberOfPeriods: 1,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      const { clearTimerState } = jest.requireMock('@/utils/timerStateManager');

      hide();
      // 90 seconds pass while backgrounded
      act(() => { jest.setSystemTime(Date.now() + 90_000); });
      show();

      expect(result.current.isTimerRunning).toBe(true);
      expect(result.current.timeElapsedInSeconds).toBe(elapsed + 90);
      // The wasRunning marker is consumed on return so it can't be replayed.
      expect(clearTimerState).toHaveBeenCalled();
    });

    /**
     * Review 4.25: the re-anchor keeps fractions (flooring lost ~0.5 s per lock/unlock)
     * and never moves the clock back when the wall clock was stepped backwards.
     * @critical
     */
    it('re-anchors without rounding down: a pause after 10.6 s away keeps the 0.6 s', () => {
      const initialState = createInitialState({
        gameStatus: 'inProgress', isTimerRunning: true, startTimestamp: Date.now() - 100_000,
        timeElapsedInSeconds: 100, periodDurationMinutes: 40, numberOfPeriods: 1,
      });
      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });
      hide();
      act(() => { jest.setSystemTime(Date.now() + 10_600); });
      show();
      act(() => { result.current.startPause(); }); // pause: stores the precise time
      expect(result.current.timeElapsedInSeconds).toBeCloseTo(110.6, 5);
    });

    it('does not move the clock back when the wall clock was stepped backwards while away', () => {
      const initialState = createInitialState({
        gameStatus: 'inProgress', isTimerRunning: true, startTimestamp: Date.now() - 100_000,
        timeElapsedInSeconds: 100, periodDurationMinutes: 40, numberOfPeriods: 1,
      });
      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });
      hide();
      act(() => { jest.setSystemTime(Date.now() - 3_600_000); }); // clock set an hour back
      show();
      expect(result.current.timeElapsedInSeconds).toBe(100);
      expect(result.current.isTimerRunning).toBe(true);
    });

    /**
     * If the user explicitly paused before backgrounding, return must NOT resume.
     * @edge-case
     */
    it('does not resume a timer that was explicitly paused before backgrounding', () => {
      const elapsed = 100;
      const initialState = createInitialState({
        gameStatus: 'inProgress',
        isTimerRunning: false, // explicitly paused
        timeElapsedInSeconds: elapsed,
        periodDurationMinutes: 40,
        numberOfPeriods: 1,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      const { clearTimerState } = jest.requireMock('@/utils/timerStateManager');

      hide();
      act(() => { jest.setSystemTime(Date.now() + 90_000); });
      show();

      expect(result.current.isTimerRunning).toBe(false);
      expect(result.current.timeElapsedInSeconds).toBe(elapsed);
      // No marker was written (timer wasn't running when hidden), so persisted
      // timer state must be left intact for the reload-recovery path.
      expect(clearTimerState).not.toHaveBeenCalled();
    });

    /**
     * If the clock passed the period boundary while backgrounded, the period
     * ends at the boundary on return (no runaway clock).
     * @edge-case
     */
    it('ends the period at the boundary if it elapsed while backgrounded', () => {
      const elapsed = 100;
      const initialState = createInitialState({
        gameStatus: 'inProgress',
        isTimerRunning: true,
        startTimestamp: Date.now() - elapsed * 1000,
        timeElapsedInSeconds: elapsed,
        periodDurationMinutes: 2, // periodEnd = 120s
        numberOfPeriods: 1,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      hide();
      // Locked for 5 minutes — well past the 120s period boundary
      act(() => { jest.setSystemTime(Date.now() + 300_000); });
      show();

      expect(result.current.isTimerRunning).toBe(false);
      expect(result.current.timeElapsedInSeconds).toBe(120); // clamped to boundary
    });
  });

  // ============================================
  // Legacy tests (kept for backward compatibility)
  // ============================================
  describe('legacy tests', () => {
    test('startPause toggles running state', () => {
      const initialState: GameSessionState = {
        teamName: '',
        opponentName: '',
        gameDate: '',
        homeScore: 0,
        awayScore: 0,
        gameNotes: '',
        homeOrAway: 'home',
        numberOfPeriods: 2,
        periodDurationMinutes: 1,
        currentPeriod: 1,
        gameStatus: 'notStarted',
        selectedPlayerIds: [],
        gamePersonnel: [],
        seasonId: '',
        tournamentId: '',
        gameLocation: '',
        gameTime: '',
        demandFactor: 1,
        gameEvents: [],
        timeElapsedInSeconds: 0,
        startTimestamp: null,
        isTimerRunning: false,
        subIntervalMinutes: 1,
        nextSubDueTimeSeconds: 60,
        subAlertLevel: 'none',
        lastSubConfirmationTimeSeconds: 0,
        completedIntervalDurations: [],
        showPlayerNames: true,
      };

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game1' });
      });

      expect(result.current.isTimerRunning).toBe(false);
      act(() => {
        result.current.startPause();
      });
      expect(result.current.isTimerRunning).toBe(true);
    });

    test('timer state changes correctly when started', () => {
      const initialState: GameSessionState = {
        teamName: '',
        opponentName: '',
        gameDate: '',
        homeScore: 0,
        awayScore: 0,
        gameNotes: '',
        homeOrAway: 'home',
        numberOfPeriods: 2,
        periodDurationMinutes: 1,
        currentPeriod: 1,
        gameStatus: 'notStarted',
        selectedPlayerIds: [],
        gamePersonnel: [],
        seasonId: '',
        tournamentId: '',
        gameLocation: '',
        gameTime: '',
        demandFactor: 1,
        gameEvents: [],
        timeElapsedInSeconds: 0,
        startTimestamp: null,
        isTimerRunning: false,
        subIntervalMinutes: 1,
        nextSubDueTimeSeconds: 60,
        subAlertLevel: 'none',
        lastSubConfirmationTimeSeconds: 0,
        completedIntervalDurations: [],
        showPlayerNames: true,
      };

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game1' });
      });

      // Initially not running
      expect(result.current.isTimerRunning).toBe(false);
      expect(result.current.timeElapsedInSeconds).toBe(0);

      // Start timer
      act(() => {
        result.current.startPause();
      });

      // Should now be running and have timer functions available
      expect(result.current.isTimerRunning).toBe(true);
      expect(typeof result.current.timeElapsedInSeconds).toBe('number');
      expect(typeof result.current.startPause).toBe('function');
    });
  });

  // ============================================
  // Edge cases
  // ============================================
  describe('edge cases', () => {
    it('should handle no currentGameId', () => {
      const initialState = createInitialState();

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: '' });
      });

      // Should still work, just won't save to storage
      act(() => {
        result.current.startPause();
      });

      expect(result.current.isTimerRunning).toBe(true);
    });

    it('should handle gameEnd status (no action on startPause)', () => {
      const initialState = createInitialState({
        gameStatus: 'gameEnd',
        isTimerRunning: false,
        currentPeriod: 2,
        timeElapsedInSeconds: 1800,
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      const initialRunning = result.current.isTimerRunning;

      act(() => {
        result.current.startPause();
      });

      // Should not change because gameStatus is 'gameEnd'
      expect(result.current.isTimerRunning).toBe(initialRunning);
    });

    it('should return correct sub alert level from state', () => {
      const initialState = createInitialState({
        subAlertLevel: 'warning',
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      expect(result.current.subAlertLevel).toBe('warning');
    });

    it('should return correct sub alert level as due', () => {
      const initialState = createInitialState({
        subAlertLevel: 'due',
      });

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      expect(result.current.subAlertLevel).toBe('due');
    });
  });

  // ============================================
  // State synchronization tests
  // ============================================
  describe('state synchronization', () => {
    it('should reflect state updates from external dispatch', () => {
      const initialState = createInitialState();
      let externalDispatch: React.Dispatch<GameSessionAction>;

      const { result } = renderHook(() => {
        const [state, dispatch] = React.useReducer(gameSessionReducer, initialState);
        externalDispatch = dispatch;
        return useGameTimer({ state, dispatch, currentGameId: 'game-1' });
      });

      // Simulate external state change
      act(() => {
        externalDispatch({ type: 'SET_TIMER_ELAPSED', payload: 500 });
      });

      // Hook should reflect the state change through the reducer,
      // but SET_TIMER_ELAPSED only works when timer is running
      // So we expect it to still be 0 since timer isn't running
      expect(result.current.timeElapsedInSeconds).toBe(0);
    });

    it('should update when state changes', () => {
      const initialState = createInitialState();

      const { result, rerender } = renderHook(
        ({ state }) => {
          const [currentState, dispatch] = React.useReducer(gameSessionReducer, state);
          return useGameTimer({ state: currentState, dispatch, currentGameId: 'game-1' });
        },
        { initialProps: { state: initialState } }
      );

      expect(result.current.timeElapsedInSeconds).toBe(0);

      // Rerender with updated state
      const updatedState = createInitialState({ timeElapsedInSeconds: 200 });
      rerender({ state: updatedState });

      // Should still be 0 because reducer manages state internally
      expect(result.current.timeElapsedInSeconds).toBe(0);
    });
  });
});
