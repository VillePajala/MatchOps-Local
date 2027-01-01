/**
 * "Täytä paikat" in a plan with several games: whoever has the fewest planned
 * minutes in the other games comes first, so filling one game after another
 * does not start the same players every time. Equal minutes keep roster order.
 */

import { toEnginePlan } from './adapter';
import { computePlanMinutes } from './minutes';
import type { PlaytimePlan } from './types';

export function fillOrder(plan: PlaytimePlan, gameId: string): string[] {
  const ids = plan.players.map((p) => p.id);
  const others = plan.games.filter((g) => g.id !== gameId && g.included);
  if (others.length === 0) return ids;
  const planned = new Map(computePlanMinutes(toEnginePlan({ ...plan, games: others })).players.map((p) => [p.playerId, p.totalSeconds]));
  return [...ids].sort((a, b) => (planned.get(a) ?? 0) - (planned.get(b) ?? 0));
}
