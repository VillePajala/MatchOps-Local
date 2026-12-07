import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import { getSavedGames } from '@/utils/savedGames';
import type { SavedGamesCollection } from '@/types';
import { calendarGames, type CalendarGame } from './calendar';

const NO_GAMES: CalendarGame[] = [];

/**
 * The coach's games for the Treenit calendar (#25): the app's saved games
 * through the shared saved-games query (the same key and loader the rest of
 * the app uses, so a game saved anywhere shows here after its usual
 * invalidation), reduced to date, time and opponent.
 */
export function useCalendarGames(): CalendarGame[] {
  const { userId } = useDataStore();
  const { data } = useQuery<SavedGamesCollection>({
    queryKey: [...queryKeys.savedGames, userId],
    queryFn: () => getSavedGames(userId),
  });
  return useMemo(() => (data ? calendarGames(data) : NO_GAMES), [data]);
}
