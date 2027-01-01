import { renderHook, act } from '@testing-library/react';
import { useGameSessionWithHistory } from '../useGameSessionWithHistory';
import { initialGameSessionStatePlaceholder } from '../useGameSessionReducer';
import type { GameSessionState } from '../useGameSessionReducer';

/**
 * With the real reducer: a coach edit pushes exactly one history entry carrying the
 * new value (review 4.2 - these three pushed none, so the next Undo reverted them).
 * @critical
 */
describe('useGameSessionWithHistory with the real reducer', () => {
  const setup = () => {
    const saveToHistory = jest.fn();
    const buildHistorySlice = (s: GameSessionState) => ({
      shootoutKicks: s.shootoutKicks,
      playerPositions: s.playerPositions,
      gameNotes: s.gameNotes,
    });
    const hook = renderHook(() =>
      useGameSessionWithHistory(initialGameSessionStatePlaceholder, { buildHistorySlice, saveToHistory }),
    );
    return { ...hook, saveToHistory };
  };

  it('SET_SHOOTOUT_KICKS saves the new kicks to history', () => {
    const { result, saveToHistory } = setup();
    const kicks = [{ team: 'home', scored: true }] as unknown as GameSessionState['shootoutKicks'];
    act(() => { result.current[1]({ type: 'SET_SHOOTOUT_KICKS', payload: kicks ?? [] }); });
    expect(saveToHistory).toHaveBeenCalledTimes(1);
    expect(saveToHistory.mock.calls[0][0].shootoutKicks).toEqual(kicks);
  });

  it('SET_PLAYER_POSITIONS saves the new positions to history', () => {
    const { result, saveToHistory } = setup();
    act(() => { result.current[1]({ type: 'SET_PLAYER_POSITIONS', payload: { p1: ['gk'] } }); });
    expect(saveToHistory).toHaveBeenCalledTimes(1);
    expect(saveToHistory.mock.calls[0][0].playerPositions).toEqual({ p1: ['gk'] });
  });

  it('APPLY_REPORT_DRAFT saves the new report text to history', () => {
    const { result, saveToHistory } = setup();
    act(() => { result.current[1]({ type: 'APPLY_REPORT_DRAFT', payload: { gameNotes: 'Draft report' } }); });
    expect(saveToHistory).toHaveBeenCalledTimes(1);
    expect(saveToHistory.mock.calls[0][0].gameNotes).toBe('Draft report');
  });

  /**
   * Review 4.27: clock and period transitions are not undo steps (undo never moves
   * match time), so a "Goal logged - Undo" tapped just after the whistle undoes the
   * goal, not the whistle.
   * @critical
   */
  it('kick-off, pause, period end and continue save nothing to history', () => {
    const { result, saveToHistory } = setup();
    act(() => { result.current[1]({ type: 'START_PERIOD', payload: { nextPeriod: 1, periodDurationMinutes: 15, subIntervalMinutes: 5 } }); });
    act(() => { result.current[1]({ type: 'PAUSE_TIMER', payload: 30 }); });
    act(() => { result.current[1]({ type: 'END_PERIOD_OR_GAME', payload: { newStatus: 'periodEnd', finalTime: 900 } }); });
    act(() => { result.current[1]({ type: 'CONTINUE_CLOCK', payload: { period: 1 } }); });
    expect(saveToHistory).not.toHaveBeenCalled();
  });

  /**
   * Review 4.33: a coach action followed by a clock tick before the effect ran still
   * gets its history entry (the tick used to become the last action and skip it).
   * @critical
   */
  it('a coach action followed by a tick in the same batch is still saved', () => {
    const { result, saveToHistory } = setup();
    act(() => {
      result.current[1]({ type: 'APPLY_REPORT_DRAFT', payload: { gameNotes: 'Draft' } });
      result.current[1]({ type: 'SET_TIMER_ELAPSED', payload: 5 });
    });
    expect(saveToHistory).toHaveBeenCalledTimes(1);
    expect(saveToHistory.mock.calls[0][0].gameNotes).toBe('Draft');
  });

  it('a no-op coach action leaves no pending entry for the next tick', () => {
    const { result, saveToHistory } = setup();
    act(() => { result.current[1]({ type: 'SET_HOME_OR_AWAY', payload: result.current[0].homeOrAway }); }); // already chosen
    act(() => { result.current[1]({ type: 'START_TIMER' }); }); // a system action that DOES change state
    expect(saveToHistory).not.toHaveBeenCalled();
  });

  it('a pending entry is dropped when the session is replaced by a load', () => {
    const { result, saveToHistory } = setup();
    act(() => {
      result.current[1]({ type: 'APPLY_REPORT_DRAFT', payload: { gameNotes: 'Draft' } });
      result.current[1]({ type: 'LOAD_GAME_SESSION_STATE', payload: { gameNotes: 'Loaded' } });
    });
    expect(saveToHistory).not.toHaveBeenCalled();
  });

  it('a system action (timer tick) saves nothing', () => {
    const { result, saveToHistory } = setup();
    act(() => { result.current[1]({ type: 'SET_TIMER_ELAPSED', payload: 5 }); });
    expect(saveToHistory).not.toHaveBeenCalled();
  });
});

/**
 * Quick goal entry (D16, onboarding v3): the goal is logged first and its scorer /
 * assister named a moment later. One Undo must remove the goal WITH its names - the
 * names amend the goal's own history entry instead of becoming an undo step.
 * @critical
 */
describe('useGameSessionWithHistory - quick goal names join the goal undo step', () => {
  const goal = { id: 'goal-q1', type: 'goal' as const, time: 61 };

  const setup = () => {
    const saveToHistory = jest.fn();
    const patchCurrentHistory = jest.fn();
    const buildHistorySlice = (s: GameSessionState) => ({ gameEvents: s.gameEvents, homeScore: s.homeScore });
    const hook = renderHook(() =>
      useGameSessionWithHistory(initialGameSessionStatePlaceholder, {
        buildHistorySlice,
        saveToHistory,
        patchCurrentHistory,
      }),
    );
    const logGoal = () => {
      act(() => {
        hook.result.current[1]({ type: 'ADD_GAME_EVENT', payload: goal });
        hook.result.current[1]({ type: 'ADJUST_SCORE_FOR_EVENT', payload: { eventType: 'goal', action: 'add' } });
      });
    };
    return { ...hook, saveToHistory, patchCurrentHistory, logGoal };
  };

  it('naming the scorer and assister patches the goal entry and pushes no new step', () => {
    const { result, saveToHistory, patchCurrentHistory, logGoal } = setup();
    logGoal();
    expect(saveToHistory).toHaveBeenCalledTimes(1);

    act(() => { result.current[1]({ type: 'AMEND_GAME_EVENT', payload: { ...goal, scorerId: 'p1' } }); });
    act(() => { result.current[1]({ type: 'AMEND_GAME_EVENT', payload: { ...goal, scorerId: 'p1', assisterId: 'p2' } }); });

    // Still exactly one undo step: the goal's. Undoing it removes the goal.
    expect(saveToHistory).toHaveBeenCalledTimes(1);
    expect(patchCurrentHistory).toHaveBeenCalledTimes(2);
    expect(patchCurrentHistory).toHaveBeenLastCalledWith({
      gameEvents: [{ ...goal, scorerId: 'p1', assisterId: 'p2' }],
    });
    expect(result.current[0].gameEvents).toEqual([{ ...goal, scorerId: 'p1', assisterId: 'p2' }]);
  });

  it('a name given before the goal entry was saved lands in that same entry', () => {
    const { result, saveToHistory, patchCurrentHistory } = setup();
    act(() => {
      result.current[1]({ type: 'ADD_GAME_EVENT', payload: goal });
      result.current[1]({ type: 'AMEND_GAME_EVENT', payload: { ...goal, scorerId: 'p1' } });
    });
    expect(saveToHistory).toHaveBeenCalledTimes(1);
    expect(saveToHistory.mock.calls[0][0].gameEvents).toEqual([{ ...goal, scorerId: 'p1' }]);
    expect(patchCurrentHistory).not.toHaveBeenCalled();
  });

  it('a name survives a clock tick dispatched before the effect ran', () => {
    const { result, patchCurrentHistory, logGoal } = setup();
    logGoal();
    act(() => {
      result.current[1]({ type: 'AMEND_GAME_EVENT', payload: { ...goal, scorerId: 'p1' } });
      result.current[1]({ type: 'SET_TIMER_ELAPSED', payload: 62 });
    });
    expect(patchCurrentHistory).toHaveBeenCalledWith({ gameEvents: [{ ...goal, scorerId: 'p1' }] });
  });

  it('after another coach action, naming the goal is an ordinary edit with its own step', () => {
    const { result, saveToHistory, patchCurrentHistory, logGoal } = setup();
    logGoal();
    act(() => { result.current[1]({ type: 'SET_GAME_NOTES', payload: 'note' }); });
    expect(saveToHistory).toHaveBeenCalledTimes(2);

    act(() => { result.current[1]({ type: 'AMEND_GAME_EVENT', payload: { ...goal, scorerId: 'p1' } }); });

    // The goal entry is no longer the current one, so it must not be patched.
    expect(patchCurrentHistory).not.toHaveBeenCalled();
    expect(saveToHistory).toHaveBeenCalledTimes(3);
    expect(saveToHistory.mock.calls[2][0].gameEvents).toEqual([{ ...goal, scorerId: 'p1' }]);
  });

  it('after an undo (state loaded from history), naming is an ordinary edit', () => {
    const { result, saveToHistory, patchCurrentHistory, logGoal } = setup();
    logGoal();
    act(() => {
      result.current[1]({ type: 'LOAD_STATE_FROM_HISTORY', payload: { gameEvents: [goal] } });
    });
    act(() => { result.current[1]({ type: 'AMEND_GAME_EVENT', payload: { ...goal, scorerId: 'p1' } }); });
    expect(patchCurrentHistory).not.toHaveBeenCalled();
    expect(saveToHistory).toHaveBeenCalledTimes(2);
  });

  it('without a patch function the amend falls back to its own undo step', () => {
    const saveToHistory = jest.fn();
    const { result } = renderHook(() =>
      useGameSessionWithHistory(initialGameSessionStatePlaceholder, {
        buildHistorySlice: (s: GameSessionState) => ({ gameEvents: s.gameEvents }),
        saveToHistory,
      }),
    );
    act(() => { result.current[1]({ type: 'ADD_GAME_EVENT', payload: goal }); });
    act(() => { result.current[1]({ type: 'AMEND_GAME_EVENT', payload: { ...goal, scorerId: 'p1' } }); });
    expect(saveToHistory).toHaveBeenCalledTimes(2);
  });
});

/**
 * The time since the last sub in the undo history: a press of its own is a step
 * of its own; made with a field edit ("Tee vaihto"), the edit's entry carries it.
 * @critical
 */
describe('substitution time in the undo history', () => {
  const setup = () => {
    const saveToHistory = jest.fn();
    const { result } = renderHook(() =>
      useGameSessionWithHistory({ ...initialGameSessionStatePlaceholder, timeElapsedInSeconds: 300 }, {
        buildHistorySlice: (s: GameSessionState) => ({ lastSubConfirmationTimeSeconds: s.lastSubConfirmationTimeSeconds }),
        saveToHistory,
      }),
    );
    return { result, saveToHistory };
  };

  it('its own press and its undo are saved', () => {
    const { result, saveToHistory } = setup();
    act(() => { result.current[1]({ type: 'CONFIRM_SUBSTITUTION' }); });
    act(() => { result.current[1]({ type: 'UNDO_SUBSTITUTION', payload: { at: 300 } }); });
    expect(saveToHistory.mock.calls.map(([slice]) => slice.lastSubConfirmationTimeSeconds)).toEqual([300, 0]);
  });

  it('with a field edit neither saves an entry of its own', () => {
    const { result, saveToHistory } = setup();
    act(() => { result.current[1]({ type: 'CONFIRM_SUBSTITUTION', payload: { withFieldEdit: true } }); });
    expect(result.current[0].lastSubConfirmationTimeSeconds).toBe(300);
    act(() => { result.current[1]({ type: 'UNDO_SUBSTITUTION', payload: { at: 300, withFieldEdit: true } }); });
    expect(result.current[0].lastSubConfirmationTimeSeconds).toBe(0);
    expect(saveToHistory).not.toHaveBeenCalled();
  });

  /** A goal of the Goals card and the names tapped after it are one undo step. @critical */
  it('ADD_GOAL_EVENT saves one history entry, and its scorer joins it', () => {
    const saveToHistory = jest.fn();
    const patchCurrentHistory = jest.fn();
    const buildHistorySlice = (s: GameSessionState) => ({ gameEvents: s.gameEvents, homeScore: s.homeScore });
    const { result } = renderHook(() =>
      useGameSessionWithHistory(initialGameSessionStatePlaceholder, { buildHistorySlice, saveToHistory, patchCurrentHistory }),
    );
    const event = { id: 'g1', type: 'goal' as const, time: 60 };
    act(() => { result.current[1]({ type: 'ADD_GOAL_EVENT', payload: { event, raiseScore: true } }); });
    expect(saveToHistory).toHaveBeenCalledTimes(1);
    expect(saveToHistory.mock.calls[0][0]).toEqual({ gameEvents: [event], homeScore: 1 });
    act(() => { result.current[1]({ type: 'AMEND_GAME_EVENT', payload: { ...event, scorerId: 'p1' } }); });
    expect(saveToHistory).toHaveBeenCalledTimes(1);
    expect(patchCurrentHistory).toHaveBeenCalledTimes(1);
  });
});
