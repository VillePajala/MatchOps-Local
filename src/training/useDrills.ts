import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import logger from '@/utils/logger';
import type { Drill } from './types';

const NONE: Drill[] = [];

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
 * and rolls back when the local write fails.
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
      const previous = queryClient.getQueryData<Drill[]>(key);
      const upsert = (list: Drill[] | undefined, d: Drill) => {
        const rest = (list ?? NONE).filter((x) => x.id !== d.id);
        return [d, ...rest];
      };
      queryClient.setQueryData<Drill[]>(key, (list) => upsert(list, drill));
      try {
        const saved = await (await getStore()).saveDrill(drill);
        queryClient.setQueryData<Drill[]>(key, (list) => upsert(list, saved));
        return saved;
      } catch (error) {
        logger.warn('[Training] Could not save the drill', error);
        queryClient.setQueryData(key, previous ?? NONE);
        return null;
      }
    },
    [getStore, queryClient, key],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      const previous = queryClient.getQueryData<Drill[]>(key);
      queryClient.setQueryData<Drill[]>(key, (list) => (list ?? NONE).filter((d) => d.id !== id));
      try {
        await (await getStore()).deleteDrill(id);
        return true;
      } catch (error) {
        logger.warn('[Training] Could not delete the drill', error);
        queryClient.setQueryData(key, previous ?? NONE);
        return false;
      }
    },
    [getStore, queryClient, key],
  );

  return { drills: query.data ?? NONE, isLoading: query.isLoading, isError: query.isError, save, remove };
}
