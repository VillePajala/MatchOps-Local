import { session } from '../../../tests/fixtures/training';
import {
  attendanceCounts,
  attendanceStatusOf,
  attendanceSummary,
  blockIndexByClock,
  clockToMinutes,
  formatSeconds,
  cardAttendance,
  minutesToClock,
  nextBlock,
  regroupFromPresent,
  rotationRoundAt,
  sessionTimeline,
  setAttendance,
  startTimer,
  timerSignal,
  timerStatus,
  toggledAttendance,
} from '../practiceCard';
import { attendingPlayerIds } from '../sessionBuilder';
import { ATTENDANCE_STATUSES, normalizeTrainingSession, type StationsBlock } from '../types';

// Fixture: 17:30 start; warm-up 10, rondo 15, stations 3 x 8 = 24 -> 49 min.
const s = session();
const stations = s.blocks[2] as StationsBlock;

describe('clock times', () => {
  it('parses and formats HH:MM (wrapping past midnight)', () => {
    expect(clockToMinutes('17:30')).toBe(1050);
    expect(clockToMinutes('')).toBeNull();
    expect(clockToMinutes('25:00')).toBeNull();
    expect(minutesToClock(1050)).toBe('17:30');
    expect(minutesToClock(24 * 60 + 5)).toBe('00:05');
  });

  /** @critical the card shows each block's clock time from the session start. */
  it('gives each block its start and end, from the session start', () => {
    const tl = sessionTimeline(s.blocks, s.startTime);
    expect(tl.map((e) => [e.startClock, e.endClock])).toEqual([
      ['17:30', '17:40'],
      ['17:40', '17:55'],
      ['17:55', '18:19'],
    ]);
    expect(tl.map((e) => [e.startMinute, e.endMinute])).toEqual([
      [0, 10],
      [10, 25],
      [25, 49],
    ]);
  });

  it('gives minutes only when the session has no start time', () => {
    const tl = sessionTimeline(s.blocks, '');
    expect(tl[1]).toMatchObject({ startMinute: 10, endMinute: 25 });
    expect(tl[1].startClock).toBeUndefined();
  });

  it('finds the block on now by the clock, only on the session day and inside the session', () => {
    const tl = sessionTimeline(s.blocks, s.startTime);
    const at = (hhmm: string) => clockToMinutes(hhmm)!;
    expect(blockIndexByClock(tl, s, s.date, at('17:29'))).toBeNull();
    expect(blockIndexByClock(tl, s, s.date, at('17:30'))).toBe(0);
    expect(blockIndexByClock(tl, s, s.date, at('17:40'))).toBe(1);
    expect(blockIndexByClock(tl, s, s.date, at('18:18'))).toBe(2);
    expect(blockIndexByClock(tl, s, s.date, at('18:19'))).toBeNull();
    expect(blockIndexByClock(tl, s, '2026-12-09', at('17:45'))).toBeNull();
    expect(blockIndexByClock(tl, { ...s, startTime: '' }, s.date, at('17:45'))).toBeNull();
  });
});

describe('block timer', () => {
  const t0 = 1_000_000;

  /** @critical start / next block / finish, timed from timestamps. */
  it('starts at the first block, moves on, and ends after the last', () => {
    const timer = startTimer(t0);
    expect(timer).toEqual({ blockIndex: 0, startedAt: t0 });
    expect(timerStatus(timer, s.blocks, t0 + 65_000)).toMatchObject({ blockIndex: 0, elapsedSeconds: 65, remainingSeconds: 600 - 65, round: null });

    const second = nextBlock(timer, s.blocks.length, t0 + 600_000)!;
    expect(second).toEqual({ blockIndex: 1, startedAt: t0 + 600_000 });
    const third = nextBlock(second, s.blocks.length, t0 + 1_500_000)!;
    expect(third.blockIndex).toBe(2);
    expect(nextBlock(third, s.blocks.length, t0 + 3_000_000)).toBeNull();
  });

  it('runs over into negative time instead of stopping', () => {
    expect(timerStatus(startTimer(t0), s.blocks, t0 + 11 * 60_000)?.remainingSeconds).toBe(-60);
  });

  /** @critical the rotation slot follows the clock inside a stations block. */
  it('tracks the station rotation and the time to the next change', () => {
    const timer = { blockIndex: 2, startedAt: t0 };
    expect(timerStatus(timer, s.blocks, t0)).toMatchObject({ round: 0, secondsToRotation: 480 });
    expect(timerStatus(timer, s.blocks, t0 + 8 * 60_000 + 30_000)).toMatchObject({ round: 1, secondsToRotation: 450 });
    expect(timerStatus(timer, s.blocks, t0 + 17 * 60_000)).toMatchObject({ round: 2, secondsToRotation: null });
    // Over time: stays on the last rotation.
    expect(rotationRoundAt(stations, 99 * 60)).toBe(2);
    expect(rotationRoundAt({ stations: [], rotationMinutes: 8 }, 100)).toBe(0);
  });

  /** @critical owner 2026-12-04: buzz once at each station change and at a block's end. */
  it('signals a station change and a block end once each, never on the first tick', () => {
    const timer = { blockIndex: 2, startedAt: t0 };
    const at = (sec: number) => timerStatus(timer, s.blocks, t0 + sec * 1000);
    expect(timerSignal(null, at(0))).toBeNull();
    expect(timerSignal(at(478), at(479))).toBeNull();
    expect(timerSignal(at(479), at(480))).toBe('rotation');
    expect(timerSignal(at(480), at(481))).toBeNull();
    expect(timerSignal(at(959), at(961))).toBe('rotation');
    expect(timerSignal(at(1439), at(1440))).toBe('blockEnd');
    expect(timerSignal(at(1440), at(1500))).toBeNull();
    // A plain block: only its end.
    const plain = startTimer(t0);
    expect(timerSignal(timerStatus(plain, s.blocks, t0 + 599_000), timerStatus(plain, s.blocks, t0 + 600_000))).toBe('blockEnd');
    // Moving to the next block is the coach's tap, not a signal.
    expect(timerSignal(at(100), timerStatus({ blockIndex: 1, startedAt: t0 }, s.blocks, t0))).toBeNull();
  });

  it('has no status for a block that no longer exists', () => {
    expect(timerStatus({ blockIndex: 9, startedAt: t0 }, s.blocks, t0)).toBeNull();
  });

  it('formats seconds as m:ss', () => {
    expect(formatSeconds(125)).toBe('2:05');
    expect(formatSeconds(-30)).toBe('-0:30');
    expect(formatSeconds(0)).toBe('0:00');
  });
});

describe('attendance', () => {
  const roster = ['p1', 'p2', 'p3', 'p4'];

  /** @critical owner 2026-12-04: two states on the card; old late shows Paikalla, excused Poissa. */
  it('everyone starts present; the card shows two states and one tap toggles them', () => {
    expect(attendanceStatusOf([], 'p1')).toBe('present');
    expect(ATTENDANCE_STATUSES.map(cardAttendance)).toEqual(['present', 'absent', 'present', 'absent']);
    expect(ATTENDANCE_STATUSES.map(toggledAttendance)).toEqual(['absent', 'present', 'absent', 'present']);
  });

  /** @critical marking one player records the whole roster (status only). */
  it('records the whole roster when one player is marked, keeping earlier marks', () => {
    const first = setAttendance([], roster, 'p3', 'absent');
    expect(first).toEqual([
      { playerId: 'p1', status: 'present' },
      { playerId: 'p2', status: 'present' },
      { playerId: 'p3', status: 'absent' },
      { playerId: 'p4', status: 'present' },
    ]);
    const second = setAttendance(first, roster, 'p1', 'late');
    expect(second.map((a) => a.status)).toEqual(['late', 'present', 'absent', 'present']);
    // Only the two fields: no reasons, no notes.
    for (const entry of second) expect(Object.keys(entry).sort()).toEqual(['playerId', 'status']);
  });

  it('keeps a player who has left the roster in that day\'s record', () => {
    const next = setAttendance([{ playerId: 'gone', status: 'absent' }], ['p1'], 'p1', 'late');
    expect(next).toEqual([
      { playerId: 'p1', status: 'late' },
      { playerId: 'gone', status: 'absent' },
    ]);
  });

  it('round-trips through storage with the four statuses only', () => {
    const attendance = ATTENDANCE_STATUSES.map((status, i) => ({ playerId: `p${i + 1}`, status }));
    expect(normalizeTrainingSession({ ...s, attendance })?.attendance).toEqual(attendance);
  });

  it('summarises here (present + late) of everyone recorded; nothing before attendance is taken', () => {
    expect(attendanceSummary([])).toBeNull();
    const a = setAttendance(setAttendance([], roster, 'p2', 'absent'), roster, 'p3', 'late');
    expect(attendanceSummary(a)).toEqual({ here: 3, total: 4 });
    // late counts as Paikalla, excused as Poissa; no entry = Paikalla.
    expect(attendanceCounts([...a, { playerId: 'p4', status: 'excused' }], [...roster, 'p5'])).toEqual({ present: 4, absent: 1 });
  });
});

describe('re-split from the players here', () => {
  /** @critical groups adapt: only present / late players, evenly. */
  it('splits only the players who are here into the block\'s groups', () => {
    const roster = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
    const attendance = [
      { playerId: 'p2', status: 'absent' as const },
      { playerId: 'p5', status: 'excused' as const },
      { playerId: 'p6', status: 'late' as const },
    ];
    const here = attendingPlayerIds(roster, attendance);
    const block = regroupFromPresent({ ...stations, groups: [['p1', 'p2'], ['p3', 'p5'], ['p4']] }, here);
    expect(block.groups).toEqual([['p1', 'p6'], ['p3', 'p7'], ['p4']]);
    expect(block.groups!.flat()).not.toEqual(expect.arrayContaining(['p2']));
    expect(block.groups!.flat()).not.toEqual(expect.arrayContaining(['p5']));
    // Everything else about the block stays.
    expect({ ...block, groups: undefined }).toEqual({ ...stations, groups: undefined });
  });
});
