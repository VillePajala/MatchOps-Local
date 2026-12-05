/**
 * Playing-Time Planner — what a tap on the planner field does.
 *
 * The field is select-and-place: tap one placement, then another. This module
 * decides, purely, what the SECOND tap means given the current selection, so
 * the field view and its tests share one rule set:
 *
 * - Two players on the pitch (kickoff spots or stints, in either order): the
 *   two swap their whole games (swapPlayersInGame). Owner, 2026-12-05: field
 *   taps always swap - the same result in either tap order, and nobody drops
 *   out of the game.
 * - A "?" stint (a change that brings nobody on) and a player on the pitch,
 *   in either order: that player fills the stint (giveStintToPlayer).
 * - A selected stint, then a player in the bench strip: that player takes the
 *   stint (giveStintToPlayer - "who comes on" changes, the change stays put).
 * - A player, then an empty kickoff spot: a kickoff player moves there
 *   (placePlayerInSlot); a stint moves to that position at its minute
 *   (moveStintToSlot), or - its OWN position's spot - the incomer is promoted
 *   to starter (promoteSubToStarter).
 * - A position selected, then a bench player: they fill it (or the first
 *   empty spot with nothing selected).
 *
 * The selected stint's player is always read from the LIVE game, so an edit
 * made while something is selected (Sub…, undo) never acts on a stale player.
 */

import type { PlanGame } from './types';
import { ensureStartingSlots } from './lineup';
import { stintOccupantBefore } from './swap';

/** A tapped placement: a position's kickoff spot, or one planned stint. */
export type FieldSelection = { type: 'slot'; slotId: string } | { type: 'sub'; slotId: string; subId: string };

/** What was tapped. */
export type FieldTap =
  | { kind: 'starter'; slotId: string }
  | { kind: 'sub'; slotId: string; subId: string }
  /** A disc in the bench strip (true bench, or "Already in this game" while a stint is selected). */
  | { kind: 'bench'; playerId: string }
  /** A disc in "Coming on as a sub". */
  | { kind: 'comingOn'; playerId: string };

/** What the tap does. Every action other than `select`/`none` clears the selection. */
export type FieldTapAction =
  | { kind: 'select'; selection: FieldSelection | null }
  | { kind: 'swap'; playerAId: string; playerBId: string }
  | { kind: 'give'; subId: string; playerId: string }
  | { kind: 'move'; subId: string; slotId: string }
  | { kind: 'promote'; subId: string; slotId: string; playerId: string }
  | { kind: 'assign'; slotId: string; playerId: string }
  | { kind: 'none' };

export interface FieldTapOptions {
  /** Where a bench tap with nothing selected goes (outfield first, keeper last). */
  firstEmptySlotId: string | null;
  /** Swapping is wired (read-only embeds have neither). */
  canSwap: boolean;
  /** Handing a stint to a player is wired. */
  canGive: boolean;
}

/** The selection as it stands in THIS game: a stint that no longer exists selects nothing. */
export function liveSelection(game: PlanGame, selection: FieldSelection | null): FieldSelection | null {
  if (selection?.type === 'sub' && !game.subs.some((s) => s.id === selection.subId)) return null;
  return selection;
}

/** The player a selection carries, read from the live game (null for an empty spot or a "?" stint). */
export function selectedPlayerOf(game: PlanGame, selection: FieldSelection | null): string | null {
  if (!selection) return null;
  if (selection.type === 'sub') return game.subs.find((s) => s.id === selection.subId)?.inPlayerId ?? null;
  return ensureStartingSlots(game).find((s) => s.slotId === selection.slotId)?.playerId ?? null;
}

/** Resolve a tap against the current selection. Pure. */
export function resolveFieldTap(
  game: PlanGame,
  rawSelection: FieldSelection | null,
  tap: FieldTap,
  opts: FieldTapOptions,
): FieldTapAction {
  const selection = liveSelection(game, rawSelection);
  const selectedPlayer = selectedPlayerOf(game, selection);
  const selectedStint = selection?.type === 'sub' ? game.subs.find((s) => s.id === selection.subId) ?? null : null;
  const selectedOpenStint = selectedStint && selectedStint.inPlayerId === null ? selectedStint : null;
  const swap = (a: string, b: string): FieldTapAction | null =>
    opts.canSwap && a !== b ? { kind: 'swap', playerAId: a, playerBId: b } : null;
  // A "?" stint filled by a player - unless they hold that position just
  // before it (that would be a change to themselves).
  const fill = (subId: string, playerId: string): FieldTapAction | null =>
    opts.canGive && stintOccupantBefore(game, subId) !== playerId ? { kind: 'give', subId, playerId } : null;

  if (tap.kind === 'starter') {
    if (selection?.type === 'slot' && selection.slotId === tap.slotId) return { kind: 'select', selection: null };
    const target = ensureStartingSlots(game).find((s) => s.slotId === tap.slotId)?.playerId ?? null;
    if (target) {
      if (selectedOpenStint) {
        const action = fill(selectedOpenStint.id, target);
        if (action) return action;
      }
      if (selectedPlayer) {
        const action = swap(selectedPlayer, target);
        if (action) return action;
      }
    } else if (selection && selectedPlayer) {
      if (selection.type === 'sub') {
        return selection.slotId === tap.slotId
          ? { kind: 'promote', subId: selection.subId, slotId: tap.slotId, playerId: selectedPlayer }
          : { kind: 'move', subId: selection.subId, slotId: tap.slotId };
      }
      return { kind: 'assign', slotId: tap.slotId, playerId: selectedPlayer };
    }
    return { kind: 'select', selection: { type: 'slot', slotId: tap.slotId } };
  }

  if (tap.kind === 'sub') {
    if (selection?.type === 'sub' && selection.subId === tap.subId) return { kind: 'select', selection: null };
    const target = game.subs.find((s) => s.id === tap.subId)?.inPlayerId ?? null;
    if (target === null && selectedPlayer) {
      // A player, then a "?" stint: they fill it (the other tap order's rule).
      const action = fill(tap.subId, selectedPlayer);
      if (action) return action;
    }
    if (target !== null && selectedOpenStint) {
      const action = fill(selectedOpenStint.id, target);
      if (action) return action;
    }
    if (target !== null && selectedPlayer) {
      const action = swap(selectedPlayer, target);
      if (action) return action;
    }
    return { kind: 'select', selection: { type: 'sub', slotId: tap.slotId, subId: tap.subId } };
  }

  if (tap.kind === 'bench') {
    if (selectedStint && opts.canGive) return { kind: 'give', subId: selectedStint.id, playerId: tap.playerId };
    const slotId = (selection?.type === 'slot' ? selection.slotId : null) ?? opts.firstEmptySlotId;
    return slotId ? { kind: 'assign', slotId, playerId: tap.playerId } : { kind: 'none' };
  }

  // Coming on as a sub: only a held position selected gives it a target (a
  // whole-game swap) - placing them at an empty spot would drop their change.
  if (selection?.type === 'slot' && selectedPlayer) return swap(selectedPlayer, tap.playerId) ?? { kind: 'none' };
  return { kind: 'none' };
}
