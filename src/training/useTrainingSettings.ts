import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { getAppSettings, updateAppSettings } from '@/utils/appSettings';
import { getMasterRoster } from '@/utils/masterRosterManager';
import { queryKeys } from '@/config/queryKeys';
import type { Player } from '@/types';
import {
  normalizeTrainingSettings,
  trainingSchedule,
  type TrainingLevel,
  type TrainingRunRecord,
  type TrainingSchedule,
  type TrainingSettings,
} from './types';
import { withRunRecord } from './practiceRun';

const NO_LEVELS: TrainingLevel[] = [];
const NO_PLAYER_LEVELS: Record<string, string> = {};
const NO_PLAYERS: Player[] = [];
const NO_RUNS: Record<string, TrainingRunRecord> = {};
const NO_FAVORITES: string[] = [];

export interface TrainingSettingsState {
  /** Name-by-name attendance on the Practice Card (off by default, #3). */
  attendanceEnabled: boolean;
  levels: TrainingLevel[];
  playerLevels: Record<string, string>;
  /** The regular practice slots, their period and the days off (#26). */
  schedule: TrainingSchedule;
  /** How each held practice went (r5): sessionId -> run record. */
  runs: Record<string, TrainingRunRecord>;
  /** Save a change (merged into the stored settings). Resolves false when it failed. */
  update: (patch: TrainingSettings) => Promise<boolean>;
  /** Keep one practice's run record (merged into the stored runs, read fresh). Resolves false when it failed. */
  saveRun: (sessionId: string, record: TrainingRunRecord) => Promise<boolean>;
  /** The starred starter drills' ids (fix C). */
  favoriteStarters: string[];
  /** Star / unstar a starter drill (the stored list read fresh). Resolves false when it failed. */
  toggleFavoriteStarter: (id: string) => Promise<boolean>;
}

/**
 * The coach's training settings (user_settings.training_settings, migration
 * 079; the local settings record in local mode): read from the shared settings
 * query, so a change made on another device shows after sync. Checked with
 * normalizeTrainingSettings, never cast.
 */
export function useTrainingSettings(): TrainingSettingsState {
  const { userId } = useDataStore();
  const queryClient = useQueryClient();
  const key = useMemo(() => [...queryKeys.settings.detail(), userId] as const, [userId]);
  const { data } = useQuery({ queryKey: key, queryFn: () => getAppSettings(userId) });
  const settings = useMemo(() => normalizeTrainingSettings(data?.training) ?? {}, [data?.training]);
  const schedule = useMemo(() => trainingSchedule(settings), [settings]);

  const update = useCallback(
    async (patch: TrainingSettings): Promise<boolean> => {
      try {
        const current = normalizeTrainingSettings((await getAppSettings(userId)).training) ?? {};
        const next: TrainingSettings = { ...current, ...patch };
        const saved = await updateAppSettings({ training: next }, userId);
        await queryClient.invalidateQueries({ queryKey: key });
        return JSON.stringify(normalizeTrainingSettings(saved.training) ?? {}) === JSON.stringify(normalizeTrainingSettings(next) ?? {});
      } catch {
        return false;
      }
    },
    [userId, queryClient, key],
  );

  const saveRun = useCallback(
    async (sessionId: string, record: TrainingRunRecord): Promise<boolean> => {
      try {
        const current = normalizeTrainingSettings((await getAppSettings(userId)).training) ?? {};
        // savedAt: the newer save of the same practice wins when two devices' copies merge (S4).
        return await update({ runs: withRunRecord(current.runs, sessionId, { ...record, savedAt: Date.now() }) });
      } catch {
        return false;
      }
    },
    [userId, update],
  );

  const toggleFavoriteStarter = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const current = normalizeTrainingSettings((await getAppSettings(userId)).training)?.favoriteStarters ?? [];
        const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
        return await update({ favoriteStarters: next.length > 0 ? next : undefined });
      } catch {
        return false;
      }
    },
    [userId, update],
  );

  return {
    attendanceEnabled: settings.attendanceEnabled === true,
    levels: settings.levels ?? NO_LEVELS,
    playerLevels: settings.playerLevels ?? NO_PLAYER_LEVELS,
    schedule,
    runs: settings.runs ?? NO_RUNS,
    update,
    saveRun,
    favoriteStarters: settings.favoriteStarters ?? NO_FAVORITES,
    toggleFavoriteStarter,
  };
}

/**
 * The whole roster (#2: a practice is for the whole age group): the master
 * roster, the same query the rest of the app uses.
 */
export function useTrainingRoster(): Player[] {
  const { userId } = useDataStore();
  const { data } = useQuery<Player[], Error>({
    queryKey: [...queryKeys.masterRoster, userId],
    queryFn: () => getMasterRoster(userId),
  });
  return data ?? NO_PLAYERS;
}
