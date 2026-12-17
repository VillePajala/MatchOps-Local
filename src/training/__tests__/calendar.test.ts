import { session } from '../../../tests/fixtures/training';
import {
  addDays,
  calendarGames,
  calendarMarks,
  dayAction,
  isoWeekNumber,
  isoWeekday,
  matchingSlot,
  monthGrid,
  reminderComesFirst,
  shiftMonth,
  slotFromSession,
  slotOccurrences,
  slotReminder,
  unplannedOccurrences,
  upsertSlot,
  weekDates,
  weekStartOf,
} from '../calendar';
import {
  copyBlocks,
  freeBlock,
  nextPracticeDate,
  nextSessionDefaults,
  previousPracticeWithDrills,
  sessionForSlot,
  sessionFromPrevious,
} from '../sessionBuilder';
import { normalizeTrainingSettings, trainingSchedule, type TrainingSchedule, type TrainingSlot } from '../types';
import type { SavedGamesCollection } from '@/types';

/**
 * Treenit iteration 4 (owner 2026-12-07, plan section 13.10): the calendar
 * grids (#25), the practice slots, their unplanned days and the Home reminder
 * (#26), nextPracticeDate with slots and the settings' new keys.
 */

// The grids step at local noon: run them in a zone with daylight saving.
const ORIGINAL_TZ = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'Europe/Helsinki';
});
afterAll(() => {
  process.env.TZ = ORIGINAL_TZ;
});

const tue: TrainingSlot = { id: 'slot_tue', weekday: 2, start: '17:00', end: '18:15', location: 'Kimpinen' };
const thu: TrainingSlot = { id: 'slot_thu', weekday: 4, start: '17:30', end: '19:00' };
const schedule = (extra: Partial<TrainingSchedule> = {}): TrainingSchedule => ({ slots: [tue, thu], daysOff: [], ...extra });
const s = (id: string, date: string, extra: Parameters<typeof session>[0] = {}) => session({ id, date, ...extra });

describe('dates and grids (#25)', () => {
  it('weeks start on Monday; ISO weekdays and week numbers', () => {
    expect(isoWeekday('2026-12-07')).toBe(1); // Monday
    expect(isoWeekday('2026-12-13')).toBe(7); // Sunday
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07');
    expect(weekDates('2026-12-09')).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
    expect(isoWeekNumber('2026-12-07')).toBe(50);
    // 1 Jan 2027 is a Friday: still week 53 of 2026.
    expect(isoWeekNumber('2027-01-01')).toBe(53);
    expect(isoWeekNumber('2027-01-04')).toBe(1);
  });

  it('a month is whole Monday-first weeks, the neighbours filling the edges', () => {
    const dec = monthGrid(2026, 11);
    expect(dec).toHaveLength(5);
    expect(dec[0][0]).toBe('2026-11-30'); // 1 Dec 2026 is a Tuesday
    expect(dec[4][6]).toBe('2027-01-03');
    for (const week of dec) expect(isoWeekday(week[0])).toBe(1);
    // February 2027 starts on a Monday and ends on a Sunday: exactly four rows.
    const feb = monthGrid(2027, 1);
    expect(feb).toHaveLength(4);
    expect(feb[0][0]).toBe('2027-02-01');
    expect(feb[3][6]).toBe('2027-02-28');
    // August 2027: starts on a Sunday -> six rows.
    expect(monthGrid(2027, 7)).toHaveLength(6);
  });

  it('daylight saving never skips or repeats a day (March and October in Helsinki)', () => {
    for (const [year, month] of [
      [2026, 2],
      [2026, 9],
    ]) {
      const days = monthGrid(year, month).flat();
      expect(new Set(days).size).toBe(days.length);
      for (let i = 1; i < days.length; i++) expect(days[i]).toBe(addDays(days[i - 1], 1));
    }
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
    expect(weekDates('2026-03-29')).toHaveLength(7);
  });

  it('months step across the year', () => {
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 });
    expect(shiftMonth(2027, 0, -1)).toEqual({ year: 2026, month: 11 });
    expect(shiftMonth(2026, 5, -18)).toEqual({ year: 2024, month: 11 });
  });
});

describe('slots, their period and the days off (#26)', () => {
  it('expands the slots on their weekdays, in time order', () => {
    const out = slotOccurrences(schedule(), '2026-12-07', '2026-12-13');
    expect(out.map((o) => `${o.date} ${o.slot.start}`)).toEqual(['2026-12-08 17:00', '2026-12-10 17:30']);
  });

  it('only inside the period; never on a day off (single dates and ranges)', () => {
    const sched = schedule({
      period: { from: '2026-12-09', to: '2026-12-31' },
      daysOff: [{ from: '2026-12-17' }, { from: '2026-12-22', to: '2027-01-06' }],
    });
    const dates = slotOccurrences(sched, '2026-12-01', '2027-01-31').map((o) => o.date);
    expect(dates).toEqual(['2026-12-10', '2026-12-15']);
  });

  it('a practice plans its slot: same time first, then a moved one; cancelled plans nothing', () => {
    const sched = schedule();
    const week = (sessions: ReturnType<typeof s>[]) => unplannedOccurrences(sched, sessions, '2026-12-07', '2026-12-13').map((o) => o.date);
    expect(week([])).toEqual(['2026-12-08', '2026-12-10']);
    expect(week([s('a', '2026-12-08', { startTime: '17:00' })])).toEqual(['2026-12-10']);
    // Moved to 17:45: still covers Thursday's 17:30 slot.
    expect(week([s('b', '2026-12-10', { startTime: '17:45' })])).toEqual(['2026-12-08']);
    expect(week([s('c', '2026-12-08', { startTime: '17:00', status: 'cancelled' })])).toEqual(['2026-12-08', '2026-12-10']);
    // Two slots the same day, one practice at the second one's time: the first stays open.
    const twice = { slots: [tue, { ...tue, id: 'late', start: '19:00', end: '20:00' }], daysOff: [] };
    expect(
      unplannedOccurrences(twice, [s('d', '2026-12-08', { startTime: '19:00' })], '2026-12-08', '2026-12-08').map((o) => o.slot.start),
    ).toEqual(['17:00']);
  });
});

describe('calendar marks (#25)', () => {
  const games = [
    { id: 'g1', date: '2026-12-10', time: '18:30', opponent: 'FC Kontu' },
    { id: 'g2', date: '2026-12-12', time: '', opponent: 'PK-35' },
  ];

  it('merges practices, games and unplanned slots by day, in time order', () => {
    const sessions = [s('p1', '2026-12-10', { startTime: '17:30', theme: 'Syötöt' })];
    const marks = calendarMarks(sessions, games, schedule(), '2026-12-07', '2026-12-13', '2026-12-07');
    expect(marks.get('2026-12-08')?.map((m) => m.kind)).toEqual(['unplanned']);
    // A day with both: the practice (17:30) and the game (18:30), the slot planned by the practice.
    expect(marks.get('2026-12-10')?.map((m) => `${m.kind} ${m.time}`)).toEqual(['practice 17:30', 'game 18:30']);
    expect(marks.get('2026-12-12')?.map((m) => m.kind)).toEqual(['game']);
    expect(marks.has('2026-12-09')).toBe(false);
  });

  it('never marks a past slot day as unplanned', () => {
    const marks = calendarMarks([], [], schedule(), '2026-12-07', '2026-12-13', '2026-12-09');
    expect(marks.has('2026-12-08')).toBe(false);
    expect(marks.get('2026-12-10')?.map((m) => m.kind)).toEqual(['unplanned']);
  });

  it('the same time: the practice before the game; no time last', () => {
    const marks = calendarMarks(
      [s('p', '2026-12-12', { startTime: '' }), s('q', '2026-12-12', { startTime: '10:00' })],
      [{ id: 'g', date: '2026-12-12', time: '10:00', opponent: 'X' }],
      { slots: [], daysOff: [] },
      '2026-12-12',
      '2026-12-12',
      '2026-12-01',
    );
    expect(marks.get('2026-12-12')?.map((m) => (m.kind === 'practice' ? m.session.id : m.kind))).toEqual(['q', 'game', 'p']);
  });

  /** r25: two practices at the same date and time are allowed; both show, the slot counts as planned, a tap lists them. */
  it('two practices at the same time: two marks, the slot planned, a tap opens the day list', () => {
    // 2026-12-08 is a Tuesday (tue slot 17:00).
    const both = [s('a', '2026-12-08', { startTime: '17:00' }), s('b', '2026-12-08', { startTime: '17:00' })];
    const marks = calendarMarks(both, [], schedule(), '2026-12-07', '2026-12-13', '2026-12-01').get('2026-12-08') ?? [];
    expect(marks.map((m) => (m.kind === 'practice' ? m.session.id : m.kind))).toEqual(['a', 'b']);
    expect(dayAction(marks)).toEqual({ kind: 'list' });
    expect(unplannedOccurrences(schedule(), both, '2026-12-07', '2026-12-13').map((o) => o.date)).toEqual(['2026-12-10']);
  });

  it('what a tap on a day does', () => {
    const practice = s('p', '2026-12-08');
    const pm = { kind: 'practice' as const, date: practice.date, time: '', session: practice };
    const um = { kind: 'unplanned' as const, date: '2026-12-08', time: '17:00', slot: tue };
    const gm = { kind: 'game' as const, date: '2026-12-08', time: '', game: games[0] };
    expect(dayAction([])).toEqual({ kind: 'plan' });
    expect(dayAction([pm])).toEqual({ kind: 'open', session: practice });
    expect(dayAction([um])).toEqual({ kind: 'planSlot', slot: tue });
    expect(dayAction([pm, pm])).toEqual({ kind: 'list' });
    expect(dayAction([pm, gm])).toEqual({ kind: 'list' });
    expect(dayAction([gm])).toEqual({ kind: 'list' });
  });

  it('reads the saved games: date, time, opponent; no date, no mark', () => {
    const saved = {
      a: { gameDate: '2026-12-10', gameTime: '18:30', opponentName: ' FC Kontu ' },
      b: { gameDate: '', opponentName: 'Nobody' },
      c: { gameDate: '2026-12-12', opponentName: 'PK-35' },
    } as unknown as SavedGamesCollection;
    expect(calendarGames(saved)).toEqual([
      { id: 'a', date: '2026-12-10', time: '18:30', opponent: 'FC Kontu' },
      { id: 'c', date: '2026-12-12', time: '', opponent: 'PK-35' },
    ]);
    expect(calendarGames(null)).toEqual([]);
  });
});

describe('the Home reminder (#26)', () => {
  // Monday 7 Dec 2026 at 12:00: tomorrow is Tuesday (the 17:00 slot).
  const monday = new Date(2026, 11, 7, 12, 0);
  const tuesdayNoon = new Date(2026, 11, 8, 12, 0);

  it('the day before: tomorrow', () => {
    expect(slotReminder(schedule(), [], monday)).toEqual({ kind: 'tomorrow', date: '2026-12-08', slot: tue });
  });

  it('on the day: today, until the slot ends', () => {
    expect(slotReminder(schedule(), [], tuesdayNoon)).toEqual({ kind: 'today', date: '2026-12-08', slot: tue });
    // After 18:15 today's is over; Wednesday has no slot, so nothing.
    expect(slotReminder(schedule(), [], new Date(2026, 11, 8, 18, 20))).toBeNull();
  });

  it('none when already planned, none without slots, none on a day off', () => {
    expect(slotReminder(schedule(), [s('p', '2026-12-08', { startTime: '17:00' })], monday)).toBeNull();
    expect(slotReminder({ slots: [], daysOff: [] }, [], monday)).toBeNull();
    expect(slotReminder(schedule({ daysOff: [{ from: '2026-12-08' }] }), [], monday)).toBeNull();
  });

  it('shown only before the next planned practice', () => {
    const r = { kind: 'tomorrow' as const, date: '2026-12-08', slot: tue };
    expect(reminderComesFirst(r, null)).toBe(true);
    expect(reminderComesFirst(r, { date: '2026-12-07', startTime: '18:00' })).toBe(false);
    expect(reminderComesFirst(r, { date: '2026-12-08', startTime: '19:00' })).toBe(true);
    expect(reminderComesFirst(r, { date: '2026-12-10', startTime: '' })).toBe(true);
  });
});

describe('nextPracticeDate / defaults with slots (#26)', () => {
  // A Mon / Wed rhythm in the sessions, but the slots say Tue / Thu: the slots win.
  const monWed = [s('a', '2026-11-30'), s('b', '2026-12-02'), s('c', '2026-11-23'), s('d', '2026-11-25')];

  it('prefers the first unplanned slot date over the rhythm', () => {
    expect(nextPracticeDate(monWed, '2026-12-07')).toBe('2026-12-07');
    expect(nextPracticeDate(monWed, '2026-12-07', schedule())).toBe('2026-12-08');
    // Tuesday planned: Thursday.
    expect(nextPracticeDate([...monWed, s('t', '2026-12-08', { startTime: '17:00' })], '2026-12-07', schedule())).toBe('2026-12-10');
    // Without slots, the rhythm as before.
    expect(nextPracticeDate(monWed, '2026-12-07', { slots: [], daysOff: [] })).toBe('2026-12-07');
  });

  it('the new practice takes the slot time, length and place; the rest from the previous practice', () => {
    const prev = [s('p', '2026-12-01', { startTime: '16:00', durationMinutes: 60, expectedCount: 30, location: 'Halli' })];
    const d = nextSessionDefaults(prev, '2026-12-07', schedule());
    expect(d).toMatchObject({ date: '2026-12-08', startTime: '17:00', durationMinutes: 75, location: 'Kimpinen', expectedCount: 30 });
    // A slot with no place keeps the previous practice's place.
    expect(sessionForSlot(prev, { date: '2026-12-10', slot: thu })).toMatchObject({ startTime: '17:30', durationMinutes: 90, location: 'Halli' });
  });

  it('"käytä viime kerran pohjaa": the previous practice\'s harjoitteet, copied with new ids', () => {
    const blocks = [{ ...freeBlock('Rondo', 15), id: 'b1' }, { ...freeBlock('Peli', 30), id: 'b2' }];
    const prev = [s('old', '2026-11-26', { blocks: [freeBlock('x')] }), s('last', '2026-12-03', { theme: 'Syötöt', blocks }), s('empty', '2026-12-04', { blocks: [] })];
    expect(previousPracticeWithDrills(prev, '2026-12-08')?.id).toBe('last');
    const made = sessionFromPrevious(prev, { date: '2026-12-08', slot: tue });
    expect(made).toMatchObject({ date: '2026-12-08', startTime: '17:00', location: 'Kimpinen', theme: 'Syötöt' });
    expect(made?.blocks.map((b) => (b.type === 'activity' ? b.title : ''))).toEqual(['Rondo', 'Peli']);
    expect(made?.blocks.map((b) => b.id)).not.toContain('b1');
    expect(made?.id).not.toBe('last');
    // The copy is deep: changing it leaves the old practice alone.
    expect(copyBlocks(blocks)[0]).not.toBe(blocks[0]);
    expect(sessionFromPrevious([], { date: '2026-12-08', slot: tue })).toBeNull();
  });
});

describe('"Treeniaika toistuu viikoittain" (#26)', () => {
  it('a practice on a slot day and time matches it', () => {
    expect(matchingSlot([tue, thu], { date: '2026-12-15', startTime: '17:00' })?.id).toBe('slot_tue');
    expect(matchingSlot([tue, thu], { date: '2026-12-15', startTime: '17:30' })).toBeUndefined();
    expect(matchingSlot([tue, thu], { date: '2026-12-15', startTime: '' })).toBeUndefined();
  });

  it('a practice becomes a slot: weekday, start, end from the length, place', () => {
    expect(slotFromSession({ date: '2026-12-11', startTime: '18:00', durationMinutes: 90, location: ' Halli ' }, 'n')).toEqual({
      id: 'n',
      weekday: 5,
      start: '18:00',
      end: '19:30',
      location: 'Halli',
    });
    expect(slotFromSession({ date: '2026-12-11', startTime: '23:30', durationMinutes: 90 }, 'n')?.end).toBe('23:59');
    expect(slotFromSession({ date: '2026-12-11', startTime: '', durationMinutes: 90 }, 'n')).toBeNull();
  });

  it('a slot replaces the one on the same weekday and start, else is added; sorted', () => {
    const moved = { ...tue, id: 'new', end: '18:30' };
    expect(upsertSlot([thu, tue], moved)).toEqual([moved, thu]);
    const mon = { id: 'm', weekday: 1, start: '18:00', end: '19:00' };
    expect(upsertSlot([tue, thu], mon).map((x) => x.id)).toEqual(['m', 'slot_tue', 'slot_thu']);
  });
});

describe('settings: the slots, period and days off in training_settings (no migration)', () => {
  it('round-trips the new keys next to the old ones', () => {
    const raw = {
      attendanceEnabled: true,
      slots: [thu, tue],
      slotPeriod: { from: '2026-08-01', to: '2027-05-31' },
      daysOff: [{ from: '2026-12-22', to: '2027-01-06' }, { from: '2026-12-17' }],
    };
    const n = normalizeTrainingSettings(JSON.parse(JSON.stringify(raw)));
    expect(n).toEqual({
      attendanceEnabled: true,
      slots: [tue, thu],
      slotPeriod: { from: '2026-08-01', to: '2027-05-31' },
      daysOff: [{ from: '2026-12-17' }, { from: '2026-12-22', to: '2027-01-06' }],
    });
    expect(trainingSchedule(n)).toEqual({ slots: [tue, thu], period: raw.slotPeriod, daysOff: n?.daysOff });
    expect(trainingSchedule(undefined)).toEqual({ slots: [], daysOff: [] });
  });

  it('drops what is malformed and keeps the rest', () => {
    const n = normalizeTrainingSettings({
      attendanceEnabled: false,
      slots: [
        tue,
        { ...thu, id: 'slot_tue' }, // duplicate id
        { id: 'bad_day', weekday: 8, start: '17:00', end: '18:00' },
        { id: 'bad_time', weekday: 3, start: '25:00', end: '18:00' },
        { id: 'backwards', weekday: 3, start: '18:00', end: '17:00' },
        { weekday: 3, start: '17:00', end: '18:00' }, // no id
        'nonsense',
        null,
      ],
      slotPeriod: { from: '2027-01-01', to: '2026-01-01' },
      daysOff: [{ from: 'x' }, { from: '2026-12-24', to: '2026-12-20' }, { from: '2026-12-25', to: null }, 3],
    });
    expect(n).toEqual({ attendanceEnabled: false, slots: [tue], daysOff: [{ from: '2026-12-25' }] });
    expect(normalizeTrainingSettings({ slots: 'all', slotPeriod: [], daysOff: {} })).toBeUndefined();
    expect(normalizeTrainingSettings({ slotPeriod: { to: '2027-05-31' } })).toEqual({ slotPeriod: { to: '2027-05-31' } });
  });
});
