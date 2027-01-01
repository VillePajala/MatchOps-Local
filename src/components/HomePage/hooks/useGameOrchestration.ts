import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import { completenessProgress, computeGameCompleteness } from '@/utils/gameCompleteness';
import { todayIso } from '@/utils/todayIso';
import type { AiMeta, GameNoteInput } from '@/types/game';
import { useDictationCapture } from '@/hooks/useDictationCapture';
import type { ComponentProps } from 'react';
import type ControlBar from '@/components/ControlBar';
import type { GameContainerProps } from '@/components/HomePage/containers/GameContainer';
import type { ModalManagerProps } from '@/components/HomePage/containers/ModalManager';
import usePlayerAssessments from '@/hooks/usePlayerAssessments';
import { useTranslation } from 'react-i18next';
import { useFieldCoordination } from './useFieldCoordination';
import { useTimerManagement } from './useTimerManagement';
import { GameSessionState, boundaryStop, initialGameSessionStatePlaceholder } from '@/hooks/useGameSessionReducer';
import { saveGame as utilSaveGame, getGame as utilGetGame, getLatestGameId } from '@/utils/savedGames';
import {
  saveCurrentGameIdSetting as utilSaveCurrentGameIdSetting,
} from '@/utils/appSettings';
import { getTeams, getTeam } from '@/utils/teams';
import { diffRemovedRosterIds } from '@/utils/rosterRemovalDiff';
import { Player, Team, type Point } from '@/types';
import type { GameType } from '@/types/game';
import type { GameEvent, AppState, SavedGamesCollection, PlayerAssessment, UpdateGameDetailsMutationVariables } from "@/types";
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAssessmentsEnabled } from '@/hooks/useAssessmentsEnabled';
import { useRoster } from '@/hooks/useRoster';
import { useGameDataManagement } from './useGameDataManagement';
import { useGameSessionCoordination } from './useGameSessionCoordination';
import { useGamePersistence } from './useGamePersistence';
import { useModalOrchestration } from './useModalOrchestration';
import { useModalContext } from '@/contexts/ModalProvider';
import { getStorageItem, setStorageItem, removeStorageItem } from '@/utils/storage';
import { queryKeys } from '@/config/queryKeys';
import { useDataStore } from '@/hooks/useDataStore';
import { updateGameDetails as utilUpdateGameDetails } from '@/utils/savedGames';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { finishDone } from '../utils/finishDone';
import { MASTER_ROSTER_KEY, SEASONS_LIST_KEY } from "@/config/storageKeys";
import { loadTimerStateForGame, clearTimerState } from '@/utils/timerStateManager';
import { exportJson } from '@/utils/exportGames';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { useToast } from '@/contexts/ToastProvider';
import logger from '@/utils/logger';
import { withoutFairPlayCard } from '@/utils/playerStats';
import { readTimerAnchor, clearTimerAnchor, writeTimerAnchor } from '@/utils/timerAnchor';
import { buildGameContainerViewModel, isValidGameContainerVMInput } from '@/viewModels/gameContainer';
import type { BuildGameContainerVMInput } from '@/viewModels/gameContainer';
import type { FieldContainerProps, FieldInteractions } from '@/components/HomePage/containers/FieldContainer';
import type { ReducerDrivenModals } from '@/types';
import { debug } from '@/utils/debug';
import { generateSubSlots, isFieldPosition } from '@/utils/formations';
import { reapplyPlanToGame, type ReapplyResult, isLiveGameBeforeKickoff, isWaitingForKickoff } from '@/utils/playtimePlanner/reapply';
import { getMasterRoster } from '@/utils/masterRosterManager';
import { followPlayersOnField, getGameSubs, setGameSubs } from '@/utils/playtimePlanner/gameSubs';
import { getPlan } from '@/utils/playtimePlanner/storage';
import { getPlanLink, type PlanLink } from '@/utils/playtimePlanner/planLinks';
import { mergeClubRosterIntoGamePlayers, playerIdsReferencedByGame, playerShortNames } from '@/utils/gamePlayerList';
import { plannedChangeMessage, type FieldSubChange, type PlannedPair } from '@/utils/fieldSubstitution';
import { useFieldUndoOffer } from './useFieldUndoOffer';
import { gameReplacementCount } from '@/sync/syncEvents';
import { periodEndSeconds, structureFrom, type MatchStructure } from '@/utils/matchStructure';
import { recordFirstMatchStarted } from '@/utils/onboardingMilestones';

// Empty initial data for clean app start
const initialAvailablePlayersData: Player[] = [];

/** Same formation points, in the same order (a formation change is not a player move). */
const sameSnapPoints = (a: readonly Point[], b: readonly Point[]): boolean =>
  a.length === b.length && a.every((p, i) => p.relX === b[i].relX && p.relY === b[i].relY);

const initialState: AppState = {
  playersOnField: [], // Start with no players on field
  opponents: [], // Start with no opponents
  drawings: [],
  availablePlayers: initialAvailablePlayersData,
  showPlayerNames: true,
  teamName: "My Team",
  gameEvents: [], // Initialize game events as empty array
  // Initialize game info
  opponentName: "Opponent",
  gameDate: todayIso(), // Default to today's LOCAL date YYYY-MM-DD
  homeScore: 0,
  awayScore: 0,
  gameNotes: '', // Initialize game notes as empty string
  playerPositions: {}, // Post-game position assignments, keyed by player id
  homeOrAway: 'home',
  // Initialize game structure
  numberOfPeriods: 2,
  periodDurationMinutes: 15, // Default to 15 minutes
  currentPeriod: 1,
  gameStatus: 'notStarted', // Initialize game status
  demandFactor: 1,
  // Initialize selectedPlayerIds as empty for clean app start
  selectedPlayerIds: [],
  gamePersonnel: [],
  seasonId: '', // Initialize season ID
  tournamentId: '', // Initialize tournament ID
  leagueId: undefined, // Initialize league ID (optional, can override season's default)
  customLeagueName: undefined, // Initialize custom league name (used when leagueId === 'muu')
  ageGroup: '',
  tournamentLevel: '',
  gameLocation: '', // Initialize optional fields
  fieldNumber: '',
  locationLat: undefined,
  locationLng: undefined,
  locationAddress: undefined,
  gameTime: '', // Initialize optional fields
  // Timer related state
  subIntervalMinutes: 5, // Add sub interval with default
  completedIntervalDurations: [], // Initialize completed interval logs
  lastSubConfirmationTimeSeconds: 0, // Initialize last substitution confirmation time
  tacticalDiscs: [],
  tacticalDrawings: [],
  tacticalBallPosition: { relX: 0.5, relY: 0.5 },
};

export interface UseGameOrchestrationProps {
  initialAction?: 'newGame' | 'loadGame' | 'resumeGame' | 'explore' | 'season' | 'stats' | 'roster' | 'teams' | 'personnel' | 'settings' | 'backup' | 'account' | 'training' | 'rules';
  skipInitialSetup?: boolean;
  isFirstTimeUser?: boolean;
  onGoToStartScreen?: () => void;
  /** Pre-fetched game type from the last loaded game. Used to set correct field color on first render,
   *  preventing a green→blue flash when resuming a futsal game. */
  initialGameType?: GameType;
}

export interface UseGameOrchestrationReturn {
  gameContainerProps: GameContainerProps;
  modalManagerProps: ModalManagerProps;
  isBootstrapping: boolean;
}

/**
 * Defensive single-goalie normalization for a loaded field array.
 *
 * A game should never have more than one goalie, but a hand-edited, migrated, or
 * legacy save could. When duplicates exist we keep the FIRST goalie and clear the
 * rest, so loaded games always satisfy the single-goalie invariant. Returns the
 * same array reference when already valid (no needless re-render).
 */
export function normalizeSingleGoalie(players: Player[]): Player[] {
  let seenGoalie = false;
  let changed = false;
  const normalized = players.map(p => {
    if (!p.isGoalie) return p;
    if (!seenGoalie) {
      seenGoalie = true;
      return p;
    }
    changed = true;
    return { ...p, isGoalie: false };
  });
  return changed ? normalized : players;
}

/**
 * True when a goalie-status request needs NO work: the target player already
 * has the desired status in BOTH arrays, and (when promoting) nobody else
 * holds the flag in either. Comparing only availablePlayers used to swallow
 * legitimate fix-up requests whenever the two arrays diverged (e.g. planner-
 * prefilled games), making the toggle button feel dead or inverted.
 * Exported for tests.
 */
export function goalieChangeIsNoop(
  availablePlayers: Player[],
  fieldPlayers: Player[],
  playerId: string,
  targetGoalieStatus: boolean,
): boolean {
  const rosterPlayer = availablePlayers.find(p => p.id === playerId);
  if (!rosterPlayer || !!rosterPlayer.isGoalie !== targetGoalieStatus) return false;
  const fieldPlayer = fieldPlayers.find(p => p.id === playerId);
  if (fieldPlayer && !!fieldPlayer.isGoalie !== targetGoalieStatus) return false;
  if (
    targetGoalieStatus &&
    (availablePlayers.some(p => p.id !== playerId && p.isGoalie) ||
      fieldPlayers.some(p => p.id !== playerId && p.isGoalie))
  ) {
    return false;
  }
  return true;
}

/**
 * The goalie status the UI DISPLAYS for a player: the field disc's status when
 * they are on the field, else the roster's. The toggle button must flip THIS
 * value - flipping the roster value inverted the button whenever the arrays
 * disagreed. Matches playersWithFieldGoalieStatus. Exported for tests.
 */
export function displayedGoalieStatus(
  availablePlayers: Player[],
  fieldPlayers: Player[],
  playerId: string,
): boolean {
  const fieldPlayer = fieldPlayers.find(p => p.id === playerId);
  if (fieldPlayer) return !!fieldPlayer.isGoalie;
  return !!availablePlayers.find(p => p.id === playerId)?.isGoalie;
}

/**
 * Serialization gate for goalie updates with a FIFO pending queue.
 * While an update's save is in flight, a new request is QUEUED (not dropped -
 * dropping let the field and persisted roster diverge during rapid drags);
 * release() returns the queued request so the caller can run it next.
 * Exported for tests.
 */
export function createGoalieRequestGate() {
  let inProgress = false;
  // FIFO, not last-write-wins (owner field-glitch report): a SWAP emits TWO
  // position-driven changes (demote the old goalie, promote the new one) and
  // dropping either leaves the orange on the wrong disc when a save was
  // already in flight.
  const pending: Array<{ playerId: string; isGoalie: boolean }> = [];
  return {
    /** True = proceed now; false = queued (FIFO) behind the in-flight update. */
    tryAcquire(playerId: string, isGoalie: boolean): boolean {
      if (inProgress) {
        pending.push({ playerId, isGoalie });
        return false;
      }
      inProgress = true;
      return true;
    },
    /** Ends the in-flight update; returns the next queued request, if any. */
    release(): { playerId: string; isGoalie: boolean } | null {
      inProgress = false;
      return pending.shift() ?? null;
    },
  };
}

export function useGameOrchestration({ initialAction, skipInitialSetup = false, isFirstTimeUser: _isFirstTimeUser = false, onGoToStartScreen, initialGameType }: UseGameOrchestrationProps): UseGameOrchestrationReturn {
  // Sync hasSkippedInitialSetup with prop to prevent flash
  const [hasSkippedInitialSetup, setHasSkippedInitialSetup] = useState<boolean>(skipInitialSetup);
  const { t } = useTranslation(); // Get translation function
  const queryClient = useQueryClient(); // Get query client instance
  const assessmentsEnabled = useAssessmentsEnabled();

  // --- Game Session Coordination (Step 2.6.2) ---
  // Override initialState's gameType with pre-fetched value to prevent field color flash
  // (e.g., green soccer field briefly showing before blue futsal field loads)
  const effectiveInitialState = useMemo(() =>
    initialGameType ? { ...initialState, gameType: initialGameType } : initialState,
  [initialGameType]);
  const sessionCoordination = useGameSessionCoordination({
    initialState: effectiveInitialState,
  });

  // Destructure commonly used values for convenience
  const {
    gameSessionState,
    dispatchGameSession,
    initialGameSessionData,
    undo: undoHistory,
    redo: redoHistory,
    canUndo,
    canRedo,
    resetHistory,
    saveStateToHistory: saveStateToHistoryFromSession,
    saveTacticalStateToHistory: saveTacticalStateToHistoryFromSession,
    tacticalHistory,
  } = sessionCoordination;

  // Wrap in useCallback to satisfy custom lint rule (already stable from hook)
  const saveStateToHistory = useCallback(saveStateToHistoryFromSession, [saveStateToHistoryFromSession]);
  const saveTacticalStateToHistory = useCallback(saveTacticalStateToHistoryFromSession, [saveTacticalStateToHistoryFromSession]);

  // --- Premium limits ---
  // usePremium (game-limit gating) moved with creation to useNewGameSetupController (L.3b).

  // --- Get showToast early (needed by Field Coordination) ---
  const { showToast, dismissToast } = useToast();

  // --- User-Scoped Storage ---
  const { userId } = useDataStore();

  // --- Roster Management (Must come before Field Coordination) ---
  const {
    availablePlayers,
    setAvailablePlayers,
    highlightRosterButton,
    // setHighlightRosterButton: both writers retired (post-create highlight
    // in L.3b, the menu roster entry's clear in 3.1).
    playersForCurrentGame,
    // handleAddPlayer: back in use for the 3.2 roster bridge (the game
    // picker's inline "add to club roster" - the ONLY club-write from match
    // scope). handleUpdate/RemovePlayer + isRosterUpdating/rosterError live
    // only in the lifted roster modal (useRosterSettingsController, L.2);
    // game-side goalie errors surface via showToast instead.
    handleAddPlayer,
  } = useRoster({
    initialPlayers: initialState.availablePlayers,
    selectedPlayerIds: gameSessionState.selectedPlayerIds,
  });

  // Bridge from field coordination (position-driven goalie promotion) to the
  // authoritative goalie handler. The handler (applyGoalieStatus) is defined far
  // below and depends on field coordination, so we route through a ref to break
  // the definition-order cycle. handleAssignGoalieByPosition is stable (empty deps)
  // so it's safe to pass into useFieldCoordination at creation time.
  const assignGoalieByPositionRef = useRef<((playerId: string, isGoalie: boolean) => void) | null>(null);
  const handleAssignGoalieByPosition = useCallback((playerId: string, isGoalie: boolean) => {
    assignGoalieByPositionRef.current?.(playerId, isGoalie);
  }, []);
  // Serializes goalie updates so concurrent requests can't corrupt the
  // single-goalie invariant; requests during an in-flight save are queued
  // FIFO and drained in order on release (see createGoalieRequestGate).
  const goalieRequestGateRef = useRef(createGoalieRequestGate());
  // Self-reference so the finally-block can drain the queue without a
  // definition-order cycle on the useCallback identity.
  const applyGoalieStatusRef = useRef<((playerId: string, isGoalie: boolean) => Promise<void>) | null>(null);

  // --- The applied plan follows the players (owner decision A) ---
  // Every committed field edit (a swap, a move, a drop) goes through this
  // wrapper on its way into the undo history. Before it is recorded, the
  // game's planned changes are re-pointed so they follow the players who moved
  // (followPlayersOnField). `lastFieldRef` is the field as last recorded - what
  // the edit changed FROM. Only the field interactions use the wrapper: a plan
  // re-apply, a load or a Fair Play award never re-points the plan.
  const lastFieldRef = useRef<Player[]>(sessionCoordination.historyState.playersOnField ?? []);
  useEffect(() => {
    lastFieldRef.current = sessionCoordination.historyState.playersOnField ?? [];
  }, [sessionCoordination.historyState.playersOnField]);
  const followPlanRef = useRef<((before: Player[], after: Player[], snapPoints?: Point[]) => void) | null>(null);
  // Set just before an edit that CARRIES OUT the plan ("Make the sub", C5) or
  // takes that back: the plan is not re-pointed by its own execution. Consumed
  // by the edit's own history save, which is the next one.
  const skipPlanFollowRef = useRef(false);
  // Above the field hook on purpose: its save effect must find the sub time already committed here.
  const liveSessionRef = useRef(gameSessionState);
  useEffect(() => { liveSessionRef.current = gameSessionState; }, [gameSessionState]);
  /** The field edit being made also restarts (or puts back) the time since the last sub. */
  const subTimeMovedRef = useRef(false);
  const saveFieldEditToHistory = useCallback((newState: Partial<AppState>) => {
    const skipFollow = skipPlanFollowRef.current;
    skipPlanFollowRef.current = false;
    const movedSubTime = skipFollow || subTimeMovedRef.current;
    subTimeMovedRef.current = false;
    if (newState.playersOnField && !skipFollow) {
      followPlanRef.current?.(lastFieldRef.current, newState.playersOnField, newState.formationSnapPoints);
    }
    // A substitution and its undo also move the time since the last sub: one step with the discs.
    const { lastSubConfirmationTimeSeconds, completedIntervalDurations } = liveSessionRef.current;
    saveStateToHistory(movedSubTime ? { ...newState, lastSubConfirmationTimeSeconds, completedIntervalDurations } : newState);
  }, [saveStateToHistory]);

  // A substitution made on the field (C9 bench swap, C10 placement onto a
  // player) reaches the undo offer below through this ref: the offer needs
  // field coordination, which needs this callback first.
  const substitutionListenerRef = useRef<((change: FieldSubChange, playersAfter: Player[]) => void) | null>(null);
  const handleFieldSubstitution = useCallback((change: FieldSubChange, playersAfter: Player[]) => {
    substitutionListenerRef.current?.(change, playersAfter);
  }, []);

  // --- Field Coordination (Extracted to Hook) ---
  const fieldCoordination = useFieldCoordination({
    initialState,
    saveStateToHistory: saveFieldEditToHistory,
    saveTacticalStateToHistory,
    availablePlayers,
    selectedPlayerIds: gameSessionState.selectedPlayerIds,
    canUndo,
    canRedo,
    tacticalHistory,
    showToast,
    t,
    onAssignGoalieByPosition: handleAssignGoalieByPosition,
    onSubstitution: handleFieldSubstitution,
  });

  // --- Substitution undo ("Kumoa", C5/C9/C10) ---
  // A targeted undo of one substitution, offered until the field or the
  // events move on (useFieldUndoOffer). Its own step in the undo history.
  const { offer: offerFieldUndo } = useFieldUndoOffer({
    playersOnField: fieldCoordination.playersOnField,
    gameEvents: gameSessionState.gameEvents,
    showToast,
    dismissToast,
    undoLabel: t('controlBar.undo', 'Undo'),
  });
  const { handleRevertSubstitution, handleApplyPlannedSubs } = fieldCoordination;
  // Disc names, as on the field and the planned-sub card.
  const subNamesRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    subNamesRef.current = playerShortNames(availablePlayers);
  }, [availablePlayers]);
  const subName = useCallback((id: string) => subNamesRef.current.get(id) ?? '', []);
  useEffect(() => {
    substitutionListenerRef.current = (change, playersAfter) => {
      // Somebody came on: the time since the last sub starts again, as with "Tee vaihto".
      const live = liveSessionRef.current;
      const at = live.timeElapsedInSeconds;
      const running = live.gameStatus !== 'notStarted' || at > 0;
      // Not after full time (tidying the line-up), and the second change of the same moment adds nothing.
      const restartsSubTime = running && live.gameStatus !== 'gameEnd' && at !== live.lastSubConfirmationTimeSeconds;
      if (restartsSubTime) {
        subTimeMovedRef.current = true;
        dispatchGameSession({ type: 'CONFIRM_SUBSTITUTION', payload: { at, withFieldEdit: true } });
      }
      offerFieldUndo({
        message: t('fieldTools.subToast', 'Sub: {{in}} ↔ {{out}}', {
          in: subName(change.inIds[0]),
          out: subName(change.outIds[0]),
        }),
        playersAfter,
        undo: () => {
          subTimeMovedRef.current = restartsSubTime;
          if (!handleRevertSubstitution(change)) {
            subTimeMovedRef.current = false;
            return;
          }
          if (restartsSubTime) dispatchGameSession({ type: 'UNDO_SUBSTITUTION', payload: { at, withFieldEdit: true } });
        },
      });
    };
    return () => { substitutionListenerRef.current = null; };
  }, [offerFieldUndo, handleRevertSubstitution, subName, dispatchGameSession, t]);

  /**
   * "Make the sub" on the planned-sub card (C5): the planned pairs carried
   * out on the field (one history step) and the "Sub made: ... on the field"
   * toast with its undo; players who only change position are named in it too.
   * When somebody comes on, the time since the last sub starts again, and the undo puts it back.
   * `onUndone` runs when that undo is taken (the change is open again). False when every pair was skipped.
   */
  const applyPlannedSubs = useCallback((pairs: readonly PlannedPair[], onUndone?: () => void): boolean => {
    skipPlanFollowRef.current = true;
    const applied = handleApplyPlannedSubs(pairs);
    if (!applied) {
      skipPlanFollowRef.current = false;
      return false;
    }
    const { inIds, outIds, after } = applied.change;
    const live = liveSessionRef.current;
    const restartsSubTime = inIds.length > 0 && (live.gameStatus !== 'notStarted' || live.timeElapsedInSeconds > 0);
    const at = live.timeElapsedInSeconds;
    if (restartsSubTime) dispatchGameSession({ type: 'CONFIRM_SUBSTITUTION', payload: { at, withFieldEdit: true } });
    // On the pitch before and after: they only changed position.
    const moved = after.map((a) => a.id).filter((id) => !outIds.includes(id) && !inIds.includes(id));
    offerFieldUndo({
      message: plannedChangeMessage(t, inIds.map(subName), moved.map(subName)),
      playersAfter: applied.playersAfter,
      undo: () => {
        skipPlanFollowRef.current = true;
        if (!handleRevertSubstitution(applied.change)) {
          skipPlanFollowRef.current = false;
          return;
        }
        if (restartsSubTime) dispatchGameSession({ type: 'UNDO_SUBSTITUTION', payload: { at, withFieldEdit: true } });
        onUndone?.();
      },
    });
    return true;
  }, [handleApplyPlannedSubs, handleRevertSubstitution, offerFieldUndo, subName, dispatchGameSession, t]);

  // Extract stable setters for use in effects
  // React useState setters are guaranteed stable (same identity across renders)
  // This avoids depending on the whole fieldCoordination object (which is recreated each render)
  const setPlayersOnField = fieldCoordination.setPlayersOnField;
  const setOpponents = fieldCoordination.setOpponents;
  const setDrawings = fieldCoordination.setDrawings;
  const setTacticalDiscs = fieldCoordination.setTacticalDiscs;
  const setTacticalDrawings = fieldCoordination.setTacticalDrawings;
  const setTacticalBallPosition = fieldCoordination.setTacticalBallPosition;
  const setFormationSnapPoints = fieldCoordination.setFormationSnapPoints;
  const setSubSlots = fieldCoordination.setSubSlots;

  // --- History Orchestration (Undo/Redo) ---
  /**
   * Orchestrate undo across both field and session state
   *
   * Separates concerns: field coordination restores field state,
   * session coordination restores game session state.
   */
  // Destructure stable methods to avoid depending on full coordination objects
  // (which are recreated every render, defeating useCallback memoization)
  const { applyFieldHistoryState } = fieldCoordination;
  const { applyHistoryState } = sessionCoordination;

  // Ref for field coordination state values read at call time in callbacks.
  // Using a ref avoids depending on the whole fieldCoordination object (new every render),
  // which would defeat useCallback memoization for handlers that read field state.
  const fieldStateRef = useRef({
    playersOnField: fieldCoordination.playersOnField,
    opponents: fieldCoordination.opponents,
    drawings: fieldCoordination.drawings,
    tacticalDiscs: fieldCoordination.tacticalDiscs,
    tacticalDrawings: fieldCoordination.tacticalDrawings,
    tacticalBallPosition: fieldCoordination.tacticalBallPosition,
  });
  useEffect(() => {
    fieldStateRef.current = {
      playersOnField: fieldCoordination.playersOnField,
      opponents: fieldCoordination.opponents,
      drawings: fieldCoordination.drawings,
      tacticalDiscs: fieldCoordination.tacticalDiscs,
      tacticalDrawings: fieldCoordination.tacticalDrawings,
      tacticalBallPosition: fieldCoordination.tacticalBallPosition,
    };
  }, [
    fieldCoordination.playersOnField, fieldCoordination.opponents,
    fieldCoordination.drawings, fieldCoordination.tacticalDiscs,
    fieldCoordination.tacticalDrawings, fieldCoordination.tacticalBallPosition,
  ]);

  const handleUndo = useCallback(() => {
    const fieldBefore = lastFieldRef.current;
    const prevState = undoHistory();
    if (prevState) {
      logger.log('Undoing...');
      // Undoing a move is a move back: the planned changes follow the players back.
      followPlanRef.current?.(fieldBefore, prevState.playersOnField ?? [], prevState.formationSnapPoints);
      // Apply field state (players, opponents, drawings, tactical)
      applyFieldHistoryState(prevState);
      // Apply session state (score, timer, periods, etc.)
      applyHistoryState(prevState);
    } else {
      logger.log('Cannot undo: at beginning of history');
    }
  }, [undoHistory, applyFieldHistoryState, applyHistoryState]);

  const goalToastRef = useRef<string | undefined>(undefined);
  // Surface a brief toast after a goal / opponent goal with an
  // Undo action, so a sideline mis-tap can be reverted in one tap via undo.
  const notifyUndoableAction = useCallback((kind: 'goal' | 'opponentGoal') => {
    const message =
      kind === 'goal'
        ? t('undoToast.goal', 'Goal logged')
        : t('undoToast.opponentGoal', 'Opponent goal logged');
    // Undo takes back the newest step: an earlier goal's toast must not stay up and
    // offer to undo that goal while its button would take back this one.
    if (goalToastRef.current) dismissToast?.(goalToastRef.current);
    goalToastRef.current = showToast(message, 'info', {
      action: { label: t('controlBar.undo', 'Undo'), onClick: handleUndo },
      durationMs: 5000,
    });
  }, [t, showToast, dismissToast, handleUndo]);
  // Its undo takes back the newest step, so it goes once a sub (or a sub's own undo) is newer than the goal.
  useEffect(() => {
    if (goalToastRef.current) dismissToast?.(goalToastRef.current);
    goalToastRef.current = undefined;
  }, [gameSessionState.completedIntervalDurations, dismissToast]);

  /**
   * Orchestrate redo across both field and session state
   *
   * Separates concerns: field coordination restores field state,
   * session coordination restores game session state.
   */
  const handleRedo = useCallback(() => {
    const fieldBefore = lastFieldRef.current;
    const nextState = redoHistory();
    if (nextState) {
      logger.log('Redoing...');
      followPlanRef.current?.(fieldBefore, nextState.playersOnField ?? [], nextState.formationSnapPoints);
      // Apply field state (players, opponents, drawings, tactical)
      applyFieldHistoryState(nextState);
      // Apply session state (score, timer, periods, etc.)
      applyHistoryState(nextState);
    } else {
      logger.log('Cannot redo: at end of history');
    }
  }, [redoHistory, applyFieldHistoryState, applyHistoryState]);

  // --- Persistence State ---
  const [currentGameId, setCurrentGameId] = useState<string | null>(DEFAULT_GAME_ID);
  const [isPlayed, setIsPlayed] = useState<boolean>(true);
  // Bumped after a plan is re-applied so the live planned-sub prompts re-read the
  // (non-reactive) local schedule store for the same game.
  const [plannedSubsRefreshKey, setPlannedSubsRefreshKey] = useState(0);
  // The current game's plan link from the local-only link store (null when the game
  // wasn't created from a plan). Drives the "Re-apply plan" affordance.
  const [currentGamePlanLink, setCurrentGamePlanLink] = useState<PlanLink | null>(null);

  // This ref needs to be declared after currentGameId
  const gameIdRef = useRef(currentGameId);
  // Track which game has been successfully loaded to prevent reload on auto-save
  const loadedGameIdRef = useRef<string | null>(null);
  // The game whose data has been APPLIED to the session (set after the load resolves,
  // so the next render shows it). Autosave waits for this - see useGamePersistence.
  const [appliedGameId, setAppliedGameId] = useState<string | null>(null);
  // How many cloud replacements of that game had happened when its data was READ: a
  // match loaded from data older than a replacement must not save (review 3.7).
  const [appliedGameReplacements, setAppliedGameReplacements] = useState(0);
  // Clock correction consumed from the persisted timer record at boot,
  // applied one-shot when the corresponding game loads (see loadGameStateFromData).
  // `resume` is set when the timer was running at hide time (wasRunning), so the
  // boot path can continue the clock without a tap after a >5 min force-reload.
  // Holds the raw record (clock + wall time), not a computed elapsed: elapsed is
  // worked out when the game state is loaded (review 4.22), so the boot's awaits
  // in between are not lost from the recovered clock.
  const pendingClockCorrectionRef = useRef<{ gameId: string; elapsedAtRecord: number; recordWallClockMs: number; resume: boolean; source: 'anchor' | 'record' } | null>(null);
  // Set when the boot path wants to auto-resume a loaded in-progress game. Consumed
  // by a dedicated effect ONE render after LOAD_PERSISTED_GAME_DATA commits, so the
  // precision timer's stableStartTime has synced to the recovered clock before
  // RESUME_GAME starts it — mirroring the working manual Start-tap flow (dispatching
  // RESUME in the same batch as LOAD starts the timer from a stale anchor / fails).
  const pendingAutoResumeRef = useRef(false);
  // Track which initialAction has been processed to prevent re-processing
  const processedInitialActionRef = useRef<string | null>(null);

  useEffect(() => { gameIdRef.current = currentGameId; }, [currentGameId]);

  // The field edit -> plan follow-up (see saveFieldEditToHistory). Read at call
  // time through refs; writes are queued so two quick swaps can never interleave
  // their read-modify-write of the stored schedule.
  const planFollowSessionRef = useRef({ elapsed: 0, beforeKickoff: true });
  useEffect(() => {
    planFollowSessionRef.current = {
      elapsed: gameSessionState.timeElapsedInSeconds,
      beforeKickoff: gameSessionState.gameStatus === 'notStarted' && gameSessionState.timeElapsedInSeconds === 0,
    };
  }, [gameSessionState.timeElapsedInSeconds, gameSessionState.gameStatus]);
  const planFollowSnapPointsRef = useRef<Point[]>(fieldCoordination.formationSnapPoints);
  useEffect(() => {
    planFollowSnapPointsRef.current = fieldCoordination.formationSnapPoints;
  }, [fieldCoordination.formationSnapPoints]);
  const planFollowQueueRef = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    followPlanRef.current = (before, after, snapPoints) => {
      const gameId = gameIdRef.current;
      if (!gameId || gameId === DEFAULT_GAME_ID || before === after) return;
      const points = planFollowSnapPointsRef.current;
      // A change of formation is not a move: positions no longer line up.
      if (snapPoints && !sameSnapPoints(snapPoints, points)) return;
      const { elapsed, beforeKickoff } = planFollowSessionRef.current;
      planFollowQueueRef.current = planFollowQueueRef.current
        .then(async () => {
          const subs = await getGameSubs(gameId);
          const next = followPlayersOnField(subs, before, after, points, { elapsedSeconds: elapsed, beforeKickoff });
          if (next === subs) return;
          const saved = await setGameSubs(gameId, next);
          if (saved && gameIdRef.current === gameId) setPlannedSubsRefreshKey(k => k + 1);
        })
        .catch((err) => {
          logger.warn('[useGameOrchestration] could not move the planned changes with the players (non-fatal)', err);
        });
    };
    return () => { followPlanRef.current = null; };
  }, []);

  const {
    assessments: playerAssessments,
    loaded: assessmentsLoaded,
    saveAssessment,
    deleteAssessment,
  } = usePlayerAssessments(
    currentGameId || '',
    gameSessionState.timeElapsedInSeconds,
  );

  // --- Game Data Management Hook ---
  // NOTE: seasons and tournaments are now accessed via gameDataManagement.seasons/tournaments
  // Local state was removed as part of Step 2.7.1 cleanup
  const gameDataManagement = useGameDataManagement({
    currentGameId,
    setAvailablePlayers,
    // setSeasons and setTournaments removed - using gameDataManagement.seasons/tournaments directly
  });

  // L.2: club-roster deletions now happen in the lifted roster modal
  // (useRosterSettingsController), so the cascade that used to live in the
  // modal's remove handler runs here instead: when a player disappears from
  // the shared masterRoster query DURING the session, prune them from the
  // live field and the game's selection (an orphaned token could carry an
  // orphaned goalie flag). Only ids seen in a PREVIOUS roster snapshot are
  // pruned - loading a legacy game whose players were deleted long ago is
  // untouched, matching the old explicit-cascade semantics.
  const prevRosterIdsRef = useRef<Set<string> | null>(null);
  // Selection read via ref so roster changes are the effect's only trigger
  // (assigned in an effect - refs must not be written during render).
  const selectedPlayerIdsForPruneRef = useRef<string[]>(gameSessionState.selectedPlayerIds);
  useEffect(() => {
    selectedPlayerIdsForPruneRef.current = gameSessionState.selectedPlayerIds;
  }, [gameSessionState.selectedPlayerIds]);
  const masterRosterForPrune = gameDataManagement.masterRoster;
  useEffect(() => {
    const { removedIds, nextSnapshot } = diffRemovedRosterIds(prevRosterIdsRef.current, masterRosterForPrune);
    prevRosterIdsRef.current = nextSnapshot;
    if (removedIds.size === 0) return;
    setPlayersOnField(current =>
      current.some(p => removedIds.has(p.id))
        ? current.filter(p => !removedIds.has(p.id))
        : current
    );
    const selected = selectedPlayerIdsForPruneRef.current;
    if (selected.some(id => removedIds.has(id))) {
      dispatchGameSession({
        type: 'SET_SELECTED_PLAYER_IDS',
        payload: selected.filter(id => !removedIds.has(id)),
      });
    }
  // setPlayersOnField/dispatchGameSession are stable; selection read via ref
  // so roster changes are the ONLY trigger.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [masterRosterForPrune]);

  // Local state for savedGames - DO NOT replace with React Query cache directly!
  // The useState ensures local state persists across renders and isn't affected by
  // query cache invalidations. Previous attempt to use useMemo + queryClient.setQueryData
  // caused game data to reset to defaults when navigating between games.
  const [savedGames, setSavedGames] = useState<SavedGamesCollection>({});

  const [initialLoadComplete, setInitialLoadComplete] = useState<boolean>(false);
  // appLanguage + defaultTeamNameSetting LIFTED to useAppSettingsController
  // (L.0b) - SettingsModal renders in ClubModalsHost with no game mounted.

  // The daily automatic restore point is taken at app level (page.tsx,
  // useDailyRestorePoint - r32), not here: this hook runs only in the match view.

  // Modal state from context (needed for modal control within useGameOrchestration and reducerDrivenModals)
  const {
    isGameSettingsModalOpen,
    setIsGameSettingsModalOpen,
    isLoadGameModalOpen,
    setIsLoadGameModalOpen,
    isRosterModalOpen,
    setIsRosterModalOpen,
    isSeasonTournamentModalOpen,
    setIsSeasonTournamentModalOpen,
    isTrainingResourcesOpen: _isTrainingResourcesOpen,
    setIsTrainingResourcesOpen,
    isRulesDirectoryOpen: _isRulesDirectoryOpen,
    setIsRulesDirectoryOpen,
    isGameStatsModalOpen,
    setIsGameStatsModalOpen,
    openClubStatsToTab,
    isNewGameSetupModalOpen,
    setIsNewGameSetupModalOpen,
    // L.3b: NewGameSetup renders in ClubModalsHost; the prefill selection is
    // shared provider state so match-side openers can carry it across levels.
    setPlayerIdsForNewGame,
    // L.3c: planner renders in ClubModalsHost; the match registers its
    // live-game hooks (flush + post-bulk-re-apply refresh) while mounted.
    setPlannerLiveGameHooks,
    isPlaytimePlannerOpen,
    setIsPlaytimePlannerOpen,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Used in reducerDrivenModals
    isSettingsModalOpen,
    setIsSettingsModalOpen,
    openSettingsToTab,
    // L.1: Personnel open-state lives in ModalProvider (modal renders in ClubModalsHost)
    setIsPersonnelManagerOpen,
    // L.2: TeamManager open-state lives in ModalProvider (modal renders in ClubModalsHost)
    setIsTeamManagerOpen,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Used in reducerDrivenModals
    isPlayerAssessmentModalOpen,
    setIsPlayerAssessmentModalOpen,
    setPlannerTarget,
    setAttendanceRequest,
  } = useModalContext();

  // The finish screen edits, deletes and undoes goals itself. The clock's undo takes back
  // the newest step, which there could be another goal than its toast names.
  useEffect(() => {
    if (!isGameStatsModalOpen || !goalToastRef.current) return;
    dismissToast?.(goalToastRef.current);
    goalToastRef.current = undefined;
  }, [isGameStatsModalOpen, dismissToast]);

  /**
   * The plan this game was created from, if any.
   *
   * Drives the match menu's "this game's plan" row: the row exists only when
   * there is a plan to open, which is what keeps it from becoming the general
   * planner entry that restructure 3.1 deliberately removed from this menu.
   */
  const [thisGamePlanLink, setThisGamePlanLink] = useState<{ planId: string; planGameId: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const id = currentGameId;
    if (!id || id === DEFAULT_GAME_ID) {
      setThisGamePlanLink(null);
      return;
    }
    void getPlanLink(id)
      .then((link) => { if (!cancelled) setThisGamePlanLink(link); })
      // Non-fatal: without a link the row simply does not appear.
      .catch(() => { if (!cancelled) setThisGamePlanLink(null); });
    return () => { cancelled = true; };
  }, [currentGameId]);

  const handleOpenThisGamePlan = useCallback(() => {
    if (!thisGamePlanLink) return;
    setPlannerTarget(thisGamePlanLink);
    setIsPlaytimePlannerOpen(true);
  }, [thisGamePlanLink, setPlannerTarget, setIsPlaytimePlannerOpen]);


  const openLoadGameViaReducer = useCallback(() => setIsLoadGameModalOpen(true), [setIsLoadGameModalOpen]);
  const closeLoadGameViaReducer = useCallback(() => setIsLoadGameModalOpen(false), [setIsLoadGameModalOpen]);
  const openNewGameViaReducer = useCallback(() => setIsNewGameSetupModalOpen(true), [setIsNewGameSetupModalOpen]);
  const closeNewGameViaReducer = useCallback(() => setIsNewGameSetupModalOpen(false), [setIsNewGameSetupModalOpen]);
  const openRosterViaReducer = useCallback(() => setIsRosterModalOpen(true), [setIsRosterModalOpen]);
  const closeRosterViaReducer = useCallback(() => setIsRosterModalOpen(false), [setIsRosterModalOpen]);
  const openSeasonTournamentViaReducer = useCallback(
    () => setIsSeasonTournamentModalOpen(true),
    [setIsSeasonTournamentModalOpen],
  );
  const closeSeasonTournamentViaReducer = useCallback(
    () => setIsSeasonTournamentModalOpen(false),
    [setIsSeasonTournamentModalOpen],
  );

  // Wrapper around reducer-backed modals (load/new). Memoized to prevent
  // child re-renders when modal states haven't changed.
  const reducerDrivenModals: ReducerDrivenModals = useMemo(() => ({
    loadGame: {
      isOpen: isLoadGameModalOpen,
      open: openLoadGameViaReducer,
      close: closeLoadGameViaReducer,
    },
    newGameSetup: {
      isOpen: isNewGameSetupModalOpen,
      open: openNewGameViaReducer,
      close: closeNewGameViaReducer,
    },
    roster: {
      isOpen: isRosterModalOpen,
      open: openRosterViaReducer,
      close: closeRosterViaReducer,
    },
    seasonTournament: {
      isOpen: isSeasonTournamentModalOpen,
      open: openSeasonTournamentViaReducer,
      close: closeSeasonTournamentViaReducer,
    },
  }), [
    isLoadGameModalOpen, openLoadGameViaReducer, closeLoadGameViaReducer,
    isNewGameSetupModalOpen, openNewGameViaReducer, closeNewGameViaReducer,
    isRosterModalOpen, openRosterViaReducer, closeRosterViaReducer,
    isSeasonTournamentModalOpen, openSeasonTournamentViaReducer, closeSeasonTournamentViaReducer,
  ]);

  // showToast already defined earlier (needed by useFieldCoordination)
  // const [isPlayerStatsModalOpen, setIsPlayerStatsModalOpen] = useState(false);
  // selectedPlayerForStats LIFTED to ModalProvider (L.2); the write-only
  // selectedTeamForRoster state was dead and is deleted with the lift.

  // handleCreateBackup + handleCloudDataDownload LIFTED to useAppSettingsController (L.0b).

  // handleManageTeamRosterFromNewGame LIFTED to ClubModalsHost (L.3b).

  // "Not played yet" flips to played the first time the clock starts (Onboarding
  // v3). Set in the same event as the start: the save the start triggers (the
  // isTimerRunning flip is an immediate autosave) writes isPlayed from this state,
  // through the normal local + cloud path.
  const handleFirstTimerStart = useCallback(() => {
    setIsPlayed(true);
    // Planning-first measurement: the first clock start of the account.
    void recordFirstMatchStarted(userId);
  }, [userId]);

  // --- Timer Management Hook (Step 2.6.5) ---
  const timerManagement = useTimerManagement({
    gameSessionState,
    dispatchGameSession,
    currentGameId,
    setIsGameStatsModalOpen,
    setIsPlayerAssessmentModalOpen,
    onActionLogged: notifyUndoableAction,
    onFirstTimerStart: handleFirstTimerStart,
  });

  const {
    timeElapsedInSeconds,
    isTimerRunning,
    subAlertLevel,
    lastSubConfirmationTimeSeconds,
    showLargeTimerOverlay,
    handleToggleLargeTimerOverlay,
    timerInteractions,
  } = timerManagement;

  // W4: the full-screen timer overlay behaves like a modal - hardware back
  // must close IT, not exit the match underneath. A PREEMPTIVE sub-guard so
  // closing it does not re-arm the match sentinel (the setTimeout re-arm fails
  // on Android WebViews, which then exited the app on the next back).
  useHardwareBackSubLevel(showLargeTimerOverlay, handleToggleLargeTimerOverlay);

  // Merge goalie status from playersOnField into players for the PlayerBar.
  // When on DEFAULT_GAME_ID (no real game), show all availablePlayers so users can explore.
  // When on a real game, show only playersForCurrentGame (selected players).
  const playersWithFieldGoalieStatus = useMemo(() => {
    // Show all roster players when exploring (no game created yet)
    const basePlayers = currentGameId === DEFAULT_GAME_ID ? availablePlayers : playersForCurrentGame;

    const fieldPlayerMap = new Map(
      fieldCoordination.playersOnField.map(p => [p.id, p])
    );
    return basePlayers.map(player => {
      const fieldPlayer = fieldPlayerMap.get(player.id);
      if (fieldPlayer && fieldPlayer.isGoalie !== player.isGoalie) {
        return { ...player, isGoalie: fieldPlayer.isGoalie };
      }
      return player;
    });
  }, [currentGameId, availablePlayers, playersForCurrentGame, fieldCoordination.playersOnField]);

  // L2-2.4.1: Build GameContainer view-model (not yet consumed)
  const gameContainerVMInput = useMemo<BuildGameContainerVMInput>(() => ({
    gameSessionState: {
      teamName: gameSessionState.teamName,
      opponentName: gameSessionState.opponentName,
      homeScore: gameSessionState.homeScore,
      awayScore: gameSessionState.awayScore,
      homeOrAway: gameSessionState.homeOrAway,
      gameEvents: gameSessionState.gameEvents,
      timeElapsedInSeconds: gameSessionState.timeElapsedInSeconds,
      isTimerRunning: gameSessionState.isTimerRunning,
      subAlertLevel: gameSessionState.subAlertLevel,
      lastSubConfirmationTimeSeconds: gameSessionState.lastSubConfirmationTimeSeconds,
      numberOfPeriods: gameSessionState.numberOfPeriods,
      periodDurationMinutes: gameSessionState.periodDurationMinutes,
      currentPeriod: gameSessionState.currentPeriod,
      gameStatus: gameSessionState.gameStatus,
    },
    playersForCurrentGame: playersWithFieldGoalieStatus,
    draggingPlayerFromBarInfo: fieldCoordination.draggingPlayerFromBarInfo,
  }), [
    gameSessionState.teamName,
    gameSessionState.opponentName,
    gameSessionState.homeScore,
    gameSessionState.awayScore,
    gameSessionState.homeOrAway,
    gameSessionState.gameEvents,
    gameSessionState.timeElapsedInSeconds,
    gameSessionState.isTimerRunning,
    gameSessionState.subAlertLevel,
    gameSessionState.lastSubConfirmationTimeSeconds,
    gameSessionState.numberOfPeriods,
    gameSessionState.periodDurationMinutes,
    gameSessionState.currentPeriod,
    gameSessionState.gameStatus,
    playersWithFieldGoalieStatus,
    fieldCoordination.draggingPlayerFromBarInfo,
  ]);

  if (process.env.NODE_ENV !== 'production' && !isValidGameContainerVMInput(gameContainerVMInput)) {
    throw new Error('[HomePage] Invalid GameContainer view-model input detected.');
  }

  const gameContainerVM = useMemo(() => buildGameContainerViewModel(gameContainerVMInput), [gameContainerVMInput]);
  const playerBarViewModel = gameContainerVM.playerBar;
  const gameInfoViewModel = gameContainerVM.gameInfo;

  useEffect(() => {
    if (!initialAction) return;

    // Skip if we've already processed this exact action
    if (processedInitialActionRef.current === initialAction) return;
    processedInitialActionRef.current = initialAction;

    // Process the initial action
    switch (initialAction) {
      case 'newGame':
        // An empty roster opens the setup too: its player list offers the
        // inline add (review C4) instead of an add-players confirm.
        setPlayerIdsForNewGame(gameSessionState.selectedPlayerIds);
        openNewGameViaReducer();
        break;
      case 'loadGame':
        openLoadGameViaReducer();
        break;
      case 'season':
        openSeasonTournamentViaReducer();
        break;
      case 'stats':
        // PWA shortcut "Pelaajatilastot": land on the club-level PLAYER
        // stats (L.4) - the match modal would show the current-game tab of
        // whatever game happened to boot, which is not what the shortcut
        // promises. (The match still mounts underneath via the deep-link
        // screen switch; rerouting that is 3.1's menu/navigation work.)
        openClubStatsToTab('player');
        break;
      case 'roster':
        openRosterViaReducer();
        break;
      case 'teams':
        setIsTeamManagerOpen(true);
        break;
      case 'personnel':
        setIsPersonnelManagerOpen(true);
        break;
      case 'settings':
        setIsSettingsModalOpen(true);
        break;
      // Gear-bucket entries (restructure PR 1.4): deep-tab settings opens +
      // the two standalone directories, all through existing modal state.
      case 'backup':
        openSettingsToTab('data');
        break;
      case 'account':
        openSettingsToTab('account');
        break;
      case 'training':
        setIsTrainingResourcesOpen(true);
        break;
      case 'rules':
        setIsRulesDirectoryOpen(true);
        break;
      case 'explore':
        // Explore mode - just let user access the temporary workspace
        // The first-game overlay will appear automatically for DEFAULT_GAME_ID
        // No modal needs to be opened, user can explore the interface freely
        break;
      default:
        break;
    }
  // Omitting stable React setters from deps: setIsGameStatsModalOpen, setIsSettingsModalOpen,
  // setIsTeamManagerOpen (from useModalContext — stable by React guarantee), setShowNoPlayersConfirm,
  // setPlayerIdsForNewGame (declared after this effect due to hook call order).
  // processedInitialActionRef guard prevents stale closures.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAction, availablePlayers.length, gameSessionState.selectedPlayerIds,
      openLoadGameViaReducer, openNewGameViaReducer, openSeasonTournamentViaReducer, openRosterViaReducer]);
  
  // playerIdsForNewGame LIFTED to ModalProvider (L.3b, destructured above);
  // the demand-factor slider state lives in useNewGameSetupController now.

  // Confirmation modal states - Passed to useModalOrchestration via ui object
  // (showHardResetConfirm LIFTED to useAppSettingsController, L.0b)
  const [showNoPlayersConfirm, setShowNoPlayersConfirm] = useState(false);
  // Re-entry guard for the async "Save & Continue" handler. The dialog stays open
  // during the save (it only closes on success - see the save-loss fix), so without
  // this a mobile double-tap would start two saves and create a duplicate game.
  // 3.1: the save-before-new / start-new confirm chain is DELETED with its
  // only entry (the menu's New Game item). Creation lives on Home; the
  // scratch workspace is autosaved, so nothing needs a leave-prompt.
  const [orphanedGameInfo, setOrphanedGameInfo] = useState<{ teamId: string; teamName?: string } | null>(null);
  const [isTeamReassignModalOpen, setIsTeamReassignModalOpen] = useState(false);
  const [availableTeams, setAvailableTeams] = useState<Team[]>([]);
  // isResetting LIFTED to useAppSettingsController (L.0b) - the overlay
  // renders in ClubModalsHost so reset works with no game mounted.

  // Load teams when orphaned game is detected
  // Uses mounted flag to prevent setState on unmounted component
  useEffect(() => {
    let isMounted = true;

    if (orphanedGameInfo) {
      getTeams(userId).then(teams => {
        if (isMounted) {
          setAvailableTeams(teams);
        }
      }).catch(error => {
        logger.error('[ORPHANED GAME] Error loading teams:', error);
        if (isMounted) {
          setAvailableTeams([]);
        }
      });
    }

    return () => {
      isMounted = false;
    };
  }, [orphanedGameInfo, userId]);

  // Handle team reassignment for orphaned games
  const handleTeamReassignment = useCallback(async (newTeamId: string | null) => {
    if (!currentGameId || currentGameId === DEFAULT_GAME_ID) {
      logger.error('[TEAM REASSIGN] No current game to reassign');
      return;
    }

    try {
      // Get current game data
      const currentGame = savedGames[currentGameId];
      if (!currentGame) {
        logger.error('[TEAM REASSIGN] Current game not found');
        return;
      }

      // Update game with new teamId
      const updatedGame = {
        ...currentGame,
        teamId: newTeamId || undefined
      };

      // Save updated game
      await utilSaveGame(currentGameId, updatedGame, userId);

      // Update local state
      setSavedGames(prev => ({
        ...prev,
        [currentGameId]: updatedGame
      }));

      // Invalidate React Query cache to update LoadGameModal
      queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });

      // Clear orphaned state if team was assigned
      if (newTeamId) {
        setOrphanedGameInfo(null);
      }

      // Close modal
      setIsTeamReassignModalOpen(false);

      logger.log('[TEAM REASSIGN] Game reassigned to team:', newTeamId);
    } catch (error) {
      logger.error('[TEAM REASSIGN] Error reassigning team:', error);
    }
  }, [currentGameId, savedGames, userId, queryClient]);

  // Mutations for seasons and tournaments are now managed by useGameDataManagement hook

  const lastAppliedMutationSequenceRef = useRef(0);

  const updateGameDetailsMutation = useMutation<AppState | null, Error, UpdateGameDetailsMutationVariables>({
    mutationFn: ({ gameId, updates }) => utilUpdateGameDetails(gameId, updates, userId),
    onSuccess: (data, variables) => {
      const { meta } = variables;
      const shouldApplyUpdate = (() => {
        if (!meta?.source) return true;
        if (meta.sequence && meta.sequence < lastAppliedMutationSequenceRef.current) {
          logger.log('[updateGameDetailsMutation] Skipping stale update based on sequence', {
            sequence: meta.sequence,
            lastApplied: lastAppliedMutationSequenceRef.current,
            updates: variables.updates,
          });
          return false;
        }
        if ((meta.source === 'seasonPrefill' || meta.source === 'seasonSelection') && meta.targetId) {
          if (gameSessionState.seasonId !== meta.targetId) {
            logger.log('[updateGameDetailsMutation] Skipping stale season update', {
              currentSeasonId: gameSessionState.seasonId,
              targetId: meta.targetId,
            });
            return false;
          }
        }
        if ((meta.source === 'tournamentPrefill' || meta.source === 'tournamentSelection') && meta.targetId) {
          if (gameSessionState.tournamentId !== meta.targetId) {
            logger.log('[updateGameDetailsMutation] Skipping stale tournament update', {
              currentTournamentId: gameSessionState.tournamentId,
              targetId: meta.targetId,
            });
            return false;
          }
        }
        if (meta.expectedState) {
          for (const [key, value] of Object.entries(meta.expectedState)) {
            // Only check fields that exist in GameSessionState (it's a subset of AppState)
            if (key in gameSessionState) {
              const stateValue = (gameSessionState as unknown as Record<string, unknown>)[key];
              if (stateValue !== value) {
                logger.log('[updateGameDetailsMutation] Skipping update due to mismatched state', {
                  field: key,
                  expected: value,
                  actual: stateValue,
                });
                return false;
              }
            }
          }
        }
        if (meta.expectedIsPlayed !== undefined && isPlayed !== meta.expectedIsPlayed) {
          logger.log('[updateGameDetailsMutation] Skipping isPlayed update due to mismatch', {
            expected: meta.expectedIsPlayed,
            actual: isPlayed,
          });
          return false;
        }
        return true;
      })();

      if (!shouldApplyUpdate) {
        return;
      }

      if (meta?.sequence) {
        lastAppliedMutationSequenceRef.current = meta.sequence;
      }

      // After a successful update, invalidate the savedGames query to refetch
      queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });

      // Optimistically update the query cache
      queryClient.setQueryData([...queryKeys.savedGames, userId], (oldData: SavedGamesCollection | undefined) => {
        if (!oldData) return oldData;
        const existing = oldData[variables.gameId];
        return {
          ...oldData,
          [variables.gameId]: { ...existing, ...variables.updates },
        };
      });

      // Keep local state in sync so components using savedGames see the update
      setSavedGames(prev => {
        const existing = prev[variables.gameId];
        return {
          ...prev,
          [variables.gameId]: data ?? { ...existing, ...variables.updates },
        };
      });
    },
    onError: (error) => {
      logger.error("Error updating game details:", error);
      // Here you could show a toast notification to the user
      },
  });

  useEffect(() => {
    lastAppliedMutationSequenceRef.current = 0;
  }, [currentGameId]);

  useEffect(() => {
    if (isGameSettingsModalOpen) {
      lastAppliedMutationSequenceRef.current = 0;
    }
  }, [isGameSettingsModalOpen]);

  // Data synchronization effects are now managed by useGameDataManagement hook

  // Roster metadata sync (name, nickname, jerseyNumber, notes, color, receivedFairPlayCard)
  // onto the field players is handled by useGameState.ts's sync effect via
  // mergeRosterDetails(). Its "roster" is THIS GAME's own availablePlayers, not the
  // master roster, so mirroring receivedFairPlayCard there is correct: the card is
  // per-game state, and the master roster's flag is kept out of availablePlayers in
  // useGameDataManagement (merge) and at every roster-copy site (withoutFairPlayCard).
  // That effect also removes players deleted from the roster and saves to history.
  // Note: isGoalie is intentionally NOT synced — it's per-game field state.
  
  useEffect(() => {
    const loadInitialAppData = async () => {
      if (initialLoadComplete) {
        return;
      }
      // This useEffect now primarily ensures that dependent state updates happen
      // after the core data (masterRoster, seasons, tournaments, savedGames, currentGameIdSetting)
      // has been fetched by their respective useQuery hooks.

      // Simple migration for old data keys (if any) - Run once
      // NOTE: This is legacy migration code - consider removing after main migration system is stable
      try {
        const oldRosterJson = await getStorageItem('availablePlayers').catch(() => null);
        if (oldRosterJson) {
          await setStorageItem(MASTER_ROSTER_KEY, oldRosterJson);
          await removeStorageItem('availablePlayers');
          // Consider invalidating and refetching masterRoster query here if migration happens
          // queryClient.invalidateQueries(queryKeys.masterRoster);
        }
        const oldSeasonsJson = await getStorageItem('soccerSeasonsList').catch(() => null); // Another old key
      if (oldSeasonsJson) {
          await setStorageItem(SEASONS_LIST_KEY, oldSeasonsJson); // New key
          // queryClient.invalidateQueries(queryKeys.seasons);
      }
    } catch (migrationError) {
        logger.error('[EFFECT init] Error during data migration:', migrationError);
      }

      // Master Roster, Seasons, Tournaments are handled by their own useEffects reacting to useQuery.

      // 4. Update local savedGames state from useQuery for allSavedGames
      // IMPORTANT: Only sync on initial load to prevent race conditions.
      // After initial load, local state is the source of truth for savedGames.
      // React Query refetches (e.g., from app-resume invalidation) could complete with stale data
      // that doesn't include recent optimistic updates (new games, saves in progress).
      // See: "new game becomes copy of old game" bug investigation.
      if (!initialLoadComplete) {
        // (List loading/error FLAGS lifted with LoadGameModal to
        // useLoadGameController, L.3a - only the data sync remains.)
        if (gameDataManagement.savedGames) {
          setSavedGames(gameDataManagement.savedGames || {});
        }
        if (gameDataManagement.error) {
          logger.error('[EFFECT init] Error loading all saved games via TanStack Query:', gameDataManagement.error);
          setSavedGames({});
        }
      }

      // 5. Determine and set current game ID and related state from useQuery data
      let waitingForRefetch = false;
      if (gameDataManagement.isLoading) {
      } else {
        const lastGameIdSetting = gameDataManagement.currentGameIdSetting;
        const currentSavedGames = gameDataManagement.savedGames || {}; 

        if (lastGameIdSetting && lastGameIdSetting !== DEFAULT_GAME_ID && currentSavedGames[lastGameIdSetting]) {
          setCurrentGameId(lastGameIdSetting);
          setHasSkippedInitialSetup(true);
        } else if (
          lastGameIdSetting &&
          lastGameIdSetting !== DEFAULT_GAME_ID &&
          gameDataManagement.isSettling
        ) {
          // "NOT IN THE LIST" IS NOT YET "NO SUCH GAME". React Query reports a
          // refetch as isFetching, not isLoading, so the branch above can be
          // reached while a stale savedGames snapshot is still being replaced -
          // and falling through here would drop the coach into the demo
          // workspace: no match data, the first-game "add players" overlay, and
          // the DEMO watermark, for a game that exists perfectly well.
          //
          // That is the failure the new-game path already defends against by
          // priming the cache with setQueryData before mounting. Resuming has
          // no such prime - it just mounts and trusts the persisted id - so the
          // decision itself has to wait instead. Leaving currentGameId as it is
          // re-runs this effect when the fetch lands.
          logger.debug(`[EFFECT init] ${lastGameIdSetting} not in the snapshot yet; waiting for the refetch rather than falling back.`);
          waitingForRefetch = true;
        } else {
          if (lastGameIdSetting && lastGameIdSetting !== DEFAULT_GAME_ID) {
            logger.warn(`[EFFECT init] Last game ID ${lastGameIdSetting} not found in saved games (from TanStack Query). Loading default.`);
          }
        setCurrentGameId(DEFAULT_GAME_ID);
      }
    }
    
      // Still waiting for the refetch (review 4.32): stop HERE. Falling through marked
      // the initial load complete, after which this effect returns at the top and
      // never makes the decision it was waiting for - the persisted game was never
      // set, and the init fallback opened the latest (or the demo) game instead.
      if (waitingForRefetch) return;

      // Determine overall initial load completion
      if (!gameDataManagement.isLoading) {
        // Consume the persisted timer record, then clear it. If the
        // timer was running when the app was hidden and a force-reload followed
        // (useAppResume after >5 min background), the real match kept running —
        // fold the background time into the loaded clock (same semantics as the
        // in-session visibility restore). Clearing without consuming would drop
        // that time; leaving the record behind would let a later background/
        // foreground cycle replay it and jump the clock.
        try {
          const lastGameId = gameDataManagement.currentGameIdSetting;
          const savedTimerState = lastGameId
            ? await loadTimerStateForGame(lastGameId, userId)
            : null;
          // Prefer the durable, synchronous localStorage anchor — it survives the
          // Android WebView freeze/kill that the async IndexedDB record does not.
          // Keyed by game: only this game's anchor, never another's.
          const anchor = lastGameId ? readTimerAnchor(lastGameId) : null;
          // Note: elapsed and the period-boundary cap are worked out downstream in
          // loadGameStateFromData; this only hands over the raw record.
          if (anchor && lastGameId) {
            pendingClockCorrectionRef.current = {
              gameId: lastGameId,
              elapsedAtRecord: anchor.elapsedSeconds,
              recordWallClockMs: anchor.wallClockMs,
              resume: true,
              source: 'anchor',
            };
          } else if (savedTimerState?.wasRunning && lastGameId) {
            pendingClockCorrectionRef.current = {
              gameId: lastGameId,
              elapsedAtRecord: savedTimerState.timeElapsedInSeconds,
              recordWallClockMs: savedTimerState.timestamp,
              resume: true,
              source: 'record',
            };
          }
          // The anchor is NOT consumed on read (review 4.22): a second remount before
          // the first tick (a resume refresh plus a sync remount) must recover the
          // clock too. It stays exactly while this game's clock runs - the next tick
          // rewrites it, and pause, period end, reset or deletion remove it. The
          // IndexedDB record is a single-slot fallback behind it and is consumed.
          await clearTimerState(userId);
        } catch (error) {
          logger.error('[EFFECT init] Error consuming persisted timer state:', error);
          // Best-effort clear: a record we failed to read must still not
          // survive to be replayed on a later boot or visibility change.
          await clearTimerState(userId).catch(() => {});
        }

        // This is now the single source of truth for loading completion.
        setInitialLoadComplete(true);
      }
    };

    loadInitialAppData();
  }, [
    gameDataManagement.savedGames,
    gameDataManagement.currentGameIdSetting,
    gameDataManagement.isLoading,
    // Required, not incidental: waiting on a refetch only works if the effect
    // re-runs when that refetch lands.
    gameDataManagement.isSettling,
    gameDataManagement.error,
    setSavedGames,
    setCurrentGameId,
    setHasSkippedInitialSetup,
    t,
    initialLoadComplete,
    initialAction, // Used to determine if instructions modal should show automatically
    savedGames, // Used to check if user has any saved games for instructions modal logic
    userId, // User-scoped storage
    // setIsInstructionsModalOpen intentionally excluded - useState setter is stable (from useModalOrchestration)
  ]);

  // Helper function to load game state from game data
  // Wrapped in useCallback for proper dependency tracking in the game loading effect
  const loadGameStateFromData = useCallback(async (gameData: AppState | null, isInitialDefaultLoad = false) => {
    logger.log('[LOAD GAME STATE] Called with gameData:', gameData, 'isInitialDefaultLoad:', isInitialDefaultLoad);

    // Check for orphaned game (has teamId but team doesn't exist)
    if (gameData?.teamId) {
      try {
        const team = await getTeam(gameData.teamId);
        if (!team) {
          // Team was deleted - game is orphaned
          setOrphanedGameInfo({ 
            teamId: gameData.teamId,
            teamName: gameData.teamName // Preserve original team name if available
          });
        } else {
          // Team exists - clear any previous orphaned state
          setOrphanedGameInfo(null);
        }
      } catch (error) {
        logger.error('[LOAD GAME] Error checking team existence:', error);
        // Assume orphaned on error
        setOrphanedGameInfo({ teamId: gameData.teamId, teamName: gameData.teamName });
      }
    } else {
      // No teamId - legacy game or "No Team" selection
      setOrphanedGameInfo(null);
    }

    // The status the reducer loads (review 4.26: an in-progress game at or past its
    // period end loads as the break / full time) - the undo baseline below must start
    // from it too, or undo could restore the startable in-progress state.
    let loadedGameStatus: GameSessionState['gameStatus'] | undefined;

    if (gameData) {
      // gameData is AppState, map its fields directly to GameSessionState partial payload
      const payload: Partial<GameSessionState> = {
        teamName: gameData.teamName,
        opponentName: gameData.opponentName,
        gameDate: gameData.gameDate,
        homeScore: gameData.homeScore,
        awayScore: gameData.awayScore,
        gameNotes: gameData.gameNotes,
        // Which text came from an AI draft (review 4.7): omitted here, the reducer held
        // undefined and the next autosave erased the stored record.
        gameNotesAiMeta: gameData.gameNotesAiMeta,
        playerPositions: gameData.playerPositions ?? {},
        homeOrAway: gameData.homeOrAway,
        numberOfPeriods: gameData.numberOfPeriods,
        periodDurationMinutes: gameData.periodDurationMinutes,
        currentPeriod: gameData.currentPeriod,
        gameStatus: gameData.gameStatus,
        selectedPlayerIds: gameData.selectedPlayerIds,
        gamePersonnel: Array.isArray(gameData.gamePersonnel) ? gameData.gamePersonnel : [],
        seasonId: gameData.seasonId ?? undefined,
        tournamentId: gameData.tournamentId ?? undefined,
        leagueId: gameData.leagueId ?? undefined,
        customLeagueName: gameData.customLeagueName ?? undefined,
        gameType: gameData.gameType ?? 'soccer',
        gender: gameData.gender,
        teamId: gameData.teamId,
        gameLocation: gameData.gameLocation,
        fieldNumber: gameData.fieldNumber,
        locationLat: gameData.locationLat,
        locationLng: gameData.locationLng,
        locationAddress: gameData.locationAddress,
        gameTime: gameData.gameTime,
        demandFactor: gameData.demandFactor,
        gameEvents: gameData.gameEvents,
        subIntervalMinutes: gameData.subIntervalMinutes,
        completedIntervalDurations: gameData.completedIntervalDurations,
        lastSubConfirmationTimeSeconds: gameData.lastSubConfirmationTimeSeconds,
        showPlayerNames: gameData.showPlayerNames,
        showPositionLabels: gameData.showPositionLabels,
        timeElapsedInSeconds: gameData.timeElapsedInSeconds,
        ageGroup: gameData.ageGroup,
        tournamentLevel: gameData.tournamentLevel,
        tournamentSeriesId: gameData.tournamentSeriesId,
        wentToOvertime: gameData.wentToOvertime,
        extraTimePeriods: gameData.extraTimePeriods,
        extraTimeMinutes: gameData.extraTimeMinutes,
        wentToPenalties: gameData.wentToPenalties,
        shootoutKicks: gameData.shootoutKicks,
      };

      // Apply the boot-time clock correction (one-shot). Only for the
      // game that was live when the app was hidden and only if it loads as
      // in-progress. Capped at the current period boundary — the first tick
      // after resume then fires the period/game end normally.
      const pendingCorrection = pendingClockCorrectionRef.current;
      let shouldAutoResume = false;
      if (pendingCorrection) {
        // An anchor-based correction is used only if that anchor is still the live one:
        // the anchor is no longer consumed on read (review 4.22), so an overlapping boot
        // run could re-arm a correction from an older read. A tick (wallClockMs moved on)
        // or a pause (anchor gone) in the meantime means it must not be applied - it
        // would rewind the clock or restart one the coach paused. The IndexedDB record
        // ('record') is consumed at boot, so it cannot be re-read and needs no check.
        const stillLive = pendingCorrection.source !== 'anchor'
          || readTimerAnchor(pendingCorrection.gameId)?.wallClockMs === pendingCorrection.recordWallClockMs;
        if (pendingCorrection.gameId === currentGameId && gameData.gameStatus === 'inProgress' && stillLive) {
          // The game was live when the app was hidden and a force-reload followed.
          // Same defaults as LOAD_PERSISTED_GAME_DATA, so the boundary (and the stop
          // saved below) is the one the reducer loads.
          const structureOnLoad: MatchStructure = structureFrom(gameData, initialGameSessionStatePlaceholder);
          const periodBoundarySeconds = periodEndSeconds(structureOnLoad, gameData.currentPeriod ?? 1);
          const recoveredElapsed = pendingCorrection.elapsedAtRecord
            + Math.max(0, (Date.now() - pendingCorrection.recordWallClockMs) / 1000);
          const corrected = Math.min(recoveredElapsed, periodBoundarySeconds);
          if (corrected > (gameData.timeElapsedInSeconds ?? 0)) {
            logger.info('[LOAD GAME STATE] Applying hidden-session clock correction', {
              storedElapsed: gameData.timeElapsedInSeconds,
              correctedElapsed: corrected,
            });
            payload.timeElapsedInSeconds = corrected;
          }
          // Auto-resume only if the period did NOT end during the background gap.
          // If the corrected clock reached the period boundary (phone locked past
          // the period), leave it paused so the user taps to acknowledge the period
          // end — we never silently auto-advance periods.
          shouldAutoResume = pendingCorrection.resume && corrected < periodBoundarySeconds;
          const stopWhileAway = boundaryStop(structureOnLoad, gameData.currentPeriod ?? 1, recoveredElapsed);
          if (stopWhileAway) {
            // The period ended while the app was away (review 4.26). The reducer loads
            // this as the period break / full time at the boundary; save that now -
            // nothing else would (autosave takes the loaded state as its baseline), so a
            // second reload would otherwise fall back to the last saved, older clock.
            // The anchor is cleared once that save has landed: the clock has stopped.
            const endedGame: AppState = {
              ...gameData,
              timeElapsedInSeconds: stopWhileAway.time,
              gameStatus: stopWhileAway.status,
            };
            const endedGameId = currentGameId;
            const anchorAtSave = readTimerAnchor(endedGameId)?.wallClockMs;
            void utilSaveGame(endedGameId, endedGame, userId)
              .then(() => {
                // If the coach already tapped Start Period 2 (a new anchor), the clock is
                // running again: leave its anchor and the newer in-memory game alone.
                if (readTimerAnchor(endedGameId)?.wallClockMs === anchorAtSave) {
                  clearTimerAnchor(endedGameId);
                  setSavedGames(prev => ({ ...prev, [endedGameId]: endedGame }));
                }
                queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
              })
              .catch((error) => {
                // Leave a recovery record AT the period end, so the next load derives the
                // same stop again - also when this recovery came from the IndexedDB record,
                // which the boot has already consumed.
                writeTimerAnchor(endedGameId, stopWhileAway.time);
                logger.warn('[LOAD GAME STATE] Saving the period end reached while away failed', { error });
              });
          }
        } else if (pendingCorrection.gameId === currentGameId && gameData.gameStatus !== 'inProgress') {
          // A record for a game that is not in progress (reset, ended) is stale.
          clearTimerAnchor(currentGameId);
        }
        pendingClockCorrectionRef.current = null;
      }

      const loadStop = gameData.gameStatus === 'inProgress'
        ? boundaryStop(
          structureFrom(gameData, initialGameSessionStatePlaceholder),
          gameData.currentPeriod ?? 1,
          payload.timeElapsedInSeconds ?? gameData.timeElapsedInSeconds ?? 0,
        )
        : null;
      loadedGameStatus = loadStop ? loadStop.status : gameData.gameStatus;

      dispatchGameSession({ type: 'LOAD_PERSISTED_GAME_DATA', payload });

      // Auto-resume a game that was running when the app was hidden/force-reloaded
      // (>5 min background, via useAppResume) and is still mid-period. LOAD_PERSISTED_
      // GAME_DATA coerces inProgress→notStarted and never auto-starts the timer; for a
      // game that WAS running we continue the clock so the match timer never silently
      // pauses awaiting a tap. RESUME_GAME acts only from the coerced notStarted state
      // and preserves the corrected clock/period (it does NOT reset to period 1 /
      // 0:00); the resetHistory() below sets the undo baseline from the loaded game.
      // This is the same transition a manual Start tap produces — just automatic.
      if (shouldAutoResume) {
        logger.info('[LOAD GAME STATE] Auto-resume armed (timer was running before reload)');
        // Defer the actual RESUME_GAME to a dedicated effect that fires AFTER this
        // LOAD render commits (see pendingAutoResumeRef declaration), so the timer
        // starts from the recovered clock rather than a stale anchor.
        pendingAutoResumeRef.current = true;
      }
    } else {
      // Consume any pending clock correction even when no game loads (e.g. the
      // recorded game no longer exists) so it cannot apply to a later load.
      pendingClockCorrectionRef.current = null;
      dispatchGameSession({ type: 'RESET_TO_INITIAL_STATE', payload: initialGameSessionData });
      setIsPlayed(true);
    }

    // Update non-reducer states (these will eventually be migrated or handled differently)
    // For fields not yet in gameSessionState but are in GameData, update their local states if needed.
    // This part will shrink as more state moves to the reducer.
    // Don't apply position-based goalie detection when loading saved games.
    // Position-based detection is for: (1) formation picker, (2) player movement.
    // Saved games already have correct isGoalie status stored - preserve it.
    const rawLoadedPlayers = gameData?.playersOnField || (isInitialDefaultLoad ? initialState.playersOnField : []);
    // Defensively enforce single-goalie on load (handles legacy/edited/migrated saves).
    const loadedPlayers = normalizeSingleGoalie(rawLoadedPlayers);
    logger.info('[LOAD GAME STATE] Setting playersOnField', {
      loadedPlayersCount: loadedPlayers.length,
      isInitialDefaultLoad,
      gameDataPlayersOnFieldCount: gameData?.playersOnField?.length ?? 'undefined',
      playerIds: loadedPlayers.slice(0, 5).map(p => p.id?.slice(0, 8)),
    });
    setPlayersOnField(loadedPlayers);
    setOpponents(gameData?.opponents || (isInitialDefaultLoad ? initialState.opponents : []));
    setDrawings(gameData?.drawings || (isInitialDefaultLoad ? initialState.drawings : []));
    setTacticalDiscs(gameData?.tacticalDiscs || (isInitialDefaultLoad ? initialState.tacticalDiscs : []));
    setTacticalDrawings(gameData?.tacticalDrawings || (isInitialDefaultLoad ? initialState.tacticalDrawings : []));
    setTacticalBallPosition(gameData?.tacticalBallPosition ?? { relX: 0.5, relY: 0.5 });
    setFormationSnapPoints(gameData?.formationSnapPoints || []);

    // Regenerate subSlots from persisted formationSnapPoints for sideline visuals
    // subSlots are not persisted, but can be reconstructed from field positions
    // Works for both soccer and futsal - generateSubSlots is sport-agnostic
    const snapPoints = gameData?.formationSnapPoints || [];
    if (snapPoints.length > 0) {
      // Extract field positions only (shared predicate: excludes GK + sideline)
      const fieldPositions = snapPoints.filter(isFieldPosition);
      if (fieldPositions.length > 0) {
        const newSubSlots = generateSubSlots(fieldPositions);
        setSubSlots(newSubSlots);
      } else {
        setSubSlots([]);
      }
    } else {
      setSubSlots([]);
    }

    setIsPlayed(gameData?.isPlayed === false ? false : true);

    // Load per-game availablePlayers (with per-game goalie status). A saved game's own
    // list is brought up to date with the club roster, so a player added there after
    // the game was created can be picked for it (mergeClubRosterIntoGamePlayers).
    // A game without its own list falls back to the roster; the fair-play card is
    // per-game, so that copy must not bring a stale award.
    const loadedAvailablePlayers = gameData?.availablePlayers
      ? mergeClubRosterIntoGamePlayers(gameData.availablePlayers, gameDataManagement.masterRoster || [], playerIdsReferencedByGame(gameData))
      : withoutFairPlayCard(gameDataManagement.masterRoster || availablePlayers);
    setAvailablePlayers(loadedAvailablePlayers);
    
    // History state should be based on the new gameSessionState + other states
    // For simplicity, we'll form history state AFTER the reducer has processed the load.
    // This requires a slight delay or a way to access the state post-dispatch if saveStateToHistory is called immediately.
    // For now, let's assume gameSessionState is updated for the next render cycle.
    // A more robust way would be to have LOAD_PERSISTED_GAME_DATA return the new state or use a useEffect.

    // Construct historyState using the *potentially* updated gameSessionState for the next render.
    // And combine with other non-reducer states.
    const newHistoryState: AppState = {
      teamName: gameData?.teamName ?? initialGameSessionData.teamName,
      opponentName: gameData?.opponentName ?? initialGameSessionData.opponentName,
      gameDate: gameData?.gameDate ?? initialGameSessionData.gameDate,
      homeScore: gameData?.homeScore ?? initialGameSessionData.homeScore,
      awayScore: gameData?.awayScore ?? initialGameSessionData.awayScore,
      gameNotes: gameData?.gameNotes ?? initialGameSessionData.gameNotes,
      playerPositions: gameData?.playerPositions ?? initialGameSessionData.playerPositions,
      homeOrAway: gameData?.homeOrAway ?? initialGameSessionData.homeOrAway,
      numberOfPeriods: gameData?.numberOfPeriods ?? initialGameSessionData.numberOfPeriods,
      periodDurationMinutes: gameData?.periodDurationMinutes ?? initialGameSessionData.periodDurationMinutes,
      currentPeriod: gameData?.currentPeriod ?? initialGameSessionData.currentPeriod,
      gameStatus: loadedGameStatus ?? gameData?.gameStatus ?? initialGameSessionData.gameStatus,
      seasonId: gameData?.seasonId ?? initialGameSessionData.seasonId,
      tournamentId: gameData?.tournamentId ?? initialGameSessionData.tournamentId,
      leagueId: gameData?.leagueId ?? initialGameSessionData.leagueId,
      customLeagueName: gameData?.customLeagueName ?? initialGameSessionData.customLeagueName,
      gameType: gameData?.gameType ?? initialGameSessionData.gameType,
      gender: gameData?.gender ?? initialGameSessionData.gender,
      gameLocation: gameData?.gameLocation ?? initialGameSessionData.gameLocation,
      fieldNumber: gameData?.fieldNumber ?? initialGameSessionData.fieldNumber,
      locationLat: gameData?.locationLat ?? initialGameSessionData.locationLat,
      locationLng: gameData?.locationLng ?? initialGameSessionData.locationLng,
      locationAddress: gameData?.locationAddress ?? initialGameSessionData.locationAddress,
      gameTime: gameData?.gameTime ?? initialGameSessionData.gameTime,
      demandFactor: gameData?.demandFactor ?? initialGameSessionData.demandFactor,
      subIntervalMinutes: gameData?.subIntervalMinutes ?? initialGameSessionData.subIntervalMinutes,
      completedIntervalDurations: gameData?.completedIntervalDurations ?? initialGameSessionData.completedIntervalDurations,
      lastSubConfirmationTimeSeconds: gameData?.lastSubConfirmationTimeSeconds ?? initialGameSessionData.lastSubConfirmationTimeSeconds,
      showPlayerNames: gameData?.showPlayerNames === undefined ? initialGameSessionData.showPlayerNames : gameData.showPlayerNames,
      selectedPlayerIds: gameData?.selectedPlayerIds ?? initialGameSessionData.selectedPlayerIds,
      gameEvents: gameData?.gameEvents ?? initialGameSessionData.gameEvents,
      gamePersonnel: gameData?.gamePersonnel ?? [],
      playersOnField: gameData?.playersOnField || initialState.playersOnField,
      opponents: gameData?.opponents || initialState.opponents,
      drawings: gameData?.drawings || initialState.drawings,
      tacticalDiscs: gameData?.tacticalDiscs || [],
      tacticalDrawings: gameData?.tacticalDrawings || [],
      tacticalBallPosition: gameData?.tacticalBallPosition ?? { relX: 0.5, relY: 0.5 },
      formationSnapPoints: gameData?.formationSnapPoints || [],
      // Same list as set above, so undo starts from what the coach sees.
      availablePlayers: loadedAvailablePlayers,
      // Every other field undo restores (review 4.1): missing from the baseline, an
      // undo back to it blanked them - the team, tournament level and series, the
      // overtime/shootout result - and the autosave persisted that. (The clock is
      // deliberately NOT here: undo restores only fields its entry has, so the live
      // clock is kept rather than rewound.)
      teamId: gameData?.teamId ?? initialGameSessionData.teamId,
      ageGroup: gameData?.ageGroup ?? initialGameSessionData.ageGroup,
      tournamentLevel: gameData?.tournamentLevel ?? initialGameSessionData.tournamentLevel,
      tournamentSeriesId: gameData?.tournamentSeriesId ?? initialGameSessionData.tournamentSeriesId,
      wentToOvertime: gameData?.wentToOvertime ?? initialGameSessionData.wentToOvertime,
      wentToPenalties: gameData?.wentToPenalties ?? initialGameSessionData.wentToPenalties,
      shootoutKicks: gameData?.shootoutKicks ?? initialGameSessionData.shootoutKicks,
      showPositionLabels: gameData?.showPositionLabels ?? initialGameSessionData.showPositionLabels,
      gameNotesAiMeta: gameData?.gameNotesAiMeta ?? initialGameSessionData.gameNotesAiMeta,
    };
    resetHistory(newHistoryState);
    logger.log('[LOAD GAME STATE] Finished dispatching. Reducer will update gameSessionState.');
  }, [
    // Stable setters (React guarantees stability)
    setOrphanedGameInfo, dispatchGameSession, setIsPlayed, setAvailablePlayers, resetHistory,
    // Extracted stable setters from fieldCoordination
    setPlayersOnField, setOpponents, setDrawings, setTacticalDiscs,
    setTacticalDrawings, setTacticalBallPosition, setFormationSnapPoints, setSubSlots,
    // Stable data from hooks (initialGameSessionData from useGameSessionCoordination)
    initialGameSessionData,
    // Saving a period end reached while away (review 4.26): queryClient is stable,
    // userId changes only on an account switch, which remounts the match anyway.
    queryClient, userId,
    // Data dependencies (used as fallbacks - changes trigger callback recreation)
    // Note: initialState is a function parameter (outer scope), not a dep
    availablePlayers, gameDataManagement.masterRoster,
    // Clock-correction match check (refs are stable; id changes per load)
    currentGameId,
  ]);

  // --- Effect to load game state when currentGameId changes or savedGames updates ---
  useEffect(() => {
    const loadGame = async () => {
      logger.log('[EFFECT game load] currentGameId or savedGames changed:', { currentGameId, loadedGameId: loadedGameIdRef.current });
      if (!initialLoadComplete) {
        logger.log('[EFFECT game load] Initial load not complete, skipping game state application.');
        return;
      }

      if (currentGameId && currentGameId !== DEFAULT_GAME_ID) {
        // Skip if we've already loaded this game (prevents timer reset on auto-save)
        if (loadedGameIdRef.current === currentGameId) {
          logger.log('[EFFECT game load] Game already loaded, skipping to prevent state clobbering (e.g., timer reset)');
          return;
        }

        // Read the replacement count BEFORE the data: if the cloud copy replaces this
        // game while it loads, the match is marked as holding the older data.
        const replacementsAtLoad = gameReplacementCount(currentGameId);
        const gameToLoad = savedGames[currentGameId] as AppState | undefined;
        if (!gameToLoad) {
          logger.warn('[EFFECT game load] Saved game not yet available for currentGameId, skipping to avoid clobbering with defaults', { currentGameId });
          return;
        }
        logger.log(`[EFFECT game load] Found game data for ${currentGameId}`);
        logger.info('[EFFECT game load] Game data details', {
          gameId: currentGameId?.slice(0, 20),
          playersOnFieldCount: gameToLoad.playersOnField?.length ?? 0,
          selectedPlayerIdsCount: gameToLoad.selectedPlayerIds?.length ?? 0,
          availablePlayersCount: gameToLoad.availablePlayers?.length ?? 0,
          hasPlayersOnField: (gameToLoad.playersOnField?.length ?? 0) > 0,
        });

        // DEFENSIVE: If game has no players on field, explicitly clear the field first
        // This ensures players from previous game don't persist due to state update timing
        if (!gameToLoad.playersOnField || gameToLoad.playersOnField.length === 0) {
          logger.info('[EFFECT game load] Game has empty playersOnField - clearing field explicitly');
          setPlayersOnField([]);
        }

        // Mark as loaded BEFORE the await: loadGameStateFromData is async, and the
        // effect can re-fire during it (savedGames/callback identity changes). If the
        // guard is set only after the await, the second run dispatches a second
        // LOAD_PERSISTED_GAME_DATA that re-pauses the game after the first run already
        // consumed the one-shot resume — leaving the timer paused.
        loadedGameIdRef.current = currentGameId;
        // Autosave stays off until THIS game's data is applied (a fresh mount per game
        // makes switches rare, but a stale id must never enable it early).
        setAppliedGameId(null);
        try {
          await loadGameStateFromData(gameToLoad);
          // A load that finishes after the game changed must not mark the new one.
          if (loadedGameIdRef.current === currentGameId) {
            setAppliedGameReplacements(replacementsAtLoad);
            setAppliedGameId(currentGameId);
          }
        } catch (err) {
          // If the load failed, clear the guard so the effect can retry this game
          // rather than leaving it permanently "loaded" but unapplied.
          loadedGameIdRef.current = null;
          logger.error('[EFFECT game load] loadGameStateFromData failed; will retry', err);
        }
        return;
      }

      // Default game or no game - reset the loaded game tracker
      loadedGameIdRef.current = null;
      setAppliedGameId(null);
      logger.log('[EFFECT game load] No specific game to load or ID is default. Skipping default load to avoid overwriting state.');
    };

    loadGame();
  // loadGameStateFromData is now properly memoized with useCallback.
  // The loadedGameIdRef guard prevents duplicate loads for the same game.
  // setPlayersOnField is a stable React setter used for defensive field clearing.
  }, [currentGameId, initialLoadComplete, savedGames, loadGameStateFromData, setPlayersOnField]);

  // Deferred boot auto-resume: fires the render AFTER LOAD_PERSISTED_GAME_DATA has
  // coerced the recovered in-progress game to 'notStarted' with the recovered clock.
  // By then useGameTimer's stableStartTime has synced to that clock, so RESUME_GAME
  // starts the precision timer from the correct time — exactly like a manual Start
  // tap. Dispatching RESUME in the same batch as LOAD (the previous approach) left
  // the device timer paused. One-shot via pendingAutoResumeRef.
  useEffect(() => {
    if (
      pendingAutoResumeRef.current &&
      gameSessionState.gameStatus === 'notStarted' &&
      gameSessionState.timeElapsedInSeconds > 0
    ) {
      pendingAutoResumeRef.current = false;
      logger.info('[LOAD GAME STATE] Auto-resuming clock (deferred, post-load)');
      dispatchGameSession({ type: 'RESUME_GAME' });
    }
  }, [gameSessionState.gameStatus, gameSessionState.timeElapsedInSeconds, dispatchGameSession]);

  // Effect to prompt for setup if default game ID is loaded
  useEffect(() => {
    logger.log('[Modal Trigger Effect] Running. initialLoadComplete:', initialLoadComplete, 'hasSkipped:', hasSkippedInitialSetup);
    // Only run the check *after* initial load is fully complete and setup hasn't been skipped
    if (initialLoadComplete && !hasSkippedInitialSetup) {
      // Check currentGameId *inside* the effect body
      if (currentGameId === DEFAULT_GAME_ID) {
        logger.log('Default game ID loaded, prompting for setup...');
        setPlayerIdsForNewGame(gameSessionState.selectedPlayerIds);
        if (!isNewGameSetupModalOpen) {
          openNewGameViaReducer();
        }
      } else {
        logger.log('Not prompting: Specific game loaded.');
    }
    }
  }, [
    initialLoadComplete,
    hasSkippedInitialSetup,
    currentGameId,
    openNewGameViaReducer,
    gameSessionState.selectedPlayerIds,
    isNewGameSetupModalOpen,
    setPlayerIdsForNewGame,
  ]);

  // --- Game Persistence Hook ---
  const persistence = useGamePersistence({
    // Current game ID (managed externally)
    currentGameId,
    setCurrentGameId,

    // State from other hooks
    gameSessionState,
    fieldCoordination,
    availablePlayers,
    playerAssessments,
    assessmentsLoaded,
    isPlayed,
    initialLoadComplete,
    appliedGameId,
    appliedGameReplacements,

    // From useGameDataManagement
    savedGames: gameDataManagement.savedGames || {},
    setSavedGames,

    // History management
    resetHistory,

    // Callbacks
    dispatchGameSession,
    showToast,
    t,

    // Query client for cache invalidation
    queryClient,
  });

  // useModalOrchestration hook call moved to line 2138 (after all handlers are defined)

  // Legacy handler - delegates to session coordination
  const { setTeamName: setTeamNameHandler } = sessionCoordination.handlers;
  const handleTeamNameChange = useCallback((newName: string) => {
    setTeamNameHandler(newName);
  }, [setTeamNameHandler]);

  // Handler to update an existing game event
  const handleUpdateGameEvent = useCallback((updatedEvent: GameEvent) => {
    // Keep cleaning to known fields - including the Kirjuri note fields, which
    // the reducer's replace-by-id would otherwise silently drop.
    const cleanUpdatedEvent: GameEvent = {
      id: updatedEvent.id,
      type: updatedEvent.type,
      time: updatedEvent.time,
      timeUnknown: updatedEvent.timeUnknown,
      scorerId: updatedEvent.scorerId,
      assisterId: updatedEvent.assisterId,
      entityId: updatedEvent.entityId,
      period: updatedEvent.period,
      text: updatedEvent.text,
      source: updatedEvent.source,
      tag: updatedEvent.tag,
      aiMeta: updatedEvent.aiMeta,
    };

    dispatchGameSession({ type: 'UPDATE_GAME_EVENT', payload: cleanUpdatedEvent });

    logger.log("Updated game event via dispatch:", updatedEvent.id);
  }, [dispatchGameSession]);

  // Kirjuri (PR 3): the inbox accepted a clip - it becomes a note event on the
  // current game, persisted by the same autosave path goals use.
  const handleAddGameNote = useCallback((note: GameNoteInput) => {
    // The scratch game is never autosaved: a note added there would silently vanish.
    if (!currentGameId || currentGameId === DEFAULT_GAME_ID) return false;
    // Clamp to the validation limit: an over-long note would fail the WHOLE game save.
    const text = note.text.trim().slice(0, VALIDATION_LIMITS.GAME_NOTE_EVENT_TEXT_MAX);
    if (!text) return false;
    const event: GameEvent = {
      id: `note-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      type: 'note',
      time: Math.round(note.time * 100) / 100,
      period: note.period,
      entityId: note.entityId,
      text,
      source: note.source ?? 'dictation',
      ...(note.tag ? { tag: note.tag } : {}),
    };
    dispatchGameSession({ type: 'ADD_GAME_EVENT', payload: event });
    showToast(t('dictation.accepted', 'Note saved'), 'success');
    return true;
  }, [currentGameId, dispatchGameSession, showToast, t]);

  /**
   * How much of the finishing work is left, for the menu badge. Computed from
   * the same model the checklist uses, and like the checklist's counter it
   * counts only the D2 core (squad + goal log, review R7), so it reaches its
   * end exactly when the game is "valmis".
   */
  // Only whether the clock has run matters here; depending on the seconds
  // themselves would rebuild the badge every tick.
  const clockHasRun = gameSessionState.timeElapsedInSeconds > 0;
  const finishProgress = useMemo(() => {
    const saved = currentGameId ? savedGames?.[currentGameId] : undefined;
    if (!saved) return null;
    const completeness = computeGameCompleteness({
      isPlayed: saved.isPlayed,
      timeElapsedInSeconds: clockHasRun ? 1 : 0,
      gameStatus: gameSessionState.gameStatus,
      gameNotes: gameSessionState.gameNotes,
      selectedPlayerIds: gameSessionState.selectedPlayerIds,
      seasonId: saved.seasonId,
      tournamentId: saved.tournamentId,
      teamId: saved.teamId,
      playerPositions: gameSessionState.playerPositions,
      assessments: saved.assessments,
      gameEvents: gameSessionState.gameEvents,
      homeScore: gameSessionState.homeScore,
      awayScore: gameSessionState.awayScore,
    }, { assessmentsEnabled });
    if (!completeness.applicable) return null;
    return completenessProgress(completeness);
  }, [
    currentGameId,
    savedGames,
    clockHasRun,
    gameSessionState.gameStatus,
    gameSessionState.gameNotes,
    gameSessionState.selectedPlayerIds,
    gameSessionState.playerPositions,
    gameSessionState.gameEvents,
    gameSessionState.homeScore,
    gameSessionState.awayScore,
    assessmentsEnabled,
  ]);

  /**
   * Kirjuri (PR 9b): store an approved report draft - the text plus any notes
   * the coach ticked - through the same autosave path everything else uses.
   * Returns false when the game cannot hold it, so the review panel keeps the
   * draft on screen instead of pretending it saved.
   */
  const handleApplyReportDraft = useCallback((payload: {
    gameNotes: string;
    aiMeta?: AiMeta;
    noteEvents: GameEvent[];
  }): boolean => {
    // The scratch game is never autosaved: an approved draft would vanish.
    if (!currentGameId || currentGameId === DEFAULT_GAME_ID) return false;
    if (payload.gameNotes.length > VALIDATION_LIMITS.GAME_NOTES_MAX) return false;
    dispatchGameSession({
      type: 'APPLY_REPORT_DRAFT',
      payload: { gameNotes: payload.gameNotes, aiMeta: payload.aiMeta },
    });
    for (const event of payload.noteEvents) {
      dispatchGameSession({ type: 'ADD_GAME_EVENT', payload: event });
    }
    return true;
  }, [currentGameId, dispatchGameSession]);

  // Session coordination handlers
  const handleOpponentNameChange = sessionCoordination.handlers.setOpponentName;
  const handleGameDateChange = sessionCoordination.handlers.setGameDate;
  const handleGameNotesChange = sessionCoordination.handlers.setGameNotes;
  const handlePlayerPositionsChange = sessionCoordination.handlers.setPlayerPositions;

  // --- Handlers for Game Structure ---
  const handleSetNumberOfPeriods = sessionCoordination.handlers.setNumberOfPeriods;
  const handleSetPeriodDuration = sessionCoordination.handlers.setPeriodDuration;

  // handleShowAppGuide, hard reset flow, resync-from-cloud and factory reset
  // LIFTED to useAppSettingsController (L.0b) - they render/act from ClubModalsHost.


  // Placeholder handlers for Save/Load Modals

  // Modal open/close handlers moved to useModalOrchestration


  // Function to handle loading a selected game
  // handleLoadGame and handleDeleteGame moved to useGamePersistence hook

  // Function to export all saved games as a single JSON file (RENAMED & PARAMETERIZED)
  // const handleExportAllGamesJson = () => { // This function is no longer used
  //   // ...
  // };

  // Helper functions moved to exportGames util
  
  // --- INDIVIDUAL GAME EXPORT HANDLERS ---
  const handleExportOneJson = useCallback((gameId: string) => {
    const gameData = savedGames[gameId];
    if (!gameData) {
      showToast(t('page.gameDataNotFound', { gameId, defaultValue: `Error: Could not find game data for ${gameId}` }), 'error');
      return;
    }
    exportJson(gameId, gameData, gameDataManagement.seasons, gameDataManagement.tournaments);
  }, [savedGames, showToast, t, gameDataManagement.seasons, gameDataManagement.tournaments]);

  const handleExportOneExcel = useCallback(async (gameId: string) => {
    const gameData = savedGames[gameId];
    if (!gameData) {
      showToast(t('page.gameDataNotFound', { gameId, defaultValue: `Error: Could not find game data for ${gameId}` }), 'error');
      return;
    }
    try {
      // Dynamic import: xlsx (~7.8MB) is only loaded when user actually exports
      const { exportCurrentGameExcel } = await import('@/utils/exportExcel');
      // Wrap t() to match TranslationFn signature
      const translate = (key: string, defaultValue?: string) => t(key, defaultValue ?? key);
      exportCurrentGameExcel(gameId, gameData, availablePlayers, gameDataManagement.seasons, gameDataManagement.tournaments, translate, { includeAssessments: true });
    } catch (error) {
      logger.error('[handleExportOneExcel] Export failed:', error);
      showToast(t('export.exportGameFailed'), 'error');
    }
  }, [savedGames, showToast, t, availablePlayers, gameDataManagement.seasons, gameDataManagement.tournaments]);

  const openPlayerAssessmentModal = useCallback(() => setIsPlayerAssessmentModalOpen(true), [setIsPlayerAssessmentModalOpen]);

  const handleSavePlayerAssessment = useCallback(async (
    playerId: string,
    assessment: Partial<PlayerAssessment>,
  ) => {
    if (!currentGameId) return;
    const data: PlayerAssessment = {
      ...(assessment as PlayerAssessment),
      minutesPlayed: 0,
      createdAt: Date.now(),
      createdBy: 'local',
    };
    const updated = await saveAssessment(playerId, data);
    if (updated) {
      setSavedGames(prev => ({ ...prev, [currentGameId]: updated }));
      // Also the shared saved-games cache: autosave falls back to it for the stored
      // ratings while they have not loaded (review 3.23), so it must not be stale.
      queryClient.setQueryData<SavedGamesCollection>(
        [...queryKeys.savedGames, userId],
        (prev) => (prev ? { ...prev, [currentGameId]: updated } : prev),
      );
    }
  }, [currentGameId, saveAssessment, queryClient, userId]);

  const handleDeletePlayerAssessment = useCallback(async (playerId: string) => {
    if (!currentGameId) return;
    const updated = await deleteAssessment(playerId);
    if (updated) {
      setSavedGames(prev => ({ ...prev, [currentGameId]: updated }));
      // Also the shared saved-games cache: autosave falls back to it for the stored
      // ratings while they have not loaded (review 3.23), so it must not be stale.
      queryClient.setQueryData<SavedGamesCollection>(
        [...queryKeys.savedGames, userId],
        (prev) => (prev ? { ...prev, [currentGameId]: updated } : prev),
      );
    }
  }, [currentGameId, deleteAssessment, queryClient, userId]);

  // Roster Management handlers for RosterSettingsModal LIFTED to
  // useRosterSettingsController (L.2) - the modal renders in ClubModalsHost.
  // Deleted-player pruning from the live game happens in the effect below
  // (observes the shared masterRoster query).


  // Authoritative per-game goalie setter, shared by the manual toggle button and
  // position-driven promotion. Enforces a single goalie across BOTH availablePlayers
  // and playersOnField, then persists. Serialized via an in-flight guard so two
  // rapid requests can't read the same stale roster and corrupt the invariant
  // (queued FIFO).
  const applyGoalieStatus = useCallback(async (playerId: string, targetGoalieStatus: boolean) => {
    const player = availablePlayers.find(p => p.id === playerId);
    if (!player) {
        logger.error(`[Page.tsx] Player ${playerId} not found in availablePlayers for goalie change.`);
        // The roster modal's error banner lifted with it (L.2) - surface via toast.
        showToast(t('rosterSettingsModal.errors.playerNotFound', 'Player not found. Cannot toggle goalie status.'), 'error');
        return;
    }
    // Already in the desired state in BOTH arrays (and no other flag-holder
    // when promoting) — nothing to do. See goalieChangeIsNoop for why the
    // roster-only comparison was wrong.
    if (goalieChangeIsNoop(availablePlayers, fieldStateRef.current.playersOnField, playerId, targetGoalieStatus)) {
      return;
    }
    if (!goalieRequestGateRef.current.tryAcquire(playerId, targetGoalieStatus)) {
      // Queued (FIFO) behind the in-flight save; drained in order on release.
      logger.debug(`[Page.tsx] goalie update in progress, queued request for ${playerId}`);
      return;
    }
    logger.log(`[Page.tsx] applyGoalieStatus per-game change for ID: ${playerId}, target status: ${targetGoalieStatus}`);

    try {
      // Update goalie status per-game instead of globally
      const updatedAvailablePlayers = availablePlayers.map(p => {
        if (p.id === playerId) {
          return { ...p, isGoalie: targetGoalieStatus };
        }
        // If setting this player as goalie, unset any other goalies in this game
        if (targetGoalieStatus && p.isGoalie) {
          return { ...p, isGoalie: false };
        }
        return p;
      });

      // Update local state
      setAvailablePlayers(updatedAvailablePlayers);

      // Update field players to reflect goalie status change. FUNCTIONAL
      // updater (owner field-glitch report): the old ref-snapshot write could
      // clobber a move/swap that landed between the mirror effect and this
      // call, snapping discs back or losing positions during rapid taps.
      const mapGoalieStatus = (list: Player[]) => list.map(fieldPlayer => {
        const updatedAvailablePlayer = updatedAvailablePlayers.find(p => p.id === fieldPlayer.id);
        return updatedAvailablePlayer ? { ...fieldPlayer, isGoalie: updatedAvailablePlayer.isGoalie } : fieldPlayer;
      });
      // The PERSISTED payload is captured from the SAME functional update the
      // display uses (review #739): deriving it from fieldStateRef re-opened
      // the stale-snapshot race for what gets SAVED (screen right, reload
      // wrong). Reading the capture after the awaits below is safe for the
      // same reason handlePlayerMoveEnd's in-updater ref write is: the updater
      // has run by the time the microtask queue resumes (React 19, non-Strict).
      let updatedFieldPlayers: Player[] = fieldStateRef.current.playersOnField;
      setPlayersOnField(prev => {
        updatedFieldPlayers = mapGoalieStatus(prev);
        return updatedFieldPlayers;
      });

      // Save the updated state - fetch FRESH state from storage to avoid stale data
      //
      // WHY FRESH FETCH: React state could be stale if the game was modified elsewhere
      // (e.g., another save operation completed, or React Query invalidation hasn't propagated).
      // Fetching fresh ensures we don't overwrite fields like assessments, isPlayed, etc.
      //
      // WHITELIST APPROACH: Explicitly list fields from each source to prevent stale data.
      // 1. freshGameState - fresh from storage (preserves assessments, isPlayed, etc.)
      // 2. Reducer-authoritative fields - timer, score, status, metadata from gameSessionState
      // 3. Field coordination - player positions, tactical elements
      if (currentGameId) {
        const freshGameState = await utilGetGame(currentGameId, userId);

        if (!freshGameState) {
          logger.warn(`[handleToggleGoalieForModal] Cannot save - game ${currentGameId} not found in storage`);
          return;
        }

        await utilSaveGame(currentGameId, {
          // Base: fresh from storage, preserves fields not managed elsewhere
          ...freshGameState,
          // Reducer-authoritative: game metadata
          teamName: gameSessionState.teamName,
          opponentName: gameSessionState.opponentName,
          gameDate: gameSessionState.gameDate,
          gameNotes: gameSessionState.gameNotes,
          playerPositions: gameSessionState.playerPositions,
          homeOrAway: gameSessionState.homeOrAway,
          seasonId: gameSessionState.seasonId,
          tournamentId: gameSessionState.tournamentId,
          leagueId: gameSessionState.leagueId,
          customLeagueName: gameSessionState.customLeagueName,
          teamId: gameSessionState.teamId,
          gameType: gameSessionState.gameType,
          gender: gameSessionState.gender,
          ageGroup: gameSessionState.ageGroup,
          tournamentLevel: gameSessionState.tournamentLevel,
          tournamentSeriesId: gameSessionState.tournamentSeriesId,
          gameLocation: gameSessionState.gameLocation,
          fieldNumber: gameSessionState.fieldNumber,
          locationLat: gameSessionState.locationLat,
          locationLng: gameSessionState.locationLng,
          locationAddress: gameSessionState.locationAddress,
          gameTime: gameSessionState.gameTime,
          demandFactor: gameSessionState.demandFactor,
          gamePersonnel: gameSessionState.gamePersonnel,
          selectedPlayerIds: gameSessionState.selectedPlayerIds,
          showPlayerNames: gameSessionState.showPlayerNames,
          // Reducer-authoritative: game progress
          homeScore: gameSessionState.homeScore,
          awayScore: gameSessionState.awayScore,
          currentPeriod: gameSessionState.currentPeriod,
          gameStatus: gameSessionState.gameStatus,
          numberOfPeriods: gameSessionState.numberOfPeriods,
          periodDurationMinutes: gameSessionState.periodDurationMinutes,
          gameEvents: gameSessionState.gameEvents,
          // Reducer-authoritative: timer/substitution state (only persisted fields)
          // Note: nextSubDueTimeSeconds and subAlertLevel are runtime-only (not in AppState)
          subIntervalMinutes: gameSessionState.subIntervalMinutes,
          lastSubConfirmationTimeSeconds: gameSessionState.lastSubConfirmationTimeSeconds,
          completedIntervalDurations: gameSessionState.completedIntervalDurations,
          // Field coordination: player arrays and tactical elements
          availablePlayers: updatedAvailablePlayers,
          playersOnField: updatedFieldPlayers,
          opponents: fieldStateRef.current.opponents,
          drawings: fieldStateRef.current.drawings,
          tacticalDiscs: fieldStateRef.current.tacticalDiscs,
          tacticalDrawings: fieldStateRef.current.tacticalDrawings,
          tacticalBallPosition: fieldStateRef.current.tacticalBallPosition,
        }, userId);

        // Invalidate React Query cache to update LoadGameModal
        queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
      }

      logger.log(`[Page.tsx] per-game goalie change success for ${playerId}.`);
    } catch (error) {
      logger.error(`[Page.tsx] Exception during per-game goalie change of ${playerId}:`, error);
    } finally {
      // Release the gate and run a request that arrived while this one saved.
      const pending = goalieRequestGateRef.current.release();
      if (pending) {
        void applyGoalieStatusRef.current?.(pending.playerId, pending.isGoalie);
      }
    }
  }, [
    // Data dependencies (values that change the function's behavior)
    availablePlayers, currentGameId, gameSessionState, t, userId, showToast,
    // Setter dependencies (React guarantees these are stable but ESLint requires them)
    setAvailablePlayers, queryClient, setPlayersOnField,
    // fieldStateRef provides playersOnField/opponents/etc. at call time (no dep needed for ref)
  ]);

  // Manual toggle button: flip the current player's goalie status. The CURRENT
  // status must be what the bar displays (field-preferred, matching
  // playersWithFieldGoalieStatus) - reading only availablePlayers inverted the
  // button whenever the two arrays disagreed (first tap looked dead).
  const handleToggleGoalieForModal = useCallback(async (playerId: string) => {
    const player = availablePlayers.find(p => p.id === playerId);
    if (!player) {
      logger.error(`[Page.tsx] Player ${playerId} not found in availablePlayers for goalie toggle.`);
      showToast(t('rosterSettingsModal.errors.playerNotFound', 'Player not found. Cannot toggle goalie status.'), 'error');
      return;
    }
    const displayedStatus = displayedGoalieStatus(availablePlayers, fieldStateRef.current.playersOnField, playerId);
    await applyGoalieStatus(playerId, !displayedStatus);
  }, [availablePlayers, applyGoalieStatus, showToast, t]);

  // Wire the position bridge to the authoritative setter (promotions AND
  // demotions - the position rule is symmetric for the moved player), and keep
  // the self-reference current for the pending-queue drain.
  useEffect(() => {
    assignGoalieByPositionRef.current = (playerId: string, isGoalie: boolean) => {
      void applyGoalieStatus(playerId, isGoalie);
    };
    applyGoalieStatusRef.current = applyGoalieStatus;
  }, [applyGoalieStatus]);

  // --- END Roster Management Handlers ---

  // Shirt numbers of players deleted from the player list: only this match still has
  // them. Autosave persists its copy (availablePlayers). Everyone else's number goes to
  // the player list (ShirtNumbersSheet) and comes back through the roster sync.
  const handleSetMatchNumbers = useCallback((numbers: Record<string, string>) => {
    setAvailablePlayers((players) =>
      players.map((p) => (numbers[p.id] === undefined ? p : { ...p, jerseyNumber: numbers[p.id] })));
  }, [setAvailablePlayers]);

  // --- NEW: Handler to Award Fair Play Card ---
  const handleAwardFairPlayCard = useCallback(async (playerId: string | null) => {
    if (!currentGameId || currentGameId === DEFAULT_GAME_ID) {
      logger.warn("Cannot award fair play card in unsaved/default state.");
      return;
    }

    let updatedAvailablePlayers = availablePlayers;
    let updatedPlayersOnField = fieldStateRef.current.playersOnField;

    const currentlyAwardedPlayerId = availablePlayers.find(p => p.receivedFairPlayCard)?.id;

    // Clear any existing card first
    if (currentlyAwardedPlayerId) {
      updatedAvailablePlayers = updatedAvailablePlayers.map(p =>
        p.id === currentlyAwardedPlayerId ? { ...p, receivedFairPlayCard: false } : p
      );
      updatedPlayersOnField = updatedPlayersOnField.map(p =>
        p.id === currentlyAwardedPlayerId ? { ...p, receivedFairPlayCard: false } : p
      );
    }

    // Award the new card if a playerId is provided (and it's different from the one just cleared)
    if (playerId && playerId !== currentlyAwardedPlayerId) {
      updatedAvailablePlayers = updatedAvailablePlayers.map(p =>
        p.id === playerId ? { ...p, receivedFairPlayCard: true } : p
      );
      updatedPlayersOnField = updatedPlayersOnField.map(p =>
        p.id === playerId ? { ...p, receivedFairPlayCard: true } : p
      );
    }

    // The card is per-game state: it lives only on this game's player lists, which
    // autosave persists (availablePlayers is in the per-game save payload). It is NOT
    // written to the master roster any more - that copy leaked the award into every
    // new game and, via the roster sync, into whichever game was open.
    setAvailablePlayers(updatedAvailablePlayers);
    setPlayersOnField(updatedPlayersOnField);

    saveStateToHistory({ playersOnField: updatedPlayersOnField, availablePlayers: updatedAvailablePlayers });
    logger.log(`[page.tsx] Updated Fair Play card award. ${playerId ? `Awarded to ${playerId}` : 'Cleared'}`);
  }, [availablePlayers, saveStateToHistory, currentGameId, setAvailablePlayers, setPlayersOnField]);


  const handleUpdateSelectedPlayers = useCallback((playerIds: string[]) => {
    dispatchGameSession({ type: 'SET_SELECTED_PLAYER_IDS', payload: playerIds });

    // Remove discs from the field for players that were deselected
    const selectedSet = new Set(playerIds);
    setPlayersOnField(currentPlayers => {
      const filtered = currentPlayers.filter(p => selectedSet.has(p.id));
      if (filtered.length === currentPlayers.length) return currentPlayers;
      return filtered;
    });
  }, [dispatchGameSession, setPlayersOnField]);

  // Load the current game's plan link from the local-only store whenever the game
  // changes, AND whenever the planner opens/closes. The planner is where links get
  // created, edited (source plan changed) or removed (plan deleted) for the current
  // game; without the planner-open dependency those changes only surfaced after a
  // full reload, leaving the "Re-apply plan" button stale (disabled when a link now
  // exists, or vice-versa). Re-reading on close is idempotent and cheap.
  // The link only counts if the plan AND its planned game still exist - otherwise
  // the "Re-apply plan" button would be a dead affordance that errors after the
  // confirm dialog. (Plan deletion also purges its links, so a dangling link is
  // already rare; this is the belt-and-braces check.)
  useEffect(() => {
    const gameId = currentGameId;
    let cancelled = false;
    void (async () => {
      if (!gameId || gameId === DEFAULT_GAME_ID) {
        if (!cancelled) setCurrentGamePlanLink(null);
        return;
      }
      try {
        const link = await getPlanLink(gameId);
        const plan = link ? await getPlan(link.planId) : null;
        const planGameExists = !!plan?.games.some(g => g.id === link?.planGameId);
        if (!cancelled) setCurrentGamePlanLink(planGameExists ? link : null);
      } catch (err) {
        logger.error('[reapplyPlan] Failed to load plan link (non-fatal)', err);
        if (!cancelled) setCurrentGamePlanLink(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentGameId, isPlaytimePlannerOpen]);

  // Live mirror of currentGameId for the async re-apply guards below: a re-apply
  // captured against game A must never push its lineup into a game B the coach
  // loaded while the chain was in flight.
  const reapplyGameIdRef = useRef(currentGameId);
  useEffect(() => {
    reapplyGameIdRef.current = currentGameId;
  }, [currentGameId]);

  // Shared by the per-game and bulk re-apply paths: push a rebuilt lineup into live
  // state so the coach sees it without reloading - and, critically, so the next
  // autosave snapshot persists the NEW lineup instead of writing the stale one back
  // over the storage update.
  const applyReappliedLineup = useCallback(
    (patch: Pick<AppState, 'availablePlayers' | 'playersOnField' | 'selectedPlayerIds' | 'formationSnapPoints'>) => {
      const snapPoints = patch.formationSnapPoints ?? [];
      // The roster is now re-synced to the plan (players added/replaced-in join,
      // removed ones leave), so push it into live state too - both so the PlayerBar
      // reflects it immediately AND so the next autosave persists the new roster
      // instead of writing the stale one back over the storage update.
      if (patch.availablePlayers) setAvailablePlayers(patch.availablePlayers);
      setPlayersOnField(patch.playersOnField);
      setFormationSnapPoints(snapPoints);
      dispatchGameSession({ type: 'SET_SELECTED_PLAYER_IDS', payload: patch.selectedPlayerIds });
      // Rebuild sideline sub-slot visuals from the new snap points (mirrors the load path).
      const fieldPositions = snapPoints.filter(isFieldPosition);
      setSubSlots(fieldPositions.length > 0 ? generateSubSlots(fieldPositions) : []);
      // Force the live sub-prompt hook to re-read the new planned schedule.
      setPlannedSubsRefreshKey(k => k + 1);
      // Record the re-applied lineup as an undo step. Without this, one Undo tap
      // would jump straight past the confirmed re-apply to a pre-reapply snapshot
      // (and the next autosave would persist that revert); with it, undo/redo
      // treat the re-apply as a normal, reversible action.
      saveStateToHistory({
        playersOnField: patch.playersOnField,
        selectedPlayerIds: patch.selectedPlayerIds,
        formationSnapPoints: snapPoints,
      });
    },
    [setAvailablePlayers, setPlayersOnField, setFormationSnapPoints, dispatchGameSession, setSubSlots, saveStateToHistory],
  );

  // Playing-Time Planner (Phase 3.3): re-apply the source plan to the CURRENT game.
  // Overwrites the live lineup (field + selection + snap points) and the planned sub
  // schedule from the (possibly edited) plan, preserving everything that is "what
  // happened". The persisted copy is re-saved by the core handler; here we also push
  // the new lineup into live state so the coach sees it without reloading.
  const handleReapplyPlan = useCallback(async () => {
    if (!currentGameId || currentGameId === DEFAULT_GAME_ID) return;

    // Flush live state to storage first (PR #650 review issue 2): fields like game
    // notes sit in a debounced autosave tier, and the re-apply below reads + fully
    // rewrites the PERSISTED blob - without the flush an edit made in the last
    // ~500ms would be missing from the rewrite (self-healing on the next autosave,
    // but a crash inside that window would drop it). Silent + no error toast: a
    // failed flush just means we proceed from the last persisted copy, no worse
    // than before this guard.
    try {
      await persistence.handleQuickSaveGame(true, true);
    } catch (err) {
      logger.warn('[reapplyPlan] Pre-reapply flush failed (non-fatal)', err);
    }

    let game: AppState | null = null;
    try {
      game = await utilGetGame(currentGameId, userId);
    } catch (err) {
      logger.error('[reapplyPlan] Failed to load current game', err);
    }
    if (!game) {
      showToast(t('gameSettingsModal.reapplyPlan.errorGeneric', 'Could not re-apply the plan.'), 'error');
      return;
    }

    // saveGame/setGameSubs can reject (IndexedDB write failure, quota); without
    // this catch the rejection would be a silent no-op while every other failure
    // path here toasts (PR #650 review bug 1).
    let result: ReapplyResult;
    try {
      result = await reapplyPlanToGame(
        { getPlan, getPlanLink, getMasterRoster: () => getMasterRoster(userId), saveGame: (id, g) => utilSaveGame(id, g, userId), setGameSubs },
        currentGameId,
        game,
      );
    } catch (err) {
      logger.error('[reapplyPlan] Re-apply failed', err);
      showToast(t('gameSettingsModal.reapplyPlan.errorGeneric', 'Could not re-apply the plan.'), 'error');
      return;
    }

    if (!result.ok || !result.patch) {
      const msg =
        result.reason === 'played'
          ? t('gameSettingsModal.reapplyPlan.errorPlayed', "This game has already started, so its lineup can't be re-applied.")
          : result.reason === 'plan-missing'
            ? t('gameSettingsModal.reapplyPlan.errorPlanMissing', 'The source plan was deleted, so it can no longer be re-applied.')
            : t('gameSettingsModal.reapplyPlan.errorGeneric', 'Could not re-apply the plan.');
      showToast(msg, 'error');
      return;
    }

    // Push the rebuilt lineup into live state (persisted copy already saved) -
    // unless the coach loaded a DIFFERENT game while the async chain ran, in
    // which case the live field belongs to that game and must not be overwritten.
    // The storage/cache updates below are keyed to the original game and stay valid.
    if (reapplyGameIdRef.current === currentGameId) {
      applyReappliedLineup(result.patch);
    }
    // Keep the in-memory savedGames copy AND the query cache in step with storage
    // (mirrors the bulk path - readers of savedGames state would otherwise show
    // the pre-reapply lineup until the refetch lands).
    setSavedGames(prev => ({ ...prev, [currentGameId]: { ...game!, ...result.patch } }));
    queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });

    const missing = result.missingPlayerIds?.length ?? 0;
    showToast(
      missing > 0
        ? t(
            'gameSettingsModal.reapplyPlan.successMissing',
            "Lineup updated from the plan. Not in this game's roster, skipped: {{names}}.",
            { count: missing, names: (result.missingNames ?? result.missingPlayerIds ?? []).join(', ') },
          )
        : t('gameSettingsModal.reapplyPlan.success', 'Lineup updated from the plan.'),
      'success',
    );
  }, [
    currentGameId,
    userId,
    persistence,
    showToast,
    t,
    applyReappliedLineup,
    setSavedGames,
    queryClient,
  ]);

  // Bulk re-apply is about to read + rewrite persisted game blobs in the planner.
  // Flush the currently-loaded game's debounced autosave first so an edit made in
  // the last ~500ms (notes, personnel, ...) is IN the blob the bulk path reads -
  // the same guard the per-game path applies before its own read (PR #650 r4 bug 1).
  const handleFlushLiveGame = useCallback(async () => {
    // Same guard as the per-game path: with no real game loaded (DEFAULT_GAME_ID),
    // handleQuickSaveGame's no-id branch would CREATE a phantom saved game from
    // the default workspace ("My Team vs Opponent") - there is nothing to flush.
    if (!currentGameId || currentGameId === DEFAULT_GAME_ID) return;
    try {
      await persistence.handleQuickSaveGame(true, true);
    } catch (err) {
      logger.warn('[reapplyPlan] Pre-bulk flush failed (non-fatal)', err);
    }
  }, [currentGameId, persistence]);

  // Bulk re-apply ran in the planner (Phase 3.4). If the CURRENTLY LOADED game was
  // among the updated ones, its live state is now stale - without this refresh the
  // next autosave would silently write the old lineup back over the bulk update.
  // The session's opponent name, read by the refresh below without re-creating it.
  const opponentNameRef = useRef(gameSessionState.opponentName);
  useEffect(() => {
    opponentNameRef.current = gameSessionState.opponentName;
  }, [gameSessionState.opponentName]);

  const handleLinkedGamesUpdated = useCallback(
    async (updatedIds: string[]) => {
      if (!currentGameId || currentGameId === DEFAULT_GAME_ID) return;
      if (!updatedIds.includes(currentGameId)) return;
      try {
        const stored = await utilGetGame(currentGameId, userId);
        if (!stored) return;
        // Same async guard as the per-game path: only push into live state if
        // the game this refresh was captured for is still the loaded one.
        if (reapplyGameIdRef.current === currentGameId) {
          applyReappliedLineup({
            availablePlayers: stored.availablePlayers ?? [],
            playersOnField: stored.playersOnField ?? [],
            selectedPlayerIds: stored.selectedPlayerIds ?? [],
            formationSnapPoints: stored.formationSnapPoints ?? [],
          });
        }
        // A club-side rename of this game's opponent (review 7.13): take the stored
        // spelling into the session, or the next autosave writes the old name back.
        if (
          reapplyGameIdRef.current === currentGameId &&
          stored.opponentName &&
          stored.opponentName !== opponentNameRef.current
        ) {
          handleOpponentNameChange(stored.opponentName);
        }
        // Keep the in-memory savedGames copy in step with storage too.
        setSavedGames(prev => ({ ...prev, [currentGameId]: stored }));
      } catch (err) {
        logger.error('[reapplyPlan] Failed to refresh live state after bulk re-apply', err);
      }
    },
    [currentGameId, userId, applyReappliedLineup, setSavedGames, handleOpponentNameChange],
  );

  // L.3c: the planner modal renders at page level (ClubModalsHost), so it
  // reaches the live match through these provider-registered hooks. Cleared
  // on unmount - from Home the planner operates on storage alone.
  //
  // Latest-handler refs + a register-once effect: registering the handlers
  // DIRECTLY would loop - their useCallback identities churn with game
  // state, and each re-registration is itself a provider state change that
  // re-renders this hook.
  const plannerFlushRef = useRef(handleFlushLiveGame);
  const plannerLinkedRef = useRef(handleLinkedGamesUpdated);
  useEffect(() => {
    plannerFlushRef.current = handleFlushLiveGame;
    plannerLinkedRef.current = handleLinkedGamesUpdated;
  });
  useEffect(() => {
    setPlannerLiveGameHooks({
      onFlushLiveGame: () => plannerFlushRef.current(),
      onLinkedGamesUpdated: (gameIds) => plannerLinkedRef.current(gameIds),
    });
    return () => setPlannerLiveGameHooks(null);
  }, [setPlannerLiveGameHooks]);

  const isBeforeKickoff = isLiveGameBeforeKickoff(gameSessionState);
  // The re-apply action is offered only for a saved game that was created from a plan
  // and hasn't been played yet (never clobber a game that has events/score).
  const canReapplyPlan = !!currentGamePlanLink && isBeforeKickoff;

  // Deterministic init fallback: auto-select latest real game if default or stale
  useEffect(() => {
    if (!initialLoadComplete) return;
    const ids = Object.keys(savedGames || {}).filter(id => id !== DEFAULT_GAME_ID);
    const isStale = !currentGameId || currentGameId === DEFAULT_GAME_ID || !savedGames[currentGameId];
    if (isStale && ids.length > 0) {
      const latestId = getLatestGameId(savedGames);
      if (latestId) {
        logger.log('[Init Fallback] Selecting latest game as current', { latestId });
        setCurrentGameId(latestId);
        utilSaveCurrentGameIdSetting(latestId, userId).catch((error) => {
          logger.warn('[Init Fallback] Failed to persist current game ID (non-critical)', { latestId, error });
        });
      }
    }
  }, [initialLoadComplete, currentGameId, savedGames, userId]);

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Used in controlBarProps
  const handleOpenGameSettingsModal = useCallback(() => {
    setIsGameSettingsModalOpen(true);
  }, [setIsGameSettingsModalOpen]);

  // Handlers for GameSettingsModal (delegate to session coordination)
  const handleGameLocationChange = sessionCoordination.handlers.setGameLocation;
  const handleFieldNumberChange = sessionCoordination.handlers.setFieldNumber;
  const handleLocationCoordsChange = sessionCoordination.handlers.setLocationCoords;
  const handleGameTimeChange = sessionCoordination.handlers.setGameTime;
  const handleAgeGroupChange = sessionCoordination.handlers.setAgeGroup;
  const handleTournamentLevelChange = sessionCoordination.handlers.setTournamentLevel;
  const handleTournamentSeriesIdChange = sessionCoordination.handlers.setTournamentSeriesId;
  const handleTeamIdChange = sessionCoordination.handlers.setTeamId;
  const handleSetDemandFactor = sessionCoordination.handlers.setDemandFactor;
  const handleSetHomeOrAway = sessionCoordination.handlers.setHomeOrAway;
  const handleSetSeasonId = sessionCoordination.handlers.setSeasonId;
  const handleSetTournamentId = sessionCoordination.handlers.setTournamentId;
  const handleSetLeagueId = sessionCoordination.handlers.setLeagueId;
  const handleSetCustomLeagueName = sessionCoordination.handlers.setCustomLeagueName;
  const handleSetGameType = sessionCoordination.handlers.setGameType;
  const handleSetGender = sessionCoordination.handlers.setGender;
  const handleSetWentToOvertime = sessionCoordination.handlers.setWentToOvertime;
  const handleSetWentToPenalties = sessionCoordination.handlers.setWentToPenalties;
  const handleSetShootoutKicks = sessionCoordination.handlers.setShootoutKicks;
  const handleSetGamePersonnel = sessionCoordination.handlers.setGamePersonnel;

  // --- AGGREGATE EXPORT HANDLERS ---

  // Aggregate/player Excel exports + the game-log click moved WHOLLY to the
  // club-stats surface (deep-review B2): the match stats modal is current-
  // game-only now, so the match tree no longer wires them.

  // --- END AGGREGATE EXPORT HANDLERS ---

  // 3.2 roster bridge: the game picker's inline add writes the CLUB roster
  // (query cache + in-memory roster update inside useRoster) and returns the
  // saved player so GameSettingsModal can select them into the game. The
  // game blob's own availablePlayers snapshot follows on the next autosave -
  // the snapshot's per-game roster IS this live club roster state.
  const handleAddPlayerToClubRoster = useCallback(
    async (name: string, nickname?: string): Promise<Player | null> => {
      const saved = await handleAddPlayer({ name, nickname });
      return saved ?? null;
    },
    [handleAddPlayer],
  );

  // handleStartNewGameWithSetup + handleCancelNewGameSetup LIFTED to
  // useNewGameSetupController (L.3b). Confirming the setup persists the game
  // as current and the page freshly mounts the match view (enterMatch), so
  // the old in-place session apply (field clearing, LOAD_GAME_SESSION_STATE,
  // setCurrentGameId race dance, post-create roster-button highlight) is
  // retired with the render.

  // --- Start New Game Handler (Uses Quick Save) ---
  // handleStartNewGame + the save-before-new/start-new confirm handlers
  // DELETED (3.1) - see the note at the former state block.

  // Handler for "No Players" confirmation (initialAction 'newGame' guard)
  const handleNoPlayersConfirmed = useCallback(() => {
    setShowNoPlayersConfirm(false);
    openRosterViaReducer();
  }, [openRosterViaReducer]);


  if (debug.enabled('home')) {
    logger.log('[Home Render] highlightRosterButton:', highlightRosterButton);
    logger.log('[page.tsx] About to render PlayerBar, gameEvents for PlayerBar:', JSON.stringify(gameSessionState.gameEvents));
  }

  // handleOpenPlayerStats LIFTED to ClubModalsHost (L.2) - it sets the
  // shared selectedPlayerForStats deep-link in ModalProvider.


  // handleGameLogClick DELETED (deep-review B2): it was the retired
  // in-place game switch (raw setCurrentGameId - no timer hygiene, no
  // persist, no cache invalidation) surviving inside the match stats
  // modal's aggregate game log. Game rows live on the club-stats surface,
  // which routes through the LoadGame level crossing.

  // Memoize fieldInteractions with explicit handler dependencies.
  // All handlers are useCallback-wrapped in useFieldCoordination, so they're stable.
  // Using explicit deps instead of [fieldCoordination] (which is a new object every render).
  const fieldInteractions = useMemo<FieldInteractions>(() => ({
    players: {
      move: fieldCoordination.handlePlayerMove,
      moveEnd: fieldCoordination.handlePlayerMoveEnd,
      remove: fieldCoordination.handlePlayerRemove,
      drop: fieldCoordination.handleDropOnField,
      swap: fieldCoordination.handlePlayersSwap,
      applyPlannedSubs,
    },
    opponents: {
      move: fieldCoordination.handleOpponentMove,
      moveEnd: fieldCoordination.handleOpponentMoveEnd,
      remove: fieldCoordination.handleOpponentRemove,
    },
    drawing: {
      start: fieldCoordination.handleDrawingStart,
      addPoint: fieldCoordination.handleDrawingAddPoint,
      end: fieldCoordination.handleDrawingEnd,
    },
    tactical: {
      drawingStart: fieldCoordination.handleTacticalDrawingStart,
      drawingAddPoint: fieldCoordination.handleTacticalDrawingAddPoint,
      drawingEnd: fieldCoordination.handleTacticalDrawingEnd,
      discMove: fieldCoordination.handleTacticalDiscMove,
      discMoveEnd: fieldCoordination.handleTacticalDiscMoveEnd,
      discRemove: fieldCoordination.handleTacticalDiscRemove,
      discToggleType: fieldCoordination.handleToggleTacticalDiscType,
      ballMove: fieldCoordination.handleTacticalBallMove,
      ballMoveEnd: fieldCoordination.handleTacticalBallMoveEnd,
    },
    touch: {
      playerDrop: fieldCoordination.handlePlayerDropViaTouch,
      playerDragCancel: fieldCoordination.handlePlayerDragCancelViaTouch,
    },
  }), [
    // Player handlers
    fieldCoordination.handlePlayerMove,
    fieldCoordination.handlePlayerMoveEnd,
    fieldCoordination.handlePlayerRemove,
    fieldCoordination.handleDropOnField,
    fieldCoordination.handlePlayersSwap,
    applyPlannedSubs,
    // Opponent handlers
    fieldCoordination.handleOpponentMove,
    fieldCoordination.handleOpponentMoveEnd,
    fieldCoordination.handleOpponentRemove,
    // Drawing handlers
    fieldCoordination.handleDrawingStart,
    fieldCoordination.handleDrawingAddPoint,
    fieldCoordination.handleDrawingEnd,
    // Tactical handlers
    fieldCoordination.handleTacticalDrawingStart,
    fieldCoordination.handleTacticalDrawingAddPoint,
    fieldCoordination.handleTacticalDrawingEnd,
    fieldCoordination.handleTacticalDiscMove,
    fieldCoordination.handleTacticalDiscMoveEnd,
    fieldCoordination.handleTacticalDiscRemove,
    fieldCoordination.handleToggleTacticalDiscType,
    fieldCoordination.handleTacticalBallMove,
    fieldCoordination.handleTacticalBallMoveEnd,
    // Touch handlers
    fieldCoordination.handlePlayerDropViaTouch,
    fieldCoordination.handlePlayerDragCancelViaTouch,
  ]);

  // timerInteractions now provided by useTimerManagement (Step 2.6.5)

  // Memoize fieldVM to prevent unnecessary re-renders of SoccerField
  const fieldVM = useMemo(() => ({
    playersOnField: fieldCoordination.playersOnField,
    opponents: fieldCoordination.opponents,
    drawings: fieldCoordination.drawings,
    isTacticsBoardView: fieldCoordination.isTacticsBoardView,
    tacticalDrawings: fieldCoordination.tacticalDrawings,
    tacticalDiscs: fieldCoordination.tacticalDiscs,
    tacticalBallPosition: fieldCoordination.tacticalBallPosition,
    draggingPlayerFromBarInfo: fieldCoordination.draggingPlayerFromBarInfo,
    isDrawingEnabled: fieldCoordination.isDrawingEnabled,
    formationSnapPoints: fieldCoordination.formationSnapPoints,
    subSlots: fieldCoordination.subSlots,
  }), [
    fieldCoordination.playersOnField,
    fieldCoordination.opponents,
    fieldCoordination.drawings,
    fieldCoordination.isTacticsBoardView,
    fieldCoordination.tacticalDrawings,
    fieldCoordination.tacticalDiscs,
    fieldCoordination.tacticalBallPosition,
    fieldCoordination.draggingPlayerFromBarInfo,
    fieldCoordination.isDrawingEnabled,
    fieldCoordination.formationSnapPoints,
    fieldCoordination.subSlots,
  ]);

  // Kirjuri voice notes (PR 2): the recorder lives here, not in the overlay,
  // so the hands-free trigger (PR 4) can reach it with the overlay closed.
  const dictation = useDictationCapture({
    currentGameId,
    userId: userId ?? undefined,
    timeElapsedInSeconds,
    currentPeriod: gameSessionState.currentPeriod,
    gameStatus: gameSessionState.gameStatus,
    showToast,
    t,
  });

  // Memoize timerVM to prevent unnecessary re-renders of TimerOverlay
  const timerVM = useMemo(() => ({
    timeElapsedInSeconds,
    isTimerRunning,
    subAlertLevel,
    lastSubConfirmationTimeSeconds,
    showLargeTimerOverlay,
    initialLoadComplete,
  }), [
    timeElapsedInSeconds,
    isTimerRunning,
    subAlertLevel,
    lastSubConfirmationTimeSeconds,
    showLargeTimerOverlay,
    initialLoadComplete,
  ]);

  const fieldContainerProps: FieldContainerProps = {
    gameSessionState,
    fieldVM,
    timerVM,
    currentGameId,
    isGameApplied: appliedGameId === currentGameId,
    plannedSubsRefreshKey,
    availablePlayers,
    teams: gameDataManagement.teams,
    seasons: gameDataManagement.seasons,
    tournaments: gameDataManagement.tournaments,
    orphanedGameInfo,
    onOpenNewGameSetup: reducerDrivenModals.newGameSetup.open,
    onOpenRosterModal: reducerDrivenModals.roster.open,
    onOpenSeasonTournamentModal: reducerDrivenModals.seasonTournament.open,
    onOpenTeamManagerModal: () => setIsTeamManagerOpen(true),
    onOpenTeamReassignModal: () => setIsTeamReassignModalOpen(true),
    onOpenRulesModal: () => setIsRulesDirectoryOpen(true),
    onTeamNameChange: handleTeamNameChange,
    onOpponentNameChange: handleOpponentNameChange,
    onWentToOvertimeChange: handleSetWentToOvertime,
    onShootoutKicksChange: handleSetShootoutKicks,
    onWentToPenaltiesChange: handleSetWentToPenalties,
    interactions: fieldInteractions,
    timerInteractions,
    dictation,
  };

  // "Ketkä ovat paikalla?" from the match menu (Onboarding v3): before
  // kick-off only (isBeforeKickoff). The live game's pending autosave is
  // written first, so the sheet reads (and the hand-edit check compares) the
  // line-up that is on screen; after a save the sheet refreshes this game
  // through the planner's live hooks.
  const canOpenAttendance =
    !!currentGameId &&
    currentGameId !== DEFAULT_GAME_ID &&
    isBeforeKickoff;
  const handleOpenAttendance = useCallback(async () => {
    if (!currentGameId || currentGameId === DEFAULT_GAME_ID) return;
    await handleFlushLiveGame();
    setAttendanceRequest({ gameId: currentGameId, mode: 'save' });
  }, [currentGameId, handleFlushLiveGame, setAttendanceRequest]);

  const controlBarProps: ComponentProps<typeof ControlBar> = {
    onOpenThisGamePlan: thisGamePlanLink ? handleOpenThisGamePlan : undefined,
    onOpenAttendance: canOpenAttendance ? () => void handleOpenAttendance() : undefined,
    timeElapsedInSeconds,
    isTimerRunning,
    // Only a match still ahead (never one played without the clock). With the timer view open its own "Start" is the one to press (this one would only close the view).
    isBeforeKickoff: !showLargeTimerOverlay && isWaitingForKickoff(gameSessionState, todayIso()),
    onToggleLargeTimerOverlay: handleToggleLargeTimerOverlay,
    onUndo: handleUndo,
    onRedo: handleRedo,
    canUndo: fieldCoordination.canUndoField,
    canRedo: fieldCoordination.canRedoField,
    onTacticalUndo: fieldCoordination.handleTacticalUndo,
    onTacticalRedo: fieldCoordination.handleTacticalRedo,
    canTacticalUndo: tacticalHistory.canUndo,
    canTacticalRedo: tacticalHistory.canRedo,
    onResetField: fieldCoordination.handleResetFieldClick,
    onClearDrawings: fieldCoordination.handleClearDrawingsForView,
    onAddOpponent: fieldCoordination.handleAddOpponent,
    onPlaceAllPlayers: fieldCoordination.handlePlaceAllPlayers,
    selectedPlayerCount: gameSessionState.selectedPlayerIds.length,
    isTacticsBoardView: fieldCoordination.isTacticsBoardView,
    onToggleTacticsBoard: fieldCoordination.handleToggleTacticsBoard,
    onAddHomeDisc: () => fieldCoordination.handleAddTacticalDisc('home'),
    onAddOpponentDisc: () => fieldCoordination.handleAddTacticalDisc('opponent'),
    isDrawingEnabled: fieldCoordination.isDrawingEnabled,
    onToggleDrawingMode: fieldCoordination.handleToggleDrawingMode,
    // 3.1 menu shrink: MATCH scope only (see the reachability table in
    // two-level-app-structure.md SS2) - the club/app entries left the menu.
    onToggleGameStatsModal: () => setIsGameStatsModalOpen(prev => !prev),
    // L.4: "Joukkueen tilastot ->" opens the HOST-level aggregate surface
    // (works over the match too - the match modal keeps the current-game side).
    onOpenTeamStats: () => openClubStatsToTab('season'),
    // Owner's request: reach settings without leaving the match. The AI
    // provider key lives there, and "not connected" is discovered mid-match.
    onOpenAppSettings: () => setIsSettingsModalOpen(true),
    onQuickSave: persistence.handleQuickSaveGame,
    onOpenGameSettingsModal: () => setIsGameSettingsModalOpen(true),
    isGameLoaded: Boolean(currentGameId && currentGameId !== DEFAULT_GAME_ID),
    // Playbook "Match themes" (ControlBar shows it to flagged accounts only).
    themesGameId: currentGameId && currentGameId !== DEFAULT_GAME_ID ? currentGameId : undefined,
    onOpenPlayerAssessmentModal: openPlayerAssessmentModal,
    finishProgress,
    // W10: quick planner access from the match (host planner over the pitch).
    onOpenPlanner: () => setIsPlaytimePlannerOpen(true),
    // R6: game-day reference material (host modals over the pitch).
    onOpenTraining: () => setIsTrainingResourcesOpen(true),
    onOpenRules: () => setIsRulesDirectoryOpen(true),
    onGoToStartScreen,
  };

  const isBootstrapping = !initialLoadComplete;

  const gameContainerProps = {
    playerBar: playerBarViewModel,
    gameInfo: gameInfoViewModel,
    onPlayerDragStartFromBar: fieldCoordination.handlePlayerDragStartFromBar,
    onBarBackgroundClick: fieldCoordination.handleDeselectPlayer,
    onPlayerTapInBar: fieldCoordination.handlePlayerTapInBar,
    onToggleGoalie: handleToggleGoalieForModal,
    onTeamNameChange: handleTeamNameChange,
    onOpponentNameChange: handleOpponentNameChange,
    orphanedGameInfo,
    onOpenTeamReassignModal: () => setIsTeamReassignModalOpen(true),
    fieldProps: fieldContainerProps,
    controlBarProps,
    // Planner live-game hooks (flush/refresh) now reach the host-level
    // planner via ModalProvider registration (L.3c), not through props.
  };

  // --- Modal Orchestration Hook (Step 2.6.6 - FINAL, Step 2.8 - Grouped interface) ---
  // C7: the finish screen's "Valmis" (see finishDone).
  const handleFinishDone = useCallback(() => finishDone({
    hasGame: !!currentGameId && currentGameId !== DEFAULT_GAME_ID,
    save: () => persistence.handleQuickSaveGame(true, true),
    close: () => setIsGameStatsModalOpen(false),
    goHome: () => onGoToStartScreen?.(),
    toastSaved: () => showToast(t('gameStatsModal.savedToast', 'Match saved'), 'success'),
    toastFailed: () => showToast(t('loadGameModal.errors.quickSaveFailed', 'Error quick saving game.'), 'error'),
  }), [currentGameId, persistence, setIsGameStatsModalOpen, onGoToStartScreen, showToast, t]);

  const modalOrchestration = useModalOrchestration({
    // 4 grouped objects instead of 76 flat params
    hooks: {
      gameDataManagement,
      fieldCoordination,
      persistence,
      timerManagement,
    },
    session: {
      gameSessionState,
      dispatchGameSession,
    },
    ui: {
      availablePlayers,
      playersForCurrentGame,
      savedGames,
      currentGameId,
      canReapplyPlan,
      dictation,
      playerAssessments,
      availableTeams,
      orphanedGameInfo,
      isPlayed,
      setIsPlayed,
      updateGameDetailsMutation,
      isTeamReassignModalOpen,
      setIsTeamReassignModalOpen,
      showNoPlayersConfirm,
      setShowNoPlayersConfirm,
    },
    handlers: {
      handleUpdateGameEvent,
      handleAddGameNote,
      handleApplyReportDraft,
      handleExportOneExcel,
      handleExportOneJson,
      handleFinishDone: onGoToStartScreen ? () => { void handleFinishDone(); } : undefined,
      handleTeamNameChange,
      handleOpponentNameChange,
      handleGameDateChange,
      handleGameLocationChange,
      handleFieldNumberChange,
      handleLocationCoordsChange,
      handleGameTimeChange,
      handleGameNotesChange,
      handlePlayerPositionsChange,
      handleSetMatchNumbers,
      handleAgeGroupChange,
      handleTournamentLevelChange,
      handleTournamentSeriesIdChange,
      handleTeamIdChange,
      handleAwardFairPlayCard,
      handleSetNumberOfPeriods,
      handleSetPeriodDuration,
      handleSetDemandFactor,
      handleSetSeasonId,
      handleSetTournamentId,
      handleSetLeagueId,
      handleSetCustomLeagueName,
      handleSetGameType,
      handleSetGender,
      handleSetWentToOvertime,
      handleSetWentToPenalties,
      handleSetShootoutKicks,
      handleSetHomeOrAway,
      handleUpdateSelectedPlayers,
      handleAddPlayerToClubRoster,
      handleReapplyPlan,
      handleSetGamePersonnel,
      handleSavePlayerAssessment,
      handleDeletePlayerAssessment,
      handleTeamReassignment,
      handleNoPlayersConfirmed,
    },
  });

  // Get modalManagerProps from useModalOrchestration hook
  // (isPersonnelManagerOpen lifted to ModalProvider in L.1; isTeamManagerOpen in L.2)
  const { modalManagerProps } = modalOrchestration;

  return {
    gameContainerProps,
    modalManagerProps,
    isBootstrapping,
  };
}
