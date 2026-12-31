'use client';

/**
 * The next game's plan on Home, shared by BOTH layouts: the basic card
 * (HomeBasic) and the full layout's "Seuraava ottelu" card (StartScreen ->
 * HomeDashboard). It asks whether the game has a plan - the same test the
 * match field uses (useGamePlan / lookupGamePlan) - and, when the game was made
 * from a plan, gives "Muokkaa suunnitelmaa" and "Jaa" their behaviour.
 */

import { useCallback } from 'react';
import type { TFunction } from 'i18next';
import { useGamePlan, type GamePlanState } from '@/hooks/useGamePlan';
import { buildPlanShareText } from '@/utils/planShareText';
import type { HomeUpcomingGame } from '@/utils/homeSummary';
import { useToast } from '@/contexts/ToastProvider';
import logger from '@/utils/logger';

/** What Home knows about the game's plan (looked up asynchronously). */
export type NextGamePlanState = GamePlanState;

export interface UseNextGamePlanOptions {
  /** The game on the card; null/undefined skips the lookup (state 'none'). */
  game: HomeUpcomingGame | null | undefined;
  /**
   * Re-runs the lookup when it changes. Home passes its summary, which is
   * rebuilt whenever Home re-reads its data (a modal closed, the match was
   * left) - also when a plan could have been made or removed.
   */
  refreshKey: unknown;
  /** "Muokkaa suunnitelmaa" for a one-game plan: the compact plan screen. */
  onShowPlan?: (planId: string, gameId: string) => void;
  /** "Muokkaa suunnitelmaa" for a game in a multi-game plan: the full planner on that game. */
  onOpenPlannerAt?: (planId: string, planGameId: string) => void;
  locale: string;
  t: TFunction;
}

export interface NextGamePlan {
  state: NextGamePlanState;
  /**
   * Opens the plan for editing; undefined when no opener was wired or the game
   * has planned subs but no plan to open (its plan was deleted).
   */
  showPlan?: () => void;
  /** The OS share sheet, else the clipboard (with a toast); undefined without a plan to share. */
  share?: () => void;
}

export function useNextGamePlan({
  game,
  refreshKey,
  onShowPlan,
  onOpenPlannerAt,
  locale,
  t,
}: UseNextGamePlanOptions): NextGamePlan {
  const { showToast } = useToast();
  const { state, lookup: found } = useGamePlan(game?.id, refreshKey);
  const lookup = { plan: found?.plan ?? undefined, planGameId: found?.planGameId ?? undefined };

  const showPlan = useCallback(() => {
    if (!game || !lookup.plan || !lookup.planGameId) return;
    // The compact screen is a one-game view; a game from a multi-game plan
    // opens the planner on its own game instead.
    if (lookup.plan.games.length === 1) onShowPlan?.(lookup.plan.id, game.id);
    else onOpenPlannerAt?.(lookup.plan.id, lookup.planGameId);
  }, [game, lookup.plan, lookup.planGameId, onShowPlan, onOpenPlannerAt]);

  const share = useCallback(async () => {
    if (!game || !lookup.plan || !lookup.planGameId) return;
    const text = buildPlanShareText(
      lookup.plan,
      lookup.planGameId,
      {
        teamName: game.teamName ?? '',
        opponent: game.opponent,
        date: game.date,
        time: game.time,
        language: locale,
      },
      t,
    );
    if (!text) return;
    // The OS share sheet where there is one; the clipboard otherwise (the
    // GameRecapModal pattern). Dismissing the sheet is not an error.
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        logger.warn('[useNextGamePlan] share failed, copying instead', e);
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('basicHome.copied', 'Rotation copied - paste it into the chat.'), 'success');
    } catch (e) {
      logger.warn('[useNextGamePlan] copy failed', e);
      showToast(t('basicHome.shareFailed', 'Could not share the rotation.'), 'error');
    }
  }, [game, lookup.plan, lookup.planGameId, locale, t, showToast]);

  const shareNow = useCallback(() => void share(), [share]);

  const linked = !!lookup.plan && !!lookup.planGameId;
  return {
    state,
    showPlan: linked && (onShowPlan || onOpenPlannerAt) ? showPlan : undefined,
    share: linked ? shareNow : undefined,
  };
}
