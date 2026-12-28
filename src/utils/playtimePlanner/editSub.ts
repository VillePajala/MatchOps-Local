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
import { changeInTheWay, stintOccupantBefore, tryGiveStintToPlayer, withoutNoopChanges } from './swap';
import { gameTotalSeconds, type PlanGame, type PlanSub } from './types';

/**
 * Why the planner's own rules refuse a change for a player.
 * - `comesOnLater`: an empty ("?") change for someone due on elsewhere later.
 *   Nobody to swap with, so another minute or player is the way out.
 * - `inTwoPlaces`: the same, but the plan already has them in two positions.
 * - `playsElsewhere`: the two players can be swapped instead.
 */
export type StintRefusal =
  | { reason: 'minuteTaken'; minute: number; playerId: string | null }
  | { reason: 'comesOnLater'; minute: number; playerId: string }
  | { reason: 'inTwoPlaces'; conflict: SimultaneityConflict; playerId: string }
  | { reason: 'playsElsewhere'; playerId: string | null };

/** Why an edit cannot be saved. */
export type SubEditBlock =
  /** The minute is at or past the final whistle. */
  | { reason: 'afterEnd'; endMinute: number }
  /** The position already has another change at that minute. */
  | { reason: 'minuteTaken'; by: PlanSub }
  /** The player (null = "nobody") already holds the position then. */
  | { reason: 'alreadyHere'; playerId: string | null }
  /** The planner's own rules refuse it (the player would be in two places). */
  | { reason: 'refused'; refusal: StintRefusal };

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

/** The refusal for giving the change `sub` to `playerId` (tryGiveStintToPlayer said no). */
export function giveRefusal(game: PlanGame, sub: PlanSub, playerId: string | null): StintRefusal {
  if (sub.inPlayerId === null && playerId) {
    const engine = toEngineGame(game);
    const later = engine.slots
      .filter((slot) => slot.slotId !== sub.slotId)
      .flatMap((slot) => computeSlotSegments(engine, slot.slotId))
      .filter((seg) => seg.playerId === playerId && seg.startSeconds > sub.timeSeconds)
      .sort((a, b) => a.startSeconds - b.startSeconds)[0];
    if (later) return { reason: 'comesOnLater', minute: Math.round(later.startSeconds / 60), playerId };
    const conflict = findSimultaneityConflicts(game).find(
      (c) => c.playerId === playerId && c.overlapEndSeconds > sub.timeSeconds,
    );
    if (conflict) return { reason: 'inTwoPlaces', conflict, playerId };
  }
  return { reason: 'playsElsewhere', playerId };
}

/** The refusal for moving the change `subId` to `slotId` (moveStintToSlot said no). */
export function moveRefusal(game: PlanGame, subId: string, slotId: string): StintRefusal {
  const there = changeInTheWay(game, subId, slotId);
  if (there) return { reason: 'minuteTaken', minute: Math.round(there.timeSeconds / 60), playerId: there.inPlayerId };
  return { reason: 'playsElsewhere', playerId: game.subs.find((s) => s.id === subId)?.inPlayerId ?? null };
}

type Translate = (key: string, fallback: string, options: Record<string, unknown>) => string;

/** "X is in two positions at once (35–38')". */
export function overlapText(
  t: Translate,
  conflict: SimultaneityConflict,
  nameOf: (id: string | null) => string,
): string {
  return t(
    'playtimePlanner.subSheet.overlap',
    "{{player}} is in two positions at once ({{from}}–{{to}}'). Edit the other sub too.",
    {
      player: nameOf(conflict.playerId),
      // Word joiners: "35–38'" never breaks at the dash.
      from: `${Math.floor(conflict.overlapStartSeconds / 60)}\u2060`,
      to: `\u2060${Math.ceil(conflict.overlapEndSeconds / 60)}`,
    },
  );
}

/** The refusal in the coach's words: one wording for the sheet and the field. */
export function refusalText(
  t: Translate,
  refusal: StintRefusal,
  nameOf: (id: string | null) => string,
): string {
  const player = nameOf(refusal.playerId);
  switch (refusal.reason) {
    case 'minuteTaken':
      return t(
        'playtimePlanner.subSheet.minuteTaken',
        "This position already has a sub at {{minute}}' ({{player}}). Pick another minute.",
        { minute: refusal.minute, player },
      );
    case 'comesOnLater':
      return t(
        'playtimePlanner.subSheet.comesOnLater',
        "{{player}} comes on in another position at {{minute}}'. Pick another minute or player.",
        { minute: refusal.minute, player },
      );
    case 'inTwoPlaces':
      return overlapText(t, refusal.conflict, nameOf);
    default:
      return t(
        'playtimePlanner.lineup.promoteBlocked',
        '{{player}} already plays in another position then. Swap the players instead.',
        { player },
      );
  }
}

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
    return blocked({ reason: 'refused', refusal: giveRefusal(moved, moved.subs.find((s) => s.id === subId)!, edit.playerId) });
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
