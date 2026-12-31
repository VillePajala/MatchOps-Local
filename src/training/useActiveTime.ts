import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import logger from '@/utils/logger';
import { compareActiveTimeRecords, detachedFromSession, type ActiveTimeRecord } from './activeTime';

const NONE: ActiveTimeRecord[] = [];

const upsert = (list: ActiveTimeRecord[] | undefined, record: ActiveTimeRecord) =>
  [...(list ?? NONE).filter((x) => x.id !== record.id), record].sort(compareActiveTimeRecords);

export interface ActiveTimeRecordsState {
  /** Every measurement, newest first. */
  records: ActiveTimeRecord[];
  isLoading: boolean;
  /** Insert or replace. Resolves the saved record, or null when the save failed. */
  save: (record: ActiveTimeRecord) => Promise<ActiveTimeRecord | null>;
}

/**
 * The Aktiivinen aika measurements through the DataStore (local-first like
 * the practices: IndexedDB at once, the cloud push queued in cloud mode).
 */
export function useActiveTimeRecords(): ActiveTimeRecordsState {
  const { userId, getStore } = useDataStore();
  const queryClient = useQueryClient();
  const key = useMemo(() => [...queryKeys.activeTimeRecords, userId ?? 'local'] as const, [userId]);
  const query = useQuery({
    queryKey: key,
    queryFn: async () => (await getStore()).getActiveTimeRecords(),
  });
  const save = useCallback(
    async (record: ActiveTimeRecord): Promise<ActiveTimeRecord | null> => {
      const before = queryClient.getQueryData<ActiveTimeRecord[]>(key)?.find((x) => x.id === record.id);
      queryClient.setQueryData<ActiveTimeRecord[]>(key, (list) => upsert(list, record));
      try {
        const saved = await (await getStore()).saveActiveTimeRecord(record);
        queryClient.setQueryData<ActiveTimeRecord[]>(key, (list) => upsert(list, saved));
        return saved;
      } catch (error) {
        logger.warn('[Training] Could not save the active-time measurement', error);
        queryClient.setQueryData<ActiveTimeRecord[]>(key, (list) =>
          before ? upsert(list, before) : (list ?? NONE).filter((x) => x.id !== record.id),
        );
        return null;
      }
    },
    [getStore, queryClient, key],
  );
  return { records: query.data ?? NONE, isLoading: query.isLoading, save };
}

/**
 * A deleted practice's measurements stay (owner T4, 2026-12-18): they lose
 * the link and show as "not attached". Errors are logged, never thrown - the
 * practice is already deleted, and a measurement whose practice is gone reads
 * as unattached anyway.
 */
export async function detachActiveTimeFrom(
  store: { getActiveTimeRecords(): Promise<ActiveTimeRecord[]>; saveActiveTimeRecord(r: ActiveTimeRecord): Promise<ActiveTimeRecord> },
  sessionId: string,
): Promise<number> {
  let n = 0;
  try {
    for (const record of await store.getActiveTimeRecords()) {
      if (record.sessionId !== sessionId) continue;
      await store.saveActiveTimeRecord(detachedFromSession(record));
      n += 1;
    }
  } catch (error) {
    logger.warn('[Training] Could not detach the measurements of a deleted practice', error);
  }
  return n;
}

export { ACTIVE_CLOCK_SLOT, ACTIVE_LIVE_EVENT, ACTIVE_LIVE_KEY, readLiveActiveTime, useLiveActiveTime, writeLiveActiveTime } from './liveActiveTime';
