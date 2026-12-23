import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import logger from '@/utils/logger';
import { normalizeGameThemes, type GameTheme } from './gameThemeTypes';

const NONE: GameTheme[] = [];

export interface GameThemesState {
  themes: GameTheme[];
  isLoading: boolean;
  /** Replace the game's themes. Resolves false when the local save failed. */
  save: (themes: GameTheme[]) => Promise<boolean>;
  /**
   * Change the themes from the LATEST list (read when called, not when rendered): add one, or take
   * one away again (an Undo after other changes takes only its own theme back). Resolves false when
   * the local save failed.
   */
  update: (change: (themes: GameTheme[]) => GameTheme[]) => Promise<boolean>;
}

/**
 * The Playbook themes of one saved game, through the DataStore (local-first:
 * IndexedDB now, the cloud push queued in cloud mode). No game id = nothing.
 */
export function useGameThemes(gameId: string | null | undefined): GameThemesState {
  const { userId, getStore } = useDataStore();
  const queryClient = useQueryClient();
  const key = useMemo(() => [...queryKeys.gameThemes, userId ?? 'local', gameId ?? ''] as const, [userId, gameId]);

  const query = useQuery({
    queryKey: key,
    enabled: !!gameId,
    queryFn: async () => (await getStore()).getGameThemes(gameId as string),
  });

  const save = useCallback(
    async (themes: GameTheme[]): Promise<boolean> => {
      if (!gameId) return false;
      const clean = normalizeGameThemes(themes);
      const previous = queryClient.getQueryData<GameTheme[]>(key);
      queryClient.setQueryData(key, clean);
      try {
        const ok = await (await getStore()).setGameThemes(gameId, clean);
        if (!ok) queryClient.setQueryData(key, previous ?? NONE);
        return ok;
      } catch (error) {
        logger.warn('[Playbook] Could not save the game themes', error);
        queryClient.setQueryData(key, previous ?? NONE);
        return false;
      }
    },
    [gameId, getStore, queryClient, key],
  );

  const update = useCallback(
    async (change: (themes: GameTheme[]) => GameTheme[]): Promise<boolean> => {
      if (!gameId) return false;
      let current = queryClient.getQueryData<GameTheme[]>(key);
      if (!current) {
        try {
          current = await (await getStore()).getGameThemes(gameId);
        } catch (error) {
          logger.warn('[Playbook] Could not read the game themes', error);
          return false;
        }
      }
      return save(change(current));
    },
    [gameId, getStore, queryClient, key, save],
  );

  return { themes: query.data ?? NONE, isLoading: query.isLoading, save, update };
}
