/**
 * Whether a real game has a plan - THE one test, shared by Home (the next-game
 * card) and the match field (which reads the planned changes from the same
 * lookup, see planLayer). Plan-visible spec, logic L3.
 *
 * A game has a plan when it was made from a plan that still holds its planned
 * game (the plan link) OR when it carries planned substitutions. Either alone
 * is enough: a one-game plan with no changes is still a plan (the lineup is
 * planned, though the match field has no changes to show), and the planned subs of a
 * game whose plan was deleted still describe who comes on when.
 *
 * Both stores are read side by side, so a failure in one never hides what the
 * other one knows; the answer then says it is incomplete, and the caller asks
 * again (useGamePlan) instead of keeping it.
 */

import { getPlanLink } from './planLinks';
import { getPlan } from './storage';
import { getGameSubs, type PlannedGameSub } from './gameSubs';
import type { PlaytimePlan } from './types';
import logger from '@/utils/logger';

/** The pure rule. */
export function hasGamePlan(input: { linkedPlan: boolean; plannedSubCount: number }): boolean {
  return input.linkedPlan || input.plannedSubCount > 0;
}

export interface GamePlanLookup {
  hasPlan: boolean;
  /** The plan the game was made from; null when unlinked or the plan/its game is gone. */
  plan: PlaytimePlan | null;
  /** The planned game within `plan`; null exactly when `plan` is. */
  planGameId: string | null;
  /** The game's planned substitutions ([] when none or unreadable). */
  subs: PlannedGameSub[];
  /** A store could not be read: what is missing here may still exist. */
  incomplete: boolean;
}

async function readLinkedPlan(gameId: string): Promise<{ plan: PlaytimePlan; planGameId: string } | null> {
  const link = await getPlanLink(gameId);
  if (!link) return null;
  const plan = await getPlan(link.planId);
  if (!plan || !plan.games.some((g) => g.id === link.planGameId)) return null;
  return { plan, planGameId: link.planGameId };
}

/** Reads both stores for one game and applies the rule. Never throws. */
export async function lookupGamePlan(gameId: string): Promise<GamePlanLookup> {
  const [linkRead, subsRead] = await Promise.allSettled([readLinkedPlan(gameId), getGameSubs(gameId)]);
  for (const read of [linkRead, subsRead]) {
    if (read.status === 'rejected') logger.warn('[gamePlan] lookup failed (will be tried again)', read.reason);
  }
  const linked = linkRead.status === 'fulfilled' ? linkRead.value : null;
  const subs = subsRead.status === 'fulfilled' ? subsRead.value : [];
  return {
    hasPlan: hasGamePlan({ linkedPlan: !!linked, plannedSubCount: subs.length }),
    plan: linked?.plan ?? null,
    planGameId: linked?.planGameId ?? null,
    subs,
    incomplete: linkRead.status === 'rejected' || subsRead.status === 'rejected',
  };
}
