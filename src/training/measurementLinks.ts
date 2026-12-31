import { activeStats, detachedFromSession, finishActiveTime, openPauseKind, type ActiveTimeRecord } from './activeTime';
import { ACTIVE_CLOCK_SLOT, readLiveActiveTime, writeLiveActiveTime } from './liveActiveTime';

/*
 * One practice, one measurement (r35, T23 + rules 25-28 + owner Q3/Q4).
 * Pure helpers around the measurements' practice link. They take the store's
 * `save` (useActiveTimeRecords) so the cache stays in step, and never throw:
 * `save` resolves null on a failure.
 */

type Save = (record: ActiveTimeRecord) => Promise<ActiveTimeRecord | null>;

/** The measurements attached to a practice, newest first, except `exceptId`. */
export const measurementsOf = (records: readonly ActiveTimeRecord[], sessionId: string, exceptId?: string): ActiveTimeRecord[] =>
  records.filter((r) => r.sessionId === sessionId && r.id !== exceptId);

/** A measurement's percentage as the views show it. */
export const measurementPct = (record: ActiveTimeRecord): number => activeStats(record, record.endedAt).pct ?? 0;

/**
 * Detaches every measurement of `sessionId` except `keepId` (they stay in
 * "Aiemmat mittaukset", unattached). Resolves false when a save failed.
 */
export async function detachOthers(records: readonly ActiveTimeRecord[], save: Save, sessionId: string, keepId?: string): Promise<boolean> {
  let ok = true;
  for (const record of measurementsOf(records, sessionId, keepId)) {
    if (!(await save(detachedFromSession(record)))) ok = false;
  }
  return ok;
}

/**
 * Owner Q3 (2026-12-18): Aloita on a planned practice while the stand-alone
 * clock runs. The clock stops by itself at `at` and its measurement is saved
 * unattached; the practice's own measurement then runs alone, so there are
 * never two Tauko buttons. A failed save keeps the clock running (its
 * measurement is never lost; the coach can stop it from the clock).
 */
export async function stopClockForRun(save: Save, at: number): Promise<'none' | 'saved' | 'failed'> {
  const clock = readLiveActiveTime(ACTIVE_CLOCK_SLOT, at);
  if (!clock) return 'none';
  // A clock that never left its wait measured nothing: dropped, not saved as 0 % (r36, logic review #12).
  if (openPauseKind(clock) === 'wait' && clock.pauses.length === 1) {
    writeLiveActiveTime(ACTIVE_CLOCK_SLOT, null);
    return 'none';
  }
  const saved = await save(finishActiveTime(clock, at));
  if (!saved) return 'failed';
  // Cleared only if it is still the same clock (not restarted during the save).
  if (readLiveActiveTime(ACTIVE_CLOCK_SLOT)?.id === clock.id) writeLiveActiveTime(ACTIVE_CLOCK_SLOT, null);
  return 'saved';
}
