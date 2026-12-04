/**
 * Tests for useGamePersistence hook
 *
 * @critical - Core persistence workflows (save, load, delete)
 * @jest-environment jsdom
 */

import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { markGameReplacedByCloud, GAME_REPLACED_BY_CLOUD_EVENT } from '@/sync/syncEvents';
import { useGamePersistence } from '../useGamePersistence';
import type { UseGamePersistenceParams } from '../useGamePersistence';
import type { UseFieldCoordinationReturn } from '../useFieldCoordination';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { ValidationError } from '@/interfaces/DataStoreErrors';
import type { AppState, Player, PlayerAssessment } from '@/types';
import type { GameSessionState } from '@/hooks/useGameSessionReducer';
import React from 'react';

// Mock savedGames utilities
// The planner cleanup shims route through getDataStore() since cloud sync
// PR 3 - stub them so game deletion doesn't boot the real factory here.
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({
  deleteGameSubs: jest.fn(async () => true),
}));
jest.mock('@/utils/playtimePlanner/planLinks', () => ({
  deletePlanLink: jest.fn(async () => true),
}));

jest.mock('@/utils/savedGames', () => ({
  saveGame: jest.fn().mockResolvedValue(true),
  // Deep-review: silent saves verify the game still exists (ghost guard).
  getGame: jest.fn().mockResolvedValue({ teamName: 'T' }),
  deleteGame: jest.fn().mockResolvedValue(true),
  removeGameEvent: jest.fn().mockResolvedValue({}),
  getLatestGameId: jest.fn().mockResolvedValue(null),
  createGame: jest.fn((snapshot: AppState) => {
    const gameId = `game-${Date.now()}`;
    return Promise.resolve({ gameId, gameData: snapshot });
  }),
}));

// Mock appSettings utilities
jest.mock('@/utils/appSettings', () => ({
  saveCurrentGameIdSetting: jest.fn().mockResolvedValue(undefined),
}));

// Mock timerStateManager
jest.mock('@/utils/timerStateManager', () => ({
  clearTimerState: jest.fn().mockResolvedValue(undefined),
}));

// Mock timerAnchor (localStorage wall-clock anchor)
jest.mock('@/utils/timerAnchor', () => ({
  clearTimerAnchor: jest.fn(),
}));

// Mock useDataStore for user-scoped storage
const TEST_USER_ID = 'test-user-123';
jest.mock('@/hooks/useDataStore', () => ({
  useDataStore: () => ({
    userId: TEST_USER_ID,
    getStore: jest.fn(),
    isUserScoped: true,
  }),
}));

// Simple integration tests that verify behavior without extensive mocking
// These provide regression protection for critical persistence logic

const createMockGameSessionState = (overrides?: Partial<GameSessionState>): GameSessionState => ({
  teamName: 'Test Team',
  opponentName: 'Opponent Team',
  gameDate: '2024-01-01',
  homeScore: 2,
  awayScore: 1,
  gameNotes: 'Test notes',
  homeOrAway: 'home',
  numberOfPeriods: 2,
  periodDurationMinutes: 45,
  currentPeriod: 1,
  gameStatus: 'inProgress',
  selectedPlayerIds: ['player1', 'player2'],
  gamePersonnel: [],
  seasonId: 'season1',
  tournamentId: 'tournament1',
  demandFactor: 5,
  gameEvents: [],
  timeElapsedInSeconds: 0,
  startTimestamp: null,
  isTimerRunning: false,
  subIntervalMinutes: 15,
  nextSubDueTimeSeconds: 900,
  subAlertLevel: 'none',
  lastSubConfirmationTimeSeconds: 0,
  completedIntervalDurations: [], // Always [] in the real reducer initial state
  showPlayerNames: true,
  ...overrides,
});

const createMockFieldCoordination = (): UseFieldCoordinationReturn => ({
  playersOnField: [],
  opponents: [],
  drawings: [],
  draggingPlayerFromBarInfo: null,
  isDrawingEnabled: false,
  isTacticsBoardView: false,
  tacticalDiscs: [],
  tacticalDrawings: [],
  tacticalBallPosition: null,
  showResetFieldConfirm: false,
  handlePlayerMove: jest.fn(),
  handlePlayerMoveEnd: jest.fn(),
  handlePlayerRemove: jest.fn(),
  handleDropOnField: jest.fn(),
  handlePlayerDragStartFromBar: jest.fn(),
  handlePlayerTapInBar: jest.fn(),
  handleOpponentAdd: jest.fn(),
  handleOpponentRemove: jest.fn(),
  handleOpponentMove: jest.fn(),
  handleOpponentMoveEnd: jest.fn(),
  handleDrawingStart: jest.fn(),
  handleDrawingMove: jest.fn(),
  handleDrawingEnd: jest.fn(),
  handleDrawingRemove: jest.fn(),
  handleDrawingModeToggle: jest.fn(),
  handleFieldReset: jest.fn(),
  handleResetFieldCancel: jest.fn(),
  handleResetFieldConfirm: jest.fn(),
  handleTacticalDiscAdd: jest.fn(),
  handleTacticalDiscRemove: jest.fn(),
  handleTacticalDiscMove: jest.fn(),
  handleTacticalDiscMoveEnd: jest.fn(),
  handleTacticalBallPositionUpdate: jest.fn(),
  handleTacticalDrawingStart: jest.fn(),
  handleTacticalDrawingMove: jest.fn(),
  handleTacticalDrawingEnd: jest.fn(),
  handleTacticalDrawingRemove: jest.fn(),
  handleTacticalReset: jest.fn(),
  handleTacticalFormationApply: jest.fn(),
  handleTacticsBoardToggle: jest.fn(),
} as unknown as UseFieldCoordinationReturn);

const createMockParams = (overrides?: Partial<UseGamePersistenceParams>): UseGamePersistenceParams => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return {
    currentGameId: 'game123',
    setCurrentGameId: jest.fn(),
    gameSessionState: createMockGameSessionState(),
    fieldCoordination: createMockFieldCoordination(),
    availablePlayers: [] as Player[],
    playerAssessments: {} as Record<string, PlayerAssessment>,
    isPlayed: true,
    initialLoadComplete: true,
    appliedGameId: 'game123',
    savedGames: {},
    setSavedGames: jest.fn(),
    resetHistory: jest.fn(),
    dispatchGameSession: jest.fn(),
    showToast: jest.fn(),
    t: jest.fn((key: string) => key) as unknown as UseGamePersistenceParams['t'],
    queryClient,
    ...overrides,
  };
};

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children);
  Wrapper.displayName = 'TestWrapper';
  return Wrapper;
};

describe('useGamePersistence', () => {
  describe('Hook Interface', () => {
    /**
     * Tests that hook returns all required exports
     * @critical
     */
    it('should return all required handlers and state', () => {
      const params = createMockParams();
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      // Verify all required exports are present
      // (handleLoadGame/handleDeleteGame + their loading/error states LIFTED
      // to useLoadGameController, L.3a)
      expect(result.current).toHaveProperty('handleQuickSaveGame');
      expect(result.current).toHaveProperty('handleDeleteGameEvent');

      // Verify handlers are functions
      expect(typeof result.current.handleQuickSaveGame).toBe('function');
      expect(typeof result.current.handleDeleteGameEvent).toBe('function');
    });

    /**
     * Tests initial state values
     * @integration
     */
    it('should initialize with correct default state', () => {
      const params = createMockParams();
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      // Load/delete state lifted to useLoadGameController (L.3a); the hook's
      // remaining stateful surface is the save/undo machinery.
      expect(typeof result.current.handleQuickSaveGame).toBe('function');
    });

    /**
     * Tests that handlers are stable across renders
     * @integration
     */
    it('should return stable handler references', () => {
      const params = createMockParams();
      const { result, rerender } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      const handlers1 = {
        handleQuickSaveGame: result.current.handleQuickSaveGame,
        handleDeleteGameEvent: result.current.handleDeleteGameEvent,
      };

      rerender();

      const handlers2 = {
        handleQuickSaveGame: result.current.handleQuickSaveGame,
        handleDeleteGameEvent: result.current.handleDeleteGameEvent,
      };

      // Handlers should be stable (same reference)
      expect(handlers1.handleQuickSaveGame).toBe(handlers2.handleQuickSaveGame);
      expect(handlers1.handleDeleteGameEvent).toBe(handlers2.handleDeleteGameEvent);
    });
  });

  describe('Quick save: undo preservation + cache (CR-H7)', () => {
    it('does NOT reset undo history on a silent auto-save', async () => {
      const params = createMockParams();
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true); // silent (auto-save)
      });

      // The undo stack must survive auto-save; otherwise undo only ever reaches the
      // single most-recent change during a match.
      expect(params.resetHistory).not.toHaveBeenCalled();
    });

    /**
     * Review 4.28: the autosave path hands a TRANSIENT failure back to useAutoSave's
     * retry (it used to be swallowed here, so the backoff never ran); other callers
     * still get the false result, and a deterministic failure is never rethrown.
     * @critical
     */
    it('rethrows a transient save failure only for the autosave path', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      const params = createMockParams({ savedGames: { game123: {} as unknown as AppState }, currentGameId: 'game123' });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });
      (saveGame as jest.Mock).mockRejectedValueOnce(new Error('The database connection is closing: transaction is busy'));
      await act(async () => {
        await expect(result.current.handleQuickSaveGame(true, true, true)).rejects.toThrow(/busy/);
      });
      // The other two log the failure (expected console output).
      const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        (saveGame as jest.Mock).mockRejectedValueOnce(new Error('The database connection is closing: transaction is busy'));
        await act(async () => {
          await expect(result.current.handleQuickSaveGame(true, true)).resolves.toBe(false);
        });
        (saveGame as jest.Mock).mockRejectedValueOnce(new Error('some deterministic failure'));
        await act(async () => {
          await expect(result.current.handleQuickSaveGame(true, true, true)).resolves.toBe(false);
        });
        expect(errorSpy).toHaveBeenCalled(); // logged as a real failure, not retried
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('resets undo history on an explicit (manual) save', async () => {
      const params = createMockParams();
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(false); // manual save
      });

      expect(params.resetHistory).toHaveBeenCalled();
    });

    it('preserves isFriendly from the saved record (it is not carried in the session, so autosave must not drop it)', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      (saveGame as jest.Mock).mockClear();
      const params = createMockParams({
        currentGameId: 'game123',
        // The persisted record is a friendly; the live session state has no such
        // field. A full-overwrite autosave must carry it through.
        savedGames: { game123: { isFriendly: true } as unknown as AppState },
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true); // silent autosave
      });

      expect(saveGame).toHaveBeenCalledTimes(1);
      expect((saveGame as jest.Mock).mock.calls[0][1]).toEqual(
        expect.objectContaining({ isFriendly: true }),
      );
    });

    it('defaults isFriendly to false when the record has none', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      (saveGame as jest.Mock).mockClear();
      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { game123: {} as unknown as AppState },
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true);
      });

      expect((saveGame as jest.Mock).mock.calls[0][1]).toEqual(
        expect.objectContaining({ isFriendly: false }),
      );
    });

    /**
     * @critical - the armband is set in Game Settings and never enters the
     * live session, so a full-overwrite autosave would erase it moments after
     * the coach recorded it.
     */
    it('preserves captainId from the saved record', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      (saveGame as jest.Mock).mockClear();
      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { game123: { captainId: 'p7' } as unknown as AppState },
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true);
      });

      expect((saveGame as jest.Mock).mock.calls[0][1]).toEqual(
        expect.objectContaining({ captainId: 'p7' }),
      );
    });

    /**
     * @critical - the Taso fixture link (club layer, 075) is set when the game is
     * created from a fixture and never enters the live session; losing it on
     * autosave makes opening the fixture again add a second game.
     */
    it('preserves tasoMatchId from the saved record', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      (saveGame as jest.Mock).mockClear();
      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { game123: { tasoMatchId: '3000103' } as unknown as AppState },
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true);
      });

      expect((saveGame as jest.Mock).mock.calls[0][1]).toEqual(
        expect.objectContaining({ tasoMatchId: '3000103' }),
      );
    });

    /**
     * Review 3.23: while the assessments are not loaded (still loading, or the read
     * failed) the hook holds an empty set - a full-overwrite autosave must keep the
     * stored ratings, not wipe them.
     * @critical
     */
    it('keeps the stored assessments when they have not been loaded', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      (saveGame as jest.Mock).mockClear();
      const stored = { p1: { overall: 8, sliders: {}, createdAt: 1 } };
      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { game123: { assessments: stored } as unknown as AppState },
        playerAssessments: {},
        assessmentsLoaded: false,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });
      await act(async () => { await result.current.handleQuickSaveGame(true); });
      expect((saveGame as jest.Mock).mock.calls[0][1]).toEqual(expect.objectContaining({ assessments: stored }));
    });

    it('never writes the hook\'s (possibly previous game\'s) set while not loaded; a stored game without ratings stays without', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      (saveGame as jest.Mock).mockClear();
      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { game123: {} as unknown as AppState }, // legacy record: no assessments key
        playerAssessments: { pX: { overall: 7, sliders: {}, createdAt: 1 } } as never, // another game's set
        assessmentsLoaded: false,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });
      await act(async () => { await result.current.handleQuickSaveGame(true); });
      expect((saveGame as jest.Mock).mock.calls[0][1]).toEqual(expect.objectContaining({ assessments: {} }));
    });

    it('skips the autosave when ratings are not loaded and there is no stored copy to keep', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      (saveGame as jest.Mock).mockClear();
      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: {},
        playerAssessments: {},
        assessmentsLoaded: false,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      let saved = true;
      try {
        await act(async () => { saved = await result.current.handleQuickSaveGame(true); });
      } finally {
        warn.mockRestore();
      }
      expect(saved).toBe(false);
      expect(saveGame).not.toHaveBeenCalled();
    });

    it('saves the hook\'s assessments once they are loaded', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      (saveGame as jest.Mock).mockClear();
      const fresh = { p1: { overall: 9, sliders: {}, createdAt: 2 } };
      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { game123: { assessments: { p1: { overall: 8, sliders: {}, createdAt: 1 } } } as unknown as AppState },
        playerAssessments: fresh as never,
        assessmentsLoaded: true,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });
      await act(async () => { await result.current.handleQuickSaveGame(true); });
      expect((saveGame as jest.Mock).mock.calls[0][1]).toEqual(expect.objectContaining({ assessments: fresh }));
    });

    /**
     * Review 4.6: travel set on the Home card, and a paused match's stored status,
     * survive a save (they are not part of the live session).
     * @critical
     */
    describe('fields the live session does not carry', () => {
      const save = async (params: UseGamePersistenceParams) => {
        const { saveGame } = jest.requireMock('@/utils/savedGames');
        (saveGame as jest.Mock).mockClear();
        const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });
        await act(async () => { await result.current.handleQuickSaveGame(true); });
        return (saveGame as jest.Mock).mock.calls[0][1] as AppState;
      };

      /**
       * Review 4.9: "Not played yet" on a game that already has clock time sticks; the
       * auto-promotion happens only when the evidence first appears.
       * @critical
       */
      it("keeps the coach's 'not played' on a game that already had clock time", async () => {
        const saved = await save(createMockParams({
          currentGameId: 'game123',
          isPlayed: false,
          savedGames: { game123: { timeElapsedInSeconds: 600, isPlayed: false } as unknown as AppState },
          gameSessionState: createMockGameSessionState({ timeElapsedInSeconds: 600 }),
        }));
        expect(saved.isPlayed).toBe(false);
      });

      it('promotes a note-only write-up once the match day has passed', async () => {
        const notes = [{ id: 'n1', type: 'note', time: 0 }];
        const saved = await save(createMockParams({
          currentGameId: 'game123',
          isPlayed: false,
          savedGames: { game123: { gameDate: '2020-01-01', gameEvents: notes, timeElapsedInSeconds: 0, isPlayed: false } as unknown as AppState },
          gameSessionState: createMockGameSessionState({ gameDate: '2020-01-01', gameEvents: notes as never, timeElapsedInSeconds: 0 }),
        }));
        expect(saved.isPlayed).toBe(true);
      });

      it('promotes a booked fixture to played once its clock first runs', async () => {
        const saved = await save(createMockParams({
          currentGameId: 'game123',
          isPlayed: false,
          savedGames: { game123: { timeElapsedInSeconds: 0, isPlayed: false } as unknown as AppState },
          gameSessionState: createMockGameSessionState({ timeElapsedInSeconds: 30 }),
        }));
        expect(saved.isPlayed).toBe(true);
      });

      it('keeps the arrival buffer and drive time', async () => {
        const saved = await save(createMockParams({
          currentGameId: 'game123',
          savedGames: { game123: { arrivalBufferMinutes: 45, travelMinutes: 30 } as unknown as AppState },
        }));
        expect(saved).toMatchObject({ arrivalBufferMinutes: 45, travelMinutes: 30 });
      });

      it('keeps a paused match in progress (loading coerced it to notStarted)', async () => {
        const saved = await save(createMockParams({
          currentGameId: 'game123',
          savedGames: { game123: { gameStatus: 'inProgress' } as unknown as AppState },
          gameSessionState: createMockGameSessionState({ gameStatus: 'notStarted', timeElapsedInSeconds: 1170, currentPeriod: 1 }),
        }));
        expect(saved.gameStatus).toBe('inProgress');
      });

      it('saves notStarted once the clock was reset', async () => {
        const saved = await save(createMockParams({
          currentGameId: 'game123',
          savedGames: { game123: { gameStatus: 'inProgress' } as unknown as AppState },
          gameSessionState: createMockGameSessionState({ gameStatus: 'notStarted', timeElapsedInSeconds: 0, currentPeriod: 1 }),
        }));
        expect(saved.gameStatus).toBe('notStarted');
      });
    });

    it('keeps the saved-games cache fresh via setQueryData, not invalidateQueries (no per-save refetch)', async () => {
      const params = createMockParams();
      const invalidateSpy = jest.spyOn(params.queryClient, 'invalidateQueries');
      const setDataSpy = jest.spyOn(params.queryClient, 'setQueryData');
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true); // silent (auto-save)
      });

      expect(invalidateSpy).not.toHaveBeenCalled();
      expect(setDataSpy).toHaveBeenCalled();
    });
  });

  // 'Load Game Behavior' + 'Delete Game Behavior' suites MOVED to
  // src/hooks/useLoadGameController.test.tsx (L.3a lift).

  describe('Delete Game Event Behavior', () => {
    /**
     * Tests return value when event not found
     * @edge-case
     */
    it('should return false when event not found', async () => {
      // Suppress console.error for this test as we expect an error
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      const params = createMockParams({
        gameSessionState: createMockGameSessionState({ gameEvents: [] }),
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      let deleteResult: boolean = true;
      await act(async () => {
        deleteResult = await result.current.handleDeleteGameEvent('nonexistent');
      });

      expect(deleteResult).toBe(false);
      consoleErrorSpy.mockRestore();
    });

    /**
     * Tests return value when no currentGameId
     * @edge-case
     */
    it('should return false when currentGameId is null', async () => {
      // Suppress console.error for this test as we expect an error
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      const params = createMockParams({
        currentGameId: null,
        gameSessionState: createMockGameSessionState({
          gameEvents: [{ id: 'event1', type: 'goal', time: 0 }],
        }),
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      let deleteResult: boolean = true;
      await act(async () => {
        deleteResult = await result.current.handleDeleteGameEvent('event1');
      });

      expect(deleteResult).toBe(false);
      consoleErrorSpy.mockRestore();
    });

    /**
     * Tests that delete updates both state and storage
     * @critical
     */
    it('should dispatch DELETE_GAME_EVENT_WITH_SCORE atomically when deleting goal', async () => {
      const dispatchGameSession = jest.fn();
      const goalEvent = { id: 'event1', type: 'goal' as const, time: 60 };
      const params = createMockParams({
        currentGameId: 'game123',
        gameSessionState: createMockGameSessionState({
          gameEvents: [goalEvent],
        }),
        dispatchGameSession,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleDeleteGameEvent('event1');
      });

      await waitFor(() => {
        // Verify atomic DELETE_GAME_EVENT_WITH_SCORE dispatch
        expect(dispatchGameSession).toHaveBeenCalledWith({
          type: 'DELETE_GAME_EVENT_WITH_SCORE',
          payload: goalEvent
        });

        // Should be called exactly once (atomic operation)
        expect(dispatchGameSession).toHaveBeenCalledTimes(1);
      });
    });

    /**
     * Tests that opponentGoal also triggers atomic delete with score adjustment
     * @critical
     */
    it('should dispatch DELETE_GAME_EVENT_WITH_SCORE atomically when deleting opponent goal', async () => {
      const dispatchGameSession = jest.fn();
      const opponentGoalEvent = { id: 'event2', type: 'opponentGoal' as const, time: 30 };
      const params = createMockParams({
        currentGameId: 'game123',
        gameSessionState: createMockGameSessionState({
          gameEvents: [opponentGoalEvent],
        }),
        dispatchGameSession,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleDeleteGameEvent('event2');
      });

      await waitFor(() => {
        expect(dispatchGameSession).toHaveBeenCalledWith({
          type: 'DELETE_GAME_EVENT_WITH_SCORE',
          payload: opponentGoalEvent
        });

        // Should be called exactly once (atomic operation)
        expect(dispatchGameSession).toHaveBeenCalledTimes(1);
      });
    });

    /**
     * CR-H6: a double-tapped delete confirm must not delete twice. The second
     * concurrent call for the same event is rejected by the in-flight guard, so
     * storage removal and the score-adjusting dispatch each happen exactly once.
     * @critical
     */
    it('ignores a concurrent duplicate delete for the same event (CR-H6)', async () => {
      const savedGames = require('@/utils/savedGames');
      const dispatchGameSession = jest.fn();
      const goalEvent = { id: 'event1', type: 'goal' as const, time: 60 };
      const params = createMockParams({
        currentGameId: 'game123',
        gameSessionState: createMockGameSessionState({ gameEvents: [goalEvent] }),
        dispatchGameSession,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      let r1: boolean = false;
      let r2: boolean = true;
      await act(async () => {
        // Fire both before awaiting — simulates a rapid double-tap of the confirm.
        const p1 = result.current.handleDeleteGameEvent('event1');
        const p2 = result.current.handleDeleteGameEvent('event1');
        [r1, r2] = await Promise.all([p1, p2]);
      });

      // First succeeds, second is rejected by the guard.
      expect(r1).toBe(true);
      expect(r2).toBe(false);
      // Storage removal and score dispatch each happened exactly once.
      expect(savedGames.removeGameEvent).toHaveBeenCalledTimes(1);
      expect(dispatchGameSession).toHaveBeenCalledTimes(1);
    });

    /**
     * Tests that non-goal events use atomic action but don't adjust score
     * @integration
     */
    it('should dispatch DELETE_GAME_EVENT_WITH_SCORE for non-goal events (no score change)', async () => {
      const dispatchGameSession = jest.fn();
      const substitutionEvent = { id: 'event3', type: 'substitution' as const, time: 45 };
      const params = createMockParams({
        currentGameId: 'game123',
        gameSessionState: createMockGameSessionState({
          gameEvents: [substitutionEvent],
        }),
        dispatchGameSession,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleDeleteGameEvent('event3');
      });

      await waitFor(() => {
        // Should call atomic action once (score remains unchanged for non-goal events)
        expect(dispatchGameSession).toHaveBeenCalledTimes(1);
        expect(dispatchGameSession).toHaveBeenCalledWith({
          type: 'DELETE_GAME_EVENT_WITH_SCORE',
          payload: substitutionEvent
        });
      });
    });
  });

  describe('Auto-Save Behavior', () => {
    /**
     * Review 4.10: resetting a PAUSED clock changes no field the immediate tier used to
     * watch, so the reset was never saved; status and period are watched now.
     * @critical
     */
    it('saves a reset of a paused clock', async () => {
      const { saveGame } = jest.requireMock('@/utils/savedGames');
      const paused = createMockGameSessionState({ gameStatus: 'inProgress', currentPeriod: 1, timeElapsedInSeconds: 600, isTimerRunning: false });
      const base = createMockParams({
        currentGameId: 'game123',
        initialLoadComplete: true,
        appliedGameId: 'game123',
        savedGames: { game123: { gameStatus: 'inProgress', timeElapsedInSeconds: 600 } as unknown as AppState },
        gameSessionState: paused,
      });
      const { rerender } = renderHook((props: UseGamePersistenceParams) => useGamePersistence(props), {
        wrapper: createWrapper(), initialProps: base,
      });
      await act(async () => {});
      (saveGame as jest.Mock).mockClear();
      const reset = { ...paused, gameStatus: 'notStarted' as const, currentPeriod: 1, timeElapsedInSeconds: 0 };
      rerender({ ...base, gameSessionState: reset });
      await waitFor(() => expect(saveGame).toHaveBeenCalled());
      const savedState = (saveGame as jest.Mock).mock.calls.at(-1)[1] as AppState;
      expect(savedState).toMatchObject({ gameStatus: 'notStarted', timeElapsedInSeconds: 0 });
    });

    /**
     * Tests that auto-save is enabled for non-default games
     * @integration
     */
    it('should enable auto-save for non-default game IDs', () => {
      const params = createMockParams({
        currentGameId: 'game123',
        initialLoadComplete: true,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      // Auto-save should be active (enabled via useAutoSave hook)
      // This is verified by the hook being called with enabled: true
      expect(result.current).toBeDefined();
    });

    /**
     * Tests that auto-save is disabled for DEFAULT_GAME_ID
     * @integration
     */
    it('should disable auto-save for DEFAULT_GAME_ID', () => {
      const params = createMockParams({
        currentGameId: DEFAULT_GAME_ID,
        initialLoadComplete: true,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      // Auto-save should be disabled for default game
      // useAutoSave hook called with enabled: false
      expect(result.current).toBeDefined();
    });

    /**
     * Tests that auto-save is disabled during initial load
     * @integration
     */
    it('should disable auto-save until initial load completes', () => {
      const params = createMockParams({
        currentGameId: 'game123',
        initialLoadComplete: false,
      });
      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      // Auto-save should be disabled until load completes
      expect(result.current).toBeDefined();
    });

    /**
     * Tests that auto-save triggers save when critical data changes
     * @critical
     */
    it('should trigger auto-save when critical data changes', async () => {
      jest.useFakeTimers();

      const setSavedGames = jest.fn();
      const params = createMockParams({
        currentGameId: 'game123',
        initialLoadComplete: true,
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ homeScore: 0 }),
      });

      const { rerender } = renderHook(
        (props) => useGamePersistence(props),
        { initialProps: params, wrapper: createWrapper() }
      );

      // Clear any initial calls
      setSavedGames.mockClear();

      // Modify critical state (homeScore should trigger immediate save)
      const updatedParams = {
        ...params,
        gameSessionState: createMockGameSessionState({ homeScore: 5 }),
      };

      act(() => {
        rerender(updatedParams);
      });

      // Flush timers to trigger immediate tier (0ms delay)
      act(() => {
        jest.runAllTimers();
      });

      // Verify save was triggered
      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalled();
      });

      jest.useRealTimers();
    });

    /**
     * Review 3.5b: opening a match is not an edit. The session shows defaults until the
     * saved game's data lands; autosave must take its baseline from the loaded game, or
     * merely opening a match saves it (offline, that save then beat newer edits made on
     * another device).
     * @critical
     */
    it('does not save when a game is opened, only when the coach then changes it', async () => {
      jest.useFakeTimers();
      const setSavedGames = jest.fn();
      const before = createMockParams({
        currentGameId: 'game123',
        appliedGameId: null, // the load has not landed yet: session shows defaults
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ homeScore: 0, opponentName: 'Opponent' }),
      });
      const { rerender } = renderHook((props) => useGamePersistence(props), { initialProps: before, wrapper: createWrapper() });

      // The saved game's data lands (score, names...) and is marked applied.
      const loaded = { ...before, appliedGameId: 'game123', gameSessionState: createMockGameSessionState({ homeScore: 2, opponentName: 'Kuusiston Kiri' }) };
      act(() => { rerender(loaded); });
      // Let any (async) save run to completion before asserting none happened.
      await act(async () => { await jest.runAllTimersAsync(); });
      expect(setSavedGames).not.toHaveBeenCalled();

      // A real change by the coach is saved.
      act(() => { rerender({ ...loaded, gameSessionState: createMockGameSessionState({ homeScore: 3, opponentName: 'Kuusiston Kiri' }) }); });
      act(() => { jest.runAllTimers(); });
      await waitFor(() => expect(setSavedGames).toHaveBeenCalled());
      jest.useRealTimers();
    });

    /**
     * Review 3.7: once a refused save made the cloud copy replace this game, the match
     * (opened before that) holds the outdated game: none of its saves may go out, or they
     * would overwrite the kept version. The unmount flush goes through the same save.
     * @critical
     */
    it('does not save a game that was replaced by the cloud version since it was opened', async () => {
      jest.useFakeTimers();
      const setSavedGames = jest.fn();
      const params = createMockParams({
        currentGameId: 'game_replaced',
        appliedGameId: 'game_replaced',
        savedGames: { 'game_replaced': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ homeScore: 0 }),
      });
      const { rerender, unmount } = renderHook((props) => useGamePersistence(props), { initialProps: params, wrapper: createWrapper() });
      markGameReplacedByCloud('game_replaced');
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const reloadRequests: string[] = [];
      const onReload = (e: Event) => reloadRequests.push((e as CustomEvent).detail.gameId);
      window.addEventListener(GAME_REPLACED_BY_CLOUD_EVENT, onReload);
      act(() => { rerender({ ...params, gameSessionState: createMockGameSessionState({ homeScore: 5 }) }); });
      await act(async () => { await jest.runAllTimersAsync(); });
      act(() => { rerender({ ...params, gameSessionState: createMockGameSessionState({ homeScore: 6 }) }); }); // a second refused save
      await act(async () => { await jest.runAllTimersAsync(); });
      unmount();
      await act(async () => { await jest.runAllTimersAsync(); });
      expect(setSavedGames).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('replaced by the cloud version'));
      expect(reloadRequests).toContain('game_replaced'); // never silent: the page reloads the match
      // ...once per replacement: the save on leaving does not ask again (review 4.28).
      expect(reloadRequests).toHaveLength(1);
      warn.mockRestore();
      window.removeEventListener(GAME_REPLACED_BY_CLOUD_EVENT, onReload);
      jest.useRealTimers();
    });

    /**
     * Regression for CR-H7 / sync-icon flicker: a running clock ticks
     * timeElapsedInSeconds every second, but that must NOT trigger an auto-save
     * (and cloud sync) on every tick. The clock is saved when the timer STOPS
     * (isTimerRunning flips), not on each tick.
     * @critical
     */
    it('does NOT auto-save on a timer tick, but DOES when the timer stops', async () => {
      jest.useFakeTimers();

      const setSavedGames = jest.fn();
      const params = createMockParams({
        currentGameId: 'game123',
        initialLoadComplete: true,
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ isTimerRunning: true, timeElapsedInSeconds: 10 }),
      });

      const { rerender } = renderHook(
        (props) => useGamePersistence(props),
        { initialProps: params, wrapper: createWrapper() }
      );
      setSavedGames.mockClear();

      // A tick: only timeElapsedInSeconds advances. Must NOT trigger a save.
      act(() => {
        rerender({
          ...params,
          gameSessionState: createMockGameSessionState({ isTimerRunning: true, timeElapsedInSeconds: 11 }),
        });
      });
      act(() => { jest.runAllTimers(); });
      expect(setSavedGames).not.toHaveBeenCalled();

      // Timer stops (pause): isTimerRunning flips → immediate save fires.
      act(() => {
        rerender({
          ...params,
          gameSessionState: createMockGameSessionState({ isTimerRunning: false, timeElapsedInSeconds: 11 }),
        });
      });
      act(() => { jest.runAllTimers(); });
      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalled();
      });

      // Timer starts/resumes: isTimerRunning flips true → immediate save fires
      // (persists the recovered clock on boot auto-resume).
      setSavedGames.mockClear();
      act(() => {
        rerender({
          ...params,
          gameSessionState: createMockGameSessionState({ isTimerRunning: true, timeElapsedInSeconds: 11 }),
        });
      });
      act(() => { jest.runAllTimers(); });
      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalled();
      });

      jest.useRealTimers();
    });

    /**
     * Regression (review L2): confirming a substitution updates the sub log
     * (completedIntervalDurations / lastSubConfirmationTimeSeconds). Those fields
     * must be watched so the sub record persists immediately — otherwise it's lost
     * if the app is killed before another watched field changes.
     * @critical
     */
    it('auto-saves when a substitution is confirmed (sub-log fields change)', async () => {
      jest.useFakeTimers();

      const setSavedGames = jest.fn();
      const params = createMockParams({
        currentGameId: 'game123',
        initialLoadComplete: true,
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ lastSubConfirmationTimeSeconds: 0 }),
      });

      const { rerender } = renderHook(
        (props) => useGamePersistence(props),
        { initialProps: params, wrapper: createWrapper() }
      );
      setSavedGames.mockClear();

      // A sub confirmation advances lastSubConfirmationTimeSeconds → immediate save.
      act(() => {
        rerender({
          ...params,
          gameSessionState: createMockGameSessionState({ lastSubConfirmationTimeSeconds: 300 }),
        });
      });
      act(() => { jest.runAllTimers(); });

      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalled();
      });

      jest.useRealTimers();
    });

    /**
     * Regression (review L2): the interval log itself (completedIntervalDurations)
     * must also trigger an immediate save when a sub appends a new interval.
     * @critical
     */
    it('auto-saves when the substitution interval log grows', async () => {
      jest.useFakeTimers();

      const setSavedGames = jest.fn();
      const params = createMockParams({
        currentGameId: 'game123',
        initialLoadComplete: true,
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ completedIntervalDurations: [] }),
      });

      const { rerender } = renderHook(
        (props) => useGamePersistence(props),
        { initialProps: params, wrapper: createWrapper() }
      );
      setSavedGames.mockClear();

      // A confirmed sub appends an interval → immediate save.
      act(() => {
        rerender({
          ...params,
          gameSessionState: createMockGameSessionState({
            completedIntervalDurations: [{ period: 1, duration: 300, timestamp: 300 }],
          }),
        });
      });
      act(() => { jest.runAllTimers(); });

      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalled();
      });

      jest.useRealTimers();
    });

    /**
     * Tests that auto-save debounces non-critical changes
     * @integration
     */
    it('should debounce auto-save for non-critical data changes', async () => {
      jest.useFakeTimers();

      const setSavedGames = jest.fn();
      const params = createMockParams({
        currentGameId: 'game123',
        initialLoadComplete: true,
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ teamName: 'Original Team' }),
      });

      const { rerender } = renderHook(
        (props) => useGamePersistence(props),
        { initialProps: params, wrapper: createWrapper() }
      );

      // Clear any initial calls
      setSavedGames.mockClear();

      // Modify non-critical state (teamName should trigger short 500ms debounce)
      const updatedParams = {
        ...params,
        gameSessionState: createMockGameSessionState({ teamName: 'Updated Team' }),
      };

      act(() => {
        rerender(updatedParams);
      });

      // Should NOT save immediately
      expect(setSavedGames).not.toHaveBeenCalled();

      // Advance timers by 500ms
      act(() => {
        jest.advanceTimersByTime(500);
      });

      // Now save should have been triggered
      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalled();
      });

      jest.useRealTimers();
    });

    /**
     * @critical - REGRESSION. The match's own details (kick-off, pitch, date,
     * venue) were never on the watched list, so a coach who changed ONLY one
     * of them in Ottelutiedot changed nothing the autosave looked at: the edit
     * lived in the session until the match unmounted, then was gone. The owner
     * hit it three times in two days before it was found.
     */
    it.each([
      ['the kick-off time', { gameTime: '14:00' }],
      ['the pitch', { fieldNumber: 'TN 2' }],
      ['the date', { gameDate: '2026-09-27' }],
      ['the venue', { gameLocation: 'Mitta-Keittiöt Areena' }],
    ])('auto-saves when only %s changes', async (_what, change) => {
      jest.useFakeTimers();

      const setSavedGames = jest.fn();
      const params = createMockParams({
        currentGameId: 'game123',
        initialLoadComplete: true,
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ teamName: 'Team' }),
      });

      const { rerender } = renderHook(
        (props) => useGamePersistence(props),
        { initialProps: params, wrapper: createWrapper() }
      );
      setSavedGames.mockClear();

      act(() => {
        rerender({
          ...params,
          gameSessionState: createMockGameSessionState({ teamName: 'Team', ...change }),
        });
      });
      act(() => {
        jest.advanceTimersByTime(500);
      });

      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalled();
      });

      jest.useRealTimers();
    });

    /**
     * Tests that auto-save (silent=true) is skipped when required fields are empty
     * This prevents false-positive ValidationErrors during user editing
     * @edge-case
     */
    it('should skip auto-save silently when required fields are empty (user editing)', async () => {
      // Suppress console.log for this test to check logger calls
      const consoleLogSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

      const setSavedGames = jest.fn();
      const { saveGame: mockSaveGame } = jest.requireMock('@/utils/savedGames');
      mockSaveGame.mockClear();

      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        // Simulate user clearing the opponentName field while typing
        gameSessionState: createMockGameSessionState({ opponentName: '' }),
      });

      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        // Call with silent=true (auto-save mode)
        await result.current.handleQuickSaveGame(true);
      });

      // Save should NOT be attempted when required field is empty during auto-save
      expect(setSavedGames).not.toHaveBeenCalled();
      expect(mockSaveGame).not.toHaveBeenCalled();

      // Logger should indicate the skip reason
      expect(consoleLogSpy).toHaveBeenCalledWith(
        expect.stringContaining('Skipping auto-save: required fields empty')
      );

      consoleLogSpy.mockRestore();
    });

    /**
     * Tests that auto-save is skipped when teamName is empty
     * @edge-case
     */
    it('should skip auto-save when teamName is empty', async () => {
      const setSavedGames = jest.fn();
      const { saveGame: mockSaveGame } = jest.requireMock('@/utils/savedGames');
      mockSaveGame.mockClear();

      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ teamName: '' }),
      });

      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true);
      });

      expect(setSavedGames).not.toHaveBeenCalled();
      expect(mockSaveGame).not.toHaveBeenCalled();
    });

    /**
     * Tests that auto-save is skipped when gameDate is empty
     * @edge-case
     */
    it('should skip auto-save when gameDate is empty', async () => {
      const setSavedGames = jest.fn();
      const { saveGame: mockSaveGame } = jest.requireMock('@/utils/savedGames');
      mockSaveGame.mockClear();

      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        gameSessionState: createMockGameSessionState({ gameDate: '' }),
      });

      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true);
      });

      expect(setSavedGames).not.toHaveBeenCalled();
      expect(mockSaveGame).not.toHaveBeenCalled();
    });

    /**
     * Tests that manual save (silent=false) still attempts save even with empty fields
     * This allows showing validation errors to the user for manual saves
     * @critical
     */
    it('should attempt manual save even when required fields are empty', async () => {
      const setSavedGames = jest.fn();
      const showToast = jest.fn();
      const { saveGame: mockSaveGame } = jest.requireMock('@/utils/savedGames');
      mockSaveGame.mockClear();

      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        showToast,
        // Empty opponentName - would trigger validation error
        gameSessionState: createMockGameSessionState({ opponentName: '' }),
      });

      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        // Call with silent=false (manual save)
        await result.current.handleQuickSaveGame(false);
      });

      // Save SHOULD be attempted for manual saves (to show validation error)
      // Note: The save utility is mocked to succeed, but in real scenario
      // it would throw ValidationError which would show toast
      expect(setSavedGames).toHaveBeenCalled();
      expect(mockSaveGame).toHaveBeenCalled();
    });

    /**
     * Tests that auto-save proceeds when all required fields have values
     * @integration
     */
    it('should proceed with auto-save when all required fields are present', async () => {
      const setSavedGames = jest.fn();
      const { saveGame: mockSaveGame } = jest.requireMock('@/utils/savedGames');
      mockSaveGame.mockClear();

      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: { 'game123': {} as AppState },
        setSavedGames,
        // All required fields have values
        gameSessionState: createMockGameSessionState({
          teamName: 'My Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-01',
        }),
      });

      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true);
      });

      // Save should proceed normally
      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalled();
        expect(mockSaveGame).toHaveBeenCalled();
      });
    });
  });

  describe('Snapshot Creation', () => {
    /**
     * Tests that volatile runtime states are excluded from snapshot
     * (timer progress is persisted, but volatile runtime timestamps are not)
     * @critical
     */
    it('should exclude volatile runtime states from game snapshot', async () => {
      const mockSavedGames = {};
      const setSavedGames = jest.fn((updater) => {
        const newGames = typeof updater === 'function' ? updater(mockSavedGames) : updater;
        // Capture the snapshot that was saved
        const gameIds = Object.keys(newGames);
        if (gameIds.length > 0) {
          const snapshot = newGames[gameIds[0]];

          // Verify timer progress IS persisted (so returning to game restores timer position)
          expect(snapshot).toHaveProperty('timeElapsedInSeconds');
          expect(snapshot.timeElapsedInSeconds).toBe(1234);

          // Verify volatile runtime states are NOT in the snapshot
          expect(snapshot).not.toHaveProperty('startTimestamp');
          expect(snapshot).not.toHaveProperty('isTimerRunning');
          expect(snapshot).not.toHaveProperty('nextSubDueTimeSeconds');
          expect(snapshot).not.toHaveProperty('subAlertLevel');

          // Verify persisted states ARE in the snapshot
          expect(snapshot).toHaveProperty('teamName');
          expect(snapshot).toHaveProperty('opponentName');
          expect(snapshot).toHaveProperty('homeScore');
          expect(snapshot).toHaveProperty('awayScore');
          expect(snapshot).toHaveProperty('gameEvents');
        }
      });

      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: mockSavedGames,
        setSavedGames,
        gameSessionState: createMockGameSessionState({
          timeElapsedInSeconds: 1234,
          startTimestamp: Date.now(),
          isTimerRunning: true,
        }),
      });

      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true);
      });

      // setSavedGames should have been called with snapshot excluding timer states
      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalledTimes(1);
      });
    });

    /**
     * Tests snapshot includes all required non-volatile AppState fields
     * @critical - Type-level regression protection
     */
    it('should include all required non-volatile AppState fields in snapshot', async () => {
      const mockSavedGames = {};
      const setSavedGames = jest.fn((updater) => {
        const newGames = typeof updater === 'function' ? updater(mockSavedGames) : updater;
        const gameIds = Object.keys(newGames);
        if (gameIds.length > 0) {
          const snapshot = newGames[gameIds[0]] as AppState;

          // This provides compile-time safety - if required fields are missing,
          // TypeScript will error. This catches issues when AppState is extended.
          const typeCheck: Omit<
            AppState,
            // Volatile runtime states intentionally excluded (not timer progress)
            | 'startTimestamp'
            | 'isTimerRunning'
            | 'nextSubDueTimeSeconds'
            | 'subAlertLevel'
          > = snapshot;

          // Runtime verification of key fields
          expect(typeCheck.teamName).toBeDefined();
          expect(typeCheck.opponentName).toBeDefined();
          expect(typeCheck.gameDate).toBeDefined();
          expect(typeCheck.homeScore).toBeDefined();
          expect(typeCheck.awayScore).toBeDefined();
          expect(typeCheck.gameNotes).toBeDefined();
          expect(typeCheck.homeOrAway).toBeDefined();
          expect(typeCheck.isPlayed).toBeDefined();
          expect(typeCheck.numberOfPeriods).toBeDefined();
          expect(typeCheck.periodDurationMinutes).toBeDefined();
          expect(typeCheck.currentPeriod).toBeDefined();
          expect(typeCheck.gameStatus).toBeDefined();
          expect(typeCheck.seasonId).toBeDefined();
          expect(typeCheck.tournamentId).toBeDefined();
          expect(typeCheck.demandFactor).toBeDefined();
          expect(typeCheck.gameEvents).toBeDefined();
          expect(typeCheck.playersOnField).toBeDefined();
          expect(typeCheck.opponents).toBeDefined();
          expect(typeCheck.drawings).toBeDefined();
          expect(typeCheck.tacticalDiscs).toBeDefined();
          expect(typeCheck.tacticalDrawings).toBeDefined();
          expect(typeCheck.availablePlayers).toBeDefined();
          expect(typeCheck.assessments).toBeDefined();
          expect(typeCheck.selectedPlayerIds).toBeDefined();
          expect(typeCheck.gamePersonnel).toBeDefined();
        }
      });

      const params = createMockParams({
        currentGameId: 'game123',
        savedGames: mockSavedGames,
        setSavedGames,
      });

      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(true);
      });

      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('Quick Save Transition', () => {
    /**
     * Tests transition from DEFAULT_GAME_ID to new game ID on first save
     * @critical
     */
    it('should create new game and transition from DEFAULT_GAME_ID', async () => {
      const setCurrentGameId = jest.fn();
      const setSavedGames = jest.fn();

      const params = createMockParams({
        currentGameId: DEFAULT_GAME_ID,
        setCurrentGameId,
        setSavedGames,
        savedGames: {},
      });

      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(false);
      });

      // Should create a new game ID and set it
      await waitFor(() => {
        expect(setCurrentGameId).toHaveBeenCalledTimes(1);
        const newGameId = setCurrentGameId.mock.calls[0][0];
        expect(newGameId).toMatch(/^game-\d+$/); // Format: game-{timestamp}
      }, { timeout: 1000 });
    });

    /**
     * Tests that existing game ID is preserved on subsequent saves
     * @integration
     */
    it('should preserve game ID on subsequent saves', async () => {
      const setCurrentGameId = jest.fn();
      const setSavedGames = jest.fn();

      const params = createMockParams({
        currentGameId: 'game123',
        setCurrentGameId,
        setSavedGames,
        savedGames: { 'game123': {} as AppState },
      });

      const { result } = renderHook(() => useGamePersistence(params), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.handleQuickSaveGame(false);
      });

      // Should update existing game, not change ID
      await waitFor(() => {
        expect(setSavedGames).toHaveBeenCalledTimes(1);
      });

      // setCurrentGameId should NOT be called (ID already set)
      expect(setCurrentGameId).not.toHaveBeenCalled();
    });
  });

  // Regression (review H3): callers that discard/replace the session ("Save before
  // new game") must be able to tell whether the save actually succeeded.
  describe('handleQuickSaveGame return contract', () => {
    it('returns true when the save succeeds', async () => {
      const { result } = renderHook(() => useGamePersistence(createMockParams()), {
        wrapper: createWrapper(),
      });

      let outcome: boolean | undefined;
      await act(async () => {
        outcome = await result.current.handleQuickSaveGame();
      });

      expect(outcome).toBe(true);
    });

    it('returns false (and shows an error) when the underlying save throws', async () => {
      // The catch path logs via logger.error; suppress the expected console.error
      // so the global console guard doesn't fail this intentional-failure test.
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const savedGamesUtil = require('@/utils/savedGames');
      savedGamesUtil.saveGame.mockRejectedValueOnce(new Error('storage failure'));
      const showToast = jest.fn();

      try {
        const { result } = renderHook(
          () => useGamePersistence(createMockParams({ showToast })),
          { wrapper: createWrapper() }
        );

        let outcome: boolean | undefined;
        await act(async () => {
          outcome = await result.current.handleQuickSaveGame();
        });

        expect(outcome).toBe(false);
        expect(showToast).toHaveBeenCalledWith(expect.any(String), 'error');
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });

    /**
     * @critical - autosave suppresses its error toast so a network blip does
     * not interrupt a match. A ValidationError is not a blip: it repeats
     * identically forever, so the coach goes on recording goals, positions and
     * assessments while none of it is kept, and learns on reload.
     */
    it('speaks up when an autosave fails in a way that will never succeed', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      // The reason is logged on purpose (it is internal English, not for the
      // toast); the global console guard would otherwise fail this test.
      const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const savedGamesUtil = require('@/utils/savedGames');
      savedGamesUtil.saveGame.mockRejectedValue(
        new ValidationError('Game notes cannot exceed 4000 characters (got 4210)', 'gameNotes', 'x'),
      );
      const showToast = jest.fn();

      try {
        const { result } = renderHook(
          () => useGamePersistence(createMockParams({ showToast })),
          { wrapper: createWrapper() }
        );

        // silent + suppressErrorToast: exactly how the autosave calls it.
        await act(async () => {
          await result.current.handleQuickSaveGame(true, true);
        });

        expect(showToast).toHaveBeenCalledWith(expect.any(String), 'error');

        // ...but only once. The condition persists by definition, and a
        // warning repeating every autosave tick stops being read as one.
        showToast.mockClear();
        await act(async () => {
          await result.current.handleQuickSaveGame(true, true);
          await result.current.handleQuickSaveGame(true, true);
        });
        expect(showToast).not.toHaveBeenCalled();
      } finally {
        savedGamesUtil.saveGame.mockResolvedValue(true);
        consoleWarnSpy.mockRestore();
        consoleErrorSpy.mockRestore();
      }
    });

    it('stays quiet for a transient autosave failure, as the design intends', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const savedGamesUtil = require('@/utils/savedGames');
      savedGamesUtil.saveGame.mockRejectedValueOnce(new Error('storage failure'));
      const showToast = jest.fn();

      try {
        const { result } = renderHook(
          () => useGamePersistence(createMockParams({ showToast })),
          { wrapper: createWrapper() }
        );

        await act(async () => {
          await result.current.handleQuickSaveGame(true, true);
        });

        // A blip must not interrupt a match in progress.
        expect(showToast).not.toHaveBeenCalled();
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });
  });
});
