/**
 * Playing-Time Planner — editing (and removing) one planned change.
 *
 * The sub sheet's edit mode shows what saving would give BEFORE it is saved,
 * and the plan update then applies the very same result - both come from
 * `editPlannedSub`, so the coach never gets something the sheet did not say.
 *
 * Ground rule: an edit never loses or duplicates another change without naming
 * it. Every other change keeps its id, position and minute; whatever else has
 * to move (a whole-game swap, a change that would do nothing any more) is
 * reported in the result.
 *
 * Pure, one game at a time: other games of the plan are never touched.
 */

import { toEngineGame } from './adapter';
import { findSimultaneityConflicts, type SimultaneityConflict } from './conflicts';
import { computeSlotSegments } from './minutes';
import { findSubAtMinute, removeSub } from './subs';
import { stintOccupantBefore, tryGiveStintToPlayer, withoutNoopChanges } from './swap';
import { gameTotalSeconds, type PlanGame, type PlanSub } from './types';

/** Why an edit cannot be saved. */
export type SubEditBlock =
  /** The minute is at or past the final whistle. */
  | { reason: 'afterEnd'; endMinute: number }
  /** The position already has another change at that minute. */
  | { reason: 'minuteTaken'; by: PlanSub }
  /** The player (null = "nobody") already holds the position then. */
  | { reason: 'alreadyHere'; playerId: string | null }
  /** The planner's own rules refuse it (the player would be in two places). */
  | { reason: 'refused'; playerId: string | null };

export interface SubEditResult {
  /** The game after saving; the SAME object when the edit changes nothing or is blocked. */
  game: PlanGame;
  block: SubEditBlock | null;
  /**
   * The chosen player plays elsewhere, so the two swap their whole games.
   * `laterMinute` is set when the chosen player is not on yet at the change's
   * minute but comes on elsewhere at this later minute.
   */
  swap: { playerId: string; otherId: string; laterMinute: number | null } | null;
  /** An empty ("?") change took a player off another position, left open. */
  leavesOpen: string | null;
  /** Other changes that would bring on whoever is already there: they go. */
  dropped: PlanSub[];
  /** A player in two positions at once that this edit causes, or that touches this position. */
  overlap: SimultaneityConflict | null;
}

const conflictKey = (c: SimultaneityConflict): string =>
  [c.playerId, c.slotIdA, c.slotIdB, c.overlapStartSeconds, c.overlapEndSeconds].join('|');

/** When a player who is not on at the change's minute first comes on elsewhere after it; null when they are on. */
const laterArrival = (game: PlanGame, playerId: string, sub: PlanSub): number | null => {
  const engine = toEngineGame(game);
  const own = engine.slots
    .filter((slot) => slot.slotId !== sub.slotId)
    .flatMap((slot) => computeSlotSegments(engine, slot.slotId))
    .filter((seg) => seg.playerId === playerId && seg.endSeconds > sub.timeSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds);
  const first = own[0];
  return first && first.startSeconds > sub.timeSeconds ? Math.round(first.startSeconds / 60) : null;
};

/** The game's changes that are not in `next` any more, except `subId`. */
const droppedSubs = (game: PlanGame, next: PlanGame, subId: string): PlanSub[] => {
  const kept = new Set(next.subs.map((s) => s.id));
  return game.subs.filter((s) => s.id !== subId && !kept.has(s.id)).sort((a, b) => a.timeSeconds - b.timeSeconds);
};

/**
 * Change WHEN one planned change happens and WHO it brings on, as one step.
 *
 * - The minute first: the other changes keep theirs, so moving past a later
 *   change only turns the order.
 * - Then the player, by the planner's own rule (tryGiveStintToPlayer): someone
 *   who plays elsewhere at the same time swaps whole games with the change's
 *   present player.
 * - A change left bringing on the player who is already there is dropped.
 *
 * Returns `null` when the change is not in the game (any more).
 */
export function editPlannedSub(
  game: PlanGame,
  subId: string,
  edit: { minute: number; playerId: string | null },
): SubEditResult | null {
  const sub = game.subs.find((s) => s.id === subId);
  if (!sub) return null;
  const unchanged = { game, swap: null, leavesOpen: null, dropped: [], overlap: null };
  const blocked = (block: SubEditBlock): SubEditResult => ({ ...unchanged, block });

  const at = edit.minute * 60;
  const end = gameTotalSeconds(game);
  if (at >= end) return blocked({ reason: 'afterEnd', endMinute: Math.round(end / 60) });
  const by = findSubAtMinute(game.subs.filter((s) => s.id !== subId), sub.slotId, at);
  if (by) return blocked({ reason: 'minuteTaken', by });

  // An untouched minute keeps its exact seconds (imported plans may have them).
  const sameTime = Math.round(sub.timeSeconds / 60) === edit.minute;
  const moved: PlanGame = sameTime
    ? game
    : { ...game, subs: game.subs.map((s) => (s.id === subId ? { ...s, timeSeconds: at } : s)) };
  if (stintOccupantBefore(moved, subId) === edit.playerId) {
    return blocked({ reason: 'alreadyHere', playerId: edit.playerId });
  }

  const samePlayer = sub.inPlayerId === edit.playerId;
  let given: PlanGame | null = moved;
  if (!samePlayer) given = edit.playerId === null ? null : tryGiveStintToPlayer(moved, subId, edit.playerId);
  const next = given && withoutNoopChanges(given, game);
  // The edited change itself must survive with what was asked for.
  if (!next || next.subs.find((s) => s.id === subId)?.inPlayerId !== edit.playerId) {
    return blocked({ reason: 'refused', playerId: edit.playerId });
  }

  let swap: SubEditResult['swap'] = null;
  let leavesOpen: string | null = null;
  if (!samePlayer && edit.playerId && given) {
    // Anything beyond the change's own player: the whole-game swap, or the
    // position an empty change took its player from.
    const before = new Map(moved.subs.map((s) => [s.id, s.inPlayerId]));
    const othersTouched =
      given.startingSlots.some(
        (s) => (game.startingSlots.find((o) => o.slotId === s.slotId)?.playerId ?? null) !== s.playerId,
      ) || given.subs.some((s) => s.id !== subId && before.get(s.id) !== s.inPlayerId);
    if (othersTouched && sub.inPlayerId) {
      swap = { playerId: edit.playerId, otherId: sub.inPlayerId, laterMinute: laterArrival(moved, edit.playerId, { ...sub, timeSeconds: sameTime ? sub.timeSeconds : at }) };
    } else if (othersTouched) {
      leavesOpen = edit.playerId;
    }
  }

  const known = new Set(findSimultaneityConflicts(game).map(conflictKey));
  const overlap =
    findSimultaneityConflicts(next).find(
      (c) => !known.has(conflictKey(c)) || c.slotIdA === sub.slotId || c.slotIdB === sub.slotId,
    ) ?? null;
  return { game: next, block: null, swap, leavesOpen, dropped: droppedSubs(game, next, subId), overlap };
}

/**
 * Remove one planned change. A change after it that would then bring on
 * whoever is already there does nothing any more and goes with it; `removed`
 * lists every change taken out, earliest first, so the coach can be told.
 */
export function removePlannedSub(game: PlanGame, subId: string): { game: PlanGame; removed: PlanSub[] } {
  const sub = game.subs.find((s) => s.id === subId);
  if (!sub) return { game, removed: [] };
  const next = withoutNoopChanges({ ...game, subs: removeSub(game.subs, subId) }, game);
  const removed = [sub, ...droppedSubs(game, next, subId)].sort((a, b) => a.timeSeconds - b.timeSeconds);
  return { game: next, removed };
}

/**
 * The minute a NEW change opens at: the usual one (half-time) when the
 * position is free then, else 5' after its last change, or the free minute
 * nearest to that. Never on top of a change that is already there while the
 * game has a free minute.
 */
export function openingMinute(game: PlanGame, slotId: string, usual: number, maxMinute: number): number {
  const clamp = (m: number) => Math.min(maxMinute, Math.max(1, m));
  const taken = new Set(game.subs.filter((s) => s.slotId === slotId).map((s) => Math.round(s.timeSeconds / 60)));
  if (!taken.has(clamp(usual))) return clamp(usual);
  const from = clamp(Math.max(...taken) + 5);
  for (let d = 0; d <= maxMinute; d++) {
    if (from - d >= 1 && !taken.has(from - d)) return from - d;
    if (from + d <= maxMinute && !taken.has(from + d)) return from + d;
  }
  return from;
}
