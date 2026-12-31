'use client';

/**
 * Home's plan card / row, shared by both layouts: the most recently edited
 * plan whose counted games do not all exist as matches yet
 * (findHomePlanPrompt holds the rule). `hide` is "Piilota".
 */

import { useCallback, useEffect, useState } from 'react';
import { useDataStore } from '@/hooks/useDataStore';
import { getSavedGames } from '@/utils/savedGames';
import { getPlans } from '@/utils/playtimePlanner/storage';
import { getAllPlanLinks } from '@/utils/playtimePlanner/planLinks';
import { findHomePlanPrompt, type HomePlanPrompt } from '@/utils/playtimePlanner/planGamesStatus';
import { hidePlanPrompt, readHiddenPlanPrompts } from '@/utils/hiddenPlanPrompts';
import logger from '@/utils/logger';

export interface UseHomePlanPrompt {
  prompt: HomePlanPrompt | null;
  /** "Piilota": this plan's card goes away for good (this device). */
  hide: () => void;
}

/**
 * @param enabled  false skips the lookup (layout not known yet).
 * @param refreshKey  re-runs the lookup when it changes (Home's summary is
 *   rebuilt whenever Home re-reads its data - the planner closed, a match was left).
 */
export function useHomePlanPrompt(enabled: boolean, refreshKey: unknown): UseHomePlanPrompt {
  const { userId } = useDataStore();
  const [prompt, setPrompt] = useState<HomePlanPrompt | null>(null);
  // Hidden this visit even when storage refused to remember it.
  const [hiddenNow, setHiddenNow] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const [plans, links, games] = await Promise.all([getPlans(), getAllPlanLinks(), getSavedGames(userId)]);
        const found = findHomePlanPrompt(Object.values(plans), links, games, readHiddenPlanPrompts(), Date.now());
        if (!cancelled) setPrompt(found);
      } catch (error) {
        // A missing card is harmless; Home must not fail over it.
        logger.warn('[useHomePlanPrompt] lookup failed', { error });
        if (!cancelled) setPrompt(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, refreshKey, userId]);

  const hide = useCallback(() => {
    if (!prompt) return;
    hidePlanPrompt(prompt.planId);
    setHiddenNow(prompt.planId);
  }, [prompt]);

  return { prompt: enabled && prompt && prompt.planId !== hiddenNow ? prompt : null, hide };
}
