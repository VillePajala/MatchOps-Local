/**
 * Playing-Time Planner — per-game lineup helpers (Phase 1, PR 1.3).
 *
 * Turns a game's formation into concrete on-field slots and manages the starting
 * assignment of roster players to those slots. Pure and UI-agnostic so the field
 * view and its tests share exactly one source of truth for slot geometry and the
 * "a player can only hold one slot" rule.
 *
 * Slot ids are stable within a game: `gk` for the goalkeeper, `s0..sN-1` for the
 * formation's field positions in preset order. These are the same ids the minutes
 * engine (`minutes.ts`) reads via `startingSlots`/`subs`.
 */

import { getPresetById } from '@/config/formationPresets';
import { gameTotalSeconds, type PlanGame, type PlanSlotAssignment, type PlaytimePlan } from './types';

/** Goalkeeper placement on the field (near own goal), relX/relY in [0,1]. */
export const GK_SLOT = { relX: 0.5, relY: 0.92 } as const;

/** A concrete on-field slot: an id plus where its disc sits on the pitch. */
export interface FieldSlot {
  slotId: string;
  relX: number;
  relY: number;
  isGoalie: boolean;
}

/**
 * The on-field slots for a game's formation: goalkeeper first, then the
 * formation preset's field positions. An unknown/empty formation yields just
 * the goalkeeper slot.
 */
export function getGameSlots(formationId: string): FieldSlot[] {
  const slots: FieldSlot[] = [
    { slotId: 'gk', relX: GK_SLOT.relX, relY: GK_SLOT.relY, isGoalie: true },
  ];
  const preset = getPresetById(formationId);
  if (preset) {
    preset.positions.forEach((pos, i) => {
      slots.push({ slotId: `s${i}`, relX: pos.relX, relY: pos.relY, isGoalie: false });
    });
  }
  return slots;
}

/**
 * Align a game's stored `startingSlots` to its formation's slots: one entry per
 * slot, preserving existing assignments by slotId and filling the rest with null.
 * Drops stale entries whose slot no longer exists (e.g. after a formation change).
 */
export function ensureStartingSlots(game: PlanGame): PlanSlotAssignment[] {
  const byId = new Map(game.startingSlots.map((s) => [s.slotId, s.playerId]));
  return getGameSlots(game.formationId).map((slot) => ({
    slotId: slot.slotId,
    playerId: byId.get(slot.slotId) ?? null,
  }));
}

/**
 * Assign a player to a slot (or clear it with `null`). A player can only hold one
 * slot per game, so assigning them somewhere new vacates any slot they held.
 */
export function assignPlayerToSlot(
  slots: PlanSlotAssignment[],
  slotId: string,
  playerId: string | null,
): PlanSlotAssignment[] {
  return slots.map((s) => {
    if (s.slotId === slotId) return { ...s, playerId };
    if (playerId !== null && s.playerId === playerId) return { ...s, playerId: null };
    return s;
  });
}

/**
 * Empty ONE position completely: its kickoff starter AND every sub scheduled
 * into it ("empty a field" - the per-slot Clear).
 */
export function clearSlotSchedule(
  game: PlanGame,
  slotId: string,
): Pick<PlanGame, 'startingSlots' | 'subs'> {
  return {
    startingSlots: ensureStartingSlots(game).map((s) =>
      s.slotId === slotId ? { ...s, playerId: null } : s,
    ),
    subs: game.subs.filter((s) => s.slotId !== slotId),
  };
}

/** Empty EVERY position: all starters and the whole sub schedule. */
export function clearAllPlacements(game: PlanGame): Pick<PlanGame, 'startingSlots' | 'subs'> {
  return {
    startingSlots: ensureStartingSlots(game).map((s) => ({ ...s, playerId: null })),
    subs: [],
  };
}

/** Player ids from the roster not currently holding a slot in this lineup. */
export function benchPlayerIds(
  rosterIds: string[],
  slots: PlanSlotAssignment[],
): string[] {
  const assigned = new Set(
    slots.map((s) => s.playerId).filter((id): id is string => id !== null),
  );
  return rosterIds.filter((id) => !assigned.has(id));
}

/**
 * Change a game's formation. Players keep their slot by id where the slot
 * still exists (gk, s0…); kickoff assignments and planned subs for slots the
 * new formation does not have are dropped (undo restores them). Removing rows
 * can never put a player in two places at once, so a valid plan stays valid.
 */
export function changeGameFormation(game: PlanGame, formationId: string): PlanGame {
  const next = { ...game, formationId };
  const slotIds = new Set(getGameSlots(formationId).map((slot) => slot.slotId));
  return {
    ...next,
    startingSlots: ensureStartingSlots(next),
    subs: game.subs.filter((sub) => slotIds.has(sub.slotId)),
  };
}

/**
 * What Auto-fill would place now: every empty position paired with a free
 * player, in roster order. The goalkeeper is filled last, so nobody is turned
 * into the keeper while an outfield position is still open. Free = not
 * starting, not absent, and not due to come on in this game (placing them would
 * drop their planned change). Empty = nothing to fill, or nobody to fill it with.
 */
export function autoFillPlacements(
  game: PlanGame,
  rosterIds: string[],
): { slotId: string; playerId: string }[] {
  const assignments = ensureStartingSlots(game);
  const totalSeconds = gameTotalSeconds(game);
  const taken = new Set<string | null>([
    ...(game.absentIds ?? []),
    ...game.subs.filter((s) => s.timeSeconds < totalSeconds).map((s) => s.inPlayerId),
  ]);
  const free = benchPlayerIds(rosterIds, assignments).filter((id) => !taken.has(id));
  const empty = assignments.filter((a) => !a.playerId).map((a) => a.slotId);
  return [...empty.filter((id) => id !== 'gk'), ...empty.filter((id) => id === 'gk')]
    .slice(0, free.length)
    .map((slotId, i) => ({ slotId, playerId: free[i] }));
}

/** Who is in goal in this game, in order of appearance (the starter first). */
export function gameKeepers(game: PlanGame): string[] {
  const starter = ensureStartingSlots(game).find((s) => s.slotId === 'gk')?.playerId ?? null;
  const later = game.subs
    .filter((s) => s.slotId === 'gk')
    .sort((a, b) => a.timeSeconds - b.timeSeconds)
    .map((s) => s.inPlayerId);
  return [...new Set([starter, ...later].filter((id): id is string => id !== null))];
}

/** The last suggestion chose whoever is in goal now: nobody picked them by hand. */
export function keepersAreSuggested(game: PlanGame): boolean {
  const own = game.suggestedKeepers;
  if (!own) return false;
  const now = gameKeepers(game);
  return own.length === now.length && own.every((id, i) => id === now[i]);
}

/**
 * After something that is not a choice of keeper (an absence, a replaced
 * player): whoever fills the goal now is as little hand-picked as the one
 * before. A hand-picked keeper who is still there stays hand-picked; when none
 * of them is, nobody has picked the new one.
 */
export function carryKeeperChoice(before: PlanGame, after: PlanGame): PlanGame {
  const was = gameKeepers(before);
  const now = gameKeepers(after);
  const nobodyPicked = keepersAreSuggested(before) || !now.some((id) => was.includes(id));
  return nobodyPicked ? { ...after, suggestedKeepers: now } : after;
}

/**
 * After the coach's own edit: a keeper it put in goal is hand-picked from now
 * on, also when it happens to be the one the suggestion had chosen. An edit
 * that says itself who chose the keepers is left as it is.
 */
export function noteKeeperPick(before: PlanGame | undefined, after: PlanGame): PlanGame {
  if (!before || before === after || before.suggestedKeepers !== after.suggestedKeepers) return after;
  const was = gameKeepers(before);
  const now = gameKeepers(after);
  const same = was.length === now.length && was.every((id, i) => id === now[i]);
  return same ? after : { ...after, suggestedKeepers: [] };
}

/** `noteKeeperPick` for every game of an edited plan. */
export function noteKeeperPicks(before: PlaytimePlan, after: PlaytimePlan): PlaytimePlan {
  if (before === after || before.id !== after.id) return after;
  const old = new Map(before.games.map((g) => [g.id, g]));
  const games = after.games.map((g) => noteKeeperPick(old.get(g.id), g));
  return games.every((g, i) => g === after.games[i]) ? after : { ...after, games };
}
