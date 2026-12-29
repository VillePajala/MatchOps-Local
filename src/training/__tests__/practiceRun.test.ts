import { session } from '../../../tests/fixtures/training';
import { pauseActive, resumeActive, startActiveTime } from '../activeTime';
import { writeLiveActiveTime } from '../liveActiveTime';
import { startTimer } from '../practiceCardLogic';
import {
  addMinute,
  advanceTimer,
  backToPrevious,
  blockEndsAt,
  drillOrdinal,
  findLiveRun,
  isHeldSession,
  lastNextNote,
  runSummary,
  sessionEndsAt,
  skipToNext,
  stopRun,
  RUN_CHANGED_EVENT,
  readRunFinish,
  readRunTimer,
  withRunRecord,
  writeRunFinish,
  writeRunTimer,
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


/**
 * The test setup gives localStorage and sessionStorage ONE shared mock; the live
 * run moves from one to the other, so these tests give sessionStorage its own.
 */
function separateSessionStorage(): () => void {
  const original = window.sessionStorage;
  const store = new Map<string, string>();
  const own = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(window, 'sessionStorage', { value: own, configurable: true, writable: true });
  return () => Object.defineProperty(window, 'sessionStorage', { value: original, configurable: true, writable: true });
}

describe('the live run on this device (Treenit back fix, owner 2026-12-11)', () => {
  let restore: () => void = () => {};
  beforeEach(() => {
    restore = separateSessionStorage();
    window.localStorage.clear();
  });
  afterEach(() => restore());

  /** @critical a practice left running with back survives an app exit: it lives in localStorage. */
  it('keeps the timer and the finished run in localStorage and tells the page', () => {
    const heard = jest.fn();
    window.addEventListener(RUN_CHANGED_EVENT, heard);
    try {
      writeRunTimer(s.id, startTimer(t0));
      expect(JSON.parse(window.localStorage.getItem(`matchops.training.timer.${s.id}`)!)).toMatchObject({ blockIndex: 0, startedAt: t0 });
      expect(readRunTimer(s.id, t0 + MIN)).toMatchObject({ blockIndex: 0 });
      writeRunTimer(s.id, null);
      expect(window.localStorage.getItem(`matchops.training.timer.${s.id}`)).toBeNull();
      writeRunFinish(s.id, { startedAt: t0, endedAt: t0 + 40 * MIN, done: [0, 1] });
      expect(readRunFinish(s.id, t0 + 41 * MIN)).toEqual({ startedAt: t0, endedAt: t0 + 40 * MIN, done: [0, 1] });
      expect(heard).toHaveBeenCalledTimes(3);
    } finally {
      window.removeEventListener(RUN_CHANGED_EVENT, heard);
    }
  });

  it('drops a stale run (over 12 h) on read', () => {
    writeRunTimer(s.id, startTimer(t0));
    expect(readRunTimer(s.id, t0 + 13 * 60 * MIN)).toBeNull();
    expect(window.localStorage.getItem(`matchops.training.timer.${s.id}`)).toBeNull();
    writeRunFinish(s.id, { startedAt: t0, endedAt: t0 + 40 * MIN, done: [] });
    expect(readRunFinish(s.id, t0 + 40 * MIN + 13 * 60 * MIN)).toBeNull();
  });

  it('moves a run kept by the earlier version (sessionStorage) over once', () => {
    window.sessionStorage.setItem(`matchops.training.timer.${s.id}`, JSON.stringify(startTimer(t0)));
    expect(readRunTimer(s.id, t0)).toMatchObject({ blockIndex: 0 });
    expect(window.sessionStorage.getItem(`matchops.training.timer.${s.id}`)).toBeNull();
    expect(window.localStorage.getItem(`matchops.training.timer.${s.id}`)).not.toBeNull();
  });

  /** @edge-case storage full: the earlier version's run is not lost while moving it over. */
  it('keeps the sessionStorage run when localStorage cannot take it', () => {
    const key = `matchops.training.timer.${s.id}`;
    window.sessionStorage.setItem(key, JSON.stringify(startTimer(t0)));
    // The setup's localStorage mock is shared; swap in a full one for this test only.
    const original = window.localStorage;
    const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 };
    Object.defineProperty(window, 'localStorage', { value: full, configurable: true, writable: true });
    try {
      expect(readRunTimer(s.id, t0)).toMatchObject({ blockIndex: 0 });
      expect(window.sessionStorage.getItem(key)).not.toBeNull();
    } finally {
      Object.defineProperty(window, 'localStorage', { value: original, configurable: true, writable: true });
    }
  });

  it('findLiveRun: the running drill with its time left (caught up), else a finished run not saved', () => {
    expect(findLiveRun([s], t0)).toBeNull();
    writeRunTimer(s.id, startTimer(t0));
    expect(findLiveRun([s], t0 + 2 * MIN)).toEqual({ kind: 'running', session: s, remainingSeconds: 8 * 60 });
    // The first block ended while the card was closed: the second one is on.
    expect(findLiveRun([s], t0 + 12 * MIN)).toEqual({ kind: 'running', session: s, remainingSeconds: 13 * 60 });
    // Past the last block: over, waiting to be saved.
    expect(findLiveRun([s], t0 + 60 * MIN)).toEqual({ kind: 'finished', session: s });
    writeRunTimer(s.id, null);
    writeRunFinish(s.id, { startedAt: t0, endedAt: t0 + 30 * MIN, done: [0] });
    expect(findLiveRun([s], t0 + 31 * MIN)).toEqual({ kind: 'finished', session: s });
    // A held practice never shows.
    expect(findLiveRun([{ ...s, status: 'done' }], t0 + 31 * MIN)).toBeNull();
    // Another account's sessions: nothing.
    expect(findLiveRun([], t0 + 31 * MIN)).toBeNull();
  });

  /** r36 T32: the Home / Treenit "Treeni käynnissä" row shows a measurement waiting for the coach (orange past 3 min). */
  it('findLiveRun: the paused measurement, and past the 3-minute reminder', () => {
    writeRunTimer(s.id, startTimer(t0));
    const live = pauseActive(startActiveTime(t0, { source: 'run', sessionId: s.id }), t0 + MIN);
    writeLiveActiveTime(s.id, live);
    try {
      expect(findLiveRun([s], t0 + 2 * MIN)).toEqual({ kind: 'running', session: s, remainingSeconds: 8 * 60, paused: { seconds: 60, overdue: false } });
      expect(findLiveRun([s], t0 + 4 * MIN)).toMatchObject({ paused: { seconds: 180, overdue: true } });
      writeLiveActiveTime(s.id, resumeActive(live, t0 + 4 * MIN));
      expect(findLiveRun([s], t0 + 5 * MIN)).not.toHaveProperty('paused');
    } finally {
      writeLiveActiveTime(s.id, null);
      writeRunTimer(s.id, null);
    }
  });
});
