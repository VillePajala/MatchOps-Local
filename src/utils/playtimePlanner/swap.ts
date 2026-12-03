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

import type { PlanGame } from './types';
import { assignPlayerToSlot, ensureStartingSlots } from './lineup';
import { toEngineGame } from './adapter';
import { computeSlotSegments } from './minutes';
import { generateSubId } from './subs';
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
 *   bring them on elsewhere while they are still on the pitch here is dropped
 *   (whoever was there stays on); a later return after they come off is kept.
 * - `null` clears the position.
 */
export function placePlayerInSlot(game: PlanGame, slotId: string, playerId: string | null): PlanGame {
  const slots = ensureStartingSlots(game);
  const occupant = slots.find((s) => s.slotId === slotId)?.playerId ?? null;
  if (playerId === null) return { ...game, startingSlots: assignPlayerToSlot(slots, slotId, null) };
  if (occupant === playerId) return game;
  if (occupant) return swapPlayersInGame(game, occupant, playerId);
  return withoutOverlaps({ ...game, startingSlots: assignPlayerToSlot(slots, slotId, playerId) }, playerId);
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
  const next: PlanGame = {
    ...game,
    startingSlots: slots.map((s) => (s.slotId === stint.slotId ? { ...s, playerId: incomer } : s)),
    subs: starter
      ? game.subs.map((s) => (s.id === subId ? { ...s, inPlayerId: starter } : s))
      : game.subs.filter((s) => s.id !== subId),
  };
  return findSimultaneityConflicts(next).length > findSimultaneityConflicts(game).length ? null : next;
}

/** Drop the planned changes that would put `playerId` on in two slots at once. */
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
    current = { ...current, subs: current.subs.filter((s) => s.id !== row.id) };
  }
  return current;
}

/**
 * Give one planned stint (a sub row: "at T, `playerId` comes into this slot")
 * to ANY player - a true bench player, or someone already in this game (a
 * starter, a player re-entering after coming off, or another incomer).
 *
 * Rule (owner, 2026-12): replacing WHO comes on never moves the change - the
 * stint keeps its slot and its minute; only the incoming player differs.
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
 *   player MOVES at T (their stint elsewhere ends then) and the position they
 *   leave stays open ("?") for the coach to fill.
 *
 * A swap is a permutation of ids, so it never creates an overlap that was not
 * already in the plan; any pre-existing one stays for the conflict banner.
 */
export function giveStintToPlayer(game: PlanGame, subId: string, playerId: string): PlanGame {
  const stint = game.subs.find((s) => s.id === subId);
  if (!stint || stint.inPlayerId === playerId) return game;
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
  if (!clashes) return next;
  if (stint.inPlayerId) return swapPlayersInGame(game, stint.inPlayerId, playerId);
  // Nobody to swap with: the player moves here at T and leaves an open spot.
  const onAtT = elsewhere.find((seg) => seg.startSeconds < at && at < seg.endSeconds);
  if (!onAtT) return next; // only a later clash - left to the conflict banner
  return {
    ...next,
    subs: [...next.subs, { id: generateSubId(), slotId: onAtT.slotId, timeSeconds: at, inPlayerId: null }],
  };
}
