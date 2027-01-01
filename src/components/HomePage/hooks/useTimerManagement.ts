/**
 * useTimerManagement Hook
 *
 * **Purpose**: Game timer coordination and goal event logging
 *
 * **Responsibilities**:
 * - Timer state management (elapsed time, running state, substitution alerts)
 * - Timer controls (start/pause, reset, substitution acknowledgment)
 * - Large timer overlay toggle
 * - Goal event creation (own goals and opponent goals)
 * - Timer interactions object for UI components
 *
 * **Dependencies**:
 * - useGameTimer: Core timer hook with interval management
 * - GameSessionState: Current game state (for time elapsed, events)
 * - dispatchGameSession: Reducer dispatch for state updates
 *
 * **Extracted from**: useGameOrchestration.ts (Step 2.6.5)
 *
 * @module useTimerManagement
 * @category HomePage Hooks
 */

import { useState, useCallback, useMemo, useRef, useEffect, Dispatch } from 'react';
import { useGameTimer } from '@/hooks/useGameTimer';
import type { GameSessionState, GameSessionAction } from '@/hooks/useGameSessionReducer';
import type { GameEvent, SubAlertLevel } from '@/types';
import { computeScoreFromEvents, isGoalMissingFromLog } from '@/datastore/gameEventScore';
import type { GoalCardActions } from '@/components/GameStatsModal/components/GoalsCard';
import type { TimerInteractions } from '@/components/HomePage/containers/FieldContainer';
import logger from '@/utils/logger';

/**
 * Props for useTimerManagement hook
 */
export interface UseTimerManagementProps {
  /** Current game session state */
  gameSessionState: GameSessionState;
  /** Reducer dispatch for game state updates */
  dispatchGameSession: Dispatch<GameSessionAction>;
  /** Current game ID (for timer persistence) */
  currentGameId: string | null;
  /** Setter for the stats modal - 'Ottelu ohi' hands off into the Finish this game spine (7c). */
  setIsGameStatsModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** Setter for the player assessment modal (opened from the game-end overlay) */
  setIsPlayerAssessmentModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  /** Fired after a goal / opponent goal is logged (drives the undo toast) */
  onActionLogged?: (kind: 'goal' | 'opponentGoal') => void;
  /**
   * Fired when the coach starts the match clock for the FIRST time (not started,
   * clock at 0) - a game marked "Not played yet" becomes played (Onboarding v3).
   * Called in the same event as the start, so both land in one render and the
   * save the start triggers carries the new played state.
   */
  onFirstTimerStart?: () => void;
}

/**
 * Return interface for useTimerManagement hook
 */
export interface UseTimerManagementReturn {
  // Timer state
  timeElapsedInSeconds: number;
  isTimerRunning: boolean;
  subAlertLevel: SubAlertLevel;
  lastSubConfirmationTimeSeconds: number;

  // Timer UI state
  showLargeTimerOverlay: boolean;

  // Timer controls
  handleStartPauseTimer: () => void;
  handleResetTimer: () => void;
  /** The time since the last sub starts again; returns the undo of just that. */
  handleSubstitutionMade: () => () => void;
  handleSetSubInterval: (minutes: number) => void;

  // Timer UI controls
  handleToggleLargeTimerOverlay: () => void;

  // Goal event handlers
  /**
   * Quick goal entry (D16): logs our goal at once with no scorer (the score
   * moves) and opens the "Who scored?" sheet for that goal.
   */
  handleQuickGoal: () => void;
  /** The goal the quick "Who scored?" sheet is naming, or null when it is closed. */
  quickGoalEventId: string | null;
  handleCloseQuickGoal: () => void;
  /** The match's goals over the clock (a tap on the score): correct or delete one during play. */
  isClockGoalsOpen: boolean;
  handleCloseClockGoals: () => void;
  /**
   * Names the quick goal's scorer/assister. Joins the goal's undo step: one Undo
   * removes the goal with its names, not just the name.
   */
  handleNameQuickGoal: (event: GameEvent) => void;
  handleLogOpponentGoal: (time: number) => void;
  /** The finish screen's Goals card: add, name, take back and put back a goal. */
  goalCardActions: GoalCardActions;

  // Timer interactions object
  timerInteractions: TimerInteractions;
}

/**
 * useTimerManagement Hook
 *
 * Manages game timer state, controls, and goal event logging.
 *
 * @param props - Hook configuration
 * @returns Timer state, controls, and handlers
 */
export function useTimerManagement(props: UseTimerManagementProps): UseTimerManagementReturn {
  const {
    gameSessionState,
    dispatchGameSession,
    currentGameId,
    setIsGameStatsModalOpen,
    setIsPlayerAssessmentModalOpen,
    onActionLogged,
    onFirstTimerStart,
  } = props;

  // --- Core Timer State (from useGameTimer) ---
  const {
    timeElapsedInSeconds,
    isTimerRunning,
    subAlertLevel,
    lastSubConfirmationTimeSeconds,
    startPause: startPauseTimer,
    reset: handleResetTimer,
    endPeriodNow: handleEndPeriodNow,
    startExtraTime: handleStartExtraTime,
    ackSubstitution: handleSubstitutionMade,
    setSubInterval: handleSetSubInterval,
  } = useGameTimer({
    state: gameSessionState,
    dispatch: dispatchGameSession,
    currentGameId: currentGameId || '',
  });

  // --- Timer UI State ---
  const [showLargeTimerOverlay, setShowLargeTimerOverlay] = useState<boolean>(false);
  const elapsedRef = useRef(gameSessionState.timeElapsedInSeconds);
  useEffect(() => {
    elapsedRef.current = gameSessionState.timeElapsedInSeconds;
  }, [gameSessionState.timeElapsedInSeconds]);

  // The first start of the clock (Onboarding v3): a game still "Not played yet"
  // flips to played. Only from a clock that has never run - a resumed or
  // restarted-after-a-break clock is not a first start, so a coach who marked a
  // test run "Not played yet" is not overruled on the next resume.
  const { gameStatus, isTimerRunning: clockRunning } = gameSessionState;
  const handleStartPauseTimer = useCallback(() => {
    if (gameStatus === 'notStarted' && !clockRunning && elapsedRef.current === 0) {
      onFirstTimerStart?.();
    }
    startPauseTimer();
  }, [gameStatus, clockRunning, onFirstTimerStart, startPauseTimer]);

  // --- Timer UI Handlers ---
  const handleToggleLargeTimerOverlay = useCallback(() => {
    setShowLargeTimerOverlay((prev) => !prev);
  }, []);

  const handleFinishGame = useCallback(() => {
    setIsGameStatsModalOpen(true);
  }, [setIsGameStatsModalOpen]);

  const handleOpenPlayerAssessmentModal = useCallback(() => {
    setIsPlayerAssessmentModalOpen(true);
  }, [setIsPlayerAssessmentModalOpen]);

  // --- Goal Event Handlers ---

  // --- Quick goal entry (D16) ---
  // The goal is logged first, with no scorer (the existing "Unknown" goal), so
  // the score moves on the first tap; the sheet then names the scorer and the
  // assister on that same event. Skipping leaves it a team goal.
  const [quickGoalEventId, setQuickGoalEventId] = useState<string | null>(null);
  const handleQuickGoal = useCallback(() => {
    const event: GameEvent = {
      id: `goal-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      type: 'goal',
      time: Math.round(elapsedRef.current * 100) / 100, // Round to 2 decimal places
    };
    dispatchGameSession({ type: 'ADD_GAME_EVENT', payload: event });
    dispatchGameSession({ type: 'ADJUST_SCORE_FOR_EVENT', payload: { eventType: 'goal', action: 'add' } });
    onActionLogged?.('goal');
    setQuickGoalEventId(event.id);
  }, [dispatchGameSession, onActionLogged]);
  const handleCloseQuickGoal = useCallback(() => {
    setQuickGoalEventId(null);
  }, []);
  const [isClockGoalsOpen, setIsClockGoalsOpen] = useState(false);
  const handleOpenClockGoals = useCallback(() => setIsClockGoalsOpen(true), []);
  const handleCloseClockGoals = useCallback(() => setIsClockGoalsOpen(false), []);
  const handleNameQuickGoal = useCallback((event: GameEvent) => {
    dispatchGameSession({ type: 'AMEND_GAME_EVENT', payload: event });
  }, [dispatchGameSession]);

  /**
   * Log an opponent goal
   *
   * @param time - Time when goal was scored (in seconds)
   */
  const handleLogOpponentGoal = useCallback((time: number) => {
    logger.log(`Logging opponent goal at time: ${time}`);
    const newEvent: GameEvent = {
      id: `oppGoal-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      type: 'opponentGoal',
      time: Math.round(time * 100) / 100, // Round to 2 decimal places
      scorerId: 'opponent',
    };

    dispatchGameSession({ type: 'ADD_GAME_EVENT', payload: newEvent });
    dispatchGameSession({ type: 'ADJUST_SCORE_FOR_EVENT', payload: { eventType: 'opponentGoal', action: 'add' } });
    onActionLogged?.('opponentGoal');
  }, [dispatchGameSession, onActionLogged]);

  // Recalculate the score from the goal log. Events are the source of truth, so
  // this snaps homeScore/awayScore to the goal tally and persists via the normal
  // reducer → auto-save path (local + queued cloud sync). Used to repair a game
  // whose stored score drifted from its events.
  const { homeOrAway, gameEvents } = gameSessionState;
  const handleRecalculateScoreFromEvents = useCallback(() => {
    // Depend only on the fields computeScoreFromEvents reads, so the callback
    // reference is stable across timer ticks (homeScore/elapsed/etc. churn).
    const { homeScore, awayScore } = computeScoreFromEvents({ homeOrAway, gameEvents });
    dispatchGameSession({ type: 'SET_HOME_SCORE', payload: homeScore });
    dispatchGameSession({ type: 'SET_AWAY_SCORE', payload: awayScore });
  }, [homeOrAway, gameEvents, dispatchGameSession]);

  // --- The finish screen's Goals card ---
  // Its goals are logged when the scorer is tapped, and its own toast undoes exactly
  // that goal, so they never raise the clock's undo toast (onActionLogged).
  const { homeScore: liveHomeScore, awayScore: liveAwayScore } = gameSessionState;
  const addCardGoal = useCallback<GoalCardActions['add']>(({ type, time, scorerId }) => {
    const event: GameEvent = {
      id: `${type === 'goal' ? 'goal' : 'oppGoal'}-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      type,
      ...(time === null ? { time: 0, timeUnknown: true } : { time: Math.round(time * 100) / 100 }),
      scorerId: type === 'goal' ? scorerId : 'opponent',
    };
    // The score already counts a goal nobody has logged: this one fills the gap.
    const raisedScore = !isGoalMissingFromLog(
      { homeOrAway, gameEvents, homeScore: liveHomeScore, awayScore: liveAwayScore }, type,
    );
    dispatchGameSession({ type: 'ADD_GOAL_EVENT', payload: { event, raiseScore: raisedScore } });
    return { event, raisedScore };
  }, [homeOrAway, gameEvents, liveHomeScore, liveAwayScore, dispatchGameSession]);
  const goalCardActions = useMemo<GoalCardActions>(() => ({
    clock: () => {
      // After the final whistle the clock no longer says when a goal was scored, and
      // under a second it reads as 00:00: the coach gives the time, or leaves it out.
      const ended = gameStatus === 'gameEnd';
      return { seconds: !ended && elapsedRef.current >= 1 ? elapsedRef.current : null, ended };
    },
    add: addCardGoal,
    amend: handleNameQuickGoal,
    undoAdd: ({ event, raisedScore }) => dispatchGameSession(raisedScore
      ? { type: 'DELETE_GAME_EVENT_WITH_SCORE', payload: event }
      : { type: 'DELETE_GAME_EVENT', payload: event.id }),
    restore: ({ event, index, raiseScore }) =>
      dispatchGameSession({ type: 'ADD_GOAL_EVENT', payload: { event, index, raiseScore } }),
    recalculateScore: handleRecalculateScoreFromEvents,
  }), [addCardGoal, handleNameQuickGoal, handleRecalculateScoreFromEvents, gameStatus, dispatchGameSession]);

  // --- Timer Interactions Object ---
  const timerInteractions = useMemo<TimerInteractions>(() => ({
    toggleLargeOverlay: handleToggleLargeTimerOverlay,
    // The timer's "Goal for us" button: it logs the goal at once and asks who
    // scored (D16). Editing, deleting and repairing the score live in the
    // Goals card, in "Finish this game" and behind the clock's score.
    quickGoal: handleQuickGoal,
    openGoals: handleOpenClockGoals,
    onOpenPlayerAssessmentModal: handleOpenPlayerAssessmentModal,
    onFinishGame: handleFinishGame,
    logOpponentGoal: handleLogOpponentGoal,
    substitutionMade: handleSubstitutionMade,
    setSubInterval: handleSetSubInterval,
    startPauseTimer: handleStartPauseTimer,
    resetTimer: handleResetTimer,
    endPeriodNow: handleEndPeriodNow,
    startExtraTime: handleStartExtraTime,
  }), [
    handleToggleLargeTimerOverlay,
    handleQuickGoal,
    handleOpenClockGoals,
    handleOpenPlayerAssessmentModal,
    handleFinishGame,
    handleLogOpponentGoal,
    handleSubstitutionMade,
    handleSetSubInterval,
    handleStartPauseTimer,
    handleResetTimer,
    handleEndPeriodNow,
    handleStartExtraTime,
  ]);

  return {
    // Timer state
    timeElapsedInSeconds,
    isTimerRunning,
    subAlertLevel,
    lastSubConfirmationTimeSeconds,

    // Timer UI state
    showLargeTimerOverlay,

    // Timer controls
    handleStartPauseTimer,
    handleResetTimer,
    handleSubstitutionMade,
    handleSetSubInterval,

    // Timer UI controls
    handleToggleLargeTimerOverlay,

    // Goal event handlers
    handleQuickGoal,
    quickGoalEventId,
    handleCloseQuickGoal,
    isClockGoalsOpen,
    handleCloseClockGoals,
    handleNameQuickGoal,
    handleLogOpponentGoal,
    goalCardActions,

    // Timer interactions object
    timerInteractions,
  };
}
