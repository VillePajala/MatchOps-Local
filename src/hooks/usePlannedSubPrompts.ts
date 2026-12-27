/**
 * Playing-Time Planner — the live "planned subs" block in the timer overlay.
 *
 * Reads the planned sub schedule for the current game and, as the match clock
 * advances, returns the GROUP of planned subs that is due now (every sub planned
 * for the same moment, e.g. six changes at half-time, is one group). A group is
 * due from its time for DUE_WINDOW_SECONDS of match clock - long enough to make
 * the change, and the whole break for a half-time change, because the clock
 * stands still then. After that it clears (review R13: an overdue block that
 * stayed up all period read as a change still to make) and the next group ahead
 * of the clock is shown instead, marked not due, or nothing after the last one
 * (onboarding v3, D3c).
 *
 * A pure function of the clock and the schedule - advisory only. It never touches
 * the field, records nothing and keeps no state of its own. (The card's "Make
 * the sub" (C5) is the coach's own explicit action: only then is the field read
 * and changed, by fieldSubstitution.applyPlannedPairs, whose skip rules make it
 * safe to press again after a reload.)
 * - No dismissal: the block simply moves on when the next group falls due. Stored
 *   dismissals used to resurface or vanish wrongly after a resume. The coach's
 *   "Done ✓" (plannedClockAlertLevel) only quiets the clock colour; the caller
 *   keeps it in memory for the open game and never stores it.
 * - No check against the discs on the field: coaches do not move discs during play,
 *   so the field keeps showing the starting line-up. Suppressing a sub whose
 *   incoming player "is already on the field" hid every sub that brings a starter
 *   back, and any disc-based rule guesses wrong when the discs don't follow the game.
 */

import { useState, useEffect, useMemo } from 'react';
import { getGameSubs, waitingPositionLabels, type PlannedGameSub } from '@/utils/playtimePlanner/gameSubs';
import logger from '@/utils/logger';
import { playerShortNames } from '@/utils/gamePlayerList';
import type { Player } from '@/types';
import type { PlannedPair } from '@/utils/fieldSubstitution';

/**
 * Every planned sub due at one moment of the match, split by what really
 * happens on the touchline:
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
  /** Display names of the players coming on from the bench. */
  inNames: string[];
  /** Display names of the players going to the bench (empty slots contribute none). */
  outNames: string[];
  /** The same players by their short (disc) names, in the same order - see playerShortNames. */
  inShortNames: string[];
  outShortNames: string[];
  /** Display names of the players who stay on and change position, in plan order. */
  swapNames: string[];
  swapShortNames: string[];
  /**
   * The group's planned rows by player id, in plan order (position swaps
   * included): what "Make the sub" carries out on the field (C5). An out-player
   * who no longer resolves is null.
   */
  pairs: PlannedPair[];
}

/** The group the timer shows, and whether its time has come. */
export interface PlannedSubPrompt extends PlannedSubGroup {
  /**
   * True from the group's time until the next group falls due (shown amber);
   * false for the first group while it is still ahead of the clock (quiet).
   */
  due: boolean;
}

export interface UsePlannedSubPromptsResult {
  /**
   * The planned change to show: the latest group due now (`due: true`), or
   * otherwise the next group ahead of the clock (`due: false`). Null when
   * nothing is due and nothing is left ahead.
   */
  current: PlannedSubPrompt | null;
  /** How many earlier groups are also due now (changes planned seconds apart). */
  overdueEarlier: number;
  /**
   * Whether the game has a planned sub schedule at all (any group, past or
   * ahead): the timer shows the plan, not the interval sub timer, by default.
   * Null while the schedule is still loading, so neither flashes up first.
   */
  hasPlan: boolean | null;
  /** Time of the first group still ahead of the clock (null when none is). */
  nextAheadSeconds: number | null;
  /**
   * Incoming player id -> the position their next planned change puts them in
   * (waitingPositionLabels). The sideline disc's position tag reads this, so
   * it follows the plan when swapped players carry their changes along. Same
   * Map instance until an entry actually changes, so the field does not
   * repaint every second of the clock.
   */
  waitingPositions: ReadonlyMap<string, string>;
}

/**
 * How far ahead of a planned group the clock turns orange - the same minute
 * the interval sub timer warns ahead of its reminder (useGameSessionReducer).
 */
export const PLANNED_WARNING_SECONDS = 60;

/**
 * The big clock's colour for the planned subs (owner, option B): orange from
 * PLANNED_WARNING_SECONDS before the next group, red while a group is due (its
 * DUE_WINDOW_SECONDS - which never runs out during a break, the clock stands
 * still), back to normal when the window ends or as soon as the coach marks
 * that group done ("Done ✓" on the block). A done group neither warns nor
 * turns red again.
 *
 * Pure: `isDone(time)` is the caller's acknowledgement for the group at that
 * time. Nothing here changes the field or the plan.
 */
export function plannedClockAlertLevel(
  prompts: Pick<UsePlannedSubPromptsResult, 'current' | 'nextAheadSeconds'>,
  timeElapsedInSeconds: number,
  isDone: (timeSeconds: number) => boolean,
): 'none' | 'warning' | 'due' {
  const { current, nextAheadSeconds } = prompts;
  if (current?.due && !isDone(current.timeSeconds)) return 'due';
  if (
    nextAheadSeconds !== null &&
    nextAheadSeconds - timeElapsedInSeconds <= PLANNED_WARNING_SECONDS &&
    !isDone(nextAheadSeconds)
  ) {
    return 'warning';
  }
  return 'none';
}

/** Rank for "the more urgent colour wins" when two alerts meet. */
const ALERT_RANK = { none: 0, warning: 1, due: 2 } as const;

/**
 * The clock colour when the interval sub timer and the plan both speak: the
 * more urgent of the two wins (red over orange over normal), so neither can
 * hide the other's reminder.
 */
export function mostUrgentAlert(
  a: 'none' | 'warning' | 'due',
  b: 'none' | 'warning' | 'due',
): 'none' | 'warning' | 'due' {
  return ALERT_RANK[a] >= ALERT_RANK[b] ? a : b;
}

/**
 * How long a group stays due, in match-clock seconds after its time. While the
 * clock is stopped (a break) it does not run out.
 */
export const DUE_WINDOW_SECONDS = 60;

const NO_SUBS: PlannedGameSub[] = [];

/** Key prefix of the per-game dismissals the old prompt kept in sessionStorage. */
const LEGACY_DISMISSED_PREFIX = 'matchops_dismissed_sub_prompts_';

/** Removes the dismissal keys the old prompt left behind (it never cleaned them up). */
function clearLegacyDismissals(): void {
  try {
    const stale: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(LEGACY_DISMISSED_PREFIX)) stale.push(key);
    }
    stale.forEach((key) => sessionStorage.removeItem(key));
  } catch {
    // Session storage unavailable - nothing to clean.
  }
}

/**
 * Groups the due subs by time. A sub whose incoming player no longer resolves
 * (deleted from the roster after the game was created) is skipped - a line reading
 * "player_171..._abc" helps nobody - and a group left with nobody coming on is dropped.
 */
export function groupDueSubs(
  subs: PlannedGameSub[],
  timeElapsedInSeconds: number,
  players: Player[],
): PlannedSubGroup[] {
  return groupSubs(subs.filter((s) => s.timeSeconds <= timeElapsedInSeconds), players);
}

/**
 * Groups subs by time (any time), resolving names; see groupDueSubs for the
 * rules. Within a group, a player named both as coming on and as going off is
 * a position change (see PlannedSubGroup): they move to `swap` and leave the
 * in and out lists, which then hold only the real bench <-> field changes.
 */
export function groupSubs(subs: PlannedGameSub[], players: Player[]): PlannedSubGroup[] {
  const nameById = new Map(players.map((p) => [p.id, p.name]));
  const shortById = playerShortNames(players);
  const byTime = new Map<number, { inIds: string[]; outIds: string[]; pairs: PlannedPair[] }>();
  for (const s of subs) {
    if (!nameById.has(s.inPlayerId)) continue;
    const ids = byTime.get(s.timeSeconds) ?? { inIds: [], outIds: [], pairs: [] };
    ids.inIds.push(s.inPlayerId);
    const outId = s.outPlayerId && nameById.has(s.outPlayerId) ? s.outPlayerId : null;
    if (outId) ids.outIds.push(outId);
    ids.pairs.push({ inPlayerId: s.inPlayerId, outPlayerId: outId });
    byTime.set(s.timeSeconds, ids);
  }
  const name = (id: string) => nameById.get(id) as string;
  const short = (id: string) => shortById.get(id) ?? name(id);
  const groups: PlannedSubGroup[] = [];
  for (const [timeSeconds, { inIds, outIds, pairs }] of byTime) {
    const outSet = new Set(outIds);
    const inSet = new Set(inIds);
    // Plan order, each player once: the in-list order first, as the rows run.
    const swapIds = [...new Set(inIds.filter((id) => outSet.has(id)))];
    const swapSet = new Set(swapIds);
    const realIn = [...new Set(inIds.filter((id) => !swapSet.has(id)))];
    const realOut = [...new Set(outIds.filter((id) => !inSet.has(id)))];
    groups.push({
      timeSeconds,
      inNames: realIn.map(name),
      outNames: realOut.map(name),
      inShortNames: realIn.map(short),
      outShortNames: realOut.map(short),
      swapNames: swapIds.map(name),
      swapShortNames: swapIds.map(short),
      pairs,
    });
  }
  return groups.sort((a, b) => a.timeSeconds - b.timeSeconds);
}

/**
 * @param gameId               the current game's id (null when no game is loaded)
 * @param timeElapsedInSeconds the match clock
 * @param players              roster used to resolve player ids to names
 * @param refreshKey           bump to force a re-read of the stored schedule for the
 *                             same game (e.g. after re-applying an edited plan). The
 *                             store isn't reactive, so without this the loaded subs
 *                             stay stale until the game id changes.
 */
export function usePlannedSubPrompts(
  gameId: string | null,
  timeElapsedInSeconds: number,
  players: Player[],
  refreshKey = 0,
): UsePlannedSubPromptsResult {
  // Loaded subs are stamped with the game they belong to. The memo treats a mismatch
  // as empty, so a game change takes effect immediately (no stale block) without any
  // synchronous setState in the effect.
  const [loaded, setLoaded] = useState<{ gameId: string; subs: PlannedGameSub[] } | null>(null);

  useEffect(() => {
    clearLegacyDismissals();
  }, []);

  useEffect(() => {
    if (!gameId) return;
    let active = true;
    getGameSubs(gameId)
      .then((subs) => {
        if (active) setLoaded({ gameId, subs });
      })
      .catch((err) => {
        logger.error('[usePlannedSubPrompts] Failed to load planned subs (non-fatal):', err);
        if (active) setLoaded({ gameId, subs: [] });
      });
    return () => {
      active = false;
    };
  }, [gameId, refreshKey]);

  const currentSubs = loaded && loaded.gameId === gameId ? loaded.subs : NO_SUBS;
  // Keyed by content, not identity: rebuilt only when a tag really changes.
  const waitingKey = [...waitingPositionLabels(currentSubs, timeElapsedInSeconds, DUE_WINDOW_SECONDS)]
    .map(([id, label]) => `${id}\u0000${label}`)
    .join('\u0001');
  const waitingPositions = useMemo<ReadonlyMap<string, string>>(
    () => new Map(waitingKey ? waitingKey.split('\u0001').map((e) => e.split('\u0000') as [string, string]) : []),
    [waitingKey],
  );

  return useMemo<UsePlannedSubPromptsResult>(() => {
    const ready = !gameId || (loaded !== null && loaded.gameId === gameId);
    const subs = loaded && loaded.gameId === gameId ? loaded.subs : [];
    const groups = groupSubs(subs, players);
    const hasPlan = ready ? subs.length > 0 : null;
    const due = groups.filter(
      (g) => g.timeSeconds <= timeElapsedInSeconds && timeElapsedInSeconds < g.timeSeconds + DUE_WINDOW_SECONDS,
    );
    const upcoming = groups.find((g) => g.timeSeconds > timeElapsedInSeconds);
    const nextAheadSeconds = upcoming ? upcoming.timeSeconds : null;
    if (due.length > 0) {
      return {
        current: { ...due[due.length - 1], due: true },
        overdueEarlier: due.length - 1,
        hasPlan,
        nextAheadSeconds,
        waitingPositions,
      };
    }
    return {
      current: upcoming ? { ...upcoming, due: false } : null,
      overdueEarlier: 0,
      hasPlan,
      nextAheadSeconds,
      waitingPositions,
    };
  }, [loaded, gameId, timeElapsedInSeconds, players, waitingPositions]);
}
