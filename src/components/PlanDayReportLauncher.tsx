'use client';

/**
 * The day report ("Raportti · <plan>") opened from OUTSIDE the planner:
 * the finish screen of the day's last game and Home's "<plan> valmis · Tee
 * raportti" row. Loads the plan, its games and the roster itself, and saves the
 * text as the planner does: on the plan (`dayReport`), or on the tournament when
 * all the plan's games are in one (sharedDayText.ts).
 *
 * `gameOverrides` lets the finish screen pass the game it is showing as it is
 * on screen - a goal or a report line from seconds ago may not be in storage
 * yet.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import PlanDayReportModal from '@/components/PlanDayReportModal';
import { useToast } from '@/contexts/ToastProvider';
import { useDataStore } from '@/hooks/useDataStore';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { getSavedGames } from '@/utils/savedGames';
import { getMasterRoster } from '@/utils/masterRosterManager';
import { queryKeys } from '@/config/queryKeys';
import { getTournaments } from '@/utils/tournaments';
import { getPlans, savePlan } from '@/utils/playtimePlanner/storage';
import { clearMovedPlanTexts, saveTournamentDayText, sharedTextForPlan, withoutDayReport, type SharedDayText } from '@/utils/playtimePlanner/sharedDayText';
import { getAllPlanLinks } from '@/utils/playtimePlanner/planLinks';
import { createdGameIdsForPlan } from '@/utils/playtimePlanner/createFromPlan';
import { orderDayGames, type DayReportGameInput } from '@/utils/playtimePlanner/dayReport';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';
import type { AppState } from '@/types/game';
import type { Player } from '@/types';
import logger from '@/utils/logger';

export interface PlanDayReportLauncherProps {
  planId: string;
  gameOverrides?: Record<string, AppState>;
  onClose: () => void;
  /** After the text was stored (Home drops its prompt). */
  onSaved?: () => void;
}

interface Loaded {
  plan: PlaytimePlan;
  /** The tournament's text, when the plan shares it. */
  shared: SharedDayText | null;
  inputs: DayReportGameInput[];
  roster: Player[];
}

const PlanDayReportLauncher: React.FC<PlanDayReportLauncherProps> = ({ planId, gameOverrides, onClose, onSaved }) => {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { userId } = useDataStore();
  const queryClient = useQueryClient();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // The back entry is taken at the tap, not when the load ends: a slow load would push it
  // too long after the tap (Chrome then skips it, and back leaves the app). The report
  // takes the entry over when it mounts; a back while loading just closes this.
  useModalHardwareBack(!loaded, onClose);
  // A snapshot of the screen at the tap, and the latest close/toast handlers:
  // read through refs so a parent re-render never re-runs the load (which
  // would reset the editor).
  const overridesRef = useRef(gameOverrides);
  const failRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    failRef.current = () => {
      showToast(t('planDayReport.loadError', 'Could not load the games. Try again.'), 'error');
      onClose();
    };
  }, [onClose, showToast, t]);

  // Read once per open: the games as they are now (the overrides on top).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [plans, games, links, roster, tournaments] = await Promise.all([
          getPlans(),
          getSavedGames(userId),
          getAllPlanLinks(),
          getMasterRoster(userId),
          getTournaments(userId, true),
        ]);
        if (cancelled) return;
        const plan = plans[planId];
        if (!plan) throw new Error('plan not found');
        const merged = { ...games, ...(overridesRef.current ?? {}) };
        const shared = sharedTextForPlan(plan, tournaments, plans, links, merged);
        setLoaded({ plan, shared, inputs: orderDayGames(plan, createdGameIdsForPlan(merged, links, plan.id), merged), roster });
      } catch (error) {
        if (cancelled) return;
        logger.error('[PlanDayReportLauncher] Failed to load the day report', error);
        failRef.current();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [planId, userId]);

  const handleSave = useCallback(
    (text: string) => {
      if (!loaded) return;
      const { shared } = loaded;
      const rest = withoutDayReport(loaded.plan);
      const next: PlaytimePlan = text && !shared ? { ...rest, dayReport: text } : rest;
      const write = async () => {
        if (shared) {
          try {
            await saveTournamentDayText(shared.tournamentId, text, userId);
          } catch (error) {
            // The tournament refused it: the plan keeps the text, so it is never lost.
            if (!text || !(await savePlan({ ...loaded.plan, dayReport: text }))) throw error;
            logger.warn('[PlanDayReportLauncher] Kept the day text on the plan', { error });
            return;
          }
          // The competition lists keep the whole tournament: a stale one would write the old text back.
          void queryClient.invalidateQueries({ queryKey: queryKeys.tournaments, refetchType: 'all' });
          await clearMovedPlanTexts(shared);
        } else if (!(await savePlan(next))) {
          throw new Error('savePlan returned null');
        }
      };
      // Shown at once; the store write follows (and is reported if it fails).
      setLoaded((current) =>
        current
          ? { ...current, ...(shared ? { shared: { ...shared, text: text || undefined } } : { plan: next }) }
          : current,
      );
      void write()
        .then(() => onSaved?.())
        .catch((error) => {
          logger.error('[PlanDayReportLauncher] Failed to save the day report', error);
          showToast(t('planDayReport.saveError', 'Could not save the summary. Try again.'), 'error');
        });
    },
    [loaded, onSaved, queryClient, showToast, t, userId],
  );

  if (!loaded) return null;
  return (
    <PlanDayReportModal
      subject={loaded.plan}
      savedText={loaded.shared ? loaded.shared.text : loaded.plan.dayReport}
      sharedWithTournament={!!loaded.shared}
      inputs={loaded.inputs}
      roster={loaded.roster}
      onSave={handleSave}
      onClose={onClose}
      ownHardwareBack
    />
  );
};

export default PlanDayReportLauncher;
