/**
 * useGamePersistence Hook
 *
 * **Purpose**: Game save/load/delete and auto-save management
 *
 * **Responsibilities**:
 * - Auto-save game state with 3-tier debouncing (immediate/short/long)
 * - Quick save handler (manual save with toast)
 * - Load game from saved games
 * - Delete saved games
 * - Current game ID management
 * - Storage operations and React Query cache invalidation
 *
 * **Auto-Save Strategy**:
 * - **Immediate** (0ms): Critical data (goals, scores) - saves instantly
 * - **Short** (500ms): User-visible metadata (names, notes) - quick save
 * - **Long** (2000ms): Tactical data (positions, drawings) - delayed save
 *
 * **Dependencies**:
 * - useGameDataManagement: Provides savedGames state and mutations
 * - useGameSessionCoordination: Provides game session state
 * - useFieldCoordination: Provides field state (players, opponents, drawings)
 * - useHistory: Provides history management (reset after save/load)
 *
 * **Architectural Note - playerAssessments Dependency**:
 *
 * This hook requires `playerAssessments` as a parameter, which creates a dependency chain:
 * - usePlayerAssessments(currentGameId) → playerAssessments
 * - useGamePersistence(..., playerAssessments) → includes in snapshot
 *
 * **Why This Is A Code Smell**:
 * Player assessments are stored per-game (keyed by gameId) but treated as external
 * state passed into persistence. This split-brain architecture causes:
 * - Tight coupling between hooks
 * - Harder testing (must mock assessments)
 * - Inconsistency (scores are in gameSessionState, assessments are separate)
 *
 * **Better Architecture (Future Refactoring)**:
 * Option A: Move assessments into GameSessionState (single source of truth)
 * Option B: Don't include assessments in game snapshot (fully independent)
 *
 * **Current State**: Accepting assessments as parameter (Option C) works fine with no
 * bugs, but creates architectural debt. Consider refactoring when modifying assessment
 * or persistence logic.
 *
 * See: src/hooks/usePlayerAssessments.ts for assessment storage implementation
 *
 * @module useGamePersistence
 * @category HomePage Hooks
 */

import { useCallback, useRef, useEffect } from 'react';
import { hasBeenPlayed } from '@/utils/matchPlayedDefault';
import { todayIso } from '@/utils/todayIso';
import type { TFunction } from 'i18next';
import type { QueryClient } from '@tanstack/react-query';
import * as Sentry from '@sentry/nextjs';
import { useAutoSave, isTransientError } from '@/hooks/useAutoSave';
import { NetworkError, ValidationError } from '@/interfaces/DataStoreErrors';
import type { AppState, GameEvent, PlayerAssessment, Player, SavedGamesCollection } from '@/types';
import type { GameSessionState, GameSessionAction } from '@/hooks/useGameSessionReducer';
import type { UseFieldCoordinationReturn } from './useFieldCoordination';
import {
  saveGame as utilSaveGame,
  removeGameEvent,
  createGame as utilCreateGame,
  getGame as utilGetGame,
} from '@/utils/savedGames';
import { saveCurrentGameIdSetting as utilSaveCurrentGameIdSetting } from '@/utils/appSettings';
import { gameReplacementCount, GAME_REPLACED_BY_CLOUD_EVENT } from '@/sync/syncEvents';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { queryKeys } from '@/config/queryKeys';
import { useDataStore } from '@/hooks/useDataStore';
import logger from '@/utils/logger';

/**
 * Parameters for useGamePersistence hook
 */
export interface UseGamePersistenceParams {
  // Current game ID (managed externally for usePlayerAssessments dependency)
  currentGameId: string | null;
  setCurrentGameId: React.Dispatch<React.SetStateAction<string | null>>;

  // State from other hooks
  gameSessionState: GameSessionState;
  fieldCoordination: UseFieldCoordinationReturn;
  availablePlayers: Player[];
  playerAssessments: Record<string, PlayerAssessment>;
  /**
   * Whether `playerAssessments` is this game's loaded stored set (review 3.23).
   * Until then (loading, or the load failed) the snapshot keeps the stored ones.
   * Defaults to true for callers that pass a known set.
   */
  assessmentsLoaded?: boolean;
  isPlayed: boolean;
  initialLoadComplete: boolean;
  /**
   * The game whose saved data has been applied to the session (null until then).
   * Autosave waits for it: its change baseline must be the loaded game, not the
   * default session shown before the load landed - otherwise merely opening a match
   * saved it as if the coach had edited it (review 3.5b).
   */
  appliedGameId: string | null;
  /** Cloud replacements of that game counted when its data was read (review 3.7). */
  appliedGameReplacements?: number;

  // From useGameDataManagement
  savedGames: Record<string, AppState>;
  setSavedGames: React.Dispatch<React.SetStateAction<Record<string, AppState>>>;

  // History management
  resetHistory: (state: AppState) => void;

  // Initial state for resets

  // Callbacks
  dispatchGameSession: React.Dispatch<GameSessionAction>;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  t: TFunction;

  // Query client for cache invalidation
  queryClient: QueryClient;

  // Modal control
}

/**
 * Return type for useGamePersistence hook
 */
export interface UseGamePersistenceReturn {
  // Load game state

  // Delete game state

  // Handlers
  // Returns true only if the game is now persisted (see implementation note).
  /** rethrowTransient: hand a transient failure back to the caller's retry (autosave). */
  handleQuickSaveGame: (silent?: boolean, suppressErrorToast?: boolean, rethrowTransient?: boolean) => Promise<boolean>;
  handleDeleteGameEvent: (goalId: string) => Promise<boolean>;
}

/**
 * Custom hook for game persistence operations
 *
 * Manages all game save/load/delete operations, auto-save with 3-tier debouncing,
 * and current game ID tracking.
 *
 * @example
 * ```tsx
 * const persistence = useGamePersistence({
 *   currentGameId,
 *   setCurrentGameId,
 *   gameSessionState,
 *   fieldCoordination,
 *   availablePlayers,
 *   playerAssessments,
 *   isPlayed,
 *   initialLoadComplete,
 *   savedGames,
 *   setSavedGames,
 *   resetHistory,
 *   dispatchGameSession,
 *   showToast,
 *   t,
 *   queryClient,
 * });
 *
 * // Use the hook's exports
 * <Button onClick={() => persistence.handleQuickSaveGame()}>Save Game</Button>
 * ```
 */
export function useGamePersistence({
  currentGameId,
  setCurrentGameId,
  gameSessionState,
  fieldCoordination,
  availablePlayers,
  playerAssessments,
  assessmentsLoaded = true,
  isPlayed,
  initialLoadComplete,
  appliedGameId,
  appliedGameReplacements = 0,
  savedGames,
  setSavedGames,
  resetHistory,
  dispatchGameSession,
  showToast,
  t,
  queryClient,
}: UseGamePersistenceParams): UseGamePersistenceReturn {
  // --- User-Scoped Storage ---
  const { userId } = useDataStore();


  // --- Load/Delete Game UI State ---
  // CR-H6: in-flight guard for event deletion. A double-tapped delete confirm could
  // call handleDeleteGameEvent twice while the first await is pending; the second
  // call used the (now stale) index and deleted the WRONG event + double-decremented
  // the score. Tracking in-flight goalIds rejects the concurrent repeat.
  const deletingEventIdsRef = useRef<Set<string>>(new Set());

  // --- Helper: Create AppState Snapshot ---
  /**
   * Creates a snapshot of current game state for persistence
   *
   * Uses destructuring to automatically include all GameSessionState fields
   * except volatile timer states, which are explicitly excluded and re-initialized
   * on load by the reducer.
   *
   * Benefits:
   * - Automatically includes new fields added to GameSessionState
   * - Explicitly documents excluded volatile fields
   * - Reduces maintenance burden and error risk
   */
  const createGameSnapshot = useCallback((): AppState => {
    // Volatile timer states are intentionally EXCLUDED from the snapshot:
    // - startTimestamp: Timestamp when timer started/resumed
    // - isTimerRunning: Whether timer is currently running
    // - nextSubDueTimeSeconds: Next substitution due time (recalculated from timeElapsedInSeconds)
    // - subAlertLevel: Current substitution alert level (recalculated)
    //
    // These fields are re-initialized on load by the reducer to ensure:
    // - Timer starts in stopped state when loading a game
    // - No race conditions with stale timestamps
    // - Clean slate for substitution tracking
    //
    // Note: timeElapsedInSeconds IS persisted to preserve timer progress across game switches
    const {
      startTimestamp, // eslint-disable-line @typescript-eslint/no-unused-vars
      isTimerRunning, // eslint-disable-line @typescript-eslint/no-unused-vars
      nextSubDueTimeSeconds, // eslint-disable-line @typescript-eslint/no-unused-vars
      subAlertLevel, // eslint-disable-line @typescript-eslint/no-unused-vars
      ...persistedGameSessionState
    } = gameSessionState;

    return {
      // Spread all persisted GameSessionState fields (includes timeElapsedInSeconds)
      ...persistedGameSessionState,

      // Override/add additional fields not in gameSessionState
      //
      // PROMOTED, NOT JUST COPIED. A match whose clock has run, or that has
      // anything recorded against it, has been played - and the app can see
      // that without asking. Requiring the coach to tick a box after the final
      // whistle is how a played match goes missing from the season record,
      // which is the mirror image of the bug that had every booked fixture
      // counting as a 0-0 draw. One-way: this never marks a match unplayed.
      // Only when the evidence FIRST appears (review 4.9): if the stored game already had
      // clock time or events and is not played, the coach chose "Not played yet" (a
      // test run, the wrong fixture) - promoting it again on every save silently put it
      // back in the record while the switch still said "not played".
      // The stored side is checked for HARD evidence only (clock time or real events -
      // no `today`, so notes do not count): note-only evidence appears when the match
      // day passes, and the stored copy would show it too, blocking that promotion.
      isPlayed: isPlayed || (
        hasBeenPlayed(persistedGameSessionState, todayIso())
        && !hasBeenPlayed(savedGames[currentGameId ?? ''] ?? {})
      ),
      // isFriendly is game metadata, not part of the live session reducer, so a
      // full-overwrite autosave would otherwise silently drop it. Preserve it
      // from the persisted record - it is only ever set at creation or via the
      // reclassify toggle, both of which update savedGames first.
      isFriendly: savedGames[currentGameId ?? '']?.isFriendly ?? false,
      // Same reasoning for the captain: it is set in Game Settings, never by
      // the live session, so a full-overwrite autosave would drop the armband
      // the coach had just recorded.
      captainId: savedGames[currentGameId ?? '']?.captainId,
      // The Taso fixture link (club layer, 075) is set when the game is created
      // from a fixture, never by the live session: without this a full-overwrite
      // autosave would drop it locally and opening the fixture again would add
      // a duplicate game.
      tasoMatchId: savedGames[currentGameId ?? '']?.tasoMatchId,
      // Travel set on the Home card is game metadata too (review 4.6): a full-overwrite
      // save erased the arrival buffer and drive time, so Home fell back to the default
      // departure time.
      arrivalBufferMinutes: savedGames[currentGameId ?? '']?.arrivalBufferMinutes,
      travelMinutes: savedGames[currentGameId ?? '']?.travelMinutes,
      // Loading a game coerces a paused 'inProgress' match to 'notStarted' (the clock
      // never auto-starts); saving that coerced value made the next cold launch land on
      // Home instead of in the match (review 4.6). Until the coach resumes or resets it,
      // the stored status stands.
      gameStatus: persistedGameSessionState.gameStatus === 'notStarted'
        && savedGames[currentGameId ?? '']?.gameStatus === 'inProgress'
        && (persistedGameSessionState.timeElapsedInSeconds > 0 || persistedGameSessionState.currentPeriod > 1)
        ? 'inProgress'
        : persistedGameSessionState.gameStatus,
      // Only once loaded (review 3.23): before that - still loading, or the read
      // failed - the hook holds an empty set, and a full-overwrite autosave would
      // wipe every stored rating (and sync that to the cloud). Keep the stored ones.
      // Never the hook's set then: after a game switch it can still hold the PREVIOUS
      // game's ratings. A stored game without the key has none. (No stored record at
      // all: handleQuickSaveGame skips the silent save.)
      assessments: assessmentsLoaded
        ? playerAssessments
        : (savedGames[currentGameId ?? '']?.assessments ?? {}),

      // From fieldCoordination
      playersOnField: fieldCoordination.playersOnField,
      opponents: fieldCoordination.opponents,
      drawings: fieldCoordination.drawings,
      tacticalDiscs: fieldCoordination.tacticalDiscs,
      tacticalDrawings: fieldCoordination.tacticalDrawings,
      tacticalBallPosition: fieldCoordination.tacticalBallPosition,
      formationSnapPoints: fieldCoordination.formationSnapPoints,

      // Per-game roster
      availablePlayers,
    };
  }, [
    gameSessionState,
    isPlayed,
    savedGames,
    currentGameId,
    playerAssessments,
    assessmentsLoaded,
    fieldCoordination.playersOnField,
    fieldCoordination.opponents,
    fieldCoordination.drawings,
    fieldCoordination.tacticalDiscs,
    fieldCoordination.tacticalDrawings,
    fieldCoordination.tacticalBallPosition,
    fieldCoordination.formationSnapPoints,
    availablePlayers,
  ]);

  // --- Quick Save Handler ---
  /**
   * Manual save triggered by user action (Ctrl+S, Save button)
   * Also used by auto-save (with silent=true)
   *
   * Creates new game if currentGameId is default, otherwise updates existing game.
   * Resets undo/redo history after save to reflect saved state.
   *
   * @param silent - If true, suppresses success toast (for auto-save)
   * @param suppressErrorToast - If true, suppresses error toast (for auto-save retry logic)
   */
  // Returns true only if the game is now persisted; false if the save was skipped
  // (transient empty-field state) or failed. Callers that discard/replace the
  // current session (e.g. "Save before new game") MUST check this before proceeding.
  /**
   * The game we have already told the coach cannot be saved.
   *
   * A ValidationError repeats on every autosave tick, so without this the
   * warning would fire every few seconds and become noise. Cleared on the next
   * successful save, so a second, different break is still announced.
   */
  const blockedSaveGameIdRef = useRef<string | null>(null);

  // Review 3.7: when a save made on an outdated copy is refused, the cloud copy replaces
  // the local one, and this match (loaded before that) holds the outdated game in
  // memory. Its saves must not go out any more - with the updated version record they
  // would pass the check and overwrite the kept version. The page remounts the match on
  // the cloud copy; until then (and in the unmount flush) every save is skipped.
  const loadedReplacementRef = useRef<{ id: string; count: number } | null>(null);
  useEffect(() => {
    if (appliedGameId && appliedGameId === currentGameId) {
      loadedReplacementRef.current = { id: appliedGameId, count: appliedGameReplacements };
    }
  }, [appliedGameId, currentGameId, appliedGameReplacements]);

  const reportedReplacementRef = useRef<string | null>(null);
  const handleQuickSaveGame = useCallback(async (silent = false, suppressErrorToast = false, rethrowTransient = false): Promise<boolean> => {
    const loadedWith = loadedReplacementRef.current;
    if (currentGameId && loadedWith?.id === currentGameId && gameReplacementCount(currentGameId) !== loadedWith.count) {
      logger.warn('[handleQuickSaveGame] Skipping save: this game was replaced by the cloud version since it was opened');
      // Never silently: ask the page to reload the match on the current copy - once per
      // replacement (review 4.28: the save on leaving a running match re-sent it while
      // the page was already reloading, and the page's 5 s de-dup can expire on a slow
      // refetch, giving a second toast and remount).
      const replacementKey = `${currentGameId}:${gameReplacementCount(currentGameId)}`;
      if (reportedReplacementRef.current !== replacementKey) {
        reportedReplacementRef.current = replacementKey;
        try {
          window.dispatchEvent(new CustomEvent(GAME_REPLACED_BY_CLOUD_EVENT, { detail: { gameId: currentGameId } }));
        } catch {
          // best effort
        }
      }
      return false;
    }
    // Ratings not loaded and no stored record to keep them from (review 3.23): an
    // autosave could only guess - skip it rather than overwrite stored ratings.
    if (silent && !assessmentsLoaded && currentGameId && !savedGames[currentGameId]) {
      logger.warn('[handleQuickSaveGame] Skipping auto-save: player ratings not loaded and no stored copy to keep');
      return false;
    }
    // Create snapshot first (needed for both validation and save)
    const currentSnapshot = createGameSnapshot();

    // Pre-validate: skip auto-save if required fields are empty (transient editing state)
    // This is expected during typing - user clears field before entering new value
    // Manual saves (silent=false) should still attempt save and show validation error to user
    if (silent && (!currentSnapshot.teamName || !currentSnapshot.opponentName || !currentSnapshot.gameDate)) {
      logger.log('[handleQuickSaveGame] Skipping auto-save: required fields empty (user editing)');
      return false; // nothing persisted (transient editing state)
    }

    if (currentGameId && currentGameId !== DEFAULT_GAME_ID) {
      logger.log(`Quick saving game with ID: ${currentGameId}${silent ? ' (silent)' : ''}`, {
        teamId: gameSessionState.teamId,
        tournamentId: gameSessionState.tournamentId,
      });

      try {
        // Deep-review race guards (silent/auto-save path only):
        // 1) A save landing AFTER a club-side level crossing (load/create/
        //    delete changed the persisted current id) must not act on a
        //    game that no longer exists - check existence first, so a
        //    just-deleted game cannot be resurrected by a late debounce.
        if (silent) {
          const stillExists = await utilGetGame(currentGameId, userId);
          if (!stillExists) {
            logger.log('[handleQuickSaveGame] Skipping auto-save: game no longer exists (deleted mid-flight)');
            return false;
          }
        }
        // Update savedGames state and storage
        const updatedSavedGames = { ...savedGames, [currentGameId]: currentSnapshot };
        // Functional: merge this game into the CURRENT local collection, never replace it
        // with this callback's possibly older copy (review 4.33b).
        setSavedGames((prev) => ({ ...prev, [currentGameId]: currentSnapshot }));
        await utilSaveGame(currentGameId, currentSnapshot, userId);
        // 2) The AUTO-save must never rewrite the persisted current-game-id
        //    setting: it cannot change while this match is mounted, and a
        //    late write raced the level crossings (reverting the id the
        //    club side had just persisted, booting the WRONG game on the
        //    fresh mount). Manual saves keep the write for legacy parity.
        if (!silent) {
          await utilSaveCurrentGameIdSetting(currentGameId, userId);
        }

        // CR-H7 + deep-review: keep the saved-games cache fresh by MERGING
        // this game's snapshot into the CURRENT cache (functional update) -
        // replacing the whole collection from this mount's local state
        // erased games created by the club side after this mount's snapshot
        // of `savedGames` was taken.
        queryClient.setQueryData<SavedGamesCollection>(
          [...queryKeys.savedGames, userId],
          (prev) => ({ ...(prev ?? updatedSavedGames), [currentGameId]: currentSnapshot }),
        );

        // CR-H7: Only clear undo/redo on an explicit (manual) save — "saved = clean
        // baseline". Silent auto-saves must NOT wipe undo, or the user can never undo
        // more than the single most-recent change during a match.
        if (!silent) {
          resetHistory(currentSnapshot);
          showToast(t('loadGameModal.gameSaved', 'Game saved!'));
        }

        // Saving works again, so a later break deserves to be said out loud.
        blockedSaveGameIdRef.current = null;
        return true;
      } catch (error) {
        // Autosave hands transient failures back to its retry (review 4.28): this catch
        // swallowed them, so useAutoSave's 1/2/4 s backoff never ran and a save that
        // failed on a transient IndexedDB error was simply dropped. The retry logs the
        // final failure once.
        if (rethrowTransient && isTransientError(error)) throw error;
        // Network errors are transient — warn only, don't flood Sentry
        if (error instanceof NetworkError) {
          logger.warn("Network error saving game:", error.message);
        } else {
          logger.error("Failed to quick save game state:", error);

          // Report non-network errors to Sentry for monitoring
          try {
            Sentry.captureException(error, {
              tags: {
                operation: 'quick_save_game',
                silent,
                gameId: currentGameId,
              },
              extra: {
                teamId: gameSessionState.teamId,
                tournamentId: gameSessionState.tournamentId,
              },
            });
          } catch {
            // Sentry failure must not affect save error handling
          }
        }

        // Show error toast unless explicitly suppressed (for retry logic).
        //
        // A ValidationError is the exception: it is deterministic, so the next
        // autosave and every one after it fails the same way. Staying quiet
        // there means the coach keeps working while nothing is being kept -
        // goals, positions and assessments included - and finds out on reload.
        // Transient failures stay silent, as designed.
        //
        // Said once per game, not once per autosave tick. The condition
        // persists by definition, and a warning that repeats every few seconds
        // stops being read as one.
        const deterministic = error instanceof ValidationError;
        if (deterministic) {
          // The reason is an internal English string from the datastore, so it
          // belongs in the log rather than inside a translated sentence.
          logger.warn('[autosave] game will not validate; changes are not being kept', {
            reason: error.message,
          });
        }
        const alreadyWarned = deterministic && blockedSaveGameIdRef.current === currentGameId;
        if (deterministic) blockedSaveGameIdRef.current = currentGameId;
        if (!suppressErrorToast || (deterministic && !alreadyWarned)) {
          // Advice only where we know what to advise. The over-long report is
          // the one case a coach can act on directly; every other field that
          // fails validation would get confidently wrong instructions from a
          // single fixed sentence.
          const overLongReport = deterministic && (error as ValidationError).field === 'gameNotes';
          showToast(
            deterministic
              ? overLongReport
                ? t('loadGameModal.errors.quickSaveNotesTooLong', 'Your latest changes are not being kept: the match report is too long. Shorten it and they will save again.')
                : t('loadGameModal.errors.quickSaveInvalid', 'This match cannot be saved as it is, so your latest changes are not being kept.')
              : t('loadGameModal.errors.quickSaveFailed', 'Error quick saving game.'),
            'error',
          );
        }
        return false;
      }
    } else {
      // No current game ID - create new saved game entry using utility
      try {
        // Use createGame utility (DRY principle)
        // Note: currentSnapshot was already created at the start of handleQuickSaveGame
        const { gameId: newGameId, gameData } = await utilCreateGame(currentSnapshot, userId);

        // Update local state
        setSavedGames(prev => ({ ...prev, [newGameId]: gameData }));
        setCurrentGameId(newGameId);
        await utilSaveCurrentGameIdSetting(newGameId, userId);

        // CR-H7: keep the cache fresh without a refetch (see update branch above).
        queryClient.setQueryData<SavedGamesCollection>(
          [...queryKeys.savedGames, userId],
          (old) => ({ ...(old ?? {}), [newGameId]: gameData })
        );

        // CR-H7: only clear undo/redo on an explicit (manual) save, not silent auto-save.
        if (!silent) {
          resetHistory(gameData);
          showToast(t('loadGameModal.newGameSaved', 'New game saved!'));
        }

        logger.log(`New game created with ID: ${newGameId}`);

        return true;
      } catch (error) {
        // Network errors are transient — warn only, don't flood Sentry
        if (error instanceof NetworkError) {
          logger.warn("Network error creating new game:", error.message);
        } else {
          logger.error("Failed to create new saved game:", error);

          // Report non-network errors to Sentry for monitoring
          try {
            Sentry.captureException(error, {
              tags: {
                operation: 'create_new_game',
                silent,
              },
              extra: {
                teamId: gameSessionState.teamId,
                tournamentId: gameSessionState.tournamentId,
              },
            });
          } catch {
            // Sentry failure must not affect create game error handling
          }
        }

        // Show error toast unless explicitly suppressed
        if (!suppressErrorToast) {
          showToast(t('loadGameModal.errors.createGameFailed', 'Error creating new saved game.'), 'error');
        }
        return false;
      }
    }
  }, [
    assessmentsLoaded,
    currentGameId,
    setCurrentGameId,
    gameSessionState.teamId,
    gameSessionState.tournamentId,
    createGameSnapshot,
    savedGames,
    setSavedGames,
    queryClient,
    resetHistory,
    showToast,
    t,
    userId,
  ]);

  // --- Auto-Save Function Ref ---
  /**
   * Ref-based save function to prevent stale closure race conditions
   *
   * This ensures useAutoSave always calls the latest version of handleQuickSaveGame,
   * even if dependencies change during the debounce period.
   */
  const autoSaveFnRef = useRef<() => Promise<void>>(() => Promise.resolve());
  // Whether the match clock runs, read when the app is hidden or the match is left.
  const isTimerRunningRef = useRef(gameSessionState.isTimerRunning);
  useEffect(() => {
    isTimerRunningRef.current = gameSessionState.isTimerRunning;
  }, [gameSessionState.isTimerRunning]);

  useEffect(() => {
    // Auto-save with silent=true (no success toast) and suppressErrorToast=true
    // Errors are logged to Sentry but don't show intrusive toasts during auto-save
    // Auto-save ignores the success boolean (errors are logged/Sentry'd, not surfaced).
    autoSaveFnRef.current = () => handleQuickSaveGame(true, true, true).then(() => {});
  }, [handleQuickSaveGame]);

  // --- 3-Tier Debounced Auto-Save ---
  /**
   * Smart auto-save with tiered debouncing:
   * - Immediate: Goals, scores (critical statistics)
   * - Short (500ms): Names, notes (user-visible metadata)
   * - Long (2000ms): Field positions, drawings (tactical data)
   *
   * Error Handling:
   * - Auto-save errors are logged to Sentry for monitoring
   * - Error toasts are suppressed to avoid disrupting user workflow
   * - Manual saves (Ctrl+S) show error toasts for immediate feedback
   *
   * IMPORTANT: DEFAULT_GAME_ID ("unsaved_game") Policy
   * -------------------------------------------------
   * Auto-save is INTENTIONALLY disabled for scratch/unsaved games:
   * - enabled: currentGameId !== DEFAULT_GAME_ID
   *
   * This is BY DESIGN for these reasons:
   * 1. Scratch sessions are ephemeral - for quick demos, testing, or exploration
   * 2. Users can save anytime via Ctrl+S or the Save button:
   *    → This creates a real game ID, removing DEFAULT_GAME_ID
   *    → Subsequent changes are then auto-saved with the new ID
   * 3. Avoids cluttering the saved games list with auto-created entries
   * 4. Matches user mental model: "I haven't saved yet, so it's not persisted"
   *
   * RELOAD SAFETY (as of 2026-01-02):
   * - Service worker auto-reload on controllerchange is disabled
   * - Settings "Update now" shows a message instead of reloading
   * - This means scratch games are safe from surprise data loss
   * - User-initiated reloads (F5, closing tab) will still lose scratch data as expected
   *
   * Future Enhancement: Consider adding retry logic with exponential backoff
   * for transient errors (network, storage quota). See ARCHITECTURAL_DEBT.md.
   */
  useAutoSave({
    immediate: {
      // Critical for statistics - save instantly
      states: {
        gameEvents: gameSessionState.gameEvents,
        homeScore: gameSessionState.homeScore,
        awayScore: gameSessionState.awayScore,
        // Shootout/overtime decide the W/L result and are logged rarely (once per
        // game), so persist instantly — otherwise a recorded shootout wouldn't
        // save (auto-save only fires on the fields watched here).
        wentToOvertime: gameSessionState.wentToOvertime,
        extraTimePeriods: gameSessionState.extraTimePeriods,
        extraTimeMinutes: gameSessionState.extraTimeMinutes,
        wentToPenalties: gameSessionState.wentToPenalties,
        shootoutKicks: gameSessionState.shootoutKicks,
        // Save the clock when the timer STOPS/STARTS (isTimerRunning flips), not on
        // every tick. timeElapsedInSeconds was here, but it changes every second, so
        // a running match fired a full save + cloud sync ~once/second (CR-H7 — the
        // sync icon flickered constantly). The save always persists the precise
        // timeElapsedInSeconds; we just no longer trigger it on each tick. Crash/
        // reload recovery of the live clock is covered by the timer-state record
        // (IndexedDB) + the localStorage wall-clock anchor.
        isTimerRunning: gameSessionState.isTimerRunning,
        // Substitution log. These change only when a sub is CONFIRMED (a discrete,
        // infrequent action — no per-second churn), but if the app is killed before
        // any other watched field changes, the interval log is lost and sub-due
        // timing shifts on reload. Persist instantly so the sub record survives.
        completedIntervalDurations: gameSessionState.completedIntervalDurations,
        lastSubConfirmationTimeSeconds: gameSessionState.lastSubConfirmationTimeSeconds,
        // Period and status (review 4.10): resetting a PAUSED clock (or at a break)
        // flips neither isTimerRunning nor anything else watched here, so the reset was
        // never saved - a reload or a trip to Home brought the old time back and Start
        // resumed from it. Both change only at discrete moments (start/end of a period,
        // reset), never per tick.
        gameStatus: gameSessionState.gameStatus,
        currentPeriod: gameSessionState.currentPeriod,
      },
      delay: 0,
    },
    short: {
      // User-visible metadata - feels instant
      states: {
        teamName: gameSessionState.teamName,
        opponentName: gameSessionState.opponentName,
        gameNotes: gameSessionState.gameNotes,
        playerPositions: gameSessionState.playerPositions,
        assessments: playerAssessments,
        availablePlayers, // For fair play card and per-game player data
        leagueId: gameSessionState.leagueId, // League selection
        customLeagueName: gameSessionState.customLeagueName, // Custom league name when leagueId === CUSTOM_LEAGUE_ID
        subIntervalMinutes: gameSessionState.subIntervalMinutes, // Sub interval setting (adjustable on timer overlay)
        periodDurationMinutes: gameSessionState.periodDurationMinutes, // Period duration (adjustable in game settings)
        showPlayerNames: gameSessionState.showPlayerNames, // Player name visibility toggle
        showPositionLabels: gameSessionState.showPositionLabels, // Carried as stored (the field always shows them)
        // THE MATCH'S OWN DETAILS. None of these were watched, so a coach who
        // opened Ottelutiedot and changed ONLY the kick-off time, the pitch,
        // the date or the venue changed nothing the autosave looked at - the
        // edit lived in the session until the match unmounted and was gone.
        // It went unnoticed because a name or a note usually changes in the
        // same visit and carries the rest along. The owner hit the case where
        // it does not, three times in two days.
        gameDate: gameSessionState.gameDate,
        gameTime: gameSessionState.gameTime,
        gameLocation: gameSessionState.gameLocation,
        fieldNumber: gameSessionState.fieldNumber,
        locationLat: gameSessionState.locationLat,
        locationLng: gameSessionState.locationLng,
        locationAddress: gameSessionState.locationAddress,
        homeOrAway: gameSessionState.homeOrAway,
        seasonId: gameSessionState.seasonId,
        tournamentId: gameSessionState.tournamentId,
        tournamentSeriesId: gameSessionState.tournamentSeriesId,
        tournamentLevel: gameSessionState.tournamentLevel,
        ageGroup: gameSessionState.ageGroup,
        gender: gameSessionState.gender,
        gameType: gameSessionState.gameType,
        teamId: gameSessionState.teamId,
        numberOfPeriods: gameSessionState.numberOfPeriods,
        demandFactor: gameSessionState.demandFactor,
        gamePersonnel: gameSessionState.gamePersonnel,
        selectedPlayerIds: gameSessionState.selectedPlayerIds,
      },
      delay: 500,
    },
    long: {
      // Tactical data - debounce for performance
      states: {
        playersOnField: fieldCoordination.playersOnField,
        opponents: fieldCoordination.opponents,
        drawings: fieldCoordination.drawings,
        tacticalDiscs: fieldCoordination.tacticalDiscs,
        tacticalDrawings: fieldCoordination.tacticalDrawings,
        tacticalBallPosition: fieldCoordination.tacticalBallPosition,
        formationSnapPoints: fieldCoordination.formationSnapPoints,
      },
      delay: 2000,
    },
    saveFunction: () => autoSaveFnRef.current(), // Ref-based to prevent stale closures
    // A running clock is saved when the app is hidden or the match is left (review
    // 4.28), so storage holds a recent time behind the wall-clock anchor.
    saveWhenLeaving: () => isTimerRunningRef.current,
    enabled: initialLoadComplete && currentGameId !== DEFAULT_GAME_ID && appliedGameId === currentGameId,
    currentGameId,
  });

  // handleLoadGame + handleDeleteGame LIFTED to useLoadGameController (L.3a):
  // LoadGameModal renders in ClubModalsHost; picking a game persists the id and
  // freshly mounts the match (enterMatch), replacing in-place game switching.

  // --- Delete Game Event Handler ---
  /**
   * Delete a specific game event (goal) from the current game
   *
   * Removes the event from storage and invalidates query cache.
   *
   * @param goalId - ID of goal event to delete
   * @returns true if successful, false otherwise
   */
  const handleDeleteGameEvent = useCallback(async (goalId: string): Promise<boolean> => {
    // CR-H6: reject a concurrent repeat for the same event (double-tapped confirm).
    // Without this, the second call ran with a stale index and deleted the wrong
    // event and decremented the score twice.
    if (deletingEventIdsRef.current.has(goalId)) {
      logger.debug('[useGamePersistence] Delete already in flight for event, ignoring repeat:', goalId);
      return false;
    }

    // Find event index (single lookup for both validation and storage deletion)
    const eventIndex = gameSessionState.gameEvents.findIndex((e: GameEvent) => e.id === goalId);
    if (eventIndex === -1) {
      logger.error("Event to delete not found in gameSessionState.gameEvents:", goalId);
      return false;
    }

    const eventToDelete = gameSessionState.gameEvents[eventIndex];

    if (!currentGameId) {
      logger.error("No current game ID for event deletion");
      return false;
    }

    deletingEventIdsRef.current.add(goalId);
    try {
      // Storage FIRST - remove from storage using the index we already found
      // (safe: the in-flight guard above ensures this is the only call for this
      // event, so the index computed from current state is the one to delete).

      // Remove from storage
      const updatedGame = await removeGameEvent(currentGameId, eventIndex, userId);

      if (!updatedGame) {
        logger.error("Failed to remove event from storage:", goalId);
        return false; // Storage failed
      }

      // State update SECOND (only if storage succeeded)
      // Use atomic action to prevent race condition between event deletion and score adjustment
      dispatchGameSession({
        type: 'DELETE_GAME_EVENT_WITH_SCORE',
        payload: eventToDelete
      });

      // Invalidate cache to trigger re-fetch
      queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });

      logger.log("Deleted game event successfully (storage then state):", goalId);
      return true;
    } catch (error) {
      logger.error("Failed to delete game event:", error);
      return false;
    } finally {
      deletingEventIdsRef.current.delete(goalId);
    }
  }, [gameSessionState.gameEvents, currentGameId, queryClient, dispatchGameSession, userId]);

  return {
    // Load game state

    // Delete game state

    // Handlers
    handleQuickSaveGame,
    handleDeleteGameEvent,
  };
}
