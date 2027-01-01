import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import logger from '@/utils/logger';
import { compareTrainingSessions, type TrainingSession } from './types';
import { detachActiveTimeFrom } from './useActiveTime';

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
  /** Whose sessions these are (null: nobody signed in). */
  userId: string | null | undefined;
  /** Read the list again (after a load error). */
  refetch: () => void;
}

const upsert = (list: TrainingSession[] | undefined, session: TrainingSession) =>
  [...(list ?? NONE).filter((x) => x.id !== session.id), session].sort(compareTrainingSessions);

/**
 * Undoes one failed write in the cached list (T16): only that session goes
 * back to how it was (or away, when it was new). Another save that overlapped
 * keeps its own optimistic entry - a whole-list snapshot used to wipe it.
 */
const restore = (list: TrainingSession[] | undefined, id: string, before: TrainingSession | undefined) =>
  before ? upsert(list, before) : (list ?? NONE).filter((x) => x.id !== id);

/**
 * The coach's training sessions through the DataStore (local-first: IndexedDB
 * at once, the cloud push queued in cloud mode, so it works offline). The list
 * updates optimistically and, when the local write fails, rolls back that
 * one session.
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
      const before = queryClient.getQueryData<TrainingSession[]>(key)?.find((x) => x.id === session.id);
      queryClient.setQueryData<TrainingSession[]>(key, (list) => upsert(list, session));
      try {
        const saved = await (await getStore()).saveTrainingSession(session);
        queryClient.setQueryData<TrainingSession[]>(key, (list) => upsert(list, saved));
        return saved;
      } catch (error) {
        logger.warn('[Training] Could not save the session', error);
        queryClient.setQueryData<TrainingSession[]>(key, (list) => restore(list, session.id, before));
        return null;
      }
    },
    [getStore, queryClient, key],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      const before = queryClient.getQueryData<TrainingSession[]>(key)?.find((x) => x.id === id);
      queryClient.setQueryData<TrainingSession[]>(key, (list) => (list ?? NONE).filter((s) => s.id !== id));
      try {
        const store = await getStore();
        await store.deleteTrainingSession(id);
        // Its Aktiivinen aika measurements stay, unattached (T4): never deleted with the practice.
        // Final review N4: the practice is gone already - a failed detach must not bring it back to the list.
        try {
          if ((await detachActiveTimeFrom(store, id)) > 0) void queryClient.invalidateQueries({ queryKey: queryKeys.activeTimeRecords });
        } catch (error) {
          logger.warn('[Training] Could not detach the measurements of a deleted session', error);
        }
        return true;
      } catch (error) {
        logger.warn('[Training] Could not delete the session', error);
        queryClient.setQueryData<TrainingSession[]>(key, (list) => restore(list, id, before));
        return false;
      }
    },
    [getStore, queryClient, key],
  );

  const { refetch: refetchQuery } = query;
  const refetch = useCallback(() => {
    void refetchQuery();
  }, [refetchQuery]);

  return { userId, sessions: query.data ?? NONE, isLoading: query.isLoading, isError: query.isError, save, remove, refetch };
}
