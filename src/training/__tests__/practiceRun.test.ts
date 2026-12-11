import { session } from '../../../tests/fixtures/training';
import { startTimer } from '../practiceCard';
import {
  addMinute,
  advanceTimer,
  backToPrevious,
  blockEndsAt,
  drillOrdinal,
  isHeldSession,
  lastNextNote,
  runSummary,
  sessionEndsAt,
  skipToNext,
  stopRun,
  withRunRecord,
} from '../practiceRun';
import { TRAINING_LIMITS, normalizeRuns, normalizeTrainingSettings, type TrainingBlock } from '../types';

/** 10 + 15 + 24 minutes. */
const s = session();
const t0 = Date.UTC(2026, 11, 8, 15, 30);
const MIN = 60_000;
const drink: TrainingBlock = { id: 'b_break', type: 'activity', phase: 'break', minutes: 5, drillId: null };

describe('run mode timer (r5)', () => {
  /** @critical no pause: time up -> the next block starts when the previous ended, not now. */
  it('moves on by itself when a block is over, and catches up block by block after a sleep', () => {
    const timer = startTimer(t0);
    expect(advanceTimer(timer, s.blocks, t0 + 9 * MIN)).toEqual({ timer, finished: null, advanced: 0 });
    const r = advanceTimer(timer, s.blocks, t0 + 12 * MIN);
    expect(r.advanced).toBe(1);
    expect(r.timer).toEqual({ blockIndex: 1, startedAt: t0 + 10 * MIN, runStartedAt: t0, done: [0] });
    const asleep = advanceTimer(timer, s.blocks, t0 + 30 * MIN);
    expect(asleep.timer).toMatchObject({ blockIndex: 2, startedAt: t0 + 25 * MIN, done: [0, 1] });
    const over = advanceTimer(timer, s.blocks, t0 + 120 * MIN);
    expect(over.timer).toBeNull();
    expect(over.finished).toEqual({ startedAt: t0, endedAt: t0 + 49 * MIN, done: [0, 1, 2] });
  });

  it('Next, Previous, +1 min and stop', () => {
    const timer = startTimer(t0);
    const longer = addMinute(addMinute(timer));
    expect(blockEndsAt(longer, s.blocks)).toBe(t0 + 12 * MIN);
    expect(sessionEndsAt(longer, s.blocks)).toBe(t0 + 51 * MIN);
    const next = skipToNext(longer, s.blocks, t0 + 3 * MIN);
    expect(next.timer).toEqual({ blockIndex: 1, startedAt: t0 + 3 * MIN, runStartedAt: t0, done: [0] });
    expect(next.timer?.extraSeconds).toBeUndefined();
    expect(backToPrevious(timer, t0)).toBeNull();
    expect(backToPrevious(next.timer!, t0 + 4 * MIN)).toEqual({ blockIndex: 0, startedAt: t0 + 4 * MIN, runStartedAt: t0, done: [] });
    const last = { blockIndex: 2, startedAt: t0, runStartedAt: t0 - MIN, done: [0, 1] };
    expect(skipToNext(last, s.blocks, t0 + 5 * MIN).finished).toEqual({ startedAt: t0 - MIN, endedAt: t0 + 5 * MIN, done: [0, 1, 2] });
    expect(stopRun(last, t0 + 2 * MIN)).toEqual({ startedAt: t0 - MIN, endedAt: t0 + 2 * MIN, done: [0, 1] });
  });

  it('an older timer without the run fields starts the run at its block start', () => {
    expect(stopRun({ blockIndex: 1, startedAt: t0 }, t0 + MIN).startedAt).toBe(t0);
  });
});

describe('run figures (r5)', () => {
  it('counts the harjoitteet only, never a break', () => {
    const blocks = [s.blocks[0], drink, s.blocks[1]];
    expect(drillOrdinal(blocks, 0)).toEqual({ n: 1, total: 2 });
    expect(drillOrdinal(blocks, 1)).toBeNull();
    expect(drillOrdinal(blocks, 2)).toEqual({ n: 2, total: 2 });
    expect(runSummary(blocks, { startedAt: t0, endedAt: t0 + 32 * MIN, done: [0, 1] })).toEqual({
      actualMinutes: 32,
      plannedMinutes: 30,
      drillsDone: 1,
      drillsTotal: 2,
    });
  });
});

describe('run records in the training settings (r5)', () => {
  it('keeps the newest RUNS_MAX and drops malformed records', () => {
    const many = Object.fromEntries(
      Array.from({ length: TRAINING_LIMITS.RUNS_MAX + 5 }, (_, i) => [`s${i}`, { startedAt: t0 + i * MIN, endedAt: t0 + i * MIN + 1, done: [] }]),
    );
    const kept = normalizeRuns(many)!;
    expect(Object.keys(kept)).toHaveLength(TRAINING_LIMITS.RUNS_MAX);
    expect(kept.s0).toBeUndefined();
    expect(kept[`s${TRAINING_LIMITS.RUNS_MAX + 4}`]).toBeDefined();

    expect(
      normalizeRuns({
        ok: { startedAt: t0, endedAt: t0 + MIN, done: [2, 0, 2, -1, 1.5, 'x'], rating: 'good', extra: 'dropped' },
        backwards: { startedAt: t0, endedAt: t0 - 1, done: [] },
        noTimes: { done: [0] },
        badRating: { startedAt: t0, endedAt: t0, done: [], rating: 'great' },
      }),
    ).toEqual({ ok: { startedAt: t0, endedAt: t0 + MIN, done: [0, 2], rating: 'good' }, badRating: { startedAt: t0, endedAt: t0, done: [] } });
    expect(normalizeRuns([])).toBeUndefined();
    // Part of the settings record, next to the other keys.
    expect(normalizeTrainingSettings({ attendanceEnabled: true, runs: { a: { startedAt: t0, endedAt: t0, done: [0] } } })).toEqual({
      attendanceEnabled: true,
      runs: { a: { startedAt: t0, endedAt: t0, done: [0] } },
    });
  });

  it('withRunRecord replaces this session\'s record and caps the map', () => {
    const full = Object.fromEntries(Array.from({ length: TRAINING_LIMITS.RUNS_MAX }, (_, i) => [`s${i}`, { startedAt: t0, endedAt: t0 + i, done: [] }]));
    const next = withRunRecord(full, 'new', { startedAt: t0, endedAt: t0 + 10_000, done: [0], rating: 'ok' });
    expect(Object.keys(next)).toHaveLength(TRAINING_LIMITS.RUNS_MAX);
    expect(next.new.rating).toBe('ok');
    expect(next.s0).toBeUndefined();
  });
});

describe('"Viimeksi: ..." (r5)', () => {
  const held = (id: string, date: string, startTime: string, nextNote?: string) => session({ id, date, startTime, status: 'done', nextNote });
  it('the note of the latest held practice before this one', () => {
    const list = [
      held('a', '2026-12-01', '17:30', 'Old note'),
      held('b', '2026-12-03', '17:30', '  Weaker foot  '),
      held('c', '2026-12-04', '17:30', ''),
      session({ id: 'd', date: '2026-12-04', startTime: '17:30', nextNote: 'Planned, not held' }),
      held('e', '2026-12-20', '17:30', 'Later'),
    ];
    expect(lastNextNote(list, { id: 'x', date: '2026-12-08', startTime: '17:30' })).toEqual({ sessionId: 'b', date: '2026-12-03', note: 'Weaker foot' });
    // The same day: only one that started earlier.
    expect(lastNextNote([held('m', '2026-12-08', '09:00', 'Morning')], { id: 'x', date: '2026-12-08', startTime: '17:30' })?.note).toBe('Morning');
    expect(lastNextNote([held('m', '2026-12-08', '18:00', 'Evening')], { id: 'x', date: '2026-12-08', startTime: '17:30' })).toBeNull();
    // Never its own note.
    expect(lastNextNote([held('x', '2026-12-01', '17:30', 'Own')], { id: 'x', date: '2026-12-08', startTime: '17:30' })).toBeNull();
    expect(isHeldSession({ status: 'done' })).toBe(true);
    expect(isHeldSession({ status: 'planned' })).toBe(false);
  });
});
