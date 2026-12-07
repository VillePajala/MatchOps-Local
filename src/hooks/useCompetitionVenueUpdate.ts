'use client';

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { useDataStore } from '@/hooks/useDataStore';
import { getGame, getSavedGames, saveGame } from '@/utils/savedGames';
import { useModalContextOptional } from '@/contexts/ModalProvider';
import { futureGamesAtVenue, isUpcomingAtVenue, type GameVenue } from '@/utils/competitionVenue';
import { todayIso } from '@/utils/todayIso';
import logger from '@/utils/logger';

/**
 * Carry a league's / tournament's CHANGED venue over to its upcoming games
 * (#30, "Päivitetäänkö myös N tulevan pelin paikka?").
 *
 * Only games that are still at the competition's OLD venue and not played yet
 * (see futureGamesAtVenue) - past games keep the venue they were played at and
 * a venue the coach picked by hand is never touched. The details sheets ask
 * first; this hook only finds and writes.
 *
 * Each game is re-read and saved through saveGame, the same path every game
 * edit takes, so validation and the cloud sync queue apply. The open match is
 * flushed first and refreshed after (the playtime planner's live-game hooks,
 * as the opponent rename does), so its debounced autosave cannot write the
 * old venue back over the new one.
 *
 * Errors are not swallowed: the caller shows its own message.
 *
 * @module useCompetitionVenueUpdate
 * @category Hooks
 */
export function useCompetitionVenueUpdate(): {
  /** Fresh read of the games the change would carry over to. */
  findGames: (kind: 'season' | 'tournament', competitionId: string, oldVenue: GameVenue) => Promise<string[]>;
  /**
   * Write `next` (name, address, pin) to each game that is STILL eligible -
   * re-checked on a fresh read, since a sync pull or the open match may have
   * changed a game while the question was open. The pitch is kept.
   * @returns how many games were written
   */
  applyVenue: (
    target: { kind: 'season' | 'tournament'; competitionId: string; gameIds: readonly string[] },
    oldVenue: GameVenue,
    next: GameVenue,
  ) => Promise<number>;
} {
  const { userId } = useDataStore();
  const queryClient = useQueryClient();
  const liveGame = useModalContextOptional()?.plannerLiveGameHooks ?? null;

  const findGames = useCallback(
    async (kind: 'season' | 'tournament', competitionId: string, oldVenue: GameVenue) => {
      const games = await getSavedGames(userId);
      return futureGamesAtVenue(games, kind, competitionId, oldVenue, todayIso());
    },
    [userId],
  );

  const applyVenue = useCallback(
    async (
      target: { kind: 'season' | 'tournament'; competitionId: string; gameIds: readonly string[] },
      oldVenue: GameVenue,
      next: GameVenue,
    ): Promise<number> => {
      if (target.gameIds.length === 0) return 0;
      if (liveGame) {
        try {
          await liveGame.onFlushLiveGame();
        } catch (error) {
          logger.warn('[useCompetitionVenueUpdate] Flushing the open match failed - venue not carried over', { error });
          throw error;
        }
      }
      const today = todayIso();
      const updated: string[] = [];
      try {
        for (const gameId of target.gameIds) {
          const game = await getGame(gameId, userId);
          // Started, re-dated or given a venue by hand since the question was
          // asked: no longer this change's to make.
          if (!isUpcomingAtVenue(game, target.kind, target.competitionId, oldVenue, today)) continue;
          await saveGame(
            gameId,
            {
              ...game,
              gameLocation: next.gameLocation,
              locationAddress: next.locationAddress,
              locationLat: next.locationLat,
              locationLng: next.locationLng,
            },
            userId,
          );
          updated.push(gameId);
        }
      } finally {
        // Also after a failure part-way: the games already written must reach
        // the open match and the cache.
        if (updated.length > 0) liveGame?.onLinkedGamesUpdated(updated);
        await queryClient.invalidateQueries({ queryKey: queryKeys.savedGames });
      }
      return updated.length;
    },
    [userId, queryClient, liveGame],
  );

  return { findGames, applyVenue };
}

export default useCompetitionVenueUpdate;
