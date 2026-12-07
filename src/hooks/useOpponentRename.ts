'use client';

import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { useDataStore } from '@/hooks/useDataStore';
import { getSeasons, updateSeason } from '@/utils/seasons';
import { getTournaments, updateTournament } from '@/utils/tournaments';
import { getGame, getSavedGames, saveGame } from '@/utils/savedGames';
import { useModalContextOptional } from '@/contexts/ModalProvider';
import logger from '@/utils/logger';
import { planOpponentRename, renameInOpponentList } from '@/utils/opponentRename';
import type { Season } from '@/types';
import type { SavedGamesCollection } from '@/types/game';

/**
 * Rename one opponent everywhere it appears.
 *
 * SHARED BY TWO ENTRY POINTS ON PURPOSE. The sweep tool in the competitions
 * manager is where a coach goes to tidy up; the new-game form is where they
 * NOTICE, because that is where the app rewrites what they typed onto the
 * spelling already in use. Both must do exactly the same thing to the data, so
 * the writes live here rather than being spelled out twice.
 *
 * WHY THE GAME FORM NEEDS THIS AT ALL. Adopting the existing spelling has a
 * trap in it: once the app rewrites every entry onto the first spelling, a
 * second spelling can never appear, "most used" can never shift, and the sweep
 * tool - which only lists names written two or more ways - never sees the name
 * again. A wrong-but-consistent name would be uncorrectable. Letting the coach
 * refuse the adoption and push THEIR spelling back over the history is the
 * escape hatch that makes adoption safe to do at all.
 *
 * Errors are not swallowed here: each caller shows its own message, so the
 * hook rethrows and lets them decide.
 *
 * Games are written before competition lists, the same order the sweep tool
 * uses: games are what the statistics read, so a half-finished rename must not
 * leave those split. A stale competition list is cosmetic by comparison.
 *
 * @module useOpponentRename
 * @category Hooks
 */
export interface OpponentRenameResult {
  /** How many games were rewritten. Zero is normal when only a list changed. */
  gamesChanged: number;
  /** How many competition lists were rewritten. */
  listsChanged: number;
}

export function useOpponentRename(enabled = true): {
  renameOpponent: (key: string, canonical: string) => Promise<OpponentRenameResult | null>;
  isRenaming: boolean;
} {
  const { userId } = useDataStore();
  const queryClient = useQueryClient();
  const [isRenaming, setIsRenaming] = useState(false);
  // The open match, when there is one (registered while the match view is mounted).
  const liveGame = useModalContextOptional()?.plannerLiveGameHooks ?? null;

  // Both are already cached under these keys by the rest of the app, so this is
  // normally a cache read rather than a fetch.
  const { data: seasons } = useQuery<Season[]>({
    queryKey: [...queryKeys.seasons, userId],
    queryFn: () => getSeasons(userId),
    enabled,
  });
  const { data: savedGames } = useQuery<SavedGamesCollection>({
    queryKey: [...queryKeys.savedGames, userId],
    queryFn: () => getSavedGames(userId),
    enabled,
  });

  /**
   * @param key       any spelling of the name to replace - matching is by
   *                  normalised form, so every variant of it is caught
   * @param canonical the spelling to keep
   * @returns what changed, or null when nothing needed to
   */
  const renameOpponent = useCallback(
    async (key: string, canonical: string): Promise<OpponentRenameResult | null> => {
      // Tournament levels carry lists too; a rename that skipped them would leave
      // the old spelling behind and the sweep would keep listing it. Read from
      // storage at rename time, not from the query cache: a rename started
      // before that query had loaded used to skip every level list. Archived
      // tournaments included - "everywhere" means everywhere.
      // Games and leagues come from the cache when it has loaded, else from
      // storage too, for the same reason: never plan from a list not yet read.
      const [games, leagues, tournaments] = await Promise.all([
        savedGames ? Promise.resolve(savedGames) : getSavedGames(userId),
        seasons ? Promise.resolve(seasons) : getSeasons(userId),
        getTournaments(userId, true),
      ]);
      const plan = planOpponentRename(key, canonical, games, leagues, tournaments);
      if (plan.isNoop) return null;

      setIsRenaming(true);
      try {
        // Review 7.13: an open match must not undo this. Its pending edits land
        // first, each game is read fresh from storage (the cached copy can be older
        // than the open match's last autosave), and afterwards the match takes the
        // new spelling into its session - otherwise its next autosave wrote the old
        // name back and the duplicate opponent returned.
        // If the open match's edits cannot land, write nothing: renaming anyway
        // would leave them in memory to save the old name back later. The caller
        // shows "Could not rename" and the coach can try again.
        if (liveGame) {
          try {
            await liveGame.onFlushLiveGame();
          } catch (error) {
            logger.warn('[useOpponentRename] Flushing the open match failed - rename not applied', { error });
            throw error;
          }
        }
        for (const gameId of plan.gameIds) {
          const game = (await getGame(gameId, userId)) ?? games?.[gameId];
          if (!game) continue;
          await saveGame(gameId, { ...game, opponentName: plan.canonical }, userId);
        }
        liveGame?.onLinkedGamesUpdated(plan.gameIds);

        for (const seasonId of plan.seasonIds) {
          const season = (leagues ?? []).find((s) => s.id === seasonId);
          if (!season) continue;
          await updateSeason(
            {
              ...season,
              opponents: renameInOpponentList(season.opponents ?? [], key, plan.canonical),
            },
            userId,
          );
        }

        for (const tournamentId of plan.tournamentIds) {
          const tournament = tournaments.find((tt) => tt.id === tournamentId);
          if (!tournament) continue;
          await updateTournament(
            {
              ...tournament,
              series: (tournament.series ?? []).map((level) =>
                level.opponents
                  ? { ...level, opponents: renameInOpponentList(level.opponents, key, plan.canonical) }
                  : level,
              ),
            },
            userId,
          );
        }

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.savedGames }),
          queryClient.invalidateQueries({ queryKey: queryKeys.seasons }),
          queryClient.invalidateQueries({ queryKey: queryKeys.tournaments }),
        ]);
        return {
          gamesChanged: plan.gameIds.length,
          listsChanged: plan.seasonIds.length + plan.tournamentIds.length,
        };
      } finally {
        setIsRenaming(false);
      }
    },
    [savedGames, seasons, userId, queryClient, liveGame],
  );

  return { renameOpponent, isRenaming };
}

export default useOpponentRename;
