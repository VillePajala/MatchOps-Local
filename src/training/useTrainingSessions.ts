import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import logger from '@/utils/logger';
import { compareTrainingSessions, type TrainingSession } from './types';

const NONE: TrainingSession[] = [];

export interface TrainingSessionsState {
  /** All the coach's sessions, in calendar order. */
  sessions: TrainingSession[];
  isLoading: boolean;
  /** The list could not be read. */
  isError: boolean;
  /** Insert or replace a session. Resolves the saved session, or null when the save failed. */
  save: (session: TrainingSession) => Promise<TrainingSession | null>;
  /** Resolves false when the delete failed. */
  remove: (id: string) => Promise<boolean>;
  /** Read the list again (after a load error). */
  refetch: () => void;
}

const upsert = (list: TrainingSession[] | undefined, session: TrainingSession) =>
  [...(list ?? NONE).filter((x) => x.id !== session.id), session].sort(compareTrainingSessions);

/**
 * The coach's training sessions through the DataStore (local-first: IndexedDB
 * at once, the cloud push queued in cloud mode, so it works offline). The list
 * updates optimistically and rolls back when the local write fails.
 */
export function useTrainingSessions(): TrainingSessionsState {
  const { userId, getStore } = useDataStore();
  const queryClient = useQueryClient();
  const key = useMemo(() => [...queryKeys.trainingSessions, userId ?? 'local'] as const, [userId]);

  const query = useQuery({
    queryKey: key,
    queryFn: async () => (await getStore()).getTrainingSessions(),
  });

  const save = useCallback(
    async (session: TrainingSession): Promise<TrainingSession | null> => {
      const previous = queryClient.getQueryData<TrainingSession[]>(key);
      queryClient.setQueryData<TrainingSession[]>(key, (list) => upsert(list, session));
      try {
        const saved = await (await getStore()).saveTrainingSession(session);
        queryClient.setQueryData<TrainingSession[]>(key, (list) => upsert(list, saved));
        return saved;
      } catch (error) {
        logger.warn('[Training] Could not save the session', error);
        queryClient.setQueryData(key, previous ?? NONE);
        return null;
      }
    },
    [getStore, queryClient, key],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      const previous = queryClient.getQueryData<TrainingSession[]>(key);
      queryClient.setQueryData<TrainingSession[]>(key, (list) => (list ?? NONE).filter((s) => s.id !== id));
      try {
        await (await getStore()).deleteTrainingSession(id);
        return true;
      } catch (error) {
        logger.warn('[Training] Could not delete the session', error);
        queryClient.setQueryData(key, previous ?? NONE);
        return false;
      }
    },
    [getStore, queryClient, key],
  );

  const { refetch: refetchQuery } = query;
  const refetch = useCallback(() => {
    void refetchQuery();
  }, [refetchQuery]);

  return { sessions: query.data ?? NONE, isLoading: query.isLoading, isError: query.isError, save, remove, refetch };
}
