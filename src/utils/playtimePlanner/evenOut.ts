/**
 * "Tasaa peliajat": is one game's plan clearly less even than it could be?
 *
 * A player away, a new one or a change made by hand keeps the rest of the plan
 * as the coach made it, and can leave one child on for the whole game and the
 * others for half. The coach is told only when making the changes again, in
 * the style they chose and around the same starters, clearly helps.
 */

import { ensureStartingSlots } from './lineup';
import { planSpread } from './spread';
import { suggestAroundLineup } from './suggest';
import type { PlanGame, PlaytimePlan } from './types';

/** A gap this much smaller is worth telling the coach about. */
const WORTH_EVENING_MINUTES = 5;

/** The outfield players' least and most planned minutes in one game of the plan. */
export function outfieldMinutes(plan: PlaytimePlan, game: PlanGame): { min: number; max: number } {
  const { outfield } = planSpread({ players: plan.players, games: [{ ...game, included: true }] });
  return {
    min: Math.round((outfield?.minSeconds ?? 0) / 60),
    max: Math.round((outfield?.maxSeconds ?? 0) / 60),
  };
}

/** The change left one game's minutes further apart than they were: a plan the coach made uneven does not count. */
export function becameLessEven(before: PlaytimePlan, after: PlaytimePlan): boolean {
  const gap = (plan: PlaytimePlan) => {
    const { min, max } = outfieldMinutes(plan, plan.games[0]);
    return max - min;
  };
  return before.games.length > 0 && after.games.length > 0 && gap(after) > gap(before);
}

/** Everybody starts where they started: the coach is promised that only the substitutions change. */
const sameStarters = (a: PlanGame, b: PlanGame): boolean => {
  const now = new Map(ensureStartingSlots(a).map((s) => [s.slotId, s.playerId]));
  return ensureStartingSlots(b).every((s) => (now.get(s.slotId) ?? null) === s.playerId);
};

export interface EvenOutOffer {
  /** The plan as it is. */
  plan: PlaytimePlan;
  /** How the minutes are now. */
  min: number;
  max: number;
  suggested: PlaytimePlan;
}

/** @param suggested the same plan with its changes made again, when the caller has it already */
export function evenOutOffer(plan: PlaytimePlan, suggested?: PlaytimePlan): EvenOutOffer | null {
  // Several games are balanced as a whole, in the full planner.
  if (plan.games.length !== 1 || !plan.games[0].included) return null;
  const next = suggested ?? suggestAroundLineup(plan);
  if (!sameStarters(plan.games[0], next.games[0])) return null;
  const now = outfieldMinutes(plan, plan.games[0]);
  const then = outfieldMinutes(next, next.games[0]);
  if (now.max - now.min - (then.max - then.min) < WORTH_EVENING_MINUTES) return null;
  return { ...now, plan, suggested: next };
}
