import { detachOthers, measurementPct, measurementsOf, stopClockForRun } from '../measurementLinks';
import { finishActiveTime, pauseActive, resumeActive, startActiveTime, type ActiveTimeRecord } from '../activeTime';
import { ACTIVE_CLOCK_SLOT, readLiveActiveTime, writeLiveActiveTime } from '../liveActiveTime';

const T0 = new Date(2026, 11, 18, 17, 30).getTime();
const MIN = 60_000;

/** A finished measurement: `minutes` long with one pause of `pausedMin`. */
const record = (id: string, sessionId: string | undefined, startedAt = T0, minutes = 50, pausedMin = 11): ActiveTimeRecord => {
  let live = startActiveTime(startedAt, { source: 'run', ...(sessionId ? { sessionId } : {}) });
  live = pauseActive(live, startedAt + 10 * MIN);
  live = resumeActive(live, startedAt + (10 + pausedMin) * MIN);
  return { ...finishActiveTime(live, startedAt + minutes * MIN), id };
};

/** An in-memory store: save returns what it stored, or null when told to fail. */
function store(initial: ActiveTimeRecord[]) {
  const s = { records: [...initial], fail: new Set<string>() };
  const save = jest.fn(async (r: ActiveTimeRecord) => {
    if (s.fail.has(r.id)) return null;
    s.records = [r, ...s.records.filter((x) => x.id !== r.id)];
    return r;
  });
  return { s, save };
}

beforeEach(() => {
  window.localStorage.removeItem('matchops.training.activeTime.' + ACTIVE_CLOCK_SLOT);
});

describe('measurementsOf / measurementPct', () => {
  it('lists a practice’s measurements except the given one; the percentage as the views show it', () => {
    const a = record('a', 'ts_1');
    const b = record('b', 'ts_1');
    const c = record('c', 'ts_2');
    expect(measurementsOf([a, b, c], 'ts_1').map((r) => r.id)).toEqual(['a', 'b']);
    expect(measurementsOf([a, b, c], 'ts_1', 'a').map((r) => r.id)).toEqual(['b']);
    // 50 min, 11 paused: 78 %.
    expect(measurementPct(a)).toBe(78);
  });
});

/** Rules 26 + 28 and owner Q4: the others are detached (kept, unattached); never deleted. */
describe('detachOthers', () => {
  it('detaches every other measurement of the practice and keeps the given one', async () => {
    const { s, save } = store([record('new', 'ts_1'), record('old', 'ts_1'), record('other', 'ts_2')]);
    await expect(detachOthers(s.records, save, 'ts_1', 'new')).resolves.toBe(true);
    const byId = new Map(s.records.map((r) => [r.id, r]));
    expect(byId.get('new')?.sessionId).toBe('ts_1');
    expect(byId.get('old')?.sessionId).toBeUndefined();
    expect(byId.get('other')?.sessionId).toBe('ts_2');
    expect(s.records).toHaveLength(3);
  });

  it('with no id kept, detaches all of them (Q4: marked not held)', async () => {
    const { s, save } = store([record('a', 'ts_1'), record('b', 'ts_1')]);
    await detachOthers(s.records, save, 'ts_1');
    expect(s.records.every((r) => r.sessionId === undefined)).toBe(true);
  });

  it('resolves false when a save failed', async () => {
    const { s, save } = store([record('new', 'ts_1'), record('old', 'ts_1')]);
    s.fail.add('old');
    await expect(detachOthers(s.records, save, 'ts_1', 'new')).resolves.toBe(false);
  });
});

/** Owner Q3: Aloita stops the stand-alone clock and saves it unattached. */
describe('stopClockForRun', () => {
  it('does nothing when no clock runs', async () => {
    const { save } = store([]);
    await expect(stopClockForRun(save, T0)).resolves.toBe('none');
    expect(save).not.toHaveBeenCalled();
  });

  it('saves the clock’s measurement unattached, ending now, and clears the clock', async () => {
    const { s, save } = store([]);
    writeLiveActiveTime(ACTIVE_CLOCK_SLOT, startActiveTime(T0, { source: 'clock', plannedMinutes: 75 }));
    await expect(stopClockForRun(save, T0 + 20 * MIN)).resolves.toBe('saved');
    expect(s.records).toHaveLength(1);
    expect(s.records[0]).toMatchObject({ source: 'clock', startedAt: T0, endedAt: T0 + 20 * MIN });
    expect(s.records[0].sessionId).toBeUndefined();
    expect(readLiveActiveTime(ACTIVE_CLOCK_SLOT, T0 + 20 * MIN)).toBeNull();
  });

  /** r36 (logic review #12): a clock still waiting for its first harjoite measured nothing. */
  it('a clock that never left its wait is dropped, not saved as 0 %', async () => {
    const { save } = store([]);
    writeLiveActiveTime(ACTIVE_CLOCK_SLOT, startActiveTime(T0, { source: 'clock', plannedMinutes: 75 }, true));
    await expect(stopClockForRun(save, T0 + 5 * MIN)).resolves.toBe('none');
    expect(save).not.toHaveBeenCalled();
    expect(readLiveActiveTime(ACTIVE_CLOCK_SLOT, T0 + 5 * MIN)).toBeNull();
  });

  it('a failed save keeps the clock running', async () => {
    const live = startActiveTime(T0, { source: 'clock' });
    const save = jest.fn(async () => null);
    writeLiveActiveTime(ACTIVE_CLOCK_SLOT, live);
    await expect(stopClockForRun(save, T0 + MIN)).resolves.toBe('failed');
    expect(readLiveActiveTime(ACTIVE_CLOCK_SLOT, T0 + MIN)?.id).toBe(live.id);
  });
});
