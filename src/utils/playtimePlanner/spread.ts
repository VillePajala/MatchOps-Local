/**
 * Playing-Time Planner — how even a plan is, in the coach's terms.
 *
 * The gap is read between OUTFIELD players: somebody who is in goal all the
 * time they are at the games plays the whole match because of the position, so
 * counting them would call every plan uneven. A player who shares the goal, or
 * keeps in one game of several, is compared like everybody else, goal minutes
 * included.
 */

import { toEngineGame } from './adapter';
import { computeSlotSegments } from './minutes';
import { gameTotalSeconds, type PlanGame, type PlaytimePlan } from './types';

export interface PlanSpread {
  /** Least and most planned seconds among the outfield players (null: nobody to compare). */
  outfield: { minSeconds: number; maxSeconds: number } | null;
  /** Who is in goal all the time they attend, with their planned seconds. */
  fullTimeKeepers: { playerId: string; seconds: number }[];
}

/** max - min, 0 when there is nobody to compare. */
export const spreadGapSeconds = (spread: PlanSpread): number =>
  spread.outfield ? spread.outfield.maxSeconds - spread.outfield.minSeconds : 0;

/**
 * @param compare Whose minutes may set the LOW end. By default everybody with
 *   at least one attended game; the suggestion leaves out players who miss a
 *   game of the day, whose total is smaller for that reason.
 */
export function planSpread(
  plan: Pick<PlaytimePlan, 'players' | 'games'>,
  compare: 'everyone' | 'fullAttendance' = 'everyone',
): PlanSpread {
  const seconds = new Map<string, number>();
  const goal = new Map<string, number>();
  const attended = new Map<string, number>();
  let games = 0;
  /** How long the games last that each player attends. */
  const length = new Map<string, number>();
  for (const game of plan.games) {
    if (!game.included) continue;
    games += 1;
    const absent = new Set(game.absentIds ?? []);
    for (const { id } of plan.players) {
      if (absent.has(id)) continue;
      attended.set(id, (attended.get(id) ?? 0) + 1);
      length.set(id, (length.get(id) ?? 0) + gameTotalSeconds(game));
    }
    const engineGame = toEngineGame(game);
    for (const { slotId } of engineGame.slots) {
      for (const seg of computeSlotSegments(engineGame, slotId)) {
        if (seg.playerId === null) continue;
        const d = seg.endSeconds - seg.startSeconds;
        seconds.set(seg.playerId, (seconds.get(seg.playerId) ?? 0) + d);
        if (slotId === 'gk') goal.set(seg.playerId, (goal.get(seg.playerId) ?? 0) + d);
      }
    }
  }

  const coming = plan.players.map((p) => p.id).filter((id) => (attended.get(id) ?? 0) > 0);
  const isFullTimeKeeper = (id: string) => (length.get(id) ?? 0) > 0 && (goal.get(id) ?? 0) >= (length.get(id) ?? 0);
  const fullTimeKeepers = coming
    .filter(isFullTimeKeeper)
    .map((playerId) => ({ playerId, seconds: seconds.get(playerId) ?? 0 }));
  const outfield = coming.filter((id) => !isFullTimeKeeper(id));
  if (outfield.length === 0) return { outfield: null, fullTimeKeepers };
  const everyGame = outfield.filter((id) => attended.get(id) === games);
  const low = compare === 'fullAttendance' && everyGame.length > 0 ? everyGame : outfield;
  const of = (id: string) => seconds.get(id) ?? 0;
  return {
    outfield: { minSeconds: Math.min(...low.map(of)), maxSeconds: Math.max(...outfield.map(of)) },
    fullTimeKeepers,
  };
}

/** The distinct moments of one game's planned changes, ascending. */
export const subMoments = (game: Pick<PlanGame, 'subs'>): number[] =>
  [...new Set(game.subs.map((s) => s.timeSeconds))].sort((a, b) => a - b);
