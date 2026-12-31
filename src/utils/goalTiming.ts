/**
 * Goals with no clock time ("Kirjaa tulos": a match recorded afterwards).
 *
 * Such a goal is stored with `time: 0` and `timeUnknown: true`. The cloud has
 * no column for the flag, so a round trip keeps the 0 and drops the flag; a
 * live goal is never logged at 0 s (the clock has not run), so time 0 alone is
 * read the same way. Every output reads goals through these helpers so none of
 * them shows "0'" or "00:00" for a goal whose minute nobody knows, and all of
 * them list goals in one order.
 */

import type { GameEvent } from '@/types';

const isGoalEvent = (e: Pick<GameEvent, 'type'>): boolean => e.type === 'goal' || e.type === 'opponentGoal';

/** A goal or opponent goal whose minute is not known. Other event types are never untimed. */
export function isUntimedEvent(e: Pick<GameEvent, 'type' | 'time' | 'timeUnknown'>): boolean {
  if (!isGoalEvent(e)) return false;
  return e.timeUnknown === true || !(e.time > 0);
}

/** Whether any goal of the game has no time (Taso and per-period splits drop the split). */
export function hasUntimedGoal(events: readonly GameEvent[] | undefined): boolean {
  return (events ?? []).some(isUntimedEvent);
}

/**
 * The one goal order: timed events by clock time, then untimed ones in the
 * order they were recorded. Stable, and returns a new array.
 */
export function orderEventsByTime<T extends GameEvent>(events: readonly T[]): T[] {
  return events
    .map((e, index) => ({ e, index, untimed: isUntimedEvent(e) }))
    .sort((a, b) => {
      if (a.untimed !== b.untimed) return a.untimed ? 1 : -1;
      if (!a.untimed && a.e.time !== b.e.time) return a.e.time - b.e.time;
      return a.index - b.index;
    })
    .map(({ e }) => e);
}
