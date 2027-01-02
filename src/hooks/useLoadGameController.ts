/**
 * Load-game controller for the page-level ClubModalsHost (two-level
 * restructure, L.3a - the first level crossing).
 *
 * LoadGameModal renders in the host, so browsing/deleting/exporting saved
 * games works WITHOUT the match view mounted. Picking a game is the level
 * crossing: persist it as the current game, then hand over to the page's
 * `enterMatch` contract - a FRESH match mount whose existing, guardrail-
 * tested boot path loads the persisted id. No in-memory game switching, no
 * mount-the-game-first facade.
 *
 * Handler bodies mirror useGamePersistence's match-side versions minus the
 * live-session plumbing (the fresh mount replaces it).
 */
import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { queryKeys } from '@/config/queryKeys';
import { useDataStore } from '@/hooks/useDataStore';
import { useToast } from '@/contexts/ToastProvider';
import {
  getSavedGames,
  getLatestGameId,
} from '@/utils/savedGames';
import {
  getCurrentGameIdSetting,
  saveCurrentGameIdSetting as utilSaveCurrentGameIdSetting,
} from '@/utils/appSettings';
import { clearTimerState } from '@/utils/timerStateManager';
import { readTimerAnchor } from '@/utils/timerAnchor';
import { getMasterRoster } from '@/utils/masterRosterManager';
import { getSeasons } from '@/utils/seasons';
import { getTournaments } from '@/utils/tournaments';
import { exportJson } from '@/utils/exportGames';
import { DEFAULT_GAME_ID } from '@/config/constants';
import type { SavedGamesCollection } from '@/types';
import logger from '@/utils/logger';
import { deleteGameWithCleanup, readGameForUndo } from '@/services/deleteGame';
import { useDeletedGameUndo } from '@/hooks/useDeletedGameUndo';

export interface UseLoadGameControllerArgs {
  /** Flush the LIVE match's pending autosave before the crossing persists a
   *  new current id (deep-review: last-moment edits land under the OLD game
   *  before the switch; no-op from Home where no match is mounted). */
  flushLiveMatch?: () => Promise<void>;
  /** The page's level-crossing: freshly mount the match view (which boots
   *  the persisted current game). Called AFTER the picked id is persisted. */
  onEnterMatch: () => void;
  /** Called when the PERSISTED current game was deleted - the page remounts
   *  a mounted match so it can't keep autosaving a deleted game. */
  onActiveGameDeleted?: () => void;
}

export function useLoadGameController({ onEnterMatch, onActiveGameDeleted, flushLiveMatch }: UseLoadGameControllerArgs) {
  const { t } = useTranslation();
  const { userId } = useDataStore();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  // Shared query keys - same cache as the game side.
  const savedGamesQuery = useQuery<SavedGamesCollection | null, Error>({
    queryKey: [...queryKeys.savedGames, userId],
    queryFn: () => getSavedGames(userId),
  });
  const currentGameIdQuery = useQuery<string | null, Error>({
    queryKey: [...queryKeys.appSettingsCurrentGameId, userId],
    queryFn: () => getCurrentGameIdSetting(userId),
  });
  const seasonsQuery = useQuery({
    queryKey: [...queryKeys.seasons, userId],
    queryFn: () => getSeasons(userId),
  });
  const tournamentsQuery = useQuery({
    queryKey: [...queryKeys.tournaments, userId],
    queryFn: () => getTournaments(userId),
  });
  const masterRosterQuery = useQuery({
    queryKey: [...queryKeys.masterRoster, userId],
    queryFn: () => getMasterRoster(userId),
  });

  const savedGamesData = savedGamesQuery.data;
  const savedGames = useMemo(() => savedGamesData ?? {}, [savedGamesData]);
  const [isGameLoading, setIsGameLoading] = useState(false);
  const [gameLoadError, setGameLoadError] = useState<string | null>(null);
  const [isGameDeleting, setIsGameDeleting] = useState(false);
  const [gameDeleteError, setGameDeleteError] = useState<string | null>(null);
  const [processingGameId, setProcessingGameId] = useState<string | null>(null);

  // The level crossing: persist the pick, then enter the match fresh.
  const handleLoadGame = useCallback(
    async (gameId: string) => {
      // Never persist an id we can't resolve - a stale row (game deleted in
      // another tab / cloud sync) must error here, not send the match view
      // booting after a ghost.
      if (!savedGames[gameId]) {
        const notFound = t('loadGameModal.errors.notFound', 'Could not find the saved game.');
        setGameLoadError(notFound);
        // Toast too: callers outside the LoadGame modal (the club-stats game
        // log, L.4) have no inline banner to surface gameLoadError in.
        showToast(notFound, 'error');
        return;
      }
      setProcessingGameId(gameId);
      setIsGameLoading(true);
      setGameLoadError(null);
      try {
        // Land any last-moment edits of the still-mounted match under the
        // OLD game before we repoint the current id (best-effort).
        await flushLiveMatch?.().catch(() => undefined);
        // saveCurrentGameIdSetting reports failure as `false`, never by throwing
        // (review 4.19): unchecked, the match view remounted on the OLD persisted id
        // and the coach landed in the previous game.
        if (!(await utilSaveCurrentGameIdSetting(gameId, userId))) {
          throw new Error('Failed to persist current game id');
        }
        await queryClient.invalidateQueries({
          queryKey: [...queryKeys.appSettingsCurrentGameId, userId],
        });
        // Pre-switch hygiene AFTER the persist is known good (M6): the single-slot
        // IndexedDB timer record of the previous game must not replay onto the newly
        // opened one - unless the coach re-opens the match whose clock is running
        // (review 4.11). Wall-clock anchors are per game (review 4.22) and are left
        // alone: the previous game's anchor is its running clock, which it needs when
        // the coach comes back to it, and it can never apply to this game.
        if (!readTimerAnchor(gameId)) {
          await clearTimerState(userId);
        }
        onEnterMatch();
      } catch (error) {
        logger.error('[useLoadGameController] Failed to open game:', error);
        setGameLoadError(t('loadGameModal.errors.loadFailed', 'Error loading game state. Please try again.'));
        showToast(t('loadGameModal.errors.loadFailed', 'Error loading game state. Please try again.'), 'error');
      } finally {
        setIsGameLoading(false);
        setProcessingGameId(null);
      }
    },
    [savedGames, userId, queryClient, onEnterMatch, showToast, t, flushLiveMatch],
  );

  const refreshAfterRestore = useCallback(
    () => queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] }),
    [queryClient, userId],
  );
  const offerDeletedGameUndo = useDeletedGameUndo(userId, refreshAfterRestore);

  const handleDeleteGame = useCallback(
    async (gameId: string) => {
      if (gameId === DEFAULT_GAME_ID) {
        setGameDeleteError(t('loadGameModal.errors.cannotDeleteDefault', 'Cannot delete the current unsaved game progress.'));
        return;
      }
      setGameDeleteError(null);
      setIsGameDeleting(true);
      setProcessingGameId(gameId);
      try {
        // The live match's last edits belong to what an undo brings back: if they
        // could not be saved, offer no undo rather than an older version.
        let lastEditsSaved = true;
        if (currentGameIdQuery.data === gameId) {
          await flushLiveMatch?.().catch((error) => {
            lastEditsSaved = false;
            logger.warn('[useLoadGameController] last edits not saved before delete, no undo offered:', error);
          });
        }
        const forUndo = lastEditsSaved ? await readGameForUndo(gameId, userId) : null;
        // The game and what only exists because of it (anchor, planned subs,
        // plan link, voice clips) - shared with basic Home's "Poista".
        const deletedGameId = await deleteGameWithCleanup(gameId, userId);
        if (deletedGameId) {
          const updated: SavedGamesCollection = { ...savedGames };
          delete updated[gameId];
          queryClient.setQueryData<SavedGamesCollection>([...queryKeys.savedGames, userId], updated);

          // Deleting the PERSISTED current game: fall back to the latest
          // remaining game (or the default workspace) and let the page
          // remount any live match so it can't keep autosaving a ghost.
          if (currentGameIdQuery.data === gameId) {
            const nextGameId = getLatestGameId(updated);
            await utilSaveCurrentGameIdSetting(nextGameId || DEFAULT_GAME_ID, userId);
            await queryClient.invalidateQueries({
              queryKey: [...queryKeys.appSettingsCurrentGameId, userId],
            });
            onActiveGameDeleted?.();
          }
          offerDeletedGameUndo(forUndo);
        } else {
          setGameDeleteError(t('loadGameModal.errors.deleteFailedNotFound', 'Could not delete the game: it was not found.'));
        }
      } catch (error) {
        logger.error('[useLoadGameController] Game delete failed:', error);
        setGameDeleteError(t('loadGameModal.errors.deleteFailedCatch', 'Failed to delete game. Please try again.'));
      } finally {
        setIsGameDeleting(false);
        setProcessingGameId(null);
      }
    },
    [savedGames, currentGameIdQuery.data, userId, queryClient, onActiveGameDeleted, flushLiveMatch, offerDeletedGameUndo, t],
  );

  const handleExportOneJson = useCallback(
    (gameId: string) => {
      const gameData = savedGames[gameId];
      if (!gameData) {
        showToast(t('page.gameDataNotFound', { gameId, defaultValue: `Error: Could not find game data for ${gameId}` }), 'error');
        return;
      }
      exportJson(gameId, gameData, seasonsQuery.data ?? [], tournamentsQuery.data ?? []);
    },
    [savedGames, seasonsQuery.data, tournamentsQuery.data, showToast, t],
  );

  const handleExportOneExcel = useCallback(
    async (gameId: string) => {
      const gameData = savedGames[gameId];
      if (!gameData) {
        showToast(t('page.gameDataNotFound', { gameId, defaultValue: `Error: Could not find game data for ${gameId}` }), 'error');
        return;
      }
      try {
        // Dynamic import: xlsx (~7.8MB) is only loaded when user actually exports
        const { exportCurrentGameExcel } = await import('@/utils/exportExcel');
        const translate = (key: string, defaultValue?: string) => t(key, defaultValue ?? key);
        exportCurrentGameExcel(
          gameId,
          gameData,
          masterRosterQuery.data ?? [],
          seasonsQuery.data ?? [],
          tournamentsQuery.data ?? [],
          translate,
          // Ratings already recorded stay in the export even though the
          // assessment feature is hidden (sheets appear only when data exists).
          { includeAssessments: true },
        );
      } catch (error) {
        logger.error('[useLoadGameController] Export failed:', error);
        showToast(t('export.exportGameFailed'), 'error');
      }
    },
    [savedGames, masterRosterQuery.data, seasonsQuery.data, tournamentsQuery.data, showToast, t],
  );

  return {
    savedGames,
    currentGameId: currentGameIdQuery.data ?? undefined,
    // A sentence for the coach, never the error's own technical text.
    isLoadingGamesList: savedGamesQuery.isLoading,
    // Only when nothing could be read: a failed refresh keeps the games already on screen.
    loadGamesListError: savedGamesQuery.isLoadingError ? t('loadGameModal.errors.listLoadFailed', 'Failed to load saved games list.') : null,
    isGameLoading,
    gameLoadError,
    isGameDeleting,
    gameDeleteError,
    processingGameId,
    handleLoadGame,
    handleDeleteGame,
    handleExportOneJson,
    handleExportOneExcel,
  };
}

export default useLoadGameController;
