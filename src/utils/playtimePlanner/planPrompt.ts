/**
 * The planned changes as the big timer shows them: which moment its change
 * card holds, who comes on and goes off, and the colour of the clock.
 *
 * Worked out from the groups of planLayer and from nothing else, so the timer
 * and the boxes on the field always agree on what is made, late and next.
 * Pure and advisory: it never touches the field or the clock.
 *
 * @module planPrompt
 * @category Utils
 */

import { playerShortNames } from '@/utils/gamePlayerList';
import type { PlannedPair } from '@/utils/fieldSubstitution';
import type { Player, SubAlertLevel } from '@/types';
import type { PlanGroup, PlanTurnStatus } from './planLayer';

/**
 * Every open change of one moment of the match, split by what really happens
 * on the touchline:
 *
 * - in / out: changes between the bench and the field.
 * - swap: players who are on the field before AND after the moment and only
 *   change position. In the plan data a position swap is two sub rows whose
 *   players appear on both sides (Väinö on for Onni at one position, Onni on
 *   for Väinö at another), and a chain (A on for B, B on for C elsewhere)
 *   makes B such a player. Listing them under both "on" and "off" read as if
 *   they left the pitch, so they get a line of their own.
 */
export interface PlannedSubGroup {
  timeSeconds: number;
  /** `late` has come and is not made; `next` is in its last minute; `planned` is further ahead. */
  status: PlanTurnStatus;
  /** Display names of the players coming on from the bench. */
  inNames: string[];
  /** Display names of the players going to the bench (empty places contribute none). */
  outNames: string[];
  /** The same players by their short (disc) names, in the same order - see playerShortNames. */
  inShortNames: string[];
  outShortNames: string[];
  /** Display names of the players who stay on and change position, in plan order. */
  swapNames: string[];
  swapShortNames: string[];
}

/** What the timer shows of the plan. */
export interface PlanPrompt {
  /** The latest moment that is late, else the next one ahead; null when nothing is left. */
  current: PlannedSubGroup | null;
  /** What "Make the sub" carries out for `current`, as the players stand now (PlanGroup.pairs). */
  pairs: PlannedPair[];
  /** The planned subs that carries out, by id: those of `current` and any earlier one made along with them. */
  subIds: string[];
  /** How many earlier moments are late as well ("+n earlier"). */
  earlier: number;
  /** The clock: red (`due`) while anything is late, orange in the last minute before the next. */
  alertLevel: SubAlertLevel;
}

export const NO_PROMPT: PlanPrompt = { current: null, pairs: [], subIds: [], earlier: 0, alertLevel: 'none' };

/** One group with its players' names, each player listed once. */
export function nameGroup(group: PlanGroup, players: readonly Player[]): PlannedSubGroup {
  const nameById = new Map(players.map((p) => [p.id, p.name]));
  const shortById = playerShortNames([...players]);
  const moves = [...group.changes, ...group.along];
  const inIds = [...new Set(moves.map((c) => c.inPlayerId))].filter((id) => nameById.has(id));
  const outIds = [...new Set(moves.map((c) => c.outPlayerId))].filter(
    (id): id is string => id !== null && nameById.has(id),
  );
  const swapIds = inIds.filter((id) => outIds.includes(id));
  const realIn = inIds.filter((id) => !swapIds.includes(id));
  const realOut = outIds.filter((id) => !swapIds.includes(id));
  const name = (id: string) => nameById.get(id)!;
  const short = (id: string) => shortById.get(id) ?? name(id);
  return {
    timeSeconds: group.timeSeconds,
    status: group.status,
    inNames: realIn.map(name),
    outNames: realOut.map(name),
    inShortNames: realIn.map(short),
    outShortNames: realOut.map(short),
    swapNames: swapIds.map(name),
    swapShortNames: swapIds.map(short),
  };
}

/** The timer's view of the open groups (earliest first, as planLayer gives them). */
export function planPrompt(groups: readonly PlanGroup[], players: readonly Player[]): PlanPrompt {
  const late = groups.filter((g) => g.status === 'late');
  const group = late.at(-1) ?? groups[0];
  if (!group) return NO_PROMPT;
  return {
    current: nameGroup(group, players),
    pairs: group.pairs,
    subIds: [...group.changes, ...group.along].flatMap((c) => (c.id === null ? [] : [c.id])),
    earlier: Math.max(0, late.length - 1),
    alertLevel: late.length > 0 ? 'due' : group.status === 'next' ? 'warning' : 'none',
  };
}

/** Rank for "the more urgent colour wins" when two alerts meet. */
const ALERT_RANK = { none: 0, warning: 1, due: 2 } as const;

/**
 * The clock colour when the interval sub timer and the plan both speak: the
 * more urgent of the two wins (red over orange over normal), so neither can
 * hide the other's reminder.
 */
export function mostUrgentAlert(a: SubAlertLevel, b: SubAlertLevel): SubAlertLevel {
  return ALERT_RANK[a] >= ALERT_RANK[b] ? a : b;
}
