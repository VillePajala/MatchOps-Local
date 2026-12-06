import { session } from '../../../tests/fixtures/training';
import {
  nextPracticeDate,
  nextSessionDefaults,
  practiceWeekdays,
  sessionPlaceOptions,
  sessionThemeOptions,
} from '../sessionBuilder';
import { normalizeTrainingSession } from '../types';

/**
 * Iteration 1 PR 1 (owner 2026-12-06, plan section 13 #4-#6): a new session
 * starts from the previous practice; place and theme come from chips.
 */

// Wed 9 Dec 2026. Tue = 2, Thu = 4.
const TODAY = '2026-12-09';
const s = (id: string, date: string, extra: Parameters<typeof session>[0] = {}) => session({ id, date, ...extra });

describe('practiceWeekdays / nextPracticeDate (#6: the coach rhythm)', () => {
  const tueThu = [
    s('a', '2026-11-24', { startTime: '18:00' }),
    s('b', '2026-11-26', { startTime: '17:30' }),
    s('c', '2026-12-01', { startTime: '18:00' }),
    s('d', '2026-12-03', { startTime: '17:30' }),
  ];

  it('reads the weekdays used at least twice in the last six weeks', () => {
    expect(practiceWeekdays(tueThu, TODAY)).toEqual([2, 4]);
    // A one-off Saturday does not join the rhythm.
    expect(practiceWeekdays([...tueThu, s('x', '2026-12-05')], TODAY)).toEqual([2, 4]);
    // Older than six weeks: not part of the rhythm; cancelled ones never.
    expect(practiceWeekdays([s('old1', '2026-10-01'), s('old2', '2026-10-08')], TODAY)).toEqual([]);
    expect(practiceWeekdays([s('c1', '2026-12-01', { status: 'cancelled' }), s('c2', '2026-12-08', { status: 'cancelled' })], TODAY)).toEqual([]);
  });

  it('with nothing used twice, every weekday that was used counts', () => {
    expect(practiceWeekdays([s('one', '2026-12-01')], TODAY)).toEqual([2]);
  });

  it('the date is the next rhythm day without a session', () => {
    expect(nextPracticeDate(tueThu, TODAY)).toBe('2026-12-10'); // Thu
    expect(nextPracticeDate([...tueThu, s('thu', '2026-12-10')], TODAY)).toBe('2026-12-15'); // Tue
    // Today counts when it is a rhythm day and free.
    expect(nextPracticeDate(tueThu, '2026-12-08')).toBe('2026-12-08');
  });

  it('with no rhythm, the first day from today', () => {
    expect(nextPracticeDate([], TODAY)).toBe(TODAY);
    // Sessions older than six weeks give no rhythm; their dates are not in the way.
    expect(nextPracticeDate([s('old', '2026-10-07')], TODAY)).toBe(TODAY);
    // One session today: its weekday is the rhythm, today is taken -> next week.
    expect(nextPracticeDate([s('today', TODAY)], TODAY)).toBe('2026-12-16');
  });
});

describe('nextSessionDefaults (#6: copied from the previous practice)', () => {
  it('copies length, start time and place from the latest session on the same weekday', () => {
    const sessions = [
      s('tue', '2026-12-01', { startTime: '18:00', durationMinutes: 90, location: 'Kimpinen' }),
      s('thu', '2026-12-03', { startTime: '17:30', durationMinutes: 75, location: 'Halli' }),
      s('tue2', '2026-11-24', { startTime: '18:00' }),
      s('thu2', '2026-11-26', { startTime: '17:30' }),
    ];
    // Next rhythm day is Thu 10.12. -> the Thursday session is the model.
    const next = nextSessionDefaults(sessions, TODAY);
    expect(next).toMatchObject({ date: '2026-12-10', startTime: '17:30', durationMinutes: 75, location: 'Halli', teamId: 'team_1' });
    // A fresh session: new id, nothing else copied.
    expect(next.id).not.toBe('thu');
    expect(next.blocks).toEqual([]);
    expect(next.attendance).toEqual([]);
    expect(next.status).toBe('planned');
    expect(next).not.toHaveProperty('theme');
    expect(normalizeTrainingSession(next)).toEqual(next);
  });

  it('falls back to the latest session when none is on that weekday; carries its team and expected count', () => {
    const sessions = [s('only', '2026-12-05', { startTime: '10:00', location: 'Kenttä', teamId: 'team_2', expectedCount: 28 })];
    // Rhythm = Saturday -> Sat 12.12.
    expect(nextSessionDefaults(sessions, TODAY)).toMatchObject({
      date: '2026-12-12',
      startTime: '10:00',
      location: 'Kenttä',
      teamId: 'team_2',
      expectedCount: 28,
    });
    // A previous session for the whole age group: the new one is too.
    expect(nextSessionDefaults([s('x', '2026-12-05', { teamId: undefined })], TODAY)).not.toHaveProperty('teamId');
  });

  it('no earlier session: a blank session for today, for the whole age group', () => {
    const next = nextSessionDefaults([], TODAY);
    expect(next).toMatchObject({ date: TODAY, startTime: '', durationMinutes: 75 });
    expect(next).not.toHaveProperty('teamId');
  });
});

describe('chips (#4 place, #5 theme)', () => {
  it('places: earlier sessions (most recent first), then the venue book, each once', () => {
    const sessions = [
      s('a', '2026-11-24', { location: 'Kimpinen' }),
      s('b', '2026-12-03', { location: 'Halli' }),
      s('c', '2026-12-01', { location: ' kimpinen ' }),
      s('d', '2026-12-02', { location: undefined }),
    ];
    expect(sessionPlaceOptions(sessions, ['Kimpisen kenttä', 'halli', 'Kimpinen'])).toEqual(['Halli', 'kimpinen', 'Kimpisen kenttä']);
  });

  it('themes: most used first, then the focus tags not yet there', () => {
    const sessions = [
      s('a', '2026-11-24', { theme: 'Syöttäminen' }),
      s('b', '2026-11-26', { theme: 'Pienpelit' }),
      s('c', '2026-12-01', { theme: 'Pienpelit' }),
      s('d', '2026-12-03', { theme: '  ' }),
    ];
    expect(sessionThemeOptions(sessions, ['Lämmittely', 'Syöttäminen', 'Laukominen'])).toEqual([
      'Pienpelit',
      'Syöttäminen',
      'Lämmittely',
      'Laukominen',
    ]);
    expect(sessionThemeOptions([], ['Lämmittely'])).toEqual(['Lämmittely']);
  });
});
