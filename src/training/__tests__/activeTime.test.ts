import {
  ACTIVE_TIME_LIMITS,
  activeBlockRows,
  activeStats,
  activeTimeline,
  averagePct,
  detachedFromSession,
  finishActiveTime,
  isPaused,
  markActiveBlock,
  normalizeActiveTimeRecord,
  parseLiveActiveTime,
  pauseActive,
  pausedSince,
  resumeActive,
  showsActiveTarget,
  startActiveTime,
  type ActiveTimeRecord,
} from '../activeTime';

/** 2026-12-18 18:00 local-free epoch base; every time below is T + minutes. */
const T = Date.UTC(2026, 11, 18, 16, 0, 0);
const min = (m: number) => T + m * 60_000;

const record = (overrides: Partial<ActiveTimeRecord> = {}): ActiveTimeRecord => ({
  id: 'active_1',
  source: 'clock',
  startedAt: min(0),
  endedAt: min(90),
  pauses: [],
  createdAt: '2026-12-18T16:00:00.000Z',
  updatedAt: '2026-12-18T16:00:00.000Z',
  ...overrides,
});

describe('showsActiveTarget (owner 2026-12-18: U12 and younger, and no age group)', () => {
  it.each([
    ['U8', true],
    ['P10', true],
    ['T12', true],
    ['12', true],
    ['', true],
    [undefined, true],
    ['Edustus', true],
    ['U13', false],
    ['P15', false],
    ['19', false],
  ])('%s → %s', (age, shown) => {
    expect(showsActiveTarget(age)).toBe(shown);
  });
});

describe('activeStats: every Tauko counts against the % (owner Q3)', () => {
  it('active = running ÷ whole measured time; breaks counted, longest found', () => {
    const s = activeStats(
      {
        startedAt: min(0),
        pauses: [
          { from: min(10), to: min(14) },
          { from: min(40), to: min(46) },
        ],
      },
      min(100),
    );
    expect(s.totalMs).toBe(100 * 60_000);
    expect(s.pausedMs).toBe(10 * 60_000);
    expect(s.activeMs).toBe(90 * 60_000);
    expect(s.pct).toBe(90);
    expect(s.pauseCount).toBe(2);
    expect(s.longestPauseMs).toBe(6 * 60_000);
  });

  it('an open pause counts up to the end; no % before a second has passed', () => {
    expect(activeStats({ startedAt: min(0), pauses: [{ from: min(30) }] }, min(40)).pct).toBe(75);
    expect(activeStats({ startedAt: min(0), pauses: [] }, min(0) + 500).pct).toBeNull();
  });

  it('a pause starting after the end does not count', () => {
    expect(activeStats({ startedAt: min(0), pauses: [{ from: min(50), to: min(55) }] }, min(40)).pauseCount).toBe(0);
  });
});

describe('the live measurement', () => {
  it('Tauko / Jatka: one open pause at a time; repeats are no-ops', () => {
    let live = startActiveTime(min(0), { source: 'clock', plannedMinutes: 90 });
    expect(isPaused(live)).toBe(false);
    live = pauseActive(live, min(5));
    expect(pauseActive(live, min(6))).toBe(live);
    expect(pausedSince(live)).toBe(min(5));
    live = resumeActive(live, min(8));
    expect(resumeActive(live, min(9))).toBe(live);
    expect(live.pauses).toEqual([{ from: min(5), to: min(8), kind: 'coach' }]);
  });

  it('the stand-alone clock starts waiting: the wait counts as a pause', () => {
    const live = startActiveTime(min(0), { source: 'clock' }, true);
    expect(isPaused(live)).toBe(true);
    const rec = finishActiveTime(resumeActive(live, min(5)), min(50));
    expect(activeStats(rec, rec.endedAt).pct).toBe(90);
  });

  it('an auto pause remembers why; the coach pausing clears it', () => {
    const live = pauseActive(startActiveTime(min(0), { source: 'run' }), min(10), 'break');
    expect(live.autoPause).toBe('break');
    expect(resumeActive(live, min(15)).autoPause).toBeUndefined();
  });

  it('Lopeta closes an open pause at the end and drops what is after it', () => {
    let live = startActiveTime(min(0), { source: 'run', sessionId: 'ts_1', teamId: 'team_1', ageGroup: 'P10' });
    live = markActiveBlock(live, { blockIndex: 0, at: min(0), name: 'Rondo', kind: 'drill' });
    live = pauseActive(live, min(60));
    const rec = finishActiveTime(live, min(70));
    expect(rec.endedAt).toBe(min(70));
    expect(rec.pauses).toEqual([{ from: min(60), to: min(70), kind: 'coach' }]);
    expect(rec).toMatchObject({ source: 'run', sessionId: 'ts_1', teamId: 'team_1', ageGroup: 'P10' });
    expect(rec.blocks).toHaveLength(1);
  });

  it('a block repeated at the same moment is noted once', () => {
    const live = markActiveBlock(startActiveTime(min(0), { source: 'run' }), { blockIndex: 0, at: min(0), name: 'A', kind: 'drill' });
    expect(markActiveBlock(live, { blockIndex: 0, at: min(0), name: 'A', kind: 'drill' })).toBe(live);
  });

  it('parseLiveActiveTime keeps only the last pause open and rejects junk', () => {
    expect(parseLiveActiveTime(null)).toBeNull();
    expect(parseLiveActiveTime({ id: 'x', startedAt: 'soon', pauses: [] })).toBeNull();
    const live = parseLiveActiveTime({
      id: 'x',
      source: 'run',
      startedAt: min(0),
      pauses: [{ from: min(1) }, { from: min(2), to: min(3) }, { from: min(4) }],
      autoPause: 'rastiChange',
    });
    expect(live?.pauses).toEqual([{ from: min(2), to: min(3) }, { from: min(4) }]);
    expect(live?.autoPause).toBe('rastiChange');
  });
});

describe('normalizeActiveTimeRecord', () => {
  it('merges overlapping pauses and clips them to the measured time', () => {
    const rec = normalizeActiveTimeRecord(
      record({
        pauses: [
          { from: min(-5), to: min(2) },
          { from: min(10), to: min(20) },
          { from: min(15), to: min(25) },
          { from: min(85), to: min(95) },
        ],
      }),
    );
    expect(rec?.pauses).toEqual([
      { from: min(0), to: min(2) },
      { from: min(10), to: min(25) },
      { from: min(85), to: min(90) },
    ]);
  });

  it('rejects a record with no id, no sane times or an end before the start', () => {
    expect(normalizeActiveTimeRecord({ ...record(), id: '' })).toBeNull();
    expect(normalizeActiveTimeRecord({ ...record(), startedAt: 5 })).toBeNull();
    expect(normalizeActiveTimeRecord(record({ endedAt: min(-1) }))).toBeNull();
  });

  it('drops a bad planned length, kind or block mark; caps the text', () => {
    const rec = normalizeActiveTimeRecord({
      ...record(),
      source: 'robot',
      plannedMinutes: ACTIVE_TIME_LIMITS.MINUTES_MAX + 1,
      ageGroup: 'x'.repeat(200),
      blocks: [
        { blockIndex: 0, at: min(0), name: 'A', kind: 'drill' },
        { blockIndex: 1, at: min(200), name: 'late', kind: 'drill' },
        { blockIndex: 2, at: min(5), name: 'bad', kind: 'dance' },
      ],
    });
    expect(rec?.source).toBe('clock');
    expect(rec?.plannedMinutes).toBeUndefined();
    expect(rec?.ageGroup).toHaveLength(ACTIVE_TIME_LIMITS.AGE_GROUP_MAX);
    expect(rec?.blocks).toEqual([{ blockIndex: 0, at: min(0), name: 'A', kind: 'drill' }]);
  });

  it('detachedFromSession keeps the measurement, without its practice (T4)', () => {
    const rec = detachedFromSession(record({ sessionId: 'ts_1' }));
    expect(rec.sessionId).toBeUndefined();
    expect(rec.id).toBe('active_1');
  });
});

describe('the summary figures', () => {
  it('per-block rows split running and paused; a rasti section is one row', () => {
    const rows = activeBlockRows(
      record({
        endedAt: min(40),
        pauses: [
          { from: min(2), to: min(4) },
          { from: min(18), to: min(19) },
        ],
        blocks: [
          { blockIndex: 0, at: min(0), name: 'Lämmittely', kind: 'drill' },
          { blockIndex: 1, at: min(10), name: 'Rastit', kind: 'rasti' },
          { blockIndex: 2, at: min(18), name: 'Rastit', kind: 'rasti' },
          { blockIndex: 3, at: min(26), name: 'Peli', kind: 'drill' },
        ],
      }),
    );
    expect(rows.map((r) => [r.name, r.activeMs / 60_000, r.pausedMs / 60_000])).toEqual([
      ['Lämmittely', 8, 2],
      ['Rastit', 15, 1],
      ['Peli', 14, 0],
    ]);
  });

  it('the timeline alternates running and paused stretches', () => {
    expect(activeTimeline({ startedAt: min(0), pauses: [{ from: min(5), to: min(7) }] }, min(10)).map((s) => [s.paused, s.ms / 60_000])).toEqual([
      [false, 5],
      [true, 2],
      [false, 3],
    ]);
  });

  it('averagePct averages the records that have time', () => {
    expect(averagePct([])).toBeNull();
    expect(averagePct([record({ pauses: [{ from: min(0), to: min(9) }] }), record()])).toBe(95);
  });
});
