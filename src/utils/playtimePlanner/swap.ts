/**
 * Playing-Time Planner — whole-game player swap.
 *
 * "Swap Timo and Tapio" trades the two players' ENTIRE timelines within one
 * game: every kickoff slot and every substitution row that names either player
 * swaps to the other. Nothing else about the schedule (slots, minutes, order)
 * moves. This is the one-action fix for re-casting roles that previously took
 * hand-editing the lineup and each sub row separately:
 *
 *   Timo starts #7, Sauli subs in at 25'; Tapio plays AM all game.
 *   swap(Timo, Tapio)  -> Tapio starts #7 (out at 25'), Timo plays AM all game.
 *   swap(Sauli, Tapio) -> Tapio subs in at 25', Sauli plays AM all game.
 *
 * Swapping with a player who appears nowhere in the game degrades to
 * "replace A with B everywhere" (A ends up unplaced) - intentionally useful.
 * The operation is a permutation of ids, so it can never create a duplicate
 * starting assignment.
 */

import type { PlanGame, PlanSub } from './types';
import { assignPlayerToSlot, ensureStartingSlots } from './lineup';
import { toEngineGame } from './adapter';
import { computeSlotSegments } from './minutes';
import { addOrReplaceSub, findSubAtMinute, generateSubId } from './subs';
import { findSimultaneityConflicts } from './conflicts';

/** Swap every appearance of two players within one game (pure). */
export function swapPlayersInGame(game: PlanGame, aId: string, bId: string): PlanGame {
  if (aId === bId) return game;
  const swap = (id: string | null): string | null =>
    id === aId ? bId : id === bId ? aId : id;
  return {
    ...game,
    startingSlots: ensureStartingSlots(game).map((s) => ({ ...s, playerId: swap(s.playerId) })),
    subs: game.subs.map((s) => ({ ...s, inPlayerId: swap(s.inPlayerId) })),
  };
}

/**
 * Put a player into a position at kickoff (tap a position, then a player) so
 * that NO player is ever in two slots at once (review R13, live repro: tap the
 * starter Otso, then the bench player Aatos who comes on at 15' -> Aatos was
 * left both starting in #1 and coming on in #5).
 *
 * - A position someone holds: the two players swap their whole games
 *   (swapPlayersInGame), so the placed player's planned changes go with the
 *   player they replace and nothing overlaps.
 * - An empty position: the player starts there. Any planned change that would
 *   bring them on elsewhere while they are still on the pitch here now brings
 *   nobody on ("?"): whoever was there still comes off at that minute, so
 *   nobody overstays into their own later change; a later return after they
 *   come off is kept.
 * - `null` clears the position.
 */
export function placePlayerInSlot(game: PlanGame, slotId: string, playerId: string | null): PlanGame {
  const slots = ensureStartingSlots(game);
  const occupant = slots.find((s) => s.slotId === slotId)?.playerId ?? null;
  if (playerId === null) return { ...game, startingSlots: assignPlayerToSlot(slots, slotId, null) };
  if (occupant === playerId) return game;
  if (occupant) return swapPlayersInGame(game, occupant, playerId);
  return withoutNoopChanges(
    withoutOverlaps({ ...game, startingSlots: assignPlayerToSlot(slots, slotId, playerId) }, playerId),
    game,
  );
}

/**
 * Promote a planned incomer to the kickoff starter of the position their stint
 * is in (tap the stint, then that position's kickoff spot). Entries keep their
 * slot and time; only who fills them changes:
 *
 * - Kickoff spot held by someone else: the two trade those two entries - the
 *   incomer starts, the former starter takes the stint (no "?" gap).
 * - Kickoff spot empty: the incomer starts there and the stint row goes (it
 *   would only bring them on for themselves).
 *
 * Returns `null` (nothing changes) when the promotion would leave a gap or put
 * the player in two places at once: the incomer already STARTS in another
 * position (moving them would empty that kickoff spot - audit bug 4), or they
 * are planned on elsewhere while they would now be on here. The caller tells
 * the coach to swap the players instead.
 */
export function promoteSubToStarter(game: PlanGame, subId: string): PlanGame | null {
  const stint = game.subs.find((s) => s.id === subId);
  const incomer = stint?.inPlayerId ?? null;
  if (!stint || !incomer) return null;
  const slots = ensureStartingSlots(game);
  const startsElsewhere = slots.some((s) => s.slotId !== stint.slotId && s.playerId === incomer);
  if (startsElsewhere) return null;
  const starter = slots.find((s) => s.slotId === stint.slotId)?.playerId ?? null;
  if (starter === incomer) return null;
  // A change that then does nothing (the new starter's own later return in
  // this position, or "?" into a position already open) is dropped.
  const next: PlanGame = withoutNoopChanges(
    {
      ...game,
      startingSlots: slots.map((s) => (s.slotId === stint.slotId ? { ...s, playerId: incomer } : s)),
      subs: starter
        ? game.subs.map((s) => (s.id === subId ? { ...s, inPlayerId: starter } : s))
        : game.subs.filter((s) => s.id !== subId),
    },
    game,
  );
  return findSimultaneityConflicts(next).length > findSimultaneityConflicts(game).length ? null : next;
}

/**
 * Empty the planned changes that would put `playerId` on in two slots at once:
 * each such change now brings nobody on ("?"). The change itself stays, so
 * whoever held that position still comes off at its minute - deleting it
 * would keep them on past it, into their own later change elsewhere.
 */
function withoutOverlaps(game: PlanGame, playerId: string): PlanGame {
  let current = game;
  // Each pass removes one sub row, so this ends within subs.length passes.
  for (let pass = 0; pass <= game.subs.length; pass++) {
    const engine = toEngineGame(current);
    const own = engine.slots
      .flatMap((slot) => computeSlotSegments(engine, slot.slotId))
      .filter((seg) => seg.playerId === playerId)
      .sort((a, b) => a.startSeconds - b.startSeconds);
    const clash = own.find((seg, i) => i > 0 && own.slice(0, i).some((prev) => seg.startSeconds < prev.endSeconds));
    if (!clash) return current;
    const row = current.subs.find(
      (s) => s.slotId === clash.slotId && s.inPlayerId === playerId && s.timeSeconds === clash.startSeconds,
    );
    if (!row) return current; // not something a sub row did - leave it to the conflict banner
    current = { ...current, subs: current.subs.map((s) => (s.id === row.id ? { ...s, inPlayerId: null } : s)) };
  }
  return current;
}

/**
 * Who holds a stint's position just before its minute (the starter, or the
 * last earlier change into that position). Handing the stint to that player
 * would change nothing.
 */
export function stintOccupantBefore(game: PlanGame, subId: string): string | null {
  const stint = game.subs.find((s) => s.id === subId);
  if (!stint) return null;
  let occupant = ensureStartingSlots(game).find((s) => s.slotId === stint.slotId)?.playerId ?? null;
  [...game.subs]
    .filter((s) => s.slotId === stint.slotId && s.id !== stint.id && s.timeSeconds < stint.timeSeconds)
    .sort((a, b) => a.timeSeconds - b.timeSeconds)
    .forEach((s) => {
      occupant = s.inPlayerId;
    });
  return occupant;
}

/** Ids of the planned changes that do nothing (see withoutNoopChanges). */
const noopChangeIds = (game: PlanGame): Set<string> => {
  const ids = new Set<string>();
  ensureStartingSlots(game).forEach((slot) => {
    let holder = slot.playerId;
    game.subs
      .filter((s) => s.slotId === slot.slotId)
      .sort((a, b) => a.timeSeconds - b.timeSeconds)
      .forEach((s) => {
        if (s.inPlayerId === holder) ids.add(s.id);
        else holder = s.inPlayerId;
      });
  });
  return ids;
};

/**
 * Drop the planned changes an edit turned into do-nothing ones: a change
 * bringing on the player who already holds that position at that moment (or
 * "?" into a position already open). They would still show on the field as a
 * change. Changes that already did nothing in `before` are left alone.
 */
export function withoutNoopChanges(game: PlanGame, before?: PlanGame): PlanGame {
  const kept = before ? noopChangeIds(before) : new Set<string>();
  const drop = [...noopChangeIds(game)].filter((id) => !kept.has(id));
  if (drop.length === 0) return game;
  return { ...game, subs: game.subs.filter((s) => !drop.includes(s.id)) };
}

/** Seconds each player is on the pitch in one game. */
const playerSeconds = (game: PlanGame): Map<string, number> => {
  const engine = toEngineGame(game);
  const out = new Map<string, number>();
  engine.slots
    .flatMap((slot) => computeSlotSegments(engine, slot.slotId))
    .forEach((seg) => {
      if (seg.playerId) out.set(seg.playerId, (out.get(seg.playerId) ?? 0) + seg.endSeconds - seg.startSeconds);
    });
  return out;
};

/**
 * The change that already brings a player on in `slotId` at the minute of
 * `subId`, or undefined. A "?" change there is not one: it is waiting for a
 * player.
 */
export function changeInTheWay(game: PlanGame, subId: string, slotId: string): PlanSub | undefined {
  const stint = game.subs.find((s) => s.id === subId);
  if (!stint || stint.slotId === slotId) return undefined;
  const there = findSubAtMinute(game.subs, slotId, stint.timeSeconds);
  return there?.inPlayerId ? there : undefined;
}

/**
 * Move one planned change to another position (tap a stint, then another
 * position's empty kickoff spot): the incomer now comes on THERE at the same
 * minute.
 *
 * - The old position keeps its change, bringing nobody on ("?"): whoever was
 *   on there still comes off at that minute, so nobody overstays into their
 *   own later change elsewhere.
 * - In the new position it is one change per minute: a "?" already planned
 *   there at that minute now brings this player on.
 *
 * Returns `null` (nothing changes) when a change there already brings a player
 * on at that minute (changeInTheWay: never replaced silently), or when the move
 * would put a player in two places at once or leave someone who plays now with
 * no minutes at all. `moveRefusal` gives the reason for the coach.
 */
export function moveStintToSlot(game: PlanGame, subId: string, slotId: string): PlanGame | null {
  const stint = game.subs.find((s) => s.id === subId);
  if (!stint || stint.slotId === slotId) return game;
  if (changeInTheWay(game, subId, slotId)) return null;
  const left = game.subs.map((s) => (s.id === subId ? { ...s, inPlayerId: null } : s));
  const subs = addOrReplaceSub(left, {
    id: generateSubId(),
    slotId,
    timeSeconds: stint.timeSeconds,
    inPlayerId: stint.inPlayerId,
  });
  const next = withoutNoopChanges({ ...game, subs }, game);
  if (findSimultaneityConflicts(next).length > findSimultaneityConflicts(game).length) return null;
  const after = playerSeconds(next);
  for (const [id, seconds] of playerSeconds(game)) {
    if (seconds > 0 && !after.get(id)) return null;
  }
  return next;
}

/**
 * Give one planned stint (a sub row: "at T, `playerId` comes into this slot")
 * to a player picked from the bench strip - a true bench player, or someone
 * already in this game (a starter, a player re-entering after coming off, or
 * another incomer). Also fills a "?" stint with a player tapped on the field.
 *
 * Rule (owner, 2026-12): replacing WHO comes on never moves the change - the
 * stint keeps its slot and its minute; only the incoming player differs.
 * Rule (owner, 2026-12-05: field taps always swap): when BOTH taps are
 * players on the pitch (a stint's incomer and a field player), the field
 * swaps the two players' whole games (swapPlayersInGame) in either tap
 * order - this function is only for the bench lists and the "?" stint.
 *
 * - The new player can take the stint without ever being in two slots at once
 *   (a true bench player, or a starter who has already come off): only the
 *   stint's player changes, nothing else in the game moves.
 * - The new player would then be in two slots at once (still on elsewhere at
 *   T, or due on elsewhere while this stint has them on): the two players
 *   SWAP their entries for the whole game (swapPlayersInGame) - each takes the
 *   other's kickoff slot and incoming sub rows, every row keeping its slot and
 *   minute. Live repro: Toor on at LM at 20', Petrus plays CDM all game;
 *   giving the LM stint to Petrus gives "LM: Roope | 20' Petrus" and
 *   "CDM: Toor (all game)" - never a new sub at CDM.
 * - A stint that brought nobody on ("?") has no one to swap with: the new
 *   player MOVES at T (their stint elsewhere ends then, or - if they were due
 *   on elsewhere at that very minute - that change now brings nobody on) and
 *   the position they leave stays open ("?") for the coach to fill.
 *
 * Returns `null` (nothing changes) when the result would put a player in two
 * places at once that the plan did not already have (a "?" stint for a player
 * due on elsewhere LATER); the caller tells the coach. A change that would
 * then do nothing (the player already holds the position) is dropped.
 */
export function tryGiveStintToPlayer(game: PlanGame, subId: string, playerId: string): PlanGame | null {
  const stint = game.subs.find((s) => s.id === subId);
  if (!stint || stint.inPlayerId === playerId) return game;
  // Already on there just before the change: handing it to them changes nothing.
  if (stintOccupantBefore(game, subId) === playerId) return game;
  const at = stint.timeSeconds;
  const next: PlanGame = {
    ...game,
    subs: game.subs.map((s) => (s.id === subId ? { ...s, inPlayerId: playerId } : s)),
  };
  const engine = toEngineGame(next);
  // The stint's own segment: the one in its slot that starts at its minute
  // with the new player (how long they stay on here).
  const own = computeSlotSegments(engine, stint.slotId).find(
    (seg) => seg.playerId === playerId && seg.startSeconds === at,
  );
  const elsewhere = engine.slots
    .filter((slot) => slot.slotId !== stint.slotId)
    .flatMap((slot) => computeSlotSegments(engine, slot.slotId))
    .filter((seg) => seg.playerId === playerId);
  const end = own?.endSeconds ?? at;
  const clashes = elsewhere.some((seg) => seg.startSeconds < end && at < seg.endSeconds);
  let out: PlanGame;
  if (!clashes) out = next;
  else if (stint.inPlayerId) out = swapPlayersInGame(game, stint.inPlayerId, playerId);
  else {
    // Nobody to swap with: the player moves here at T and leaves an open spot.
    // On there at T includes arriving there AT T (their own change at that minute).
    const onAtT = elsewhere.find((seg) => seg.startSeconds <= at && at < seg.endSeconds);
    if (!onAtT) return null; // only a later clash: they cannot be in both
    const arriving =
      onAtT.startSeconds === at
        ? next.subs.find((s) => s.slotId === onAtT.slotId && s.inPlayerId === playerId && s.timeSeconds === at)
        : undefined;
    out = arriving
      ? { ...next, subs: next.subs.map((s) => (s.id === arriving.id ? { ...s, inPlayerId: null } : s)) }
      : { ...next, subs: [...next.subs, { id: generateSubId(), slotId: onAtT.slotId, timeSeconds: at, inPlayerId: null }] };
  }
  out = withoutNoopChanges(out, game);
  return findSimultaneityConflicts(out).length > findSimultaneityConflicts(game).length ? null : out;
}

/** tryGiveStintToPlayer, keeping the game unchanged when it is refused. */
export function giveStintToPlayer(game: PlanGame, subId: string, playerId: string): PlanGame {
  return tryGiveStintToPlayer(game, subId, playerId) ?? game;
}
