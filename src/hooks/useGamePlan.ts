'use client';

import { useEffect, useState } from 'react';
import { lookupGamePlan, type GamePlanLookup } from '@/utils/playtimePlanner/gamePlan';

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
 */
export function useGamePlan(gameId: string | null | undefined, refreshKey?: unknown): UseGamePlanResult {
  const [result, setResult] = useState<{ forId: string; lookup: GamePlanLookup } | null>(null);
  useEffect(() => {
    if (!gameId) return;
    let cancelled = false;
    void lookupGamePlan(gameId).then((lookup) => {
      if (!cancelled) setResult({ forId: gameId, lookup });
    });
    return () => {
      cancelled = true;
    };
  }, [gameId, refreshKey]);
  if (!gameId) return { state: 'none', lookup: null };
  if (result?.forId !== gameId) return { state: 'loading', lookup: null };
  return { state: result.lookup.hasPlan ? 'ready' : 'none', lookup: result.lookup };
}

export default useGamePlan;
