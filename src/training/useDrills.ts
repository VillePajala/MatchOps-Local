import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import logger from '@/utils/logger';
import { useTeamsQuery } from '@/hooks/useTeamQueries';
import { coachSports } from './drillLibrary';
import type { Drill } from './types';

const NONE: Drill[] = [];

/** Newest first: a saved drill goes to the top. */
const upsert = (list: Drill[] | undefined, d: Drill) => [d, ...(list ?? NONE).filter((x) => x.id !== d.id)];

/**
 * Undoes one failed write in the cached list (T16): only that drill goes back
 * (to where it was) or away (when it was new). Another save that overlapped
 * keeps its own optimistic entry - a whole-list snapshot used to wipe it.
 */
function restore(list: Drill[] | undefined, id: string, before: { drill: Drill; index: number } | undefined): Drill[] {
  const rest = (list ?? NONE).filter((x) => x.id !== id);
  if (!before) return rest;
  return [...rest.slice(0, before.index), before.drill, ...rest.slice(before.index)];
}

/** The drill with this id in the cached list, and where it stands. */
function findDrill(list: Drill[] | undefined, id: string): { drill: Drill; index: number } | undefined {
  const index = (list ?? NONE).findIndex((x) => x.id === id);
  return index < 0 || !list ? undefined : { drill: list[index], index };
}

export interface DrillsState {
  drills: Drill[];
  isLoading: boolean;
  /** The list could not be read. */
  isError: boolean;
  /** Insert or replace a drill. Resolves the saved drill, or null when the save failed. */
  save: (drill: Drill) => Promise<Drill | null>;
  /** Resolves false when the delete failed. */
  remove: (id: string) => Promise<boolean>;
}

/**
 * The coach's own drills through the DataStore (local-first: IndexedDB at
 * once, the cloud push queued in cloud mode). The list updates optimistically
 * and, when the local write fails, rolls back that one drill.
 */
export function useDrills(): DrillsState {
  const { userId, getStore } = useDataStore();
  const queryClient = useQueryClient();
  const key = useMemo(() => [...queryKeys.drills, userId ?? 'local'] as const, [userId]);

  const query = useQuery({
    queryKey: key,
    queryFn: async () => (await getStore()).getDrills(),
  });

  const save = useCallback(
    async (drill: Drill): Promise<Drill | null> => {
      // A read still in flight (the first load, a refetch on mount or focus) began before this write:
      // landing after it, it would put the list back without the drill (owner r11: a new drill showed
      // only after the filters were touched). Cancel it; the write below is the newest list.
      await queryClient.cancelQueries({ queryKey: key });
      const loaded = queryClient.getQueryData<Drill[]>(key) !== undefined;
      const before = findDrill(queryClient.getQueryData<Drill[]>(key), drill.id);
      queryClient.setQueryData<Drill[]>(key, (list) => upsert(list, drill));
      try {
        const saved = await (await getStore()).saveDrill(drill);
        queryClient.setQueryData<Drill[]>(key, (list) => upsert(list, saved));
        // The first load was cancelled above: read the whole list again (it holds this drill now).
        if (!loaded) void queryClient.invalidateQueries({ queryKey: key });
        return saved;
      } catch (error) {
        logger.warn('[Training] Could not save the drill', error);
        queryClient.setQueryData<Drill[]>(key, (list) => restore(list, drill.id, before));
        return null;
      }
    },
    [getStore, queryClient, key],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      await queryClient.cancelQueries({ queryKey: key });
      const before = findDrill(queryClient.getQueryData<Drill[]>(key), id);
      queryClient.setQueryData<Drill[]>(key, (list) => (list ?? NONE).filter((d) => d.id !== id));
      try {
        await (await getStore()).deleteDrill(id);
        return true;
      } catch (error) {
        logger.warn('[Training] Could not delete the drill', error);
        queryClient.setQueryData<Drill[]>(key, (list) => restore(list, id, before));
        return false;
      }
    },
    [getStore, queryClient, key],
  );

  return { drills: query.data ?? NONE, isLoading: query.isLoading, isError: query.isError, save, remove };
}

/**
 * The coach's sports (owner r18; coachSports): whether Treenit shows the sport choice and filter
 * (`futsal`), and the sport most teams play (`main`). From the teams and the own drills.
 */
export function useCoachSports(): ReturnType<typeof coachSports> {
  const { data: teams } = useTeamsQuery();
  const { drills } = useDrills();
  return useMemo(() => coachSports(teams ?? [], drills), [teams, drills]);
}
