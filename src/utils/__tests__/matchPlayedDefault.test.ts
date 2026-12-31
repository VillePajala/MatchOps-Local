/**
 * @critical - the season record depends on this. Too eager and every booked
 * fixture becomes a 0-0 draw; too reluctant and a match you played goes
 * missing. Both have already happened to the owner.
 */
import {
  countsAsPlayed,
  defaultIsPlayed,
  hasBeenPlayed,
  hasTimerProgress,
  isNeverStarted,
  isUnderWay,
  type PlayedFacts,
} from '../matchPlayedDefault';

const TODAY = '2026-09-18';

describe('defaultIsPlayed', () => {
  it.each([
    ['tomorrow', '2026-09-19'],
    ['next week', '2026-09-25'],
    ['today', TODAY],
  ])('a match %s has not been played yet', (_when, date) => {
    expect(defaultIsPlayed(date, TODAY)).toBe(false);
  });

  /** Entering a result after the fact: the past is the one thing that is done. */
  it.each([
    ['yesterday', '2026-09-17'],
    ['last month', '2026-08-15'],
  ])('a match %s is a result, not a fixture', (_when, date) => {
    expect(defaultIsPlayed(date, TODAY)).toBe(true);
  });
});

describe('hasBeenPlayed', () => {
  /**
   * THE OWNER'S OBJECTION, ANSWERED. They will not tick a box after the final
   * whistle, and they are right not to - a flag a person maintains will be
   * wrong. So the match says so itself.
   */
  it('a clock that has run means it was played', () => {
    expect(hasBeenPlayed({ timeElapsedInSeconds: 1, gameEvents: [] })).toBe(true);
  });

  it('anything recorded against it means it was played', () => {
    expect(hasBeenPlayed({ timeElapsedInSeconds: 0, gameEvents: [{ type: 'goal' }] })).toBe(true);
  });

  /**
   * Review 4.8: a pre-match note is not evidence the match was played - it marked a
   * booked fixture played (a phantom 0-0 draw) and re-promoted it after "not played".
   * @critical
   */
  it('a note alone before the match day does not mean it was played', () => {
    const notes = [{ type: 'note' }, { type: 'note' }];
    expect(hasBeenPlayed({ timeElapsedInSeconds: 0, gameEvents: notes, gameDate: '2026-11-21' }, '2026-11-19')).toBe(false);
    expect(hasBeenPlayed({ timeElapsedInSeconds: 0, gameEvents: notes })).toBe(false); // no date known
  });

  it('a note on the match day itself (a lineup reminder) does not; after it (a write-up) does', () => {
    const notes = [{ type: 'note' }];
    expect(hasBeenPlayed({ timeElapsedInSeconds: 0, gameEvents: notes, gameDate: '2026-11-21' }, '2026-11-21')).toBe(false);
    expect(hasBeenPlayed({ timeElapsedInSeconds: 0, gameEvents: notes, gameDate: '2026-11-21' }, '2026-11-22')).toBe(true);
  });

  it('a note together with a goal still means it was played', () => {
    expect(hasBeenPlayed({ timeElapsedInSeconds: 0, gameEvents: [{ type: 'note' }, { type: 'goal' }] })).toBe(true);
  });

  /** A fixture booked and not yet played has neither. */
  it('an untouched fixture has not been played', () => {
    expect(hasBeenPlayed({ timeElapsedInSeconds: 0, gameEvents: [] })).toBe(false);
  });

  it('copes with a match carrying neither field', () => {
    expect(hasBeenPlayed({})).toBe(false);
  });

  /** A 0-0 that really was played still has a clock behind it. */
  it('recognises a goalless match that was actually played', () => {
    expect(hasBeenPlayed({ timeElapsedInSeconds: 3600, gameEvents: [] })).toBe(true);
  });
});

describe('the two rules together', () => {
  /**
   * The full life of today's match, with the coach never touching the toggle:
   * booked in the morning, played in the afternoon, in the record by evening.
   */
  it('carries today s match from fixture to result without being asked', () => {
    const created = defaultIsPlayed(TODAY, TODAY);
    expect(created).toBe(false); // a fixture: on the next-match card, out of the record

    const afterKickOff = created || hasBeenPlayed({ timeElapsedInSeconds: 120, gameEvents: [] });
    expect(afterKickOff).toBe(true); // a result: in the record, no toggle touched
  });

  /** And a fixture that never happened stays out of the record on its own. */
  it('leaves a fixture nobody played out of the record', () => {
    const created = defaultIsPlayed('2026-09-25', TODAY);
    const later = created || hasBeenPlayed({ timeElapsedInSeconds: 0, gameEvents: [] });

    expect(later).toBe(false);
  });
});

/**
 * The played rule (C6, critical batch): only the match itself decides - full
 * time, or a clock that ran and stopped. Never a score, events or the flag.
 * @critical
 */
describe('the played rule', () => {
  const goal = { id: 'e1', type: 'goal', time: 0 };
  // [case, facts, timerProgress, underWay, neverStarted, countsAsPlayed]
  const cases: Array<[string, PlayedFacts, boolean, boolean, boolean, boolean]> = [
    ['a fresh fixture', { gameStatus: 'notStarted' }, false, false, true, false],
    ['no status at all (legacy)', {}, false, false, true, false],
    ['flagged played, nothing else (Uusi ottelu today/past)', { gameStatus: 'notStarted', isPlayed: true }, false, false, true, false],
    ['a legacy hand-entered score, no clock', { gameStatus: 'notStarted', homeScore: 3, awayScore: 1 }, false, false, true, true],
    ['a legacy hand-entered result flagged played', { gameStatus: 'notStarted', isPlayed: true, homeScore: 0, awayScore: 2, gameEvents: [goal] }, false, false, true, true],
    ['legacy goals recorded, no status', { gameEvents: [goal] }, false, false, true, true],
    ['an after-record draft (isPlayed false) with goals', { gameStatus: 'notStarted', isPlayed: false, gameEvents: [goal], homeScore: 1 }, false, false, true, false],
    ['flagged played, 0-0, no events', { gameStatus: 'notStarted', isPlayed: true, homeScore: 0, awayScore: 0 }, false, false, true, false],
    ['running, first seconds', { gameStatus: 'inProgress', timeElapsedInSeconds: 4 }, true, true, false, false],
    ['at a period break', { gameStatus: 'periodEnd', timeElapsedInSeconds: 900, completedIntervalDurations: [{ period: 1, duration: 900, timestamp: 1 }] }, true, true, false, false],
    ['under way with the clock at 0', { gameStatus: 'inProgress' }, false, true, false, false],
    ['ended', { gameStatus: 'gameEnd', timeElapsedInSeconds: 1800 }, true, false, false, true],
    ['ended with no clock (recorded afterwards)', { gameStatus: 'gameEnd', isPlayed: true }, false, false, false, true],
    ['ended although flagged not played', { gameStatus: 'gameEnd', isPlayed: false }, false, false, false, true],
    ['clock ran, status left at notStarted', { gameStatus: 'notStarted', timeElapsedInSeconds: 120 }, true, false, false, true],
    ['completed intervals only', { gameStatus: 'notStarted', completedIntervalDurations: [{ period: 1, duration: 600, timestamp: 1 }] }, true, false, false, true],
  ];

  it.each(cases)('%s', (_name, facts, timer, underWay, never, counts) => {
    expect(hasTimerProgress(facts)).toBe(timer);
    expect(isUnderWay(facts)).toBe(underWay);
    expect(isNeverStarted(facts)).toBe(never);
    expect(countsAsPlayed(facts)).toBe(counts);
  });

  it('a match under way is never a result, whatever its clock says', () => {
    expect(countsAsPlayed({ gameStatus: 'inProgress', timeElapsedInSeconds: 1700, homeScore: 2 })).toBe(false);
  });
});
