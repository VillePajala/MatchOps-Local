/**
 * The Practice Card (harjoituskortti) as pure helpers: the blocks' clock
 * times from the session's start, which block is on now, the simple block
 * timer, the station rotation slot, attendance (four statuses only) and the
 * re-split of the groups from the players who are here. Used by PracticeCard
 * and the Training tab's session list. Plan:
 * docs/03-active-plans/training-planner-plan.md, section 5 and Q6.
 */

import { splitIntoGroups } from './sessionBuilder';
import {
  TRAINING_LIMITS,
  type AttendanceEntry,
  type AttendanceStatus,
  type StationsBlock,
  type TrainingBlock,
} from './types';

// ---------------------------------------------------------------------------
// Clock times
// ---------------------------------------------------------------------------

const MINUTES_PER_DAY = 24 * 60;

/** "17:30" -> 1050; anything else -> null. */
export function clockToMinutes(time: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** 1050 -> "17:30" (wraps past midnight). */
export function minutesToClock(total: number): string {
  const m = ((Math.round(total) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** A block's length (a stations block lasts stations x rotation minutes). */
export const blockMinutes = (block: TrainingBlock): number =>
  block.type === 'stations' ? block.stations.length * block.rotationMinutes : block.minutes;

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
}

export const startTimer = (now: number): PracticeTimer => ({ blockIndex: 0, startedAt: now });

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
  /** Stations blocks: the rotation (0-based) the groups are on now. */
  round: number | null;
  /** Stations blocks: seconds until the next change of station (null on the last rotation). */
  secondsToRotation: number | null;
}

export function timerStatus(timer: PracticeTimer, blocks: readonly TrainingBlock[], now: number): TimerStatus | null {
  const block = blocks[timer.blockIndex];
  if (!block) return null;
  const elapsedSeconds = Math.max(0, Math.floor((now - timer.startedAt) / 1000));
  const remainingSeconds = blockMinutes(block) * 60 - elapsedSeconds;
  if (block.type !== 'stations') return { blockIndex: timer.blockIndex, elapsedSeconds, remainingSeconds, round: null, secondsToRotation: null };
  const round = rotationRoundAt(block, elapsedSeconds);
  const isLast = round >= block.stations.length - 1;
  return {
    blockIndex: timer.blockIndex,
    elapsedSeconds,
    remainingSeconds,
    round,
    secondsToRotation: isLast ? null : (round + 1) * block.rotationMinutes * 60 - elapsedSeconds,
  };
}

/** The rotation a stations block is on after `elapsedSeconds` (stays on the last one when it runs over). */
export function rotationRoundAt(block: Pick<StationsBlock, 'stations' | 'rotationMinutes'>, elapsedSeconds: number): number {
  const rounds = block.stations.length;
  if (rounds === 0 || block.rotationMinutes <= 0) return 0;
  return Math.min(rounds - 1, Math.max(0, Math.floor(elapsedSeconds / (block.rotationMinutes * 60))));
}

/** 125 -> "2:05", -30 -> "-0:30". */
export function formatSeconds(seconds: number): string {
  const sign = seconds < 0 ? '-' : '';
  const s = Math.abs(Math.trunc(seconds));
  return `${sign}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * When the timer should buzz (owner 2026-12-04): a station change inside a
 * stations block, and the end of a block (its time runs out). Compares the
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
 * "Jaa uudelleen paikalla olevista": the block's groups split again from the
 * players who are here only (the players away are left out of every group).
 */
export function regroupFromPresent(block: StationsBlock, hereIds: readonly string[]): StationsBlock {
  return { ...block, groups: splitIntoGroups(hereIds, block.groupCount) };
}
