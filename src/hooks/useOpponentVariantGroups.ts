'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { useDataStore } from '@/hooks/useDataStore';
import { getSeasons } from '@/utils/seasons';
import { getTournaments } from '@/utils/tournaments';
import { getSavedGames } from '@/utils/savedGames';
import {
  curatedOpponentNames,
  groupOpponentVariants,
  listOpponents,
  type OpponentVariantGroup,
  type OpponentUsage,
} from '@/utils/opponentNames';
import type { Season, Tournament } from '@/types';
import type { SavedGamesCollection } from '@/types/game';

/**
 * Teams written more than one way across this coach's games and competition
 * lists.
 *
 * Shared by the sweep tool and by the badge that points at it, deliberately:
 * a badge computed separately from the list it advertises is a badge that
 * eventually lies. One source, two consumers.
 *
 * Both queries are already cached under these keys by the rest of the app, so
 * this is normally a cache read rather than a fetch.
 *
 * @module useOpponentVariantGroups
 * @category Hooks
 */
export function useOpponentVariantGroups(enabled = true): OpponentVariantGroup[] {
  const { userId } = useDataStore();

  const { data: seasons } = useQuery<Season[]>({
    queryKey: [...queryKeys.seasons, userId],
    queryFn: () => getSeasons(userId),
    enabled,
  });
  const { data: tournaments } = useQuery<Tournament[]>({
    queryKey: [...queryKeys.tournaments, userId],
    queryFn: () => getTournaments(userId),
    enabled,
  });
  const { data: savedGames } = useQuery<SavedGamesCollection>({
    queryKey: [...queryKeys.savedGames, userId],
    queryFn: () => getSavedGames(userId),
    enabled,
  });

  return useMemo(() => {
    // Every OCCURRENCE, not a deduplicated list: the repetition is what ranks
    // the suggested spelling, so one used in nine games outranks one used once.
    const fromGames = Object.values(savedGames ?? {}).map((g) => g?.opponentName ?? '');
    const fromLists = curatedOpponentNames(seasons, tournaments);
    return groupOpponentVariants([...fromGames, ...fromLists]);
  }, [savedGames, seasons, tournaments]);
}

/**
 * Every opponent, one row each, from the same occurrences the conflict list
 * reads. Same source on purpose: "12 teams" and "2 of them written two ways"
 * must never be computed from different data.
 */
export function useAllOpponents(enabled = true): OpponentUsage[] {
  const { userId } = useDataStore();

  const { data: seasons } = useQuery<Season[]>({
    queryKey: [...queryKeys.seasons, userId],
    queryFn: () => getSeasons(userId),
    enabled,
  });
  const { data: tournaments } = useQuery<Tournament[]>({
    queryKey: [...queryKeys.tournaments, userId],
    queryFn: () => getTournaments(userId),
    enabled,
  });
  const { data: savedGames } = useQuery<SavedGamesCollection>({
    queryKey: [...queryKeys.savedGames, userId],
    queryFn: () => getSavedGames(userId),
    enabled,
  });

  return useMemo(() => {
    const fromGames = Object.values(savedGames ?? {}).map((g) => g?.opponentName ?? '');
    const fromLists = curatedOpponentNames(seasons, tournaments);
    // Games are the count; curated lists (leagues, tournament levels) only add names (review 5.10).
    return listOpponents(fromGames, fromLists);
  }, [savedGames, seasons, tournaments]);
}

export default useOpponentVariantGroups;
