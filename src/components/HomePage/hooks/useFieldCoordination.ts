/**
 * useFieldCoordination Hook
 *
 * **Purpose**: Soccer field interactions and tactical board management
 *
 * **Responsibilities**:
 * - Field state management (players, opponents, drawings)
 * - Player drag/drop interactions (delegates to useTouchInteractions for touch/mobile)
 * - Opponent management
 * - Drawing mode and handlers
 * - Tactical board (separate history stack)
 * - Field reset logic
 * - History/undo for both field and tactical board
 *
 * **Delegation Pattern**:
 * - Touch/mobile interactions → useTouchInteractions hook
 * - Field state management → useGameState hook
 * - Tactical board state → useTacticalBoard hook
 * - Drawing mode toggle → useFieldInteractions hook
 *
 * **Dependencies**:
 * - saveStateToHistory (from parent)
 * - saveTacticalStateToHistory (from parent)
 * - availablePlayers (from parent)
 * - selectedPlayerIds (from parent)
 *
 * @module useFieldCoordination
 * @category HomePage Hooks
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import type { Dispatch } from 'react';
import type { TFunction } from 'i18next';
import { useFieldInteractions } from '@/hooks/useFieldInteractions';
import { useGameState } from '@/hooks/useGameState';
import type { UseGameStateReturn } from '@/hooks/useGameState';
import { useTacticalBoard } from '@/hooks/useTacticalBoard';
import { useTouchInteractions } from '@/hooks/useTouchInteractions';
import type { TacticalState } from '@/hooks/useTacticalHistory';
import type { Player, AppState, TacticalDisc, Point } from '@/types';
import logger from '@/utils/logger';
import {
  calculateFormationPositions,
  applyFormationPreset,
  generateSubSlots,
  type SubSlot,
} from '@/utils/formations';
import { getPresetById } from '@/config/formationPresets';
import {
  applyPlannedPairs,
  benchSwapChange,
  placeOnOccupiedSpot,
  revertChange,
  type FieldSubChange,
  type PlannedPair,
} from '@/utils/fieldSubstitution';

// Keeper-zone geometry for the position-driven goalie rule. Promotion uses the
// tight zone; demotion uses a wider exit threshold (hysteresis) so a goalie
// nudged around inside the goalmouth doesn't flap between states at the boundary.
const GOALIE_X = 0.5;
const GOALIE_Y = 0.95;
const PROMOTE_THRESHOLD = 0.05; // enter the keeper spot -> become goalie
const DEMOTE_THRESHOLD = 0.1;   // clearly leave the goalmouth -> stop being goalie

/** Players who stand somewhere else (or are new) in `after`: the discs an edit moved. */
function movedPlayerIds(before: readonly Player[], after: readonly Player[]): string[] {
  const was = new Map(before.map(p => [p.id, p]));
  return after
    .filter(p => {
      const b = was.get(p.id);
      return !b || b.relX !== p.relX || b.relY !== p.relY;
    })
    .map(p => p.id);
}

/**
 * Parameters for useFieldCoordination hook
 *
 * @property {AppState} initialState - Initial app state
 * @property {function} saveStateToHistory - Save field state to main history stack
 *   **MUST be memoized with useCallback and stable reference** (empty deps or ref pattern)
 *   to prevent infinite re-render loops in useGameState.
 *   Provided by useGameSessionCoordination using ref pattern for stability.
 * @property {function} saveTacticalStateToHistory - Save tactical state to separate history stack
 *   **MUST be memoized with useCallback** to prevent re-renders.
 *   Provided by useGameSessionCoordination with stable dependency (tacticalHistory).
 * @property {Player[]} availablePlayers - All players available for placement
 * @property {string[]} selectedPlayerIds - IDs of players selected for this game
 * @property {boolean} canUndo - Whether main history can undo
 * @property {boolean} canRedo - Whether main history can redo
 * @property {object} tacticalHistory - Tactical board history manager (separate from main history)
 * @property {function} showToast - Toast notification function
 * @property {TFunction} t - i18next translation function
 */
export interface UseFieldCoordinationParams {
  initialState: AppState;
  saveStateToHistory: (newState: Partial<AppState>) => void;
  saveTacticalStateToHistory: (newState: Partial<TacticalState>) => void;
  availablePlayers: Player[];
  selectedPlayerIds: string[];
  canUndo: boolean;
  canRedo: boolean;
  tacticalHistory: {
    undo: () => TacticalState | null;
    redo: () => TacticalState | null;
    canUndo: boolean;
    canRedo: boolean;
  };
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  t: TFunction;
  /**
   * Called when moving a player changes their goalie status by position: into
   * the keeper spot promotes them (isGoalie: true), the goalie moving clearly
   * out of the goalmouth demotes them (isGoalie: false). The parent
   * (orchestration) owns the authoritative per-game goalie state, so it mirrors
   * the change onto availablePlayers + persists it (single source of truth).
   * Only the MOVED player's status ever changes by position.
   */
  onAssignGoalieByPosition?: (playerId: string, isGoalie: boolean) => void;
  /**
   * Called when a field edit by the coach is a substitution - a bench disc
   * swapped with a field disc (C9), or a player placed from the bar onto a
   * player on the pitch (C10) - with what moved and the field it leaves. The
   * parent offers the undo ("Kumoa"). Must be stable (ref pattern).
   */
  onSubstitution?: (change: FieldSubChange, playersAfter: Player[]) => void;
}

/**
 * Return type for useFieldCoordination hook
 */
export interface UseFieldCoordinationReturn {
  // Field state
  playersOnField: Player[];
  opponents: Array<{ id: string; relX: number; relY: number }>;
  drawings: Array<Array<{ relX: number; relY: number }>>;
  draggingPlayerFromBarInfo: Player | null;
  isDrawingEnabled: boolean;
  isTacticsBoardView: boolean;
  formationSnapPoints: Point[];
  setFormationSnapPoints: React.Dispatch<React.SetStateAction<Point[]>>;
  /** Sub slots for substitution planning on sideline */
  subSlots: SubSlot[];
  setSubSlots: React.Dispatch<React.SetStateAction<SubSlot[]>>;
  tacticalDiscs: TacticalDisc[];
  tacticalDrawings: Point[][];
  tacticalBallPosition: Point | null;
  showResetFieldConfirm: boolean;

  // Player interaction handlers
  handlePlayerMove: (playerId: string, relX: number, relY: number) => void;
  /** movedPlayerIds: the disc(s) the coach just moved - scopes the position-
   *  driven goalie rule to them. Omitted = history save only, no goalie logic. */
  handlePlayerMoveEnd: (movedPlayerIds?: string[]) => void;
  handlePlayerRemove: (playerId: string) => void;
  handleDropOnField: (playerId: string, relX: number, relY: number) => void;
  handlePlayersSwap: (playerAId: string, playerBId: string, aOrigin?: Point) => void;
  /**
   * "Make the sub" on the planned-sub card (C5): carries out the planned pairs
   * on the field as one history step. Returns what moved and the field it
   * leaves, or null when every pair was skipped (nothing changed).
   */
  handleApplyPlannedSubs: (pairs: readonly PlannedPair[]) => { change: FieldSubChange; playersAfter: Player[] } | null;
  /**
   * The undo of one substitution: moves back only the players it moved (one
   * history step). False when nothing was left to move back.
   */
  handleRevertSubstitution: (change: FieldSubChange) => boolean;
  handlePlayerDragStartFromBar: (playerInfo: Player) => void;
  handlePlayerTapInBar: (playerInfo: Player | null) => void;
  handlePlayerDropViaTouch: (relX: number, relY: number) => void;
  handlePlayerDragCancelViaTouch: () => void;
  handleDeselectPlayer: () => void;
  /** Returns true only when players were actually placed (false = no-op, e.g.
   *  empty selection) - the guided tour's formation signal relies on this. */
  handlePlaceAllPlayers: (presetId: string | null) => boolean;

  // Opponent handlers (from useGameState)
  handleAddOpponent: () => void;
  handleOpponentMove: (opponentId: string, relX: number, relY: number) => void;
  handleOpponentMoveEnd: () => void;
  handleOpponentRemove: (opponentId: string) => void;

  // Drawing handlers (from useGameState)
  handleDrawingStart: (point: { relX: number; relY: number }) => void;
  handleDrawingAddPoint: (point: { relX: number; relY: number }) => void;
  handleDrawingEnd: () => void;
  handleClearDrawings: () => void;
  handleClearDrawingsForView: () => void;
  handleToggleDrawingMode: () => void;

  // Tactical board handlers (from useTacticalBoard)
  handleToggleTacticsBoard: () => void;
  handleAddTacticalDisc: (type: 'home' | 'opponent') => void;
  handleTacticalDiscMove: (discId: string, relX: number, relY: number) => void;
  handleTacticalDiscMoveEnd: () => void;
  handleTacticalDiscRemove: (discId: string) => void;
  handleToggleTacticalDiscType: (discId: string) => void;
  handleTacticalBallMove: (point: { relX: number; relY: number }) => void;
  handleTacticalBallMoveEnd: () => void;
  handleTacticalDrawingStart: (point: { relX: number; relY: number }) => void;
  handleTacticalDrawingAddPoint: (point: { relX: number; relY: number }) => void;
  handleTacticalDrawingEnd: () => void;
  clearTacticalElements: () => void;

  // History/undo handlers (tactical board only - field undo/redo handled by orchestrator)
  handleTacticalUndo: () => void;
  handleTacticalRedo: () => void;
  canUndoField: boolean;
  canRedoField: boolean;

  // Reset handlers
  handleResetFieldClick: () => void;
  handleResetFieldConfirmed: () => void;
  setShowResetFieldConfirm: (value: boolean) => void;

  // Internal state setters (needed by parent for special cases)
  setPlayersOnField: Dispatch<React.SetStateAction<Player[]>>;
  setOpponents: Dispatch<React.SetStateAction<Array<{ id: string; relX: number; relY: number }>>>;
  setDrawings: Dispatch<React.SetStateAction<Array<Array<{ relX: number; relY: number }>>>>;
  setTacticalDiscs: Dispatch<React.SetStateAction<TacticalDisc[]>>;
  setTacticalDrawings: Dispatch<React.SetStateAction<Point[][]>>;
  setTacticalBallPosition: Dispatch<React.SetStateAction<Point | null>>;

  // History restoration (needed by parent orchestrator)
  applyFieldHistoryState: (state: AppState) => void;
}

/**
 * Custom hook for managing soccer field interactions and tactical board
 *
 * **IMPORTANT - Memoization Requirements:**
 * This hook requires stable function references to prevent infinite re-render loops:
 * - `saveStateToHistory`: MUST use ref pattern (empty deps) for complete stability
 * - `saveTacticalStateToHistory`: MUST be wrapped in useCallback with stable deps
 *
 * The parent hook (useGameSessionCoordination) provides these functions with proper
 * memoization using the ref pattern, so they are safe to pass through even though
 * the custom ESLint rule may flag them. The eslint-disable comments below document
 * that the parent has already handled memoization correctly.
 *
 * **Why this matters:**
 * - useGameState internally uses these callbacks in useCallback/useEffect dependencies
 * - Unstable references cause infinite loops: state change → re-render → new callback → state change
 * - The ref pattern breaks this cycle by ensuring callbacks never change identity
 *
 * @example
 * ```tsx
 * const fieldCoordination = useFieldCoordination({
 *   initialState: appState,
 *   saveStateToHistory,          // From useGameSessionCoordination (stable via ref)
 *   saveTacticalStateToHistory,  // From useGameSessionCoordination (stable deps)
 *   availablePlayers,
 *   selectedPlayerIds,
 *   canUndo,
 *   canRedo,
 *   tacticalHistory,
 *   showToast,
 *   t,
 * });
 *
 * // Use field state
 * const { playersOnField, isTacticsBoardView } = fieldCoordination;
 *
 * // Handle player interactions
 * fieldCoordination.handlePlayerMove(playerId, relX, relY);
 * ```
 */
export function useFieldCoordination({
  initialState,
  saveStateToHistory,
  saveTacticalStateToHistory,
  availablePlayers,
  selectedPlayerIds,
  canUndo,
  canRedo,
  tacticalHistory,
  showToast,
  t,
  onAssignGoalieByPosition,
  onSubstitution,
}: UseFieldCoordinationParams): UseFieldCoordinationReturn {

  // --- State for reset field confirmation modal ---
  const [showResetFieldConfirm, setShowResetFieldConfirm] = useState<boolean>(false);
  const [formationSnapPoints, setFormationSnapPoints] = useState<Point[]>([]);
  const [subSlots, setSubSlots] = useState<SubSlot[]>([]);

  // --- Ref to always access latest availablePlayers (fixes goalie toggle race condition) ---
  // When user toggles goalie and immediately places player, the callback closure might
  // have stale availablePlayers. This ref ensures we always read the current value.
  const availablePlayersRef = useRef<Player[]>(availablePlayers);
  useEffect(() => {
    availablePlayersRef.current = availablePlayers;
  }, [availablePlayers]);
  const selectedPlayerIdsRef = useRef<string[]>(selectedPlayerIds);
  useEffect(() => {
    selectedPlayerIdsRef.current = selectedPlayerIds;
  }, [selectedPlayerIds]);

  // --- Ref to track pending history save after player move end ---
  // This avoids calling saveStateToHistory inside setState (React anti-pattern)
  // Uses a version counter to trigger the effect without changing state
  const [playerMoveEndVersion, setPlayerMoveEndVersion] = useState(0);
  const pendingPlayerMoveEndRef = useRef<Player[] | null>(null);
  // When a move/swap changes goalie status by position (promotion or demotion),
  // we record the change(s) here and notify the parent in the same post-commit
  // effect that saves history.
  const pendingGoalieAssignRef = useRef<Array<{ playerId: string; isGoalie: boolean }> | null>(null);

  // --- Effect: Save to history after player move ends ---
  // This runs AFTER the state update has fully committed, avoiding race conditions
  // with React's batching and ensuring the history sees the final state.
  useEffect(() => {
    if (playerMoveEndVersion > 0 && pendingPlayerMoveEndRef.current) {
      saveStateToHistory({ playersOnField: pendingPlayerMoveEndRef.current });
      pendingPlayerMoveEndRef.current = null;
      // Mirror position-driven goalie changes onto the authoritative roster
      // state (parent persists + enforces single goalie across both arrays).
      if (pendingGoalieAssignRef.current && onAssignGoalieByPosition) {
        for (const change of pendingGoalieAssignRef.current) {
          onAssignGoalieByPosition(change.playerId, change.isGoalie);
        }
      }
      pendingGoalieAssignRef.current = null;
    }
  }, [playerMoveEndVersion, saveStateToHistory, onAssignGoalieByPosition]);

  // --- Hook: useGameState (field state and basic handlers) ---
  const {
    playersOnField,
    opponents,
    drawings,
    setPlayersOnField,
    setOpponents,
    setDrawings,
    handlePlayerDrop,
    handleDrawingStart,
    handleDrawingAddPoint,
    handleDrawingEnd,
    handleClearDrawings,
    handleAddOpponent,
    handleOpponentMove,
    handleOpponentMoveEnd,
    handleOpponentRemove,
  }: UseGameStateReturn = useGameState({
    initialState,
    // eslint-disable-next-line custom-hooks/require-memoized-function-props -- Verified stable: useGameSessionCoordination provides this via ref pattern (empty deps)
    saveStateToHistory,
  });

  // The field as last committed, for the substitution handlers that must know
  // synchronously what they changed (the undo offer needs it). Their own
  // writes update it at once, so two quick taps never read a stale field.
  const playersOnFieldRef = useRef<Player[]>(playersOnField);
  useEffect(() => {
    playersOnFieldRef.current = playersOnField;
  }, [playersOnField]);
  const subSlotsRef = useRef<SubSlot[]>(subSlots);
  useEffect(() => {
    subSlotsRef.current = subSlots;
  }, [subSlots]);

  // --- Hook: useFieldInteractions (drawing mode toggle) ---
  const { isDrawingEnabled, toggleDrawingMode: handleToggleDrawingMode } = useFieldInteractions({
    onPersistError: () => {
      showToast(
        t('errors.failedToSaveDrawingMode', 'Failed to save drawing mode setting. Changes may not persist.'),
        'info'
      );
    }
  });

  // --- Hook: useTacticalBoard (tactical board state and handlers) ---
  const {
    isTacticsBoardView,
    tacticalDiscs,
    setTacticalDiscs,
    tacticalDrawings,
    setTacticalDrawings,
    tacticalBallPosition,
    setTacticalBallPosition,
    handleToggleTacticsBoard,
    handleAddTacticalDisc,
    handleTacticalDiscMove,
    handleTacticalDiscMoveEnd,
    handleTacticalDiscRemove,
    handleToggleTacticalDiscType,
    handleTacticalBallMove,
    handleTacticalBallMoveEnd,
    handleTacticalDrawingStart,
    handleTacticalDrawingAddPoint,
    handleTacticalDrawingEnd,
    clearTacticalElements,
  } = useTacticalBoard({
    initialDiscs: initialState.tacticalDiscs,
    initialDrawings: initialState.tacticalDrawings,
    initialBallPosition: initialState.tacticalBallPosition,
    // eslint-disable-next-line custom-hooks/require-memoized-function-props -- Verified stable: useGameSessionCoordination wraps with useCallback([tacticalHistory])
    saveStateToHistory: saveTacticalStateToHistory,
  });

  // --- Player Movement Handlers ---


  /**
   * Handle player movement on field (dragging)
   */
  const handlePlayerMove = useCallback((playerId: string, relX: number, relY: number) => {
    setPlayersOnField(prevPlayers =>
      prevPlayers.map(p =>
        p.id === playerId ? { ...p, relX, relY } : p
      )
    );
  }, [setPlayersOnField]);

  // Helper to check if a position is the goalkeeper position
  const isGoalkeeperPosition = useCallback((relX: number, relY: number): boolean => {
    return Math.abs(relX - GOALIE_X) < PROMOTE_THRESHOLD && Math.abs(relY - GOALIE_Y) < PROMOTE_THRESHOLD;
  }, []);

  // Position-driven goalie rule, SCOPED to the player(s) the coach just moved.
  //
  // History of this mechanism (both prior designs produced owner-reported bugs):
  // - A global demote-on-any-move silently unset a manually-assigned goalie
  //   whenever anything moved.
  // - The promote-only replacement scanned ALL discs on every move/tap end, so
  //   (a) dragging the goalie out of goal left them orange forever, and (b) a
  //   player parked near goal by a bar-drop/undo suddenly turned orange when
  //   some OTHER disc was touched.
  //
  // The rule that matches the coach's mental model ("orange = who is in goal")
  // while keeping manual assignments stable: only the MOVED player's own state
  // changes by position -
  //   - moved INTO the keeper spot  -> they become goalie (others cleared);
  //   - the goalie moved CLEARLY OUT of the goalmouth -> they stop being goalie.
  // Moving other players never touches the goalie, and untouched discs are
  // never promoted. Manual toggles are only undone by moving that same player.
  //
  // Returns the (possibly) updated array plus the status changes to mirror onto
  // the authoritative roster state (parent persists + enforces the invariant).
  const applyPositionGoalieRule = useCallback((
    players: Player[],
    movedPlayerIds: string[],
  ): { players: Player[]; changes: Array<{ playerId: string; isGoalie: boolean }> } => {
    let updated = players;
    const changes: Array<{ playerId: string; isGoalie: boolean }> = [];
    for (const movedId of movedPlayerIds) {
      const moved = updated.find(p => p.id === movedId);
      if (!moved || typeof moved.relX !== 'number' || typeof moved.relY !== 'number') continue;
      const inKeeperSpot = isGoalkeeperPosition(moved.relX, moved.relY);
      if (inKeeperSpot && !moved.isGoalie) {
        logger.log(`[Goalie] Player ${moved.name} promoted to goalie by position`);
        // Set the new goalie, clear everyone else (single goalie per game).
        updated = updated.map(p => (p.isGoalie === (p.id === movedId) ? p : { ...p, isGoalie: p.id === movedId }));
        changes.push({ playerId: movedId, isGoalie: true });
      } else if (
        !inKeeperSpot &&
        moved.isGoalie &&
        (Math.abs(moved.relX - GOALIE_X) > DEMOTE_THRESHOLD || Math.abs(moved.relY - GOALIE_Y) > DEMOTE_THRESHOLD)
      ) {
        logger.log(`[Goalie] Player ${moved.name} demoted - moved out of the goalmouth`);
        updated = updated.map(p => (p.id === movedId ? { ...p, isGoalie: false } : p));
        changes.push({ playerId: movedId, isGoalie: false });
      }
    }
    return { players: updated, changes };
  }, [isGoalkeeperPosition]);

  /**
   * Handle player movement end (save to history)
   *
   * Uses ref + version counter pattern to trigger history save in a separate effect.
   * This avoids calling saveStateToHistory during setState, which is a React
   * anti-pattern that can cause race conditions with batching and concurrent features.
   *
   * Pattern: Get current state via functional setter, store in ref, increment version.
   * The effect then saves to history after state has fully committed.
   *
   * Also updates goalie status based on final position.
   */
  const handlePlayerMoveEnd = useCallback((movedPlayerIds?: string[]) => {
    setPlayersOnField(currentPlayers => {
      // Position-driven goalie rule, scoped to the moved disc(s) only.
      const { players: updatedPlayers, changes } = movedPlayerIds?.length
        ? applyPositionGoalieRule(currentPlayers, movedPlayerIds)
        : { players: currentPlayers, changes: [] };
      // NOTE: writing refs inside a state updater assumes the updater runs once
      // before the playerMoveEndVersion effect fires. That holds in production
      // (React 19, non-Strict). This mirrors the existing pendingPlayerMoveEndRef
      // pattern below and is read by the post-commit effect.
      pendingPlayerMoveEndRef.current = updatedPlayers;
      // Record position-driven status changes so the effect can notify the parent.
      pendingGoalieAssignRef.current = changes.length ? changes : null;
      // Increment version to trigger the save effect
      setPlayerMoveEndVersion(v => v + 1);
      return updatedPlayers;
    });
  }, [setPlayersOnField, applyPositionGoalieRule]);

  const handlePlayersSwap = useCallback((playerAId: string, playerBId: string, aOrigin?: Point) => {
    if (!playerAId || !playerBId || playerAId === playerBId) return;
    // A dragged disc has already left its place: put it back there first, so the
    // two trade the places they held before the drag.
    const fromOrigin = (players: Player[]) =>
      aOrigin ? players.map(p => (p.id === playerAId ? { ...p, relX: aOrigin.relX, relY: aOrigin.relY } : p)) : players;

    setPlayersOnField(currentPlayers => {
      const prevPlayers = fromOrigin(currentPlayers);
      const playerA = prevPlayers.find(p => p.id === playerAId);
      const playerB = prevPlayers.find(p => p.id === playerBId);

      if (!playerA || !playerB) return prevPlayers;
      if (typeof playerA.relX !== 'number' || typeof playerA.relY !== 'number') return prevPlayers;
      if (typeof playerB.relX !== 'number' || typeof playerB.relY !== 'number') return prevPlayers;

      // Swap positions only — goalie status is handled by handlePlayerMoveEnd
      // below (which applies the position rule to BOTH swapped players).
      return prevPlayers.map(p => {
        if (p.id === playerAId) return { ...p, relX: playerB.relX, relY: playerB.relY };
        if (p.id === playerBId) return { ...p, relX: playerA.relX, relY: playerA.relY };
        return p;
      });
    });

    // Record swap as a single history entry; both participants moved, so the
    // position-driven goalie rule considers both (the one entering the keeper
    // spot is promoted, a goalie leaving it is demoted).
    handlePlayerMoveEnd([playerAId, playerBId]);

    // A bench disc swapped with a field disc is a substitution (C9): reported
    // with the field it leaves, for the undo offer.
    const before = fromOrigin(playersOnFieldRef.current);
    const change = benchSwapChange(before, playerAId, playerBId);
    if (change) {
      const to = new Map(change.after.map(a => [a.id, a]));
      const after = before.map(p => {
        const a = to.get(p.id);
        return a ? { ...p, relX: a.relX, relY: a.relY } : p;
      });
      playersOnFieldRef.current = after;
      onSubstitution?.(change, after);
    }
  }, [handlePlayerMoveEnd, setPlayersOnField, onSubstitution]);

  /**
   * "Make the sub" (C5): the planned pairs carried out on the field. Skipped
   * pairs and the bench places are decided by applyPlannedPairs; the result
   * is one history step, persisted like any other field edit.
   */
  const handleApplyPlannedSubs = useCallback((pairs: readonly PlannedPair[]) => {
    const before = playersOnFieldRef.current;
    const result = applyPlannedPairs(
      before,
      pairs,
      selectedPlayerIdsRef.current,
      subSlotsRef.current,
      availablePlayersRef.current,
    );
    if (!result) return null;
    playersOnFieldRef.current = result.players;
    setPlayersOnField(result.players);
    handlePlayerMoveEnd(movedPlayerIds(before, result.players));
    return { change: result.change, playersAfter: result.players };
  }, [setPlayersOnField, handlePlayerMoveEnd]);

  const handleRevertSubstitution = useCallback((change: FieldSubChange) => {
    const before = playersOnFieldRef.current;
    const reverted = revertChange(before, change);
    if (!reverted) return false;
    playersOnFieldRef.current = reverted;
    setPlayersOnField(reverted);
    handlePlayerMoveEnd(movedPlayerIds(before, reverted));
    return true;
  }, [setPlayersOnField, handlePlayerMoveEnd]);

  /**
   * Handle player drop from player bar onto field
   *
   * Uses ref to access latest availablePlayers to avoid race conditions when
   * user toggles goalie status and immediately places player on field.
   *
   * Dropped exactly onto a player on the pitch (the field snaps a placement
   * tap on a disc to that disc's spot), the placed player takes the spot and
   * the one standing there goes to the bench lane (C10) - before, they stayed
   * hidden under the newcomer and the bench slot was left empty. One history
   * step; a bench <-> pitch exchange is reported as a substitution.
   */
  const handleDropOnField = useCallback((playerId: string, relX: number, relY: number) => {
    // Use ref to get the most current availablePlayers (fixes goalie toggle race condition)
    const droppedPlayer = availablePlayersRef.current.find(p => p.id === playerId);
    if (!droppedPlayer) {
      logger.error(`Dropped player with ID ${playerId} not found in availablePlayers.`);
      return;
    }
    const before = playersOnFieldRef.current;
    const replaced = placeOnOccupiedSpot(before, droppedPlayer, { relX, relY }, subSlotsRef.current);
    if (!replaced) {
      handlePlayerDrop(droppedPlayer, { relX, relY });
      return;
    }
    playersOnFieldRef.current = replaced.players;
    setPlayersOnField(replaced.players);
    handlePlayerMoveEnd(movedPlayerIds(before, replaced.players));
    if (replaced.change) onSubstitution?.(replaced.change, replaced.players);
  }, [handlePlayerDrop, setPlayersOnField, handlePlayerMoveEnd, onSubstitution]);

  /**
   * Handle player removal from field
   */
  const handlePlayerRemove = useCallback((playerId: string) => {
    logger.log(`Removing player ${playerId} from field`);
    setPlayersOnField(prevPlayers => {
      const updatedPlayersOnField = prevPlayers.filter(p => p.id !== playerId);
      // Use ref+version pattern to defer history save to effect (same as handlePlayerMoveEnd).
      // Calling saveStateToHistory inside setState updater is a React anti-pattern.
      pendingPlayerMoveEndRef.current = updatedPlayersOnField;
      setPlayerMoveEndVersion(v => v + 1);
      return updatedPlayersOnField;
    });
  }, [setPlayersOnField]);

  // --- Hook: useTouchInteractions (touch/mobile drag-and-drop) ---
  // Delegated to separate hook for better separation and testability
  const touchInteractions = useTouchInteractions({
    onDrop: handleDropOnField, // handleDropOnField handles player validation
    showToast,
    t,
  });

  // --- Field Reset Handlers ---

  /**
   * Handle reset field click (show confirmation)
   */
  const handleResetFieldClick = useCallback(() => {
    setShowResetFieldConfirm(true);
  }, []);

  /**
   * Handle reset field confirmed
   */
  const handleResetFieldConfirmed = useCallback(() => {
    if (isTacticsBoardView) {
      clearTacticalElements();
    } else {
      setPlayersOnField([]);
      setOpponents([]);
      setDrawings([]);
      setFormationSnapPoints([]);
      saveStateToHistory({ playersOnField: [], opponents: [], drawings: [] });
    }
    setShowResetFieldConfirm(false);
  }, [isTacticsBoardView, setPlayersOnField, setOpponents, setDrawings, saveStateToHistory, clearTacticalElements]);

  /**
   * Handle clear drawings for current view (field or tactical)
   */
  const handleClearDrawingsForView = useCallback(() => {
    if (isTacticsBoardView) {
      setTacticalDrawings([]);
      saveTacticalStateToHistory({ tacticalDrawings: [] });
    } else {
      handleClearDrawings();
    }
  }, [isTacticsBoardView, setTacticalDrawings, saveTacticalStateToHistory, handleClearDrawings]);

  // --- History State Restoration Handlers ---

  /**
   * Apply field history state (for undo/redo)
   *
   * Restores only field-related state (players, opponents, drawings, tactical elements).
   * Does NOT restore game session state - that's handled by the parent orchestrator.
   */
  const applyFieldHistoryState = useCallback((state: AppState) => {
    setPlayersOnField(state.playersOnField);
    setOpponents(state.opponents);
    setDrawings(state.drawings);
    setTacticalDiscs(state.tacticalDiscs || []);
    setTacticalDrawings(state.tacticalDrawings || []);
    setTacticalBallPosition(state.tacticalBallPosition || null);
  }, [
    setPlayersOnField,
    setOpponents,
    setDrawings,
    setTacticalDiscs,
    setTacticalDrawings,
    setTacticalBallPosition,
  ]);


  /**
   * Apply tactical history state (for tactical board undo/redo)
   */
  const applyTacticalHistoryState = useCallback((state: TacticalState) => {
    setTacticalDiscs(state.tacticalDiscs || []);
    setTacticalDrawings(state.tacticalDrawings || []);
    setTacticalBallPosition(state.tacticalBallPosition || null);
  }, [setTacticalDiscs, setTacticalDrawings, setTacticalBallPosition]);

  /**
   * Handle undo for tactical board
   */
  const handleTacticalUndo = useCallback(() => {
    const prevState = tacticalHistory.undo();
    if (prevState) {
      logger.log('[TacticalHistory] undo -> state', {
        drawingsLen: (prevState.tacticalDrawings || []).length,
      });
      applyTacticalHistoryState(prevState);
    } else {
      logger.log('Cannot undo: at beginning of tactical history');
    }
  }, [tacticalHistory, applyTacticalHistoryState]);

  /**
   * Handle redo for tactical board
   */
  const handleTacticalRedo = useCallback(() => {
    const nextState = tacticalHistory.redo();
    if (nextState) {
      logger.log('[TacticalHistory] redo -> state', {
        drawingsLen: (nextState.tacticalDrawings || []).length,
      });
      applyTacticalHistoryState(nextState);
    } else {
      logger.log('Cannot redo: at end of tactical history');
    }
  }, [tacticalHistory, applyTacticalHistoryState]);

  // --- Place All Players Handler (Formation Logic) ---

  /**
   * Place ALL available players on the field in formation
   *
   * Places players from the player bar that are selected for this game.
   * Supports both auto mode (based on player count) and preset formations.
   *
   * When called, clears existing players and re-places all selected players
   * according to the specified formation. This allows switching formations
   * without manually clearing the field first.
   *
   * @param presetId - Formation preset ID to use, or null for auto mode
   */
  // Returns true only when players were actually placed - callers (e.g. the
  // guided tour's formation signal) must not treat a no-op tap as an apply.
  const handlePlaceAllPlayers = useCallback((presetId: string | null): boolean => {
    // Get ALL players selected for this game (clear field and place all)
    const playersToPlace = availablePlayers.filter(player =>
      selectedPlayerIds.includes(player.id)
    );

    if (playersToPlace.length === 0) {
      logger.log('No players selected for this game');
      return false;
    }

    logger.log(`Placing ${playersToPlace.length} players on the field (preset: ${presetId ?? 'auto'})...`);

    // Start with empty field - we're placing a new formation
    const newFieldPlayers: Player[] = [];

    // Find designated goalie or use first player as goalkeeper
    const designatedGoalie = playersToPlace.find(p => p.isGoalie);
    const goalie = designatedGoalie || playersToPlace[0];

    // Get remaining field players (exclude whoever is being placed as goalie)
    const fieldPlayers = playersToPlace.filter(p => p.id !== goalie.id);

    // Always place a goalkeeper at the goal position
    newFieldPlayers.push({
      ...goalie,
      relX: 0.5,
      relY: 0.95
    });

    // Determine positions based on preset or auto mode
    let positions: Array<{ relX: number; relY: number }>;
    let overflow = 0;

    if (presetId) {
      // Use specified formation preset
      const preset = getPresetById(presetId);
      if (preset) {
        const result = applyFormationPreset(preset.positions, fieldPlayers.length);
        positions = result.positions;
        overflow = result.overflow;
        logger.log(`Using preset ${preset.name}: ${positions.length} positions, ${overflow} overflow`);
      } else {
        logger.warn(`Preset ${presetId} not found, falling back to auto`);
        positions = calculateFormationPositions(fieldPlayers.length);
      }
    } else {
      // Auto mode: calculate based on player count
      positions = calculateFormationPositions(fieldPlayers.length);
    }

    // Calculate overflow for any mode (handles edge cases where positions < players)
    overflow = Math.max(0, fieldPlayers.length - positions.length);

    // Place field players in formation positions
    fieldPlayers.forEach((player, index) => {
      if (index < positions.length) {
        newFieldPlayers.push({
          ...player,
          relX: positions[index].relX,
          relY: positions[index].relY
        });
      }
    });

    // Generate sub slots for substitution planning (right sideline, aligned with field positions)
    // Do this BEFORE placing overflow players so we can use sub slot positions
    const newSubSlots = generateSubSlots(positions);
    logger.debug('[Formation] Setting sub slots:', newSubSlots);
    setSubSlots(newSubSlots);

    // Handle overflow players: fill the sub slots (one per field position on
    // the right sideline). Anyone beyond that stays in the player bar - a
    // generic sideline stack used to take them and piled discs up on the
    // touchline (owner, 2026-11-21). Mirrors buildAutoPlacement.
    if (overflow > 0) {
      const overflowPlayers = fieldPlayers.slice(positions.length);
      overflowPlayers.slice(0, newSubSlots.length).forEach((player, index) => {
        newFieldPlayers.push({
          ...player,
          relX: newSubSlots[index].relX,
          relY: newSubSlots[index].relY
        });
      });
    }

    // Place-all moved EVERY placed player, so the position rule considers them
    // all: whoever landed in the keeper spot is promoted (single-goalie), a
    // flagged goalie placed elsewhere is demoted.
    const { players: playersWithGoalieStatus, changes } = applyPositionGoalieRule(
      newFieldPlayers,
      newFieldPlayers.map(p => p.id),
    );

    setPlayersOnField(playersWithGoalieStatus);
    saveStateToHistory({ playersOnField: playersWithGoalieStatus });
    // Mirror the status changes onto the authoritative roster state + persistence.
    if (onAssignGoalieByPosition) {
      for (const change of changes) {
        onAssignGoalieByPosition(change.playerId, change.isGoalie);
      }
    }

    // Snap points include: GK position + field positions + sub slot positions
    const snapPoints = [
      { relX: 0.5, relY: 0.95 },
      ...positions.map(pos => ({ relX: pos.relX, relY: pos.relY })),
      ...newSubSlots.map(slot => ({ relX: slot.relX, relY: slot.relY })),
    ];
    logger.debug('[Formation] Setting snap points:', snapPoints);
    setFormationSnapPoints(snapPoints);

    logger.log(`Successfully placed ${playersToPlace.length} players on the field`);
    return true;
  }, [
    availablePlayers,
    selectedPlayerIds,
    setPlayersOnField,
    saveStateToHistory,
    applyPositionGoalieRule,
    onAssignGoalieByPosition,
  ]);

  // --- Return all state and handlers ---
  return {
    // Field state
    playersOnField,
    opponents,
    drawings,
    draggingPlayerFromBarInfo: touchInteractions.selectedPlayer, // Delegated to useTouchInteractions
    isDrawingEnabled,
    isTacticsBoardView,
    formationSnapPoints,
    setFormationSnapPoints,
    subSlots,
    setSubSlots,
    tacticalDiscs,
    tacticalDrawings,
    tacticalBallPosition,
    showResetFieldConfirm,

    // Player interaction handlers
    handlePlayerMove,
    handlePlayerMoveEnd,
    handlePlayersSwap,
    handleApplyPlannedSubs,
    handleRevertSubstitution,
    handlePlayerRemove,
    handleDropOnField,
    handlePlayerDragStartFromBar: touchInteractions.handleDragStart, // Delegated to useTouchInteractions
    handlePlayerTapInBar: touchInteractions.handleTap, // Delegated to useTouchInteractions
    handlePlayerDropViaTouch: touchInteractions.handleDrop, // Delegated to useTouchInteractions
    handlePlayerDragCancelViaTouch: touchInteractions.handleCancel, // Delegated to useTouchInteractions
    handleDeselectPlayer: touchInteractions.handleDeselect, // Delegated to useTouchInteractions
    handlePlaceAllPlayers,

    // Opponent handlers (from useGameState)
    handleAddOpponent,
    handleOpponentMove,
    handleOpponentMoveEnd,
    handleOpponentRemove,

    // Drawing handlers (from useGameState)
    handleDrawingStart,
    handleDrawingAddPoint,
    handleDrawingEnd,
    handleClearDrawings,
    handleClearDrawingsForView,
    handleToggleDrawingMode,

    // Tactical board handlers (from useTacticalBoard)
    handleToggleTacticsBoard,
    handleAddTacticalDisc,
    handleTacticalDiscMove,
    handleTacticalDiscMoveEnd,
    handleTacticalDiscRemove,
    handleToggleTacticalDiscType,
    handleTacticalBallMove,
    handleTacticalBallMoveEnd,
    handleTacticalDrawingStart,
    handleTacticalDrawingAddPoint,
    handleTacticalDrawingEnd,
    clearTacticalElements,

    // History/undo handlers (tactical board only - field undo/redo handled by orchestrator)
    handleTacticalUndo,
    handleTacticalRedo,
    canUndoField: canUndo,
    canRedoField: canRedo,

    // Reset handlers
    handleResetFieldClick,
    handleResetFieldConfirmed,
    setShowResetFieldConfirm,

    // Internal state setters (needed by parent for special cases)
    setPlayersOnField,
    setOpponents,
    setDrawings,
    setTacticalDiscs,
    setTacticalDrawings,
    setTacticalBallPosition,

    // History restoration (needed by parent orchestrator)
    applyFieldHistoryState,
  };
}
