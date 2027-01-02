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

import { blockMinutes, type PracticeTimer } from './practiceCardLogic';
import { TRAINING_LIMITS, type TrainingBlock, type TrainingRunRecord, type TrainingSession } from './types';
import { pauseOverdue, waitingSince } from './activeTime';
import { readLiveActiveTime } from './liveActiveTime';
import { formatClock } from '@/utils/localeFormat';

/** The run is over: what the summary shows and the record keeps. */
export interface RunFinish {
  startedAt: number;
  endedAt: number;
  done: number[];
}

/** A break (drinks, a talk): blue on the run screen, never counted as a harjoite. */
export const isBreakBlock = (block: TrainingBlock | undefined): boolean => !!block && block.type === 'activity' && block.phase === 'break';

const runStart = (timer: PracticeTimer): number => timer.runStartedAt ?? timer.startedAt;
/** The run's mode carried from block to block (the rasti start question). */
const modeOf = (timer: PracticeTimer): Pick<PracticeTimer, 'mode'> => (timer.mode ? { mode: timer.mode } : {});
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
    t = { blockIndex: t.blockIndex + 1, startedAt: end, runStartedAt: runStart(t), done, ...modeOf(t) };
  }
  return { timer: t, finished: null, advanced };
}

/** "Seuraava": this block is done, the next starts now; on the last block the run ends now. */
export function skipToNext(timer: PracticeTimer, blocks: readonly TrainingBlock[], now: number): AdvanceResult {
  const done = withDone(timer.done, timer.blockIndex);
  if (timer.blockIndex + 1 >= blocks.length) return { timer: null, finished: { startedAt: runStart(timer), endedAt: now, done }, advanced: 1 };
  return { timer: { blockIndex: timer.blockIndex + 1, startedAt: now, runStartedAt: runStart(timer), done, ...modeOf(timer) }, finished: null, advanced: 1 };
}

/** "⏮": back to the previous block, from its start (it is no longer done). Null on the first block. */
export function backToPrevious(timer: PracticeTimer, now: number): PracticeTimer | null {
  if (timer.blockIndex <= 0) return null;
  const index = timer.blockIndex - 1;
  return { blockIndex: index, startedAt: now, runStartedAt: runStart(timer), done: (timer.done ?? []).filter((i) => i < index), ...modeOf(timer) };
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

/** Epoch ms -> "18.05" (fi) / "18:05" (en) on this device's clock, for show. */
export function clockOf(ms: number): string {
  const d = new Date(ms);
  return formatClock(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
}

// ---------------------------------------------------------------------------
// The live run on this device (Treenit back fix, owner 2026-12-11). The running
// timer and a finished-but-unsaved run live in localStorage, so leaving the card
// with back - or the app closing - never loses a practice in progress; Home and
// the Treenit tab show it as a chip. UI state only; never synced. A run older
// than RUN_STALE_MS is dropped on read (a forgotten run must not come back
// tomorrow as a "running" practice).
// ---------------------------------------------------------------------------

export const RUN_TIMER_KEY = 'matchops.training.timer.';
export const RUN_FINISHED_KEY = 'matchops.training.finished.';
export const RUN_STALE_MS = 12 * 60 * 60 * 1000;
/** Fired on window when this tab writes a run (the storage event only reaches other tabs). */
export const RUN_CHANGED_EVENT = 'matchops:training-run';

function readStored(key: string): unknown {
  if (typeof window === 'undefined') return null;
  try {
    let raw = window.localStorage.getItem(key);
    if (raw === null) {
      // A run kept by the earlier version (sessionStorage): move it over once.
      raw = window.sessionStorage.getItem(key);
      if (raw !== null) {
        // Copy first, then drop the old copy: a failed write (storage full) keeps the run where it was.
        window.localStorage.setItem(key, raw);
        window.sessionStorage.removeItem(key);
      }
    }
    return raw ? JSON.parse(raw) : null;
  } catch {
    // localStorage unusable: an earlier version's run in sessionStorage still opens.
    try {
      const raw = window.sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
}

function writeStored(key: string, value: unknown, notify = true): void {
  try {
    if (value) window.localStorage.setItem(key, JSON.stringify(value));
    else window.localStorage.removeItem(key);
    window.sessionStorage.removeItem(key);
  } catch {
    // Private mode / storage full: the run still holds for this view.
  }
  if (!notify) return; // a read dropping a stale run (may run during a render)
  try {
    window.dispatchEvent(new Event(RUN_CHANGED_EVENT));
  } catch {
    // No window events (very old WebView): the chip catches up on its next tick.
  }
}

function parseTimer(value: unknown): PracticeTimer | null {
  const parsed = value as Partial<PracticeTimer> | null;
  if (!parsed || !Number.isInteger(parsed.blockIndex) || typeof parsed.startedAt !== 'number') return null;
  return {
    blockIndex: parsed.blockIndex as number,
    startedAt: parsed.startedAt,
    ...(typeof parsed.runStartedAt === 'number' ? { runStartedAt: parsed.runStartedAt } : {}),
    ...(typeof parsed.extraSeconds === 'number' && parsed.extraSeconds > 0 ? { extraSeconds: parsed.extraSeconds } : {}),
    ...(Array.isArray(parsed.done) ? { done: parsed.done.filter((n): n is number => Number.isInteger(n)) } : {}),
    ...(parsed.mode === 'rasti' || parsed.mode === 'flow' ? { mode: parsed.mode } : {}),
  };
}

function parseFinish(value: unknown): RunFinish | null {
  const parsed = value as Partial<RunFinish> | null;
  return parsed && typeof parsed.startedAt === 'number' && typeof parsed.endedAt === 'number' && Array.isArray(parsed.done)
    ? { startedAt: parsed.startedAt, endedAt: parsed.endedAt, done: parsed.done.filter((n): n is number => Number.isInteger(n)) }
    : null;
}

/** The stored timer of a session; a stale one (started over RUN_STALE_MS ago) is removed and null. */
export function readRunTimer(sessionId: string, now: number = Date.now()): PracticeTimer | null {
  const timer = parseTimer(readStored(RUN_TIMER_KEY + sessionId));
  if (timer && now - runStart(timer) > RUN_STALE_MS) {
    writeStored(RUN_TIMER_KEY + sessionId, null, false);
    return null;
  }
  return timer;
}

export const writeRunTimer = (sessionId: string, timer: PracticeTimer | null): void => writeStored(RUN_TIMER_KEY + sessionId, timer);

/** The stored finished-but-unsaved run; a stale one (ended over RUN_STALE_MS ago) is removed and null. */
export function readRunFinish(sessionId: string, now: number = Date.now()): RunFinish | null {
  const run = parseFinish(readStored(RUN_FINISHED_KEY + sessionId));
  if (run && now - run.endedAt > RUN_STALE_MS) {
    writeStored(RUN_FINISHED_KEY + sessionId, null, false);
    return null;
  }
  return run;
}

export const writeRunFinish = (sessionId: string, run: RunFinish | null): void => writeStored(RUN_FINISHED_KEY + sessionId, run);

/** What the "Treeni käynnissä" chip shows: a live run (with the current drill's time left) or one waiting to be saved. */
export type LiveRun =
  | {
      kind: 'running';
      session: TrainingSession;
      remainingSeconds: number;
      /**
       * r36 T32: its measurement waits for the coach (a Tauko, a rasti change): how long, and whether
       * past the 3-minute reminder. The buzz needs the card open; the Home / Treenit row shows it anyway.
       */
      paused?: { seconds: number; overdue: boolean };
    }
  | { kind: 'finished'; session: TrainingSession };

/**
 * The practice running on this device, if any: the newest live timer among
 * these sessions (caught up to now - a block that ended while the card was
 * closed counts as done), else a finished run not yet saved. A held session
 * never shows.
 */
export function findLiveRun(sessions: readonly TrainingSession[], now: number = Date.now()): LiveRun | null {
  let running: { session: TrainingSession; remainingSeconds: number; since: number } | null = null;
  let finished: { session: TrainingSession; at: number } | null = null;
  for (const session of sessions) {
    if (isHeldSession(session)) continue;
    const timer = readRunTimer(session.id, now);
    if (timer) {
      const caught = advanceTimer(timer, session.blocks, now);
      if (caught.timer) {
        const block = session.blocks[caught.timer.blockIndex];
        const remainingSeconds = Math.max(0, Math.ceil((blockEndsAt(caught.timer, session.blocks) - now) / 1000));
        if (block && (!running || runStart(timer) > running.since)) running = { session, remainingSeconds, since: runStart(timer) };
        continue;
      }
      if (caught.finished && (!finished || caught.finished.endedAt > finished.at)) finished = { session, at: caught.finished.endedAt };
      continue;
    }
    const run = readRunFinish(session.id, now);
    if (run && (!finished || run.endedAt > finished.at)) finished = { session, at: run.endedAt };
  }
  if (running) {
    const live = readLiveActiveTime(running.session.id, now);
    const since = live ? waitingSince(live) : null;
    return {
      kind: 'running',
      session: running.session,
      remainingSeconds: running.remainingSeconds,
      ...(since !== null ? { paused: { seconds: Math.max(0, Math.floor((now - since) / 1000)), overdue: pauseOverdue(live, now) } } : {}),
    };
  }
  return finished ? { kind: 'finished', session: finished.session } : null;
}

// ---- Owner D2 (final review S3): back at any root while a practice or the clock runs ----

/**
 * How many run surfaces (a Practice Card, the Aktiivinen aika clock) are open. While one is, it
 * handles back itself and the app-wide root guard stays off.
 */
let runCovers = 0;
const runCoverListeners = new Set<() => void>();
export const runRootCovered = (): boolean => runCovers > 0;
export function subscribeRunCover(listener: () => void): () => void {
  runCoverListeners.add(listener);
  return () => {
    runCoverListeners.delete(listener);
  };
}
/** Marks a run surface open; the returned function marks it closed (an effect's cleanup). */
export function coverRunRoot(): () => void {
  runCovers += 1;
  runCoverListeners.forEach((l) => l());
  let done = false;
  return () => {
    if (done) return;
    done = true;
    runCovers -= 1;
    runCoverListeners.forEach((l) => l());
  };
}

/** What a back at a root reopens: the running practice's card or the clock. */
export type RunReopen = { kind: 'practice'; id: string } | { kind: 'clock' };
export const RUN_REOPEN_EVENT = 'matchops:training-run-reopen';
let pendingReopen: RunReopen | null = null;
/**
 * Asks the Treenit panel to open the run view. Kept until the panel takes it: the panel may mount
 * only after this (the app switches to the Treenit tab, or opens the basic layout's panel).
 */
export function requestRunReopen(what: RunReopen): void {
  pendingReopen = what;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(RUN_REOPEN_EVENT));
}
export function takeRunReopen(): RunReopen | null {
  const what = pendingReopen;
  pendingReopen = null;
  return what;
}
