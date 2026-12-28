'use client';

import { useEffect, useState } from 'react';
import { lookupGamePlan, type GamePlanLookup } from '@/utils/playtimePlanner/gamePlan';

/** Waits before asking again after a store could not be read; then what there is stands. */
export const RETRY_DELAYS_MS = [1000, 3000, 10000, 30000];

/** 'loading' until the stores answer for THIS game. */
export type GamePlanState = 'loading' | 'none' | 'ready';

export interface UseGamePlanResult {
  state: GamePlanState;
  /** The lookup, once it has answered for this game. */
  lookup: GamePlanLookup | null;
}

/**
 * Whether a game has a plan (the ONE test, `lookupGamePlan`), for Home's
 * next-game card and the match field alike, so the two can never disagree.
 *
 * Read again when `refreshKey` changes. The result is tagged with the game it
 * answers for, so a different game never shows the previous game's answer
 * while its own lookup runs (and no state is set synchronously in the effect).
 *
 * An answer that a failed read left incomplete is asked for again, and until
 * then it never takes the place of a complete one for the same game.
 */
export function useGamePlan(gameId: string | null | undefined, refreshKey?: unknown): UseGamePlanResult {
  const [result, setResult] = useState<{ forId: string; lookup: GamePlanLookup } | null>(null);
  useEffect(() => {
    if (!gameId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = (attempt: number) => {
      void lookupGamePlan(gameId).then((lookup) => {
        if (cancelled) return;
        const wait = lookup.incomplete ? RETRY_DELAYS_MS[attempt] : undefined;
        if (wait !== undefined) timer = setTimeout(() => ask(attempt + 1), wait);
        // Something was found although a store failed: show it meanwhile. An
        // empty answer waits, so the match does not look planless.
        if (wait !== undefined && !lookup.hasPlan) return;
        setResult((prev) =>
          lookup.incomplete && prev?.forId === gameId && !prev.lookup.incomplete ? prev : { forId: gameId, lookup },
        );
      });
    };
    ask(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [gameId, refreshKey]);
  if (!gameId) return { state: 'none', lookup: null };
  if (result?.forId !== gameId) return { state: 'loading', lookup: null };
  return { state: result.lookup.hasPlan ? 'ready' : 'none', lookup: result.lookup };
}

export default useGamePlan;
