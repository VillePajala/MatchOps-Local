/**
 * The Practice Card (harjoituskortti) as pure helpers: the harjoitteet's clock
 * times from the session's start, which one is on now, the simple timer, the
 * turn inside a groups part (A: the next harjoite; B / C: the rotation),
 * each coach's own view of a groups part (#7 / #10), attendance (four
 * statuses only; optional since iteration 1, #3) and the re-split of the
 * groups from the players who are here. Used by PracticeCard and the Training
 * tab's session list. Plan: docs/03-active-plans/training-planner-plan.md,
 * sections 5 and 13.
 */

import { partDrillStarts, rotationSchedule, splitIntoGroups } from './sessionBuilder';
import {
  TRAINING_LIMITS,
  blockMinutes,
  type AttendanceEntry,
  type AttendanceStatus,
  type GroupsBlock,
  type TrainingBlock,
} from './types';
import { formatClock } from '@/utils/localeFormat';

export { blockMinutes };

// ---------------------------------------------------------------------------
// Clock times
// ---------------------------------------------------------------------------

const MINUTES_PER_DAY = 24 * 60;

/** "17:30" -> 1050; anything else -> null. */
export function clockToMinutes(time: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** 1050 -> "17.30" (fi) / "17:30" (en), for show (wraps past midnight). */
export function minutesToClock(total: number): string {
  const m = ((Math.round(total) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const pad = (n: number) => String(n).padStart(2, '0');
  return formatClock(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`);
}

export interface TimelineEntry {
  block: TrainingBlock;
  /** Minutes from the session's start. */
  startMinute: number;
  endMinute: number;
  /** Clock times, only when the session has a start time. */
  startClock?: string;
  endClock?: string;
}

/** The blocks in order with their minutes from the start and, with a start time, their clock times. */
export function sessionTimeline(blocks: readonly TrainingBlock[], startTime: string): TimelineEntry[] {
  const start = clockToMinutes(startTime);
  let at = 0;
  return blocks.map((block) => {
    const startMinute = at;
    at += blockMinutes(block);
    return {
      block,
      startMinute,
      endMinute: at,
      ...(start === null ? {} : { startClock: minutesToClock(start + startMinute), endClock: minutesToClock(start + at) }),
    };
  });
}

/**
 * The block on now by the clock: the session is today, has a start time and
 * `now` falls inside a block. Otherwise null (before, after, or no time).
 */
export function blockIndexByClock(
  timeline: readonly TimelineEntry[],
  session: { date: string; startTime: string },
  today: string,
  nowMinuteOfDay: number,
): number | null {
  const start = clockToMinutes(session.startTime);
  if (start === null || session.date !== today) return null;
  const minute = nowMinuteOfDay - start;
  const index = timeline.findIndex((e) => minute >= e.startMinute && minute < e.endMinute);
  return index === -1 ? null : index;
}

// ---------------------------------------------------------------------------
// The block timer (start / next block / stop). Time comes from timestamps, so
// a phone that sleeps or a tab in the background never loses time.
// ---------------------------------------------------------------------------

export interface PracticeTimer {
  /** The block being run (index into the session's blocks). */
  blockIndex: number;
  /** When it started (epoch ms). */
  startedAt: number;
  /** When the whole run started (epoch ms; r5). Absent on a timer from an older version: `startedAt` then. */
  runStartedAt?: number;
  /** Seconds added to this block with "+1 min" (r5); reset on the next block. */
  extraSeconds?: number;
  /** Blocks finished so far (r5: the summary's "5/5 done" and its checks). */
  done?: number[];
  /**
   * How a plan with a rasti section is run (owner 2026-12-18, the start question):
   * 'rasti' = the rasti view with the rotation; absent / 'flow' = every harjoite in order.
   */
  mode?: 'flow' | 'rasti';
}

export const startTimer = (now: number): PracticeTimer => ({ blockIndex: 0, startedAt: now, runStartedAt: now, done: [] });

/** The next block, started now; null after the last block (the session is over). */
export function nextBlock(timer: PracticeTimer, blockCount: number, now: number): PracticeTimer | null {
  const next = timer.blockIndex + 1;
  return next < blockCount ? { blockIndex: next, startedAt: now } : null;
}

export interface TimerStatus {
  blockIndex: number;
  elapsedSeconds: number;
  /** Seconds left in the block; negative when it runs over. */
  remainingSeconds: number;
  /** Groups parts: the turn (0-based) - model A the harjoite, B / C the rotation. */
  round: number | null;
  /** Groups parts: seconds until the next turn (null on the last one). */
  secondsToRotation: number | null;
}

export function timerStatus(timer: PracticeTimer, blocks: readonly TrainingBlock[], now: number): TimerStatus | null {
  const block = blocks[timer.blockIndex];
  if (!block) return null;
  const elapsedSeconds = Math.max(0, Math.floor((now - timer.startedAt) / 1000));
  const remainingSeconds = blockMinutes(block) * 60 + (timer.extraSeconds ?? 0) - elapsedSeconds;
  if (block.type !== 'groups' || block.drills.length === 0) {
    return { blockIndex: timer.blockIndex, elapsedSeconds, remainingSeconds, round: null, secondsToRotation: null };
  }
  const round = partRoundAt(block, elapsedSeconds);
  const starts = turnStarts(block);
  const isLast = round >= block.drills.length - 1;
  return {
    blockIndex: timer.blockIndex,
    elapsedSeconds,
    remainingSeconds,
    round,
    secondsToRotation: isLast ? null : starts[round + 1] * 60 - elapsedSeconds,
  };
}

/** Each turn's start minute in a groups part (A: the harjoitteet's own lengths; B / C: the rotation). */
function turnStarts(block: Pick<GroupsBlock, 'model' | 'drills' | 'rotationMinutes'>): number[] {
  return block.model === 'same' ? partDrillStarts(block) : block.drills.map((_, i) => i * block.rotationMinutes);
}

/** The turn a groups part is on after `elapsedSeconds` (stays on the last one when it runs over). */
export function partRoundAt(block: Pick<GroupsBlock, 'model' | 'drills' | 'rotationMinutes'>, elapsedSeconds: number): number {
  const rounds = block.drills.length;
  if (rounds === 0) return 0;
  if (block.model !== 'same' && block.rotationMinutes <= 0) return 0;
  const minute = elapsedSeconds / 60;
  const starts = turnStarts(block);
  let round = 0;
  for (let i = 0; i < rounds; i++) if (minute >= starts[i]) round = i;
  return round;
}

// ---------------------------------------------------------------------------
// Each coach's own view of a groups part (owner 2026-12-06, #7 / #10)
// ---------------------------------------------------------------------------

/**
 * What one coach does in a groups part:
 * - same (A): the groups they lead; each does the harjoitteet 1 -> 2 -> 3.
 * - rotate (B): the pistes they run, and for each the groups coming, turn by turn.
 * - coachMoves (C): the groups they lead, and each group's route of pistes.
 * Null when the coach has no group or piste in this part.
 */
export type CoachPartView =
  | { model: 'same'; groupIndexes: number[] }
  | { model: 'rotate'; pistes: { pisteIndex: number; groupsByTurn: number[] }[] }
  | { model: 'coachMoves'; routes: { groupIndex: number; pistesByTurn: number[] }[] };

export function coachPartView(block: GroupsBlock, coachId: string): CoachPartView | null {
  if (block.model === 'rotate') {
    const schedule = rotationSchedule(block);
    const pistes = block.drills
      .map((d, pisteIndex) => ({ d, pisteIndex }))
      .filter(({ d }) => d.coachIds.includes(coachId))
      .map(({ pisteIndex }) => ({
        pisteIndex,
        groupsByTurn: schedule.map((r) => r.stationOfGroup.indexOf(pisteIndex)),
      }));
    return pistes.length > 0 ? { model: 'rotate', pistes } : null;
  }
  const groupIndexes = block.groups.map((g, i) => (g.coachIds.includes(coachId) ? i : -1)).filter((i) => i !== -1);
  if (groupIndexes.length === 0) return null;
  if (block.model === 'same') return { model: 'same', groupIndexes };
  const schedule = rotationSchedule(block);
  return {
    model: 'coachMoves',
    routes: groupIndexes.map((groupIndex) => ({ groupIndex, pistesByTurn: schedule.map((r) => r.stationOfGroup[groupIndex]) })),
  };
}

/** The coaches who have a group or a piste in any groups part of these blocks (for the card's "Näytä" choice). */
export function partCoachIds(blocks: readonly TrainingBlock[]): string[] {
  const ids = new Set<string>();
  for (const b of blocks) {
    if (b.type !== 'groups') continue;
    for (const d of b.drills) d.coachIds.forEach((id) => ids.add(id));
    for (const g of b.groups) g.coachIds.forEach((id) => ids.add(id));
  }
  return [...ids];
}

/** 125 -> "2:05", -30 -> "-0:30". */
export function formatSeconds(seconds: number): string {
  const sign = seconds < 0 ? '-' : '';
  const s = Math.abs(Math.trunc(seconds));
  return `${sign}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * When the timer should buzz (owner 2026-12-04): a change of turn inside a
 * groups part, and the end of a block (its time runs out). Compares the
 * status of the previous tick with this one, so each moment buzzes once and
 * opening the card mid-block buzzes nothing.
 */
export function timerSignal(prev: TimerStatus | null, next: TimerStatus | null): 'rotation' | 'blockEnd' | null {
  if (!prev || !next || prev.blockIndex !== next.blockIndex) return null;
  if (prev.remainingSeconds > 0 && next.remainingSeconds <= 0) return 'blockEnd';
  if (prev.round !== null && next.round !== null && next.round > prev.round) return 'rotation';
  return null;
}

// ---------------------------------------------------------------------------
// Attendance. Stored: present / absent / late / excused (plan Q6). Shown and
// set (owner 2026-12-04): only two states, Paikalla / Poissa. A stored 'late'
// shows as Paikalla (they came), 'excused' as Poissa. Everyone starts present;
// a player with no entry is present.
// ---------------------------------------------------------------------------

/** The two states the card shows and sets. */
export type CardAttendance = 'present' | 'absent';

/** Here = present or late (late players came). */
export function isHere(status: AttendanceStatus): boolean {
  return status === 'present' || status === 'late';
}

export const attendanceStatusOf = (attendance: readonly AttendanceEntry[], playerId: string): AttendanceStatus =>
  attendance.find((a) => a.playerId === playerId)?.status ?? 'present';

/** A stored status as the card shows it: late -> Paikalla, excused -> Poissa. */
export const cardAttendance = (status: AttendanceStatus): CardAttendance => (isHere(status) ? 'present' : 'absent');

/** One tap toggles Paikalla <-> Poissa (a stored late / excused flips to the other state). */
export const toggledAttendance = (status: AttendanceStatus): CardAttendance =>
  cardAttendance(status) === 'present' ? 'absent' : 'present';

/**
 * The attendance after one player's status changes. Marking anyone records
 * the whole roster (everyone not yet marked as present), so the session keeps
 * who was on the team that day and the list shows "11/14". Entries of players
 * no longer on the roster are kept (they were part of that day).
 */
export function setAttendance(
  attendance: readonly AttendanceEntry[],
  rosterIds: readonly string[],
  playerId: string,
  status: AttendanceStatus,
): AttendanceEntry[] {
  const known = new Map(attendance.map((a) => [a.playerId, a.status]));
  known.set(playerId, status);
  const ids = [...new Set([...rosterIds, ...attendance.map((a) => a.playerId), playerId])];
  return ids.slice(0, TRAINING_LIMITS.ATTENDANCE_MAX).map((id) => ({ playerId: id, status: known.get(id) ?? 'present' }));
}


/** "11/14" for the session list: null until attendance has been taken. */
export function attendanceSummary(attendance: readonly AttendanceEntry[]): { here: number; total: number } | null {
  if (attendance.length === 0) return null;
  return { here: attendance.filter((a) => isHere(a.status)).length, total: attendance.length };
}

/** Paikalla / Poissa over the roster (no entry = present; late counts as present, excused as absent). */
export function attendanceCounts(
  attendance: readonly AttendanceEntry[],
  rosterIds: readonly string[],
): Record<CardAttendance, number> {
  const counts: Record<CardAttendance, number> = { present: 0, absent: 0 };
  for (const id of rosterIds) counts[cardAttendance(attendanceStatusOf(attendance, id))] += 1;
  return counts;
}

/**
 * "Jaa uudelleen paikalla olevista": the part's groups split again from the
 * players who are here only (the players away are left out of every group).
 * Names, coaches and levels stay.
 */
export function regroupFromPresent(block: GroupsBlock, hereIds: readonly string[]): GroupsBlock {
  const split = splitIntoGroups(hereIds, Math.max(1, block.groups.length));
  return { ...block, groups: block.groups.map((g, i) => ({ ...g, playerIds: split[i] ?? [] })) };
}
