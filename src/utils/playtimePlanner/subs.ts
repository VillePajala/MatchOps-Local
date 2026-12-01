/**
 * Playing-Time Planner — substitution helpers (Phase 1, PR 1.4).
 *
 * A game's `subs` schedule who comes on and when. Each sub, at `timeSeconds`,
 * hands its `slotId` to `inPlayerId` (whoever held it comes off) - the exact
 * shape the minutes engine (`minutes.ts`) walks. These helpers are pure so the
 * UI and tests agree on the default swap time and on who is eligible to come on.
 */

import type { PlanGame, PlanSub } from './types';

/**
 * Default time for a swap: the start of the second half for a two-period game,
 * otherwise the midpoint of a single-period game. In seconds from kickoff.
 */
export function defaultSubTimeSeconds(game: PlanGame): number {
  const periodSec = Math.max(0, game.periodMinutes) * 60;
  const periods = Math.max(0, game.numberOfPeriods);
  if (periods === 2) return periodSec;
  return Math.floor((periods * periodSec) / 2);
}

let subCounter = 0;
/** Generate a unique-enough id for a sub (unique within a session/render burst). */
export function generateSubId(): string {
  subCounter += 1;
  return `sub_${Date.now()}_${subCounter}_${Math.random().toString(36).slice(2, 7)}`;
}

/** Build a substitution entry. */
export function makeSub(slotId: string, inPlayerId: string, timeSeconds: number): PlanSub {
  return { id: generateSubId(), slotId, timeSeconds, inPlayerId };
}

/** Append a sub. */
export function addSub(subs: PlanSub[], sub: PlanSub): PlanSub[] {
  return [...subs, sub];
}

/** Remove a sub by id. */
export function removeSub(subs: PlanSub[], id: string): PlanSub[] {
  return subs.filter((s) => s.id !== id);
}

/** Move a scheduled sub to another slot (direct-manipulation stint move). */
export function moveSubToSlot(subs: PlanSub[], id: string, slotId: string): PlanSub[] {
  return subs.map((s) => (s.id === id ? { ...s, slotId } : s));
}

/** Change WHO a scheduled sub brings on (direct-manipulation stint edit). */
export function setSubPlayer(subs: PlanSub[], id: string, inPlayerId: string): PlanSub[] {
  return subs.map((s) => (s.id === id ? { ...s, inPlayerId } : s));
}

/*
 * The Phase-1 eligibility guards (availableSubInIds, removeSubsBringingOn)
 * are GONE by design: any player may now be scheduled into any sub, so
 * rotation patterns (two players trading a slot every 10 minutes, a starter
 * re-entering after coming off) are expressible. The one real-world rule -
 * a player cannot hold two slots during the same minutes - is validated
 * after the fact by `conflicts.ts` and FLAGGED in the UI, not blocked.
 */

/** Same planned minute (sub times are whole minutes in the UI). */
const sameMinute = (a: number, b: number): boolean => Math.round(a / 60) === Math.round(b / 60);

/**
 * Add a planned sub, keeping ONE sub per position per minute (audit bug 5).
 * Two rows into the same slot at the same minute are meaningless - the first
 * incomer plays 0 seconds but still shows on the field - so choosing "Sub…"
 * where a change already exists REPLACES who that change brings on instead of
 * stacking a second row. The existing row keeps its id, slot and time.
 */
export function addOrReplaceSub(subs: PlanSub[], sub: PlanSub): PlanSub[] {
  const existing = subs.find((s) => s.slotId === sub.slotId && sameMinute(s.timeSeconds, sub.timeSeconds));
  if (!existing) return addSub(subs, sub);
  return subs.map((s) => (s.id === existing.id ? { ...s, inPlayerId: sub.inPlayerId } : s));
}

/** The planned sub into `slotId` at the same minute as `timeSeconds`, if any. */
export function findSubAtMinute(subs: PlanSub[], slotId: string, timeSeconds: number): PlanSub | undefined {
  return subs.find((s) => s.slotId === slotId && sameMinute(s.timeSeconds, timeSeconds));
}

/**
 * Fit a game's planned sub times to a new game length (audit bug 3, owner
 * decision): every time SCALES with the length and rounds to a whole minute.
 *
 * - Same period count: half time stays half time (2×20 -> 2×10: 20' -> 10',
 *   30' -> 15').
 * - Period count changes scale over the whole game the same way: a change
 *   keeps its share of the game (2×20 -> 1×20: 20' -> 10', the middle stays
 *   the middle; 1×20 -> 2×20: 10' -> 20', the middle becomes half time).
 * - Order is kept: the scaling is monotone, so a player planned to come off
 *   before coming on elsewhere still does (no new overlaps from rounding).
 * - A change inside the game stays inside it: at least 1', at most the last
 *   whole minute before the final whistle. 0' (kickoff) stays 0'; a change at
 *   or after the old final whistle scales the same way (it stays outside).
 * - Two changes in ONE position that had different minutes never collapse onto
 *   the same minute: the later one is nudged a minute later (or, at the end of
 *   the game, the earlier one a minute earlier). Changes that already shared a
 *   minute keep sharing it. Only when a position has more changes than the new
 *   game has minutes can two land on the same minute. A nudge can, in a rare
 *   case, make a player overlap with their planned change in another position;
 *   the lineup's conflict banner flags that like any other overlap.
 *
 * Pure; returns the same array when nothing moves.
 */
export function fitSubsToLength(
  game: Pick<PlanGame, 'subs' | 'numberOfPeriods' | 'periodMinutes'>,
  next: Pick<PlanGame, 'numberOfPeriods' | 'periodMinutes'>,
): PlanSub[] {
  const oldTotal = Math.max(0, game.numberOfPeriods) * Math.max(0, game.periodMinutes) * 60;
  const newTotal = Math.max(0, next.numberOfPeriods) * Math.max(0, next.periodMinutes) * 60;
  if (oldTotal <= 0 || newTotal <= 0 || oldTotal === newTotal || game.subs.length === 0) return game.subs;

  const scaled = new Map<string, number>();
  const inside = (s: PlanSub) => s.timeSeconds > 0 && s.timeSeconds < oldTotal;
  game.subs.forEach((s) => {
    scaled.set(s.id, Math.round((s.timeSeconds * newTotal) / oldTotal / 60) * 60);
  });

  // Keep distinct minutes distinct within each position, inside the game.
  const lo = 60;
  const hi = Math.max(lo, newTotal - 60);
  const bySlot = new Map<string, PlanSub[]>();
  game.subs.filter(inside).forEach((s) => {
    const arr = bySlot.get(s.slotId) ?? [];
    arr.push(s);
    bySlot.set(s.slotId, arr);
  });
  bySlot.forEach((rows) => {
    rows.sort((a, b) => a.timeSeconds - b.timeSeconds);
    const t = rows.map((s) => Math.min(hi, Math.max(lo, scaled.get(s.id) ?? lo)));
    // Forward: a later change goes at least a minute after the one before it.
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].timeSeconds > rows[i - 1].timeSeconds && t[i] <= t[i - 1]) t[i] = t[i - 1] + 60;
    }
    // Backward: nothing past the last minute; pull earlier ones back to make room.
    for (let i = rows.length - 1; i >= 0; i--) {
      const cap =
        i === rows.length - 1
          ? hi
          : rows[i].timeSeconds < rows[i + 1].timeSeconds
            ? t[i + 1] - 60
            : t[i + 1];
      if (t[i] > cap) t[i] = cap;
      if (t[i] < lo) t[i] = lo; // no room left: share a minute rather than leave the game
    }
    rows.forEach((s, i) => scaled.set(s.id, t[i]));
  });

  let changed = false;
  const out = game.subs.map((s) => {
    const timeSeconds = scaled.get(s.id) ?? s.timeSeconds;
    if (timeSeconds === s.timeSeconds) return s;
    changed = true;
    return { ...s, timeSeconds };
  });
  return changed ? out : game.subs;
}
