import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { getAppSettings, updateAppSettings } from '@/utils/appSettings';
import { queryKeys } from '@/config/queryKeys';
import { resolveStatsNameStyle } from '@/utils/playerDisplayName';
import type { StatsNameStyle } from '@/types/settings';
import logger from '@/utils/logger';

/**
 * How player names appear in the statistics ('full' by default). Reads the
 * shared settings query, so a change in Settings updates every stats view at
 * once. Must be called inside the app's providers - display components take
 * the style as a prop instead.
 */
export function useStatsNameStyle(): StatsNameStyle {
  const { userId } = useDataStore();
  const { data } = useQuery({
    queryKey: [...queryKeys.settings.detail(), userId],
    queryFn: () => getAppSettings(userId),
  });
  return resolveStatsNameStyle(data);
}

/** Save the style. Returns false when the write failed. */
export function useSetStatsNameStyle(): (style: StatsNameStyle) => Promise<boolean> {
  const { userId } = useDataStore();
  const queryClient = useQueryClient();
  return useCallback(
    async (style: StatsNameStyle) => {
      try {
        const saved = await updateAppSettings({ statsNameStyle: style }, userId);
        return resolveStatsNameStyle(saved) === style;
      } catch (error) {
        logger.warn('[useSetStatsNameStyle] Could not save the stats name style', error);
        return false;
      } finally {
        await queryClient.invalidateQueries({ queryKey: [...queryKeys.settings.detail(), userId] });
      }
    },
    [userId, queryClient],
  );
}
