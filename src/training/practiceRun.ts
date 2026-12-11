/**
 * Run mode of the Practice Card (r5, owner-approved design 2026-12-11) as pure
 * helpers: the timer moving on by itself when a block's time is up, Next /
 * Previous / "+1 min" / stop, the clock times the run screen shows (when the
 * block and the whole practice end), the end-of-practice summary's figures,
 * the run records kept in the training settings, and the "Viimeksi: ..." note
 * the session editor shows from the last held practice.
 *
 * No pause (owner): the practice runs on the clock. Time comes from
 * timestamps, so a phone that sleeps never loses time - on waking the timer
 * catches up, block by block.
 */

import { blockMinutes, type PracticeTimer } from './practiceCard';
import { TRAINING_LIMITS, type TrainingBlock, type TrainingRunRecord, type TrainingSession } from './types';

/** The run is over: what the summary shows and the record keeps. */
export interface RunFinish {
  startedAt: number;
  endedAt: number;
  done: number[];
}

/** A break (drinks, a talk): blue on the run screen, never counted as a harjoite. */
export const isBreakBlock = (block: TrainingBlock | undefined): boolean => !!block && block.type === 'activity' && block.phase === 'break';

const runStart = (timer: PracticeTimer): number => timer.runStartedAt ?? timer.startedAt;
const withDone = (done: readonly number[] | undefined, index: number): number[] => [...new Set([...(done ?? []), index])].sort((a, b) => a - b);

/** This block's whole length in seconds, "+1 min" included. */
export const blockSeconds = (timer: PracticeTimer, blocks: readonly TrainingBlock[]): number =>
  blocks[timer.blockIndex] ? blockMinutes(blocks[timer.blockIndex]) * 60 + (timer.extraSeconds ?? 0) : 0;

/** When the running block ends (epoch ms). */
export const blockEndsAt = (timer: PracticeTimer, blocks: readonly TrainingBlock[]): number => timer.startedAt + blockSeconds(timer, blocks) * 1000;

/** When the whole practice ends (epoch ms): this block's end plus every block after it. */
export function sessionEndsAt(timer: PracticeTimer, blocks: readonly TrainingBlock[]): number {
  let end = blockEndsAt(timer, blocks);
  for (let i = timer.blockIndex + 1; i < blocks.length; i++) end += blockMinutes(blocks[i]) * 60_000;
  return end;
}

export interface AdvanceResult {
  /** The timer now (the same object when nothing moved); null when the run is over. */
  timer: PracticeTimer | null;
  finished: RunFinish | null;
  /** How many blocks ended since `timer` (0: nothing moved). */
  advanced: number;
}

/**
 * Auto-advance: every block whose time is up is done, the next one starts the
 * moment the previous ended (not now), so a phone that slept catches up
 * exactly. After the last block the run is over.
 */
export function advanceTimer(timer: PracticeTimer, blocks: readonly TrainingBlock[], now: number): AdvanceResult {
  let t = timer;
  let advanced = 0;
  // Bounded: one step per block at most.
  for (let guard = 0; guard <= blocks.length; guard++) {
    if (!blocks[t.blockIndex]) return { timer: null, finished: null, advanced };
    const end = blockEndsAt(t, blocks);
    if (now < end) return { timer: t, finished: null, advanced };
    advanced += 1;
    const done = withDone(t.done, t.blockIndex);
    if (t.blockIndex + 1 >= blocks.length) return { timer: null, finished: { startedAt: runStart(t), endedAt: end, done }, advanced };
    t = { blockIndex: t.blockIndex + 1, startedAt: end, runStartedAt: runStart(t), done };
  }
  return { timer: t, finished: null, advanced };
}

/** "Seuraava": this block is done, the next starts now; on the last block the run ends now. */
export function skipToNext(timer: PracticeTimer, blocks: readonly TrainingBlock[], now: number): AdvanceResult {
  const done = withDone(timer.done, timer.blockIndex);
  if (timer.blockIndex + 1 >= blocks.length) return { timer: null, finished: { startedAt: runStart(timer), endedAt: now, done }, advanced: 1 };
  return { timer: { blockIndex: timer.blockIndex + 1, startedAt: now, runStartedAt: runStart(timer), done }, finished: null, advanced: 1 };
}

/** "⏮": back to the previous block, from its start (it is no longer done). Null on the first block. */
export function backToPrevious(timer: PracticeTimer, now: number): PracticeTimer | null {
  if (timer.blockIndex <= 0) return null;
  const index = timer.blockIndex - 1;
  return { blockIndex: index, startedAt: now, runStartedAt: runStart(timer), done: (timer.done ?? []).filter((i) => i < index) };
}

/** "+1 min": this block runs a minute longer (the plan is not changed). */
export const addMinute = (timer: PracticeTimer): PracticeTimer => ({ ...timer, extraSeconds: (timer.extraSeconds ?? 0) + 60 });

/** Stop (after the confirm): the run ends now; the block on stays undone. */
export const stopRun = (timer: PracticeTimer, now: number): RunFinish => ({ startedAt: runStart(timer), endedAt: now, done: [...(timer.done ?? [])] });

/** The harjoitteet only (breaks left out): "HARJOITE 2 / 5" and "5/5 harjoitetta tehty". */
export function drillOrdinal(blocks: readonly TrainingBlock[], index: number): { n: number; total: number } | null {
  if (isBreakBlock(blocks[index])) return null;
  let n = 0;
  let total = 0;
  blocks.forEach((b, i) => {
    if (isBreakBlock(b)) return;
    total += 1;
    if (i <= index) n += 1;
  });
  return { n, total };
}

export interface RunSummary {
  /** Minutes the practice really took. */
  actualMinutes: number;
  plannedMinutes: number;
  drillsDone: number;
  drillsTotal: number;
}

export function runSummary(blocks: readonly TrainingBlock[], run: Pick<RunFinish, 'startedAt' | 'endedAt' | 'done'>): RunSummary {
  const done = new Set(run.done);
  let drillsDone = 0;
  let drillsTotal = 0;
  let plannedMinutes = 0;
  blocks.forEach((b, i) => {
    plannedMinutes += blockMinutes(b);
    if (isBreakBlock(b)) return;
    drillsTotal += 1;
    if (done.has(i)) drillsDone += 1;
  });
  return { actualMinutes: Math.max(0, Math.round((run.endedAt - run.startedAt) / 60_000)), plannedMinutes, drillsDone, drillsTotal };
}

/** The runs map with this session's record set; the oldest dropped past RUNS_MAX. */
export function withRunRecord(
  runs: Readonly<Record<string, TrainingRunRecord>> | undefined,
  sessionId: string,
  record: TrainingRunRecord,
): Record<string, TrainingRunRecord> {
  const list = Object.entries({ ...(runs ?? {}), [sessionId]: record });
  list.sort((a, b) => b[1].endedAt - a[1].endedAt);
  return Object.fromEntries(list.slice(0, TRAINING_LIMITS.RUNS_MAX));
}

/** A held practice (r5): green "Pidetty" in the lists and the calendar, opened read-only. */
export const isHeldSession = (session: Pick<TrainingSession, 'status'>): boolean => session.status === 'done';

/**
 * "Viimeksi: ..." (r5): the "Mitä seuraavaksi?" note of the latest held
 * practice before this one (an earlier date, or the same date started
 * earlier). Null when there is none.
 */
export function lastNextNote(
  sessions: readonly TrainingSession[],
  current: Pick<TrainingSession, 'id' | 'date' | 'startTime'>,
): { sessionId: string; date: string; note: string } | null {
  let best: TrainingSession | null = null;
  const key = (s: Pick<TrainingSession, 'date' | 'startTime'>) => `${s.date} ${s.startTime || '99:99'}`;
  const before = key(current);
  for (const s of sessions) {
    if (s.id === current.id || !isHeldSession(s) || !s.nextNote?.trim()) continue;
    if (key(s) >= before) continue;
    if (!best || key(s) > key(best)) best = s;
  }
  return best ? { sessionId: best.id, date: best.date, note: best.nextNote!.trim() } : null;
}

/** Epoch ms -> "18:05" on this device's clock. */
export function clockOf(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
