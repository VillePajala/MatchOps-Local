/**
 * @critical - a fixture created days ahead was stored and shown NOWHERE: the
 * recent strip filters unplayed games out, and nothing else looked for them.
 * This is the computation that finally surfaces it.
 */
import { buildHomeSummary, isFixtureDayOver, upcomingUntilMinutes, KICKOFF_GRACE_MINUTES } from '../homeSummary';
import { homeClock } from '../todayIso';
import type { AppState, SavedGamesCollection } from '@/types';

const TODAY = '2026-09-17';

const g = (over: Partial<AppState>): AppState => ({
  opponentName: 'HJK',
  homeOrAway: 'away',
  homeScore: 0,
  awayScore: 0,
  isPlayed: true,
  gameDate: TODAY,
  ...over,
} as AppState);

const summary = (games: SavedGamesCollection) =>
  buildHomeSummary(games, { today: TODAY });

describe('upcoming fixtures', () => {
  it('finds an unplayed match in the future', () => {
    const s = summary({ a: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Purppura' }) });

    expect(s.upcoming?.opponent).toBe('Purppura');
    expect(s.upcoming?.daysAway).toBe(3);
  });

  /** A match this afternoon is the most upcoming thing there is. */
  it('counts today as upcoming, not as past', () => {
    const s = summary({ a: g({ isPlayed: false, gameDate: TODAY }) });

    expect(s.upcoming).not.toBeNull();
    expect(s.upcoming?.daysAway).toBe(0);
  });

  it('picks the nearest when several are booked', () => {
    const s = summary({
      far: g({ isPlayed: false, gameDate: '2026-10-04', opponentName: 'Imatra' }),
      near: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Purppura' }),
      mid: g({ isPlayed: false, gameDate: '2026-09-24', opponentName: 'Saimaa' }),
    });

    expect(s.upcoming?.opponent).toBe('Purppura');
    // The strip shows what comes AFTER the card, never the carded match itself.
    expect(s.upcomingList.map((u) => u.opponent)).toEqual(['Saimaa', 'Imatra']);
  });

  /**
   * With one fixture booked there is nothing further ahead, so the strip is
   * empty and the toggle never appears - the card already says everything.
   */
  it('leaves the strip empty when the only fixture is the carded one', () => {
    const s = summary({ only: g({ isPlayed: false, gameDate: '2026-09-20' }) });

    expect(s.upcoming).not.toBeNull();
    expect(s.upcomingList).toEqual([]);
  });

  it('ignores a fixture whose date has passed', () => {
    const s = summary({ a: g({ isPlayed: false, gameDate: '2026-09-10' }) });

    expect(s.upcoming).toBeNull();
  });

  it('ignores played matches, however recent', () => {
    const s = summary({ a: g({ isPlayed: true, gameDate: '2026-09-20', gameStatus: 'gameEnd' }) });

    expect(s.upcoming).toBeNull();
  });

  it('is null when nothing is booked', () => {
    const s = summary({ a: g({ gameDate: '2026-09-14' }) });

    expect(s.upcoming).toBeNull();
    expect(s.upcomingList).toEqual([]);
  });

  /** Unplayed games stay out of Recent - the strips must not double up. */
  it('never appears in the recent strip as well', () => {
    const s = summary({
      past: g({ gameDate: '2026-09-14', gameStatus: 'gameEnd' }),
      future: g({ isPlayed: false, gameDate: '2026-09-20' }),
    });

    expect(s.recent.map((r) => r.id)).toEqual(['past']);
    expect(s.upcoming?.id).toBe('future');
    expect(s.upcomingList).toEqual([]);
  });

  /**
   * Demo prep 2026-11-25: two tournament matches on the same day showed in
   * creation order. Recent is newest first by date, then kick-off time (later
   * first); a match without a time comes after the timed ones that day.
   */
  it('orders Recent by date, then kick-off time, newest first', () => {
    const s = summary({
      morning: g({ gameDate: '2026-09-14', gameTime: '09:00', gameStatus: 'gameEnd' }),
      untimed: g({ gameDate: '2026-09-14', gameStatus: 'gameEnd' }),
      evening: g({ gameDate: '2026-09-14', gameTime: '18:30', gameStatus: 'gameEnd' }),
      noon: g({ gameDate: '2026-09-14', gameTime: '12:00', gameStatus: 'gameEnd' }),
      older: g({ gameDate: '2026-09-10', gameTime: '20:00', gameStatus: 'gameEnd' }),
      newer: g({ gameDate: '2026-09-16', gameStatus: 'gameEnd' }),
    });

    expect(s.recent.map((r) => r.id)).toEqual(['newer', 'evening', 'noon', 'morning', 'untimed', 'older']);
  });

  describe('the car button', () => {
    it('offers directions when the venue is pinned', () => {
      const s = summary({
        a: g({ isPlayed: false, gameDate: '2026-09-20', locationLat: 61.0583, locationLng: 28.1887 }),
      });

      expect(s.upcoming?.mapsUrl).toContain('destination=61.0583,28.1887');
    });

    /** Directions to a typed region name are a promise the button cannot keep. */
    it('offers nothing for a typed-only location', () => {
      const s = summary({ a: g({ isPlayed: false, gameDate: '2026-09-20', gameLocation: 'Itäinen alue' }) });

      expect(s.upcoming?.mapsUrl).toBeNull();
    });
  });

  describe('the countdown', () => {
    it.each([
      ['2026-09-17', 0],
      ['2026-09-18', 1],
      ['2026-09-24', 7],
    ])('reads %s as %i days away', (date, days) => {
      const s = summary({ a: g({ isPlayed: false, gameDate: date }) });
      expect(s.upcoming?.daysAway).toBe(days);
    });

    /** Built from calendar dates, so a clock change cannot shift "tomorrow". */
    it('survives a malformed date without throwing', () => {
      const s = summary({ a: g({ isPlayed: false, gameDate: 'not-a-date' }) });
      expect(s.upcoming).toBeNull();
    });
  });

  it('carries the venue and pitch separately', () => {
    const s = summary({
      a: g({ isPlayed: false, gameDate: '2026-09-20', gameLocation: 'Kimpisen kenttä', fieldNumber: 'TN 2' }),
    });

    expect(s.upcoming?.venue).toBe('Kimpisen kenttä');
    expect(s.upcoming?.fieldNumber).toBe('TN 2');
  });
});

describe('upcoming fixtures from a playing-time plan', () => {
  /**
   * A tournament day booked before the times are known: same date, no
   * kick-off. The plan's order decides, not the order they were created in.
   * @edge-case
   */
  it('orders same-day untimed games of one plan by the plan order', () => {
    const games = {
      game_300_x: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Third' }),
      game_100_y: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Second' }),
      game_200_z: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'First' }),
    };
    const s = buildHomeSummary(games, {
      today: TODAY,
      planOrder: {
        game_200_z: { planId: 'p', index: 0 },
        game_100_y: { planId: 'p', index: 1 },
        game_300_x: { planId: 'p', index: 2 },
      },
    });
    expect([s.upcoming?.opponent, ...s.upcomingList.map((u) => u.opponent)]).toEqual(['First', 'Second', 'Third']);
  });

  it('keeps kick-off time and creation order ahead of / outside the plan order', () => {
    const games = {
      game_300_x: g({ isPlayed: false, gameDate: '2026-09-20', gameTime: '09:00', opponentName: 'Timed' }),
      game_100_y: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Plan 2' }),
      game_200_z: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Plan 1' }),
      game_050_w: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Other plan' }),
    };
    const s = buildHomeSummary(games, {
      today: TODAY,
      planOrder: {
        game_300_x: { planId: 'p', index: 5 },
        game_200_z: { planId: 'p', index: 0 },
        game_100_y: { planId: 'p', index: 1 },
        game_050_w: { planId: 'q', index: 0 },
      },
    });
    // Timed first; then the untimed by creation (050 < 100) except where two of
    // the same plan meet - Plan 1 before Plan 2 although Plan 2 was made first.
    const order = [s.upcoming?.opponent, ...s.upcomingList.map((u) => u.opponent)];
    expect(order[0]).toBe('Timed');
    expect(order.indexOf('Plan 1')).toBeLessThan(order.indexOf('Plan 2'));
  });

  it('is unchanged without plan order (creation order)', () => {
    const games = {
      game_300_x: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Late' }),
      game_100_y: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Early' }),
    };
    const s = summary(games);
    expect([s.upcoming?.opponent, ...s.upcomingList.map((u) => u.opponent)]).toEqual(['Early', 'Late']);
  });
});

/**
 * "Upcoming" is date AND kick-off time (owner, 2026-11-29). The clock is
 * injected as minutes after local midnight, so nothing here depends on when
 * the suite runs.
 * @critical
 */
describe('a match today: upcoming until its kick-off window has passed', () => {
  const at = (hh: number, mm = 0) => hh * 60 + mm;
  // 10:00 kick-off, 2 x 25 min: upcoming until 10:00 + 50 + 30 grace = 11:20.
  const timed = (over: Partial<AppState> = {}) =>
    g({ isPlayed: false, gameDate: TODAY, gameTime: '10:00', numberOfPeriods: 2, periodDurationMinutes: 25, ...over });
  const build = (games: SavedGamesCollection, nowMinutes?: number, startedDecidesPlayed = false) =>
    buildHomeSummary(games, { today: TODAY, nowMinutes, startedDecidesPlayed });

  it('is the next game on the morning of its day', () => {
    expect(build({ a: timed() }, at(7, 30)).upcoming?.id).toBe('a');
  });

  it('stays the next game through kick-off and the grace', () => {
    expect(build({ a: timed() }, at(11, 19)).upcoming?.id).toBe('a');
  });

  it('stops being upcoming once kick-off + its length + the grace has passed', () => {
    expect(build({ a: timed() }, at(11, 20)).upcoming).toBeNull();
  });

  it('hands the card to the next fixture once today’s window is over', () => {
    const s = build({ a: timed(), b: g({ isPlayed: false, gameDate: '2026-09-20', opponentName: 'Purppura' }) }, at(18));
    expect(s.upcoming?.id).toBe('b');
  });

  it('counts a match with no kick-off time as upcoming for the whole day', () => {
    expect(build({ a: timed({ gameTime: '' }) }, at(23, 59)).upcoming?.id).toBe('a');
  });

  it('treats an unreadable time like no time', () => {
    expect(build({ a: timed({ gameTime: '25:99' }) }, at(23, 59)).upcoming?.id).toBe('a');
  });

  it('without a clock, keeps the date-only rule (today counts all day)', () => {
    expect(build({ a: timed() }).upcoming?.id).toBe('a');
  });

  it('basic layout: a match past its window today becomes the past card, 0 days ago', () => {
    const s = build({ a: timed() }, at(12), true);
    expect(s.upcoming).toBeNull();
    expect(s.basicCard).toMatchObject({ kind: 'past', game: { id: 'a', daysOverdue: 0 } });
  });

  it('basic layout: before the window ends it is upcoming, not the past card', () => {
    const s = build({ a: timed() }, at(9), true);
    expect(s.upcoming?.id).toBe('a');
    expect(s.basicCard).toMatchObject({ kind: 'next', game: { id: 'a' } });
  });
});

describe('upcomingUntilMinutes / isFixtureDayOver', () => {
  it('adds the regulation length and the grace to kick-off', () => {
    expect(
      upcomingUntilMinutes({ gameTime: '18:30', numberOfPeriods: 2, periodDurationMinutes: 30 }),
    ).toBe(18 * 60 + 30 + 60 + KICKOFF_GRACE_MINUTES);
  });

  it('is null without a usable time', () => {
    expect(upcomingUntilMinutes({ gameTime: undefined, numberOfPeriods: 2, periodDurationMinutes: 10 })).toBeNull();
    expect(upcomingUntilMinutes({ gameTime: 'klo 10', numberOfPeriods: 2, periodDurationMinutes: 10 })).toBeNull();
  });

  it('a past date is over and a future date is not, whatever the clock says', () => {
    const base = { gameTime: '10:00', numberOfPeriods: 2 as const, periodDurationMinutes: 10 };
    expect(isFixtureDayOver({ ...base, gameDate: '2026-09-16' }, TODAY, 0)).toBe(true);
    expect(isFixtureDayOver({ ...base, gameDate: '2026-09-18' }, TODAY, 1439)).toBe(false);
  });
});

describe('venue map link (venueMapUrl)', () => {
  it('searches the venue as written when it is not pinned', () => {
    const s = summary({ a: g({ isPlayed: false, gameDate: '2026-09-20', gameLocation: 'Kisapuiston tekonurmi' }) });
    expect(s.upcoming?.mapsUrl).toBeNull();
    expect(s.upcoming?.venueMapUrl).toBe(
      'https://www.google.com/maps/search/?api=1&query=Kisapuiston%20tekonurmi',
    );
  });

  it('uses the pin when there is one', () => {
    const s = summary({
      a: g({ isPlayed: false, gameDate: '2026-09-20', gameLocation: 'Kisapuisto', locationLat: 61.06, locationLng: 28.19 }),
    });
    expect(s.upcoming?.venueMapUrl).toBe('https://www.google.com/maps/search/?api=1&query=61.06,28.19');
  });

  it('is null without a venue', () => {
    const s = summary({ a: g({ isPlayed: false, gameDate: '2026-09-20' }) });
    expect(s.upcoming?.venueMapUrl).toBeNull();
  });
});

/**
 * Regression: Home rebuilt its summary from the inputs stored at boot, clock
 * included, so a match stayed "next" after its kick-off window had passed and
 * a re-dated match was judged against an hours-old time. Every rebuild now
 * re-reads the clock through homeClock.
 * @critical
 */
describe('rebuilding against the current clock', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const kickoffTen = g({ isPlayed: false, gameDate: TODAY, gameTime: '10:00', numberOfPeriods: 2, periodDurationMinutes: 25 });

  it('reads date and minutes from one instant', () => {
    jest.setSystemTime(new Date(2026, 8, 17, 9, 15, 0));
    expect(homeClock()).toEqual({ today: TODAY, nowMinutes: 9 * 60 + 15 });
  });

  it('drops a match from upcoming once the clock passes kick-off + length + grace', () => {
    jest.setSystemTime(new Date(2026, 8, 17, 9, 0, 0));
    const atBoot = { ...homeClock() };
    expect(buildHomeSummary({ a: kickoffTen }, atBoot).upcoming).not.toBeNull();

    // 10:00 + 2 x 25 + grace: one minute past the window.
    const until = 10 * 60 + 50 + KICKOFF_GRACE_MINUTES;
    jest.advanceTimersByTime((until - 9 * 60 + 1) * 60_000);

    // What the old refresh did: the boot clock carried forward.
    expect(buildHomeSummary({ a: kickoffTen }, atBoot).upcoming).not.toBeNull();
    // What it does now: the clock re-read at rebuild time.
    expect(buildHomeSummary({ a: kickoffTen }, { ...atBoot, ...homeClock() }).upcoming).toBeNull();
  });

  it('uses the edited date and time on the next rebuild', () => {
    jest.setSystemTime(new Date(2026, 8, 17, 12, 0, 0));
    const moved = { ...kickoffTen, gameTime: '18:00' };
    const s = buildHomeSummary({ a: moved }, homeClock());
    expect(s.upcoming).not.toBeNull();
    expect(s.upcoming?.daysAway).toBe(0);
  });

  it('turns the day over at local midnight', () => {
    jest.setSystemTime(new Date(2026, 8, 17, 23, 59, 0));
    const tomorrow = g({ isPlayed: false, gameDate: '2026-09-18', gameTime: '10:00' });
    expect(buildHomeSummary({ a: tomorrow }, homeClock()).upcoming?.daysAway).toBe(1);
    jest.advanceTimersByTime(2 * 60_000);
    expect(buildHomeSummary({ a: tomorrow }, homeClock()).upcoming?.daysAway).toBe(0);
  });
});
