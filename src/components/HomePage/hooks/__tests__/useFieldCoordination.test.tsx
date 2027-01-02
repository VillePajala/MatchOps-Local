/**
 * Unit Tests for useFieldCoordination Hook
 *
 * Tests the field coordination logic including player management,
 * tactical board interactions, and field state management.
 *
 * @critical - Core gameplay coordination
 */

// Mock ALL dependencies BEFORE any imports to prevent side effects
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    log: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  },
}));

jest.mock('@/utils/formations', () => ({
  __esModule: true,
  calculateFormationPositions: jest.fn(() => []),
  generateSubSlots: jest.fn(() => []),
}));

jest.mock('@/utils/appSettings', () => ({
  __esModule: true,
  getDrawingModeEnabled: jest.fn().mockResolvedValue(false),
  setDrawingModeEnabled: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/hooks/useFieldInteractions', () => ({
  __esModule: true,
  useFieldInteractions: jest.fn(() => ({
    isDrawingEnabled: false,
    isPersisting: false,
    toggleDrawingMode: jest.fn(),
    enableDrawingMode: jest.fn(),
    disableDrawingMode: jest.fn(),
  })),
}));

jest.mock('@/hooks/useGameState', () => ({
  __esModule: true,
  useGameState: jest.fn(() => ({
    playersOnField: [],
    opponents: [],
    drawings: [],
    availablePlayers: [],
    setPlayersOnField: jest.fn(),
    setOpponents: jest.fn(),
    setDrawings: jest.fn(),
    setAvailablePlayers: jest.fn(),
    handlePlayerDrop: jest.fn(),
    handleDrawingStart: jest.fn(),
    handleDrawingAddPoint: jest.fn(),
    handleDrawingEnd: jest.fn(),
    handleClearDrawings: jest.fn(),
    handleAddOpponent: jest.fn(),
    handleOpponentMove: jest.fn(),
    handleOpponentMoveEnd: jest.fn(),
    handleOpponentRemove: jest.fn(),
  })),
}));

jest.mock('@/hooks/useTacticalBoard', () => ({
  __esModule: true,
  useTacticalBoard: jest.fn(() => ({
    isTacticsBoardView: false,
    setIsTacticsBoardView: jest.fn(),
    tacticalDiscs: [],
    setTacticalDiscs: jest.fn(),
    tacticalDrawings: [],
    setTacticalDrawings: jest.fn(),
    tacticalBallPosition: null,
    setTacticalBallPosition: jest.fn(),
    handleToggleTacticsBoard: jest.fn(),
    handleAddTacticalDisc: jest.fn(),
    handleTacticalDiscMove: jest.fn(),
    handleTacticalDiscMoveEnd: jest.fn(),
    handleTacticalDiscRemove: jest.fn(),
    handleToggleTacticalDiscType: jest.fn(),
    handleTacticalBallMove: jest.fn(),
    handleTacticalBallMoveEnd: jest.fn(),
    handleTacticalDrawingStart: jest.fn(),
    handleTacticalDrawingAddPoint: jest.fn(),
    handleTacticalDrawingEnd: jest.fn(),
    clearTacticalElements: jest.fn(),
  })),
}));

jest.mock('@/hooks/useTouchInteractions', () => ({
  __esModule: true,
  useTouchInteractions: jest.fn(() => ({
    selectedPlayer: null,
    isDragging: false,
    handleDragStart: jest.fn(),
    handleTap: jest.fn(),
    handleDrop: jest.fn(),
    handleCancel: jest.fn(),
    handleDeselect: jest.fn(),
  })),
}));

import React from 'react';
import { renderHook, act } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { useFieldCoordination } from '../useFieldCoordination';
import type { UseFieldCoordinationParams } from '../useFieldCoordination';
import type { AppState, Player } from '@/types';
import type { TacticalState } from '@/hooks/useTacticalHistory';
import { TestFixtures } from '../../../../../tests/fixtures';
import { useFieldInteractions } from '@/hooks/useFieldInteractions';
import { useGameState } from '@/hooks/useGameState';
import { useTacticalBoard } from '@/hooks/useTacticalBoard';
import { useTouchInteractions } from '@/hooks/useTouchInteractions';
import { calculateFormationPositions } from '@/utils/formations';

const mockUseFieldInteractions = useFieldInteractions as jest.MockedFunction<typeof useFieldInteractions>;
const mockUseGameState = useGameState as jest.MockedFunction<typeof useGameState>;
const mockUseTacticalBoard = useTacticalBoard as jest.MockedFunction<typeof useTacticalBoard>;
const mockUseTouchInteractions = useTouchInteractions as jest.MockedFunction<typeof useTouchInteractions>;
const mockCalculateFormationPositions = calculateFormationPositions as jest.MockedFunction<typeof calculateFormationPositions>;

// Helper to get default mock game state return value
const getDefaultMockGameState = () => ({
  playersOnField: [],
  opponents: [],
  drawings: [],
  availablePlayers: [],
  setPlayersOnField: jest.fn() as React.Dispatch<React.SetStateAction<Player[]>>,
  setOpponents: jest.fn() as React.Dispatch<React.SetStateAction<Array<{ id: string; relX: number; relY: number }>>>,
  setDrawings: jest.fn() as React.Dispatch<React.SetStateAction<Array<Array<{ relX: number; relY: number }>>>>,
  setAvailablePlayers: jest.fn() as React.Dispatch<React.SetStateAction<Player[]>>,
  handlePlayerDrop: jest.fn(),
  handleDrawingStart: jest.fn(),
  handleDrawingAddPoint: jest.fn(),
  handleDrawingEnd: jest.fn(),
  handleClearDrawings: jest.fn(),
  handleAddOpponent: jest.fn(),
  handleOpponentMove: jest.fn(),
  handleOpponentMoveEnd: jest.fn(),
  handleOpponentRemove: jest.fn(),
});

// Helper to get default mock tactical board return value
const getDefaultMockTacticalBoard = () => ({
  isTacticsBoardView: false,
  setIsTacticsBoardView: jest.fn() as React.Dispatch<React.SetStateAction<boolean>>,
  tacticalDiscs: [],
  setTacticalDiscs: jest.fn() as React.Dispatch<React.SetStateAction<Array<{ id: string; type: 'home' | 'opponent' | 'goalie'; relX: number; relY: number }>>>,
  tacticalDrawings: [],
  setTacticalDrawings: jest.fn() as React.Dispatch<React.SetStateAction<Array<Array<{ relX: number; relY: number }>>>>,
  tacticalBallPosition: null,
  setTacticalBallPosition: jest.fn() as React.Dispatch<React.SetStateAction<{ relX: number; relY: number } | null>>,
  handleToggleTacticsBoard: jest.fn(),
  handleAddTacticalDisc: jest.fn(),
  handleTacticalDiscMove: jest.fn(),
  handleTacticalDiscMoveEnd: jest.fn(),
  handleTacticalDiscRemove: jest.fn(),
  handleToggleTacticalDiscType: jest.fn(),
  handleTacticalBallMove: jest.fn(),
  handleTacticalBallMoveEnd: jest.fn(),
  handleTacticalDrawingStart: jest.fn(),
  handleTacticalDrawingAddPoint: jest.fn(),
  handleTacticalDrawingEnd: jest.fn(),
  clearTacticalElements: jest.fn(),
});

describe('useFieldCoordination', () => {
  let mockParams: UseFieldCoordinationParams;
  let mockInitialState: AppState;

  beforeEach(() => {
    jest.clearAllMocks();

    // Create mock initial state
    mockInitialState = TestFixtures.games.newGame({
      playersOnField: [],
      opponents: [],
      drawings: [],
      tacticalDiscs: [],
      tacticalDrawings: [],
      tacticalBallPosition: null,
    });

    // Create mock params
    mockParams = {
      initialState: mockInitialState,
      saveStateToHistory: jest.fn(),
      saveTacticalStateToHistory: jest.fn(),
      availablePlayers: TestFixtures.players.fullTeam({ count: 5 }),
      selectedPlayerIds: [],
      canUndo: false,
      canRedo: false,
      tacticalHistory: {
        undo: jest.fn(() => null),
        redo: jest.fn(() => null),
        canUndo: false,
        canRedo: false,
      },
      showToast: jest.fn(),
      t: jest.fn((key) => key) as unknown as TFunction, // Type assertion to bypass TFunction brand
    };

    // Reset all mock implementations to defaults
    mockUseFieldInteractions.mockReturnValue({
      isDrawingEnabled: false,
      isPersisting: false,
      toggleDrawingMode: jest.fn(),
      enableDrawingMode: jest.fn(),
      disableDrawingMode: jest.fn(),
    });

    mockUseGameState.mockReturnValue({
      playersOnField: [],
      opponents: [],
      drawings: [],
      availablePlayers: [],
      setPlayersOnField: jest.fn((updater) => {
        if (typeof updater === 'function') {
          updater([]);
        }
      }) as React.Dispatch<React.SetStateAction<Player[]>>,
      setOpponents: jest.fn((updater) => {
        if (typeof updater === 'function') {
          updater([]);
        }
      }) as React.Dispatch<React.SetStateAction<Array<{ id: string; relX: number; relY: number }>>>,
      setDrawings: jest.fn((updater) => {
        if (typeof updater === 'function') {
          updater([]);
        }
      }) as React.Dispatch<React.SetStateAction<Array<Array<{ relX: number; relY: number }>>>>,
      setAvailablePlayers: jest.fn() as React.Dispatch<React.SetStateAction<Player[]>>,
      handlePlayerDrop: jest.fn(),
      handleDrawingStart: jest.fn(),
      handleDrawingAddPoint: jest.fn(),
      handleDrawingEnd: jest.fn(),
      handleClearDrawings: jest.fn(),
      handleAddOpponent: jest.fn(),
      handleOpponentMove: jest.fn(),
      handleOpponentMoveEnd: jest.fn(),
      handleOpponentRemove: jest.fn(),
    });

    mockUseTacticalBoard.mockReturnValue({
      isTacticsBoardView: false,
      setIsTacticsBoardView: jest.fn() as React.Dispatch<React.SetStateAction<boolean>>,
      tacticalDiscs: [],
      setTacticalDiscs: jest.fn() as React.Dispatch<React.SetStateAction<Array<{ id: string; type: 'home' | 'opponent' | 'goalie'; relX: number; relY: number }>>>,
      tacticalDrawings: [],
      setTacticalDrawings: jest.fn() as React.Dispatch<React.SetStateAction<Array<Array<{ relX: number; relY: number }>>>>,
      tacticalBallPosition: null,
      setTacticalBallPosition: jest.fn() as React.Dispatch<React.SetStateAction<{ relX: number; relY: number } | null>>,
      handleToggleTacticsBoard: jest.fn(),
      handleAddTacticalDisc: jest.fn(),
      handleTacticalDiscMove: jest.fn(),
      handleTacticalDiscMoveEnd: jest.fn(),
      handleTacticalDiscRemove: jest.fn(),
      handleToggleTacticalDiscType: jest.fn(),
      handleTacticalBallMove: jest.fn(),
      handleTacticalBallMoveEnd: jest.fn(),
      handleTacticalDrawingStart: jest.fn(),
      handleTacticalDrawingAddPoint: jest.fn(),
      handleTacticalDrawingEnd: jest.fn(),
      clearTacticalElements: jest.fn(),
    });
  });

  describe('Player Drag and Drop', () => {
    /**
     * Tests player drop from player bar onto field
     * @critical - Core player placement
     */
    it('should handle player drop from bar to field', () => {
      const mockHandlePlayerDrop = jest.fn();
      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        handlePlayerDrop: mockHandlePlayerDrop,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      const player = mockParams.availablePlayers[0];
      act(() => {
        result.current.handleDropOnField(player.id, 0.5, 0.5);
      });

      expect(mockHandlePlayerDrop).toHaveBeenCalledWith(
        expect.objectContaining({ id: player.id }),
        { relX: 0.5, relY: 0.5 }
      );
    });

    /**
     * Tests player movement on field (dragging)
     * @critical - Core player positioning
     */
    it('should handle player movement on field', () => {
      const mockSetPlayersOnField = jest.fn();
      const existingPlayer = TestFixtures.players.goalkeeper({
        relX: 0.5,
        relY: 0.9,
      });

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [existingPlayer],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayerMove(existingPlayer.id, 0.6, 0.7);
      });

      expect(mockSetPlayersOnField).toHaveBeenCalled();
      const updaterFn = mockSetPlayersOnField.mock.calls[0][0] as (prev: any[]) => any[];
      const updatedPlayers = updaterFn([existingPlayer]);

      expect(updatedPlayers).toHaveLength(1);
      expect(updatedPlayers[0]).toEqual(
        expect.objectContaining({
          id: existingPlayer.id,
          relX: 0.6,
          relY: 0.7,
        })
      );
    });

    /**
     * Tests player movement end (saves to history)
     * @critical - History tracking
     */
    it('should save to history when player movement ends', async () => {
      const mockSetPlayersOnField = jest.fn((updater) => {
        // Simulate React's setState behavior by calling the updater
        if (typeof updater === 'function') {
          updater(existingPlayers);
        }
      });
      // Position goalkeeper at the actual goalie position (0.5, 0.95) so
      // updateGoalieStatusByPosition doesn't change the isGoalie status
      const existingPlayers = [TestFixtures.players.goalkeeper({ relX: 0.5, relY: 0.95 })];

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: existingPlayers,
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result, rerender } = renderHook(() => useFieldCoordination(mockParams));

      await act(async () => {
        result.current.handlePlayerMoveEnd();
        // Trigger re-render to run the effect
        rerender();
      });

      expect(mockSetPlayersOnField).toHaveBeenCalled();
      expect(mockParams.saveStateToHistory).toHaveBeenCalledWith({
        playersOnField: existingPlayers,
      });
    });

    /**
     * Tests player removal from field
     * @critical - Core player management
     */
    it('should handle player removal from field', () => {
      const player1 = TestFixtures.players.goalkeeper({ id: 'player-1' });
      const player2 = TestFixtures.players.fieldPlayer({ id: 'player-2' });

      // Mock setPlayersOnField that invokes the updater function (like React's setState)
      // so the ref+version pattern triggers the deferred history save effect
      const mockSetPlayersOnField = jest.fn((updater: unknown) => {
        if (typeof updater === 'function') {
          (updater as (prev: typeof player1[]) => typeof player1[])([player1, player2]);
        }
      });

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [player1, player2],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result, rerender } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayerRemove('player-1');
      });

      // Rerender to trigger the deferred history save effect (ref+version pattern)
      rerender();

      expect(mockSetPlayersOnField).toHaveBeenCalled();
      const updaterFn = mockSetPlayersOnField.mock.calls[0][0] as (prev: any[]) => any[];
      const updatedPlayers = updaterFn([player1, player2]);

      expect(updatedPlayers).toHaveLength(1);
      expect(updatedPlayers[0].id).toBe('player-2');
      expect(mockParams.saveStateToHistory).toHaveBeenCalledWith({
        playersOnField: expect.any(Array),
      });
    });

    /**
     * Tests error handling when dropping non-existent player
     * @edge-case
     */
    it('should handle drop of non-existent player gracefully', () => {
      const mockHandlePlayerDrop = jest.fn();
      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        handlePlayerDrop: mockHandlePlayerDrop,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleDropOnField('non-existent-id', 0.5, 0.5);
      });

      // Should not call handlePlayerDrop for non-existent player
      expect(mockHandlePlayerDrop).not.toHaveBeenCalled();
    });
  });

  describe('Touch/Mobile Interactions', () => {
    /**
     * Tests player drag start delegation to useTouchInteractions
     * @integration - Delegation pattern
     */
    it('should handle player drag start from bar', () => {
      const mockHandleDragStart = jest.fn();
      const mockSelectedPlayer = mockParams.availablePlayers[0];

      mockUseTouchInteractions.mockReturnValue({
        selectedPlayer: mockSelectedPlayer,
        isDragging: true,
        handleDragStart: mockHandleDragStart,
        handleTap: jest.fn(),
        handleDrop: jest.fn(),
        handleCancel: jest.fn(),
        handleDeselect: jest.fn(),
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      const player = mockParams.availablePlayers[0];

      act(() => {
        result.current.handlePlayerDragStartFromBar(player);
      });

      expect(mockHandleDragStart).toHaveBeenCalledWith(player);
      expect(result.current.draggingPlayerFromBarInfo).toEqual(mockSelectedPlayer);
    });

    /**
     * Tests player tap delegation to useTouchInteractions
     * @integration - Delegation pattern
     */
    it('should toggle player selection on tap', () => {
      const mockHandleTap = jest.fn();

      mockUseTouchInteractions.mockReturnValue({
        selectedPlayer: null,
        isDragging: false,
        handleDragStart: jest.fn(),
        handleTap: mockHandleTap,
        handleDrop: jest.fn(),
        handleCancel: jest.fn(),
        handleDeselect: jest.fn(),
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      const player = mockParams.availablePlayers[0];

      act(() => {
        result.current.handlePlayerTapInBar(player);
      });

      expect(mockHandleTap).toHaveBeenCalledWith(player);
    });

    /**
     * Tests player drop via touch delegation to useTouchInteractions
     * @integration - Delegation pattern
     */
    it('should handle player drop via touch', () => {
      const mockHandleDrop = jest.fn();

      mockUseTouchInteractions.mockReturnValue({
        selectedPlayer: null,
        isDragging: false,
        handleDragStart: jest.fn(),
        handleTap: jest.fn(),
        handleDrop: mockHandleDrop,
        handleCancel: jest.fn(),
        handleDeselect: jest.fn(),
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayerDropViaTouch(0.7, 0.3);
      });

      expect(mockHandleDrop).toHaveBeenCalledWith(0.7, 0.3);
    });

    /**
     * Tests drag cancel via touch delegation to useTouchInteractions
     * @integration - Delegation pattern
     */
    it('should handle drag cancel via touch', () => {
      const mockHandleCancel = jest.fn();

      mockUseTouchInteractions.mockReturnValue({
        selectedPlayer: null,
        isDragging: false,
        handleDragStart: jest.fn(),
        handleTap: jest.fn(),
        handleDrop: jest.fn(),
        handleCancel: mockHandleCancel,
        handleDeselect: jest.fn(),
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayerDragCancelViaTouch();
      });

      expect(mockHandleCancel).toHaveBeenCalled();
    });

    /**
     * Tests deselect player delegation to useTouchInteractions
     * @integration - Delegation pattern
     */
    it('should deselect player when clicking bar background', () => {
      const mockHandleDeselect = jest.fn();

      mockUseTouchInteractions.mockReturnValue({
        selectedPlayer: null,
        isDragging: false,
        handleDragStart: jest.fn(),
        handleTap: jest.fn(),
        handleDrop: jest.fn(),
        handleCancel: jest.fn(),
        handleDeselect: mockHandleDeselect,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleDeselectPlayer();
      });

      expect(mockHandleDeselect).toHaveBeenCalled();
    });

    /**
     * Tests that touch interactions are properly delegated to useTouchInteractions hook
     * NOTE: Error handling during drop is now tested in useTouchInteractions.test.ts
     * @integration - Delegation verification
     */
    it('should show error toast when touch drop fails', () => {
      // This test verifies that useTouchInteractions is called with correct params
      // The actual error handling is tested in useTouchInteractions.test.ts
      const mockHandleDrop = jest.fn();

      mockUseTouchInteractions.mockReturnValue({
        selectedPlayer: null,
        isDragging: false,
        handleDragStart: jest.fn(),
        handleTap: jest.fn(),
        handleDrop: mockHandleDrop,
        handleCancel: jest.fn(),
        handleDeselect: jest.fn(),
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayerDropViaTouch(0.5, 0.5);
      });

      // Verify delegation occurred
      expect(mockHandleDrop).toHaveBeenCalledWith(0.5, 0.5);
    });
  });

  describe('Field Reset Logic', () => {
    /**
     * Tests reset field click (show confirmation)
     * @critical - Data safety
     */
    it('should show confirmation dialog on reset click', () => {
      const { result } = renderHook(() => useFieldCoordination(mockParams));

      expect(result.current.showResetFieldConfirm).toBe(false);

      act(() => {
        result.current.handleResetFieldClick();
      });

      expect(result.current.showResetFieldConfirm).toBe(true);
    });

    /**
     * Tests field reset in normal mode
     * @critical - Data safety
     */
    it('should reset field when confirmed in normal mode', () => {
      const mockSetPlayersOnField = jest.fn();
      const mockSetOpponents = jest.fn();
      const mockSetDrawings = jest.fn();

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        setPlayersOnField: mockSetPlayersOnField,
        setOpponents: mockSetOpponents,
        setDrawings: mockSetDrawings,
      });

      mockUseTacticalBoard.mockReturnValue({
        ...getDefaultMockTacticalBoard(),
        isTacticsBoardView: false,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleResetFieldClick();
      });

      act(() => {
        result.current.handleResetFieldConfirmed();
      });

      expect(mockSetPlayersOnField).toHaveBeenCalledWith([]);
      expect(mockSetOpponents).toHaveBeenCalledWith([]);
      expect(mockSetDrawings).toHaveBeenCalledWith([]);
      expect(mockParams.saveStateToHistory).toHaveBeenCalledWith({
        playersOnField: [],
        opponents: [],
        drawings: [],
      });
      expect(result.current.showResetFieldConfirm).toBe(false);
    });

    /**
     * Tests field reset in tactical board mode
     * @critical - Tactical board functionality
     */
    it('should clear tactical elements when confirmed in tactical mode', () => {
      const mockClearTacticalElements = jest.fn();

      mockUseTacticalBoard.mockReturnValue({
        ...getDefaultMockTacticalBoard(),
        isTacticsBoardView: true,
        clearTacticalElements: mockClearTacticalElements,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleResetFieldClick();
      });

      act(() => {
        result.current.handleResetFieldConfirmed();
      });

      expect(mockClearTacticalElements).toHaveBeenCalled();
      expect(result.current.showResetFieldConfirm).toBe(false);
    });
  });

  describe('Tactical Board View', () => {
    /**
     * Tests clear drawings in field view
     * @critical - Drawing management
     */
    it('should clear field drawings when in field view', () => {
      const mockHandleClearDrawings = jest.fn();

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        handleClearDrawings: mockHandleClearDrawings,
      });

      mockUseTacticalBoard.mockReturnValue({
        ...getDefaultMockTacticalBoard(),
        isTacticsBoardView: false,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleClearDrawingsForView();
      });

      expect(mockHandleClearDrawings).toHaveBeenCalled();
    });

    /**
     * Tests clear drawings in tactical board view
     * @critical - Tactical board functionality
     */
    it('should clear tactical drawings when in tactical view', () => {
      const mockSetTacticalDrawings = jest.fn();

      mockUseTacticalBoard.mockReturnValue({
        ...getDefaultMockTacticalBoard(),
        isTacticsBoardView: true,
        setTacticalDrawings: mockSetTacticalDrawings,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleClearDrawingsForView();
      });

      expect(mockSetTacticalDrawings).toHaveBeenCalledWith([]);
      expect(mockParams.saveTacticalStateToHistory).toHaveBeenCalledWith({
        tacticalDrawings: [],
      });
    });
  });

  describe('History State Restoration', () => {
    /**
     * Tests field history state restoration
     * @critical - Undo/redo functionality
     */
    it('should apply field history state correctly', () => {
      const mockSetPlayersOnField = jest.fn();
      const mockSetOpponents = jest.fn();
      const mockSetDrawings = jest.fn();
      const mockSetTacticalDiscs = jest.fn();
      const mockSetTacticalDrawings = jest.fn();
      const mockSetTacticalBallPosition = jest.fn();

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        setPlayersOnField: mockSetPlayersOnField,
        setOpponents: mockSetOpponents,
        setDrawings: mockSetDrawings,
      });

      mockUseTacticalBoard.mockReturnValue({
        ...getDefaultMockTacticalBoard(),
        setTacticalDiscs: mockSetTacticalDiscs,
        setTacticalDrawings: mockSetTacticalDrawings,
        setTacticalBallPosition: mockSetTacticalBallPosition,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      const historyState: AppState = {
        ...mockInitialState,
        playersOnField: [TestFixtures.players.goalkeeper()],
        opponents: [{ id: 'opp-1', relX: 0.5, relY: 0.3 }],
        drawings: [[{ relX: 0.1, relY: 0.1 }, { relX: 0.2, relY: 0.2 }]],
        tacticalDiscs: [{ id: 'disc-1', type: 'home', relX: 0.5, relY: 0.5 }],
        tacticalDrawings: [[{ relX: 0.3, relY: 0.3 }]],
        tacticalBallPosition: { relX: 0.4, relY: 0.4 },
      };

      act(() => {
        result.current.applyFieldHistoryState(historyState);
      });

      expect(mockSetPlayersOnField).toHaveBeenCalledWith(historyState.playersOnField);
      expect(mockSetOpponents).toHaveBeenCalledWith(historyState.opponents);
      expect(mockSetDrawings).toHaveBeenCalledWith(historyState.drawings);
      expect(mockSetTacticalDiscs).toHaveBeenCalledWith(historyState.tacticalDiscs);
      expect(mockSetTacticalDrawings).toHaveBeenCalledWith(historyState.tacticalDrawings);
      expect(mockSetTacticalBallPosition).toHaveBeenCalledWith(historyState.tacticalBallPosition);
    });

    /**
     * Tests tactical undo
     * @critical - Tactical board undo
     */
    it('should handle tactical undo correctly', () => {
      const mockSetTacticalDiscs = jest.fn();
      const mockSetTacticalDrawings = jest.fn();
      const mockSetTacticalBallPosition = jest.fn();

      const previousState: TacticalState = {
        tacticalDiscs: [{ id: 'disc-1', type: 'home', relX: 0.5, relY: 0.5 }],
        tacticalDrawings: [[{ relX: 0.1, relY: 0.1 }]],
        tacticalBallPosition: { relX: 0.5, relY: 0.5 },
      };

      mockParams.tacticalHistory.undo = jest.fn(() => previousState);

      mockUseTacticalBoard.mockReturnValue({
        ...getDefaultMockTacticalBoard(),
        setTacticalDiscs: mockSetTacticalDiscs,
        setTacticalDrawings: mockSetTacticalDrawings,
        setTacticalBallPosition: mockSetTacticalBallPosition,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleTacticalUndo();
      });

      expect(mockParams.tacticalHistory.undo).toHaveBeenCalled();
      expect(mockSetTacticalDiscs).toHaveBeenCalledWith(previousState.tacticalDiscs);
      expect(mockSetTacticalDrawings).toHaveBeenCalledWith(previousState.tacticalDrawings);
      expect(mockSetTacticalBallPosition).toHaveBeenCalledWith(previousState.tacticalBallPosition);
    });

    /**
     * Tests tactical redo
     * @critical - Tactical board redo
     */
    it('should handle tactical redo correctly', () => {
      const mockSetTacticalDiscs = jest.fn();
      const mockSetTacticalDrawings = jest.fn();
      const mockSetTacticalBallPosition = jest.fn();

      const nextState: TacticalState = {
        tacticalDiscs: [{ id: 'disc-2', type: 'opponent', relX: 0.6, relY: 0.6 }],
        tacticalDrawings: [[{ relX: 0.2, relY: 0.2 }]],
        tacticalBallPosition: { relX: 0.7, relY: 0.7 },
      };

      mockParams.tacticalHistory.redo = jest.fn(() => nextState);

      mockUseTacticalBoard.mockReturnValue({
        ...getDefaultMockTacticalBoard(),
        setTacticalDiscs: mockSetTacticalDiscs,
        setTacticalDrawings: mockSetTacticalDrawings,
        setTacticalBallPosition: mockSetTacticalBallPosition,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleTacticalRedo();
      });

      expect(mockParams.tacticalHistory.redo).toHaveBeenCalled();
      expect(mockSetTacticalDiscs).toHaveBeenCalledWith(nextState.tacticalDiscs);
      expect(mockSetTacticalDrawings).toHaveBeenCalledWith(nextState.tacticalDrawings);
      expect(mockSetTacticalBallPosition).toHaveBeenCalledWith(nextState.tacticalBallPosition);
    });

    /**
     * Tests tactical undo when at beginning of history
     * @edge-case
     */
    it('should handle tactical undo at beginning of history', () => {
      mockParams.tacticalHistory.undo = jest.fn(() => null);

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleTacticalUndo();
      });

      expect(mockParams.tacticalHistory.undo).toHaveBeenCalled();
      // Should not crash - just log
    });

    /**
     * Tests tactical redo when at end of history
     * @edge-case
     */
    it('should handle tactical redo at end of history', () => {
      mockParams.tacticalHistory.redo = jest.fn(() => null);

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handleTacticalRedo();
      });

      expect(mockParams.tacticalHistory.redo).toHaveBeenCalled();
      // Should not crash - just log
    });
  });

  describe('Formation Logic (Place All Players)', () => {
    /**
     * Tests placing ALL available players in formation (not just selected ones)
     * @critical - Formation placement
     */
    it('should place ALL available players in formation', () => {
      const mockSetPlayersOnField = jest.fn();
      const players = TestFixtures.players.fullTeam({ count: 6 });
      const selectedIds = players.slice(0, 5).map(p => p.id);

      mockParams.availablePlayers = players;
      mockParams.selectedPlayerIds = selectedIds;

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [],
        setPlayersOnField: mockSetPlayersOnField,
      });

      // Mock formation positions (4 field players after goalie)
      mockCalculateFormationPositions.mockReturnValue([
        { relX: 0.25, relY: 0.6 },
        { relX: 0.75, relY: 0.6 },
        { relX: 0.35, relY: 0.35 },
        { relX: 0.65, relY: 0.35 },
      ]);

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlaceAllPlayers(null); // null = auto mode
      });

      expect(mockSetPlayersOnField).toHaveBeenCalled();
      expect(mockParams.saveStateToHistory).toHaveBeenCalled();

      // Verify goalie is placed first at goalie position
      const placedPlayers = mockSetPlayersOnField.mock.calls[0][0];
      const goalie = placedPlayers.find((p: Player) => p.isGoalie);
      expect(goalie).toBeDefined();
      expect(goalie?.relY).toBe(0.95);
      expect(goalie?.relX).toBe(0.5);
    });

    /**
     * Tests that all players are placed when switching formations
     * (previously placed players are re-placed in new positions)
     * @critical - Formation placement
     */
    it('should replace all players when switching formations', () => {
      const mockSetPlayersOnField = jest.fn();
      const players = TestFixtures.players.fullTeam({ count: 3 });
      const alreadyOnField = [{ ...players[0], relX: 0.5, relY: 0.9 }];

      mockParams.availablePlayers = players;
      mockParams.selectedPlayerIds = players.map(p => p.id);

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: alreadyOnField,
        setPlayersOnField: mockSetPlayersOnField,
      });

      mockCalculateFormationPositions.mockReturnValue([
        { relX: 0.5, relY: 0.5 },
        { relX: 0.3, relY: 0.4 },
      ]);

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlaceAllPlayers(null); // null = auto mode
      });

      // All 3 selected players should be placed (clears field first)
      const placedPlayers = mockSetPlayersOnField.mock.calls[0][0];
      expect(placedPlayers).toHaveLength(3);
    });

    /**
     * Tests handling when no players are selected for the game
     * @edge-case
     */
    it('should do nothing when no players are selected for the game', () => {
      const mockSetPlayersOnField = jest.fn();
      const players = TestFixtures.players.fullTeam({ count: 2 });

      mockParams.availablePlayers = players;
      mockParams.selectedPlayerIds = []; // No players selected

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlaceAllPlayers(null);
      });

      expect(mockSetPlayersOnField).not.toHaveBeenCalled();
      expect(mockParams.saveStateToHistory).not.toHaveBeenCalled();
    });

    /**
     * Tests that only SELECTED players are placed on the field
     * @critical - Ensures "Place All Players" respects per-game player selection
     */
    it('should place only selected players, not all available players', () => {
      const mockSetPlayersOnField = jest.fn();
      const players = TestFixtures.players.fullTeam({ count: 5 });

      // Only 2 players are "selected" for this game - only they should be placed
      const selectedIds = players.slice(0, 2).map(p => p.id);

      mockParams.availablePlayers = players;
      mockParams.selectedPlayerIds = selectedIds;

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [],
        setPlayersOnField: mockSetPlayersOnField,
      });

      mockCalculateFormationPositions.mockReturnValue([
        { relX: 0.25, relY: 0.6 },
        { relX: 0.75, relY: 0.6 },
      ]);

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlaceAllPlayers(null);
      });

      // Should place ONLY the 2 selected players (not all 5 available)
      const placedPlayers = mockSetPlayersOnField.mock.calls[0][0];
      expect(placedPlayers).toHaveLength(2);
      // Verify the placed players are the selected ones
      const placedIds = placedPlayers.map((p: { id: string }) => p.id);
      expect(placedIds).toEqual(expect.arrayContaining(selectedIds));
      expect(mockParams.saveStateToHistory).toHaveBeenCalled();
    });

    /**
     * Tests formation placement without designated goalkeeper
     * The first player gets placed at goalie position and automatically becomes goalkeeper
     * @edge-case
     */
    it('should assign goalkeeper status based on position when placing formation', () => {
      const mockSetPlayersOnField = jest.fn();
      const players = [
        TestFixtures.players.fieldPlayer({ id: 'p1', isGoalie: false }),
        TestFixtures.players.fieldPlayer({ id: 'p2', isGoalie: false }),
        TestFixtures.players.fieldPlayer({ id: 'p3', isGoalie: false }),
      ];

      mockParams.availablePlayers = players;
      mockParams.selectedPlayerIds = players.map(p => p.id);

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [],
        setPlayersOnField: mockSetPlayersOnField,
      });

      mockCalculateFormationPositions.mockReturnValue([
        { relX: 0.25, relY: 0.5 },
        { relX: 0.5, relY: 0.4 },
        { relX: 0.75, relY: 0.5 },
      ]);

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlaceAllPlayers(null);
      });

      const placedPlayers = mockSetPlayersOnField.mock.calls[0][0];
      expect(placedPlayers).toHaveLength(3);
      // First player is placed at goalie position (0.5, 0.95) and gets isGoalie: true
      const goaliePlayer = placedPlayers.find((p: Player) => p.relX === 0.5 && p.relY === 0.95);
      expect(goaliePlayer).toBeDefined();
      expect(goaliePlayer?.isGoalie).toBe(true);
      // Field players are not at goalie position and remain isGoalie: false
      const fieldPlayers = placedPlayers.filter((p: Player) => p.id !== goaliePlayer?.id);
      expect(fieldPlayers.every((p: Player) => !p.isGoalie)).toBe(true);
    });

    /**
     * Tests formation calculation is called with correct count
     * @integration
     */
    it('should calculate formation with correct player count', () => {
      const players = TestFixtures.players.fullTeam({ count: 7 });
      const selectedIds = players.map(p => p.id);

      mockParams.availablePlayers = players;
      mockParams.selectedPlayerIds = selectedIds;

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [],
        setPlayersOnField: jest.fn(),
      });

      mockCalculateFormationPositions.mockReturnValue([
        { relX: 0.15, relY: 0.75 },
        { relX: 0.5, relY: 0.75 },
        { relX: 0.85, relY: 0.75 },
        { relX: 0.25, relY: 0.5 },
        { relX: 0.75, relY: 0.5 },
        { relX: 0.35, relY: 0.25 },
      ]);

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlaceAllPlayers(null);
      });

      // Should call with 6 (7 players - 1 goalie)
      expect(mockCalculateFormationPositions).toHaveBeenCalledWith(6);
    });
  });

  describe('State Setters Exposure', () => {
    /**
     * Tests that state setters are exposed for parent orchestrator
     * @integration
     */
    it('should expose all required state setters', () => {
      const { result } = renderHook(() => useFieldCoordination(mockParams));

      expect(typeof result.current.setPlayersOnField).toBe('function');
      expect(typeof result.current.setOpponents).toBe('function');
      expect(typeof result.current.setDrawings).toBe('function');
      expect(typeof result.current.setTacticalDiscs).toBe('function');
      expect(typeof result.current.setTacticalDrawings).toBe('function');
      expect(typeof result.current.setTacticalBallPosition).toBe('function');
    });
  });

  describe('Handler Delegation', () => {
    /**
     * Tests that opponent handlers are properly delegated to useGameState
     * @integration
     */
    it('should delegate opponent handlers to useGameState', () => {
      const mockHandleAddOpponent = jest.fn();
      const mockHandleOpponentMove = jest.fn();
      const mockHandleOpponentMoveEnd = jest.fn();
      const mockHandleOpponentRemove = jest.fn();

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        handleAddOpponent: mockHandleAddOpponent,
        handleOpponentMove: mockHandleOpponentMove,
        handleOpponentMoveEnd: mockHandleOpponentMoveEnd,
        handleOpponentRemove: mockHandleOpponentRemove,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      expect(result.current.handleAddOpponent).toBe(mockHandleAddOpponent);
      expect(result.current.handleOpponentMove).toBe(mockHandleOpponentMove);
      expect(result.current.handleOpponentMoveEnd).toBe(mockHandleOpponentMoveEnd);
      expect(result.current.handleOpponentRemove).toBe(mockHandleOpponentRemove);
    });

    /**
     * Tests that drawing handlers are properly delegated
     * @integration
     */
    it('should delegate drawing handlers to useGameState', () => {
      const mockHandleDrawingStart = jest.fn();
      const mockHandleDrawingAddPoint = jest.fn();
      const mockHandleDrawingEnd = jest.fn();

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        handleDrawingStart: mockHandleDrawingStart,
        handleDrawingAddPoint: mockHandleDrawingAddPoint,
        handleDrawingEnd: mockHandleDrawingEnd,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      expect(result.current.handleDrawingStart).toBe(mockHandleDrawingStart);
      expect(result.current.handleDrawingAddPoint).toBe(mockHandleDrawingAddPoint);
      expect(result.current.handleDrawingEnd).toBe(mockHandleDrawingEnd);
    });

    /**
     * Tests that tactical board handlers are properly delegated
     * @integration
     */
    it('should delegate tactical board handlers to useTacticalBoard', () => {
      const mockHandleToggleTacticsBoard = jest.fn();
      const mockHandleAddTacticalDisc = jest.fn();
      const mockHandleTacticalDiscMove = jest.fn();

      mockUseTacticalBoard.mockReturnValue({
        ...getDefaultMockTacticalBoard(),
        handleToggleTacticsBoard: mockHandleToggleTacticsBoard,
        handleAddTacticalDisc: mockHandleAddTacticalDisc,
        handleTacticalDiscMove: mockHandleTacticalDiscMove,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      expect(result.current.handleToggleTacticsBoard).toBe(mockHandleToggleTacticsBoard);
      expect(result.current.handleAddTacticalDisc).toBe(mockHandleAddTacticalDisc);
      expect(result.current.handleTacticalDiscMove).toBe(mockHandleTacticalDiscMove);
    });
  });

  describe('Formation Snap Points', () => {
    /**
     * Tests that formation snap points are set when placing a formation
     * @integration
     */
    it('should set formation snap points when placing formation with preset', () => {
      const mockSetPlayersOnField = jest.fn();
      const players = TestFixtures.players.fullTeam({ count: 5 });
      const selectedIds = players.map(p => p.id);

      mockParams.availablePlayers = players;
      mockParams.selectedPlayerIds = selectedIds;

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [],
        setPlayersOnField: mockSetPlayersOnField,
      });

      mockCalculateFormationPositions.mockReturnValue([
        { relX: 0.25, relY: 0.5 },
        { relX: 0.5, relY: 0.5 },
        { relX: 0.75, relY: 0.5 },
        { relX: 0.5, relY: 0.3 },
      ]);

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlaceAllPlayers(null);
      });

      // Snap points should include goalie position + formation positions
      expect(result.current.formationSnapPoints).toHaveLength(5); // 1 goalie + 4 field positions
      expect(result.current.formationSnapPoints[0]).toEqual({ relX: 0.5, relY: 0.95 }); // Goalie position
    });

    /**
     * Tests that snap points are cleared when field is reset
     * @integration
     */
    it('should clear snap points when field is reset', () => {
      const mockSetPlayersOnField = jest.fn();

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [TestFixtures.players.goalkeeper()],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      // Simulate field reset
      act(() => {
        result.current.handleResetFieldClick();
      });

      act(() => {
        result.current.handleResetFieldConfirmed();
      });

      expect(result.current.formationSnapPoints).toHaveLength(0);
    });
  });

  describe('Player Swap', () => {
    /**
     * Tests that handlePlayersSwap swaps two players' positions
     * @critical - Player swap functionality
     */
    it('should swap positions of two players', () => {
      const mockSetPlayersOnField = jest.fn();
      const player1 = TestFixtures.players.goalkeeper({ id: 'p1', relX: 0.5, relY: 0.95 });
      const player2 = TestFixtures.players.fieldPlayer({ id: 'p2', relX: 0.3, relY: 0.5 });

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [player1, player2],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayersSwap('p1', 'p2');
      });

      expect(mockSetPlayersOnField).toHaveBeenCalled();
      const updaterFn = mockSetPlayersOnField.mock.calls[0][0] as (prev: any[]) => any[];
      const updatedPlayers = updaterFn([player1, player2]);

      // Player 1 should now be at player 2's old position
      const updatedP1 = updatedPlayers.find((p: { id: string }) => p.id === 'p1');
      expect(updatedP1.relX).toBe(0.3);
      expect(updatedP1.relY).toBe(0.5);

      // Player 2 should now be at player 1's old position (goalie)
      const updatedP2 = updatedPlayers.find((p: { id: string }) => p.id === 'p2');
      expect(updatedP2.relX).toBe(0.5);
      expect(updatedP2.relY).toBe(0.95);
    });

    /**
     * Swapping a player INTO the goalie spot promotes them and clears the previous
     * goalie (single-goalie). The swap updater moves positions, then
     * handlePlayerMoveEnd applies the position rule to BOTH swapped players.
     * @critical - Goalie status management
     */
    it('promotes the player swapped into the goalie spot and clears the previous goalie', () => {
      const mockSetPlayersOnField = jest.fn();
      const player1 = TestFixtures.players.goalkeeper({ id: 'p1', relX: 0.5, relY: 0.95, isGoalie: true });
      const player2 = TestFixtures.players.fieldPlayer({ id: 'p2', relX: 0.3, relY: 0.5, isGoalie: false });

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [player1, player2],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayersSwap('p1', 'p2');
      });

      // First setState: swap positions only (goalie flags unchanged).
      const swapUpdater = mockSetPlayersOnField.mock.calls[0][0] as (prev: any[]) => any[];
      const swapped = swapUpdater([player1, player2]);
      // Second setState (handlePlayerMoveEnd): promote-only goalie-by-position.
      const promoteUpdater = mockSetPlayersOnField.mock.calls[1][0] as (prev: any[]) => any[];
      const updatedPlayers = promoteUpdater(swapped);

      // Player 2 swapped into the goalie position → promoted to goalie.
      const updatedP2 = updatedPlayers.find((p: { id: string }) => p.id === 'p2');
      expect(updatedP2.isGoalie).toBe(true);
      // Player 1 (the previous goalie) is cleared because a new goalie was assigned.
      const updatedP1 = updatedPlayers.find((p: { id: string }) => p.id === 'p1');
      expect(updatedP1.isGoalie).toBe(false);
    });

    /**
     * Non-destructive guarantee: a move-end with NO moved ids applies no goalie
     * logic at all - an existing goalie is never unset. (The scoped other-player
     * case is covered by 'never promotes an untouched disc...' below.)
     * @critical - Goalie status management
     */
    it('does not unset the goalie when a non-keeper player moves (no one new enters the spot)', () => {
      const mockSetPlayersOnField = jest.fn();
      // Goalie sits OFF the keeper spot (e.g. set via the toggle button); a field
      // player moves elsewhere. Neither ends up in the keeper zone.
      const goalie = TestFixtures.players.goalkeeper({ id: 'p1', relX: 0.4, relY: 0.4, isGoalie: true });
      const mover = TestFixtures.players.fieldPlayer({ id: 'p2', relX: 0.6, relY: 0.6, isGoalie: false });

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [goalie, mover],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayerMoveEnd();
      });

      const updaterFn = mockSetPlayersOnField.mock.calls[0][0] as (prev: any[]) => any[];
      const updatedPlayers = updaterFn([goalie, mover]);

      // Goalie flag preserved despite not being in the keeper spot.
      expect(updatedPlayers.find((p: { id: string }) => p.id === 'p1').isGoalie).toBe(true);
      expect(updatedPlayers.find((p: { id: string }) => p.id === 'p2').isGoalie).toBe(false);
    });

    /**
     * handlePlaceAllPlayers reports whether players were ACTUALLY placed - the
     * guided tour's formation signal must not count a no-op tap as an apply.
     * @critical - Guided tour formation signal contract
     */
    it('handlePlaceAllPlayers returns false on empty selection and true when players are placed', () => {
      const p1 = TestFixtures.players.fieldPlayer({ id: 'p1' });
      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [],
        setPlayersOnField: jest.fn(),
      });

      // Empty selection: no-op, returns false.
      const empty = renderHook(() =>
        useFieldCoordination({ ...mockParams, availablePlayers: [p1], selectedPlayerIds: [] })
      );
      let applied: boolean | undefined;
      act(() => {
        applied = empty.result.current.handlePlaceAllPlayers(null);
      });
      expect(applied).toBe(false);

      // With a selection: players placed, returns true.
      const withSelection = renderHook(() =>
        useFieldCoordination({ ...mockParams, availablePlayers: [p1], selectedPlayerIds: ['p1'] })
      );
      act(() => {
        applied = withSelection.result.current.handlePlaceAllPlayers(null);
      });
      expect(applied).toBe(true);
    });

    /**
     * Owner-reported bug: dragging the goalie out of goal kept them orange at
     * the new position. The scoped rule demotes the MOVED goalie once they are
     * clearly outside the goalmouth, and mirrors (id, false) to the parent.
     * @critical - Goalie status management
     */
    it('demotes the goalie when THEY are moved clearly out of the goalmouth', async () => {
      const goalie = TestFixtures.players.goalkeeper({ id: 'p1', relX: 0.3, relY: 0.4, isGoalie: true });
      const other = TestFixtures.players.fieldPlayer({ id: 'p2', relX: 0.6, relY: 0.6, isGoalie: false });
      const mockSetPlayersOnField = jest.fn((updater: unknown) => {
        if (typeof updater === 'function') {
          (updater as (prev: Player[]) => Player[])([goalie, other]);
        }
      });
      const onAssignGoalieByPosition = jest.fn();

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [goalie, other],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result, rerender } = renderHook(() =>
        useFieldCoordination({ ...mockParams, onAssignGoalieByPosition })
      );

      await act(async () => {
        result.current.handlePlayerMoveEnd(['p1']);
        rerender();
      });

      const updaterFn = mockSetPlayersOnField.mock.calls[0][0] as (prev: Player[]) => Player[];
      const updatedPlayers = updaterFn([goalie, other]);
      expect(updatedPlayers.find((p: { id: string }) => p.id === 'p1')?.isGoalie).toBe(false);
      // Mirrored to the authoritative roster state as a demotion.
      expect(onAssignGoalieByPosition).toHaveBeenCalledWith('p1', false);
    });

    /**
     * Owner-reported bug: a player parked in front of goal (e.g. via bar drop)
     * suddenly turned orange when some OTHER disc was touched. The rule is
     * scoped to the moved player - untouched discs are never promoted.
     * @critical - Goalie status management
     */
    it('never promotes an untouched disc parked in the keeper spot when another disc moves', () => {
      const parked = TestFixtures.players.fieldPlayer({ id: 'p1', relX: 0.5, relY: 0.95, isGoalie: false });
      const mover = TestFixtures.players.fieldPlayer({ id: 'p2', relX: 0.6, relY: 0.6, isGoalie: false });
      const mockSetPlayersOnField = jest.fn();

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [parked, mover],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayerMoveEnd(['p2']);
      });

      const updaterFn = mockSetPlayersOnField.mock.calls[0][0] as (prev: Player[]) => Player[];
      const updatedPlayers = updaterFn([parked, mover]);
      expect(updatedPlayers.find((p: { id: string }) => p.id === 'p1')?.isGoalie).toBe(false);
      expect(updatedPlayers.find((p: { id: string }) => p.id === 'p2')?.isGoalie).toBe(false);
    });

    /**
     * The moved player entering the keeper spot is still promoted (and the
     * mirror carries isGoalie: true).
     * @critical - Goalie status management
     */
    it('promotes the moved player when they end in the keeper spot', async () => {
      const mover = TestFixtures.players.fieldPlayer({ id: 'p2', relX: 0.5, relY: 0.95, isGoalie: false });
      const mockSetPlayersOnField = jest.fn((updater: unknown) => {
        if (typeof updater === 'function') {
          (updater as (prev: Player[]) => Player[])([mover]);
        }
      });
      const onAssignGoalieByPosition = jest.fn();

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [mover],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result, rerender } = renderHook(() =>
        useFieldCoordination({ ...mockParams, onAssignGoalieByPosition })
      );

      await act(async () => {
        result.current.handlePlayerMoveEnd(['p2']);
        rerender();
      });

      const updaterFn = mockSetPlayersOnField.mock.calls[0][0] as (prev: Player[]) => Player[];
      const updatedPlayers = updaterFn([mover]);
      expect(updatedPlayers.find((p: { id: string }) => p.id === 'p2')?.isGoalie).toBe(true);
      expect(onAssignGoalieByPosition).toHaveBeenCalledWith('p2', true);
    });

    /**
     * Tests that swap does nothing with invalid player IDs
     * @edge-case
     */
    it('should not swap if player IDs are invalid', () => {
      const mockSetPlayersOnField = jest.fn();
      const player1 = TestFixtures.players.goalkeeper({ id: 'p1' });

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [player1],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayersSwap('p1', 'nonexistent');
      });

      // The updater should return unchanged array
      const updaterFn = mockSetPlayersOnField.mock.calls[0][0] as (prev: any[]) => any[];
      const updatedPlayers = updaterFn([player1]);
      expect(updatedPlayers).toEqual([player1]);
    });

    /**
     * Tests that swapping same player does nothing
     * @edge-case
     */
    it('should not swap if both IDs are the same', () => {
      const mockSetPlayersOnField = jest.fn();
      const player1 = TestFixtures.players.goalkeeper({ id: 'p1' });

      mockUseGameState.mockReturnValue({
        ...getDefaultMockGameState(),
        playersOnField: [player1],
        setPlayersOnField: mockSetPlayersOnField,
      });

      const { result } = renderHook(() => useFieldCoordination(mockParams));

      act(() => {
        result.current.handlePlayersSwap('p1', 'p1');
      });

      // Should not call setState at all for same ID
      expect(mockSetPlayersOnField).not.toHaveBeenCalled();
    });
  });

  /**
   * Substitutions on the field (C5 / C9 / C10): a real field state (the
   * useGameState mock holds React state), so the handlers' synchronous view of
   * the field and the committed state can both be checked.
   */
  describe('Substitutions (C5 / C9 / C10)', () => {
    const pl = (id: string, relX?: number, relY?: number): Player => ({
      id,
      name: id,
      ...(relX !== undefined ? { relX } : {}),
      ...(relY !== undefined ? { relY } : {}),
    });
    const at = (players: Player[], id: string) => {
      const found = players.find(p => p.id === id);
      return found ? [found.relX, found.relY] : undefined;
    };

    const renderWithField = (initial: Player[], params: Partial<UseFieldCoordinationParams> = {}) => {
      mockUseGameState.mockImplementation(() => {
        const [players, setPlayers] = React.useState<Player[]>(initial);
        return { ...getDefaultMockGameState(), playersOnField: players, setPlayersOnField: setPlayers };
      });
      return renderHook(() => useFieldCoordination({ ...mockParams, ...params }));
    };

    /** @critical */
    it('C9: a bench <-> field swap is reported as a substitution with the field it leaves', () => {
      const onSubstitution = jest.fn();
      const { result } = renderWithField([pl('field', 0.5, 0.5), pl('bench', 0.96, 0.3)], { onSubstitution });
      act(() => result.current.handlePlayersSwap('bench', 'field'));
      expect(onSubstitution).toHaveBeenCalledTimes(1);
      const [change, after] = onSubstitution.mock.calls[0];
      expect(change.inIds).toEqual(['bench']);
      expect(change.outIds).toEqual(['field']);
      expect(at(after, 'bench')).toEqual([0.5, 0.5]);
      expect(at(result.current.playersOnField, 'bench')).toEqual([0.5, 0.5]);
      expect(at(result.current.playersOnField, 'field')).toEqual([0.96, 0.3]);
    });

    /** @critical a sub made by dragging is a sub too, undo included */
    it('a dragged bench player trades the place they were dragged FROM, and it can be undone', () => {
      const onSubstitution = jest.fn();
      // Mid-drag the bench player already stands by the one they are dropped on.
      const { result } = renderWithField([pl('field', 0.5, 0.5), pl('bench', 0.52, 0.49)], { onSubstitution });
      act(() => result.current.handlePlayersSwap('bench', 'field', { relX: 0.96, relY: 0.3 }));
      expect(onSubstitution).toHaveBeenCalledTimes(1);
      const [change] = onSubstitution.mock.calls[0];
      expect(change.inIds).toEqual(['bench']);
      expect(change.outIds).toEqual(['field']);
      expect(at(result.current.playersOnField, 'bench')).toEqual([0.5, 0.5]);
      expect(at(result.current.playersOnField, 'field')).toEqual([0.96, 0.3]);
      act(() => { expect(result.current.handleRevertSubstitution(change)).toBe(true); });
      expect(at(result.current.playersOnField, 'bench')).toEqual([0.96, 0.3]);
      expect(at(result.current.playersOnField, 'field')).toEqual([0.5, 0.5]);
    });

    it('C9: a position swap on the pitch is no substitution', () => {
      const onSubstitution = jest.fn();
      const { result } = renderWithField([pl('a', 0.3, 0.5), pl('b', 0.6, 0.5)], { onSubstitution });
      act(() => result.current.handlePlayersSwap('a', 'b'));
      expect(onSubstitution).not.toHaveBeenCalled();
    });

    /** @critical */
    it('C10: placing a bench player onto a field player sends the field player to the bench', () => {
      const onSubstitution = jest.fn();
      const players = [pl('onni', 0.75, 0.5), pl('iida', 0.96, 0.7)];
      const { result } = renderWithField(players, { onSubstitution, availablePlayers: players });
      act(() => result.current.handleDropOnField('iida', 0.75, 0.5));
      expect(at(result.current.playersOnField, 'iida')).toEqual([0.75, 0.5]);
      expect(at(result.current.playersOnField, 'onni')).toEqual([0.96, 0.7]);
      expect(onSubstitution).toHaveBeenCalledWith(
        expect.objectContaining({ inIds: ['iida'], outIds: ['onni'] }),
        expect.any(Array),
      );
      // One history step for the whole exchange.
      expect(mockParams.saveStateToHistory).toHaveBeenCalledTimes(1);
    });

    it('C10: a drop off any player stays an ordinary placement', () => {
      const handlePlayerDrop = jest.fn();
      const players = [pl('onni', 0.75, 0.5), pl('iida', 0.96, 0.7)];
      mockUseGameState.mockReturnValue({ ...getDefaultMockGameState(), playersOnField: players, handlePlayerDrop });
      const { result } = renderHook(() => useFieldCoordination({ ...mockParams, availablePlayers: players }));
      act(() => result.current.handleDropOnField('iida', 0.4, 0.4));
      expect(handlePlayerDrop).toHaveBeenCalledWith(expect.objectContaining({ id: 'iida' }), { relX: 0.4, relY: 0.4 });
    });

    /** @critical */
    it('C5: carries out the planned pairs as one history step and reports what moved', () => {
      const players = [pl('eetu', 0.5, 0.75), pl('helmi', 0.25, 0.5), pl('aino', 0.96, 0.3), pl('veeti', 0.96, 0.5)];
      const { result } = renderWithField(players, {
        availablePlayers: players,
        selectedPlayerIds: players.map(p => p.id),
      });
      let applied: ReturnType<typeof result.current.handleApplyPlannedSubs> = null;
      act(() => {
        applied = result.current.handleApplyPlannedSubs([
          { inPlayerId: 'aino', outPlayerId: 'eetu' },
          { inPlayerId: 'veeti', outPlayerId: 'helmi' },
        ]);
      });
      expect(applied!.change.inIds).toEqual(['aino', 'veeti']);
      expect(at(result.current.playersOnField, 'aino')).toEqual([0.5, 0.75]);
      expect(at(result.current.playersOnField, 'eetu')).toEqual([0.96, 0.3]);
      expect(mockParams.saveStateToHistory).toHaveBeenCalledTimes(1);
    });

    it('C5: nothing changes and nothing is recorded when every pair is skipped', () => {
      const players = [pl('eetu', 0.96, 0.75), pl('aino', 0.96, 0.5)];
      const { result } = renderWithField(players, { availablePlayers: players, selectedPlayerIds: ['eetu', 'aino'] });
      let applied: ReturnType<typeof result.current.handleApplyPlannedSubs> = null;
      act(() => {
        applied = result.current.handleApplyPlannedSubs([{ inPlayerId: 'aino', outPlayerId: 'eetu' }]);
      });
      expect(applied).toBeNull();
      expect(mockParams.saveStateToHistory).not.toHaveBeenCalled();
    });

    /** @critical */
    it('Kumoa: reverting moves back only the substitution\'s players, as one more history step', () => {
      const onSubstitution = jest.fn();
      const { result } = renderWithField(
        [pl('field', 0.5, 0.5), pl('bench', 0.96, 0.3), pl('other', 0.2, 0.2)],
        { onSubstitution },
      );
      act(() => result.current.handlePlayersSwap('bench', 'field'));
      const [change] = onSubstitution.mock.calls[0];
      let reverted = false;
      act(() => {
        reverted = result.current.handleRevertSubstitution(change);
      });
      expect(reverted).toBe(true);
      expect(at(result.current.playersOnField, 'field')).toEqual([0.5, 0.5]);
      expect(at(result.current.playersOnField, 'bench')).toEqual([0.96, 0.3]);
      expect(at(result.current.playersOnField, 'other')).toEqual([0.2, 0.2]);
      expect(mockParams.saveStateToHistory).toHaveBeenCalledTimes(2);
      let again = true;
      act(() => {
        again = result.current.handleRevertSubstitution(change);
      });
      expect(again).toBe(false);
    });
  });
});
