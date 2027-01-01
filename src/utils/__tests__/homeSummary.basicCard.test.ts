/**
 * The basic Home card's states (critical batch: "Basic Home card: states") and
 * the played rule on Home (C6).
 *
 * Priority: running > next match today/future > the newest past game (ended,
 * started-not-ended, or never started) > empty. An ended game only takes the
 * card while no future match is booked; recording an older game never does.
 *
 * @critical - this card is the first thing a coach sees on match day.
 */
import { buildHomeSummary } from '../homeSummary';
import type { AppState, SavedGamesCollection } from '@/types';

const TODAY = '2027-01-09';

const g = (over: Partial<AppState>): AppState => ({
  opponentName: 'Pallo-Veikot',
  teamName: 'Kotkat',
  homeOrAway: 'home',
  homeScore: 0,
  awayScore: 0,
  isPlayed: true,
  gameStatus: 'notStarted',
  gameEvents: [],
  timeElapsedInSeconds: 0,
  numberOfPeriods: 2,
  periodDurationMinutes: 15,
  gameDate: TODAY,
  selectedPlayerIds: ['a', 'b', 'c'],
  ...over,
} as AppState);

const ended = (over: Partial<AppState> = {}) =>
  g({ gameStatus: 'gameEnd', timeElapsedInSeconds: 1800, ...over });

const basic = (games: SavedGamesCollection, opts: { currentGameId?: string | null; nowMinutes?: number } = {}) =>
  buildHomeSummary(games, {
    today: TODAY,
    startedDecidesPlayed: true,
    currentGameId: opts.currentGameId ?? null,
    nowMinutes: opts.nowMinutes,
  });

describe('the played rule on Home (C6)', () => {
  /** @critical a "Uusi ottelu" game dated in the past, flagged played, nothing more */
  it('a game that never kicked off is not a 0-0 result, whatever its flag', () => {
    for (const startedDecidesPlayed of [true, false]) {
      const s = buildHomeSummary({ a: g({ gameDate: '2027-01-02', isPlayed: true }) }, { today: TODAY, startedDecidesPlayed });
      expect(s.recent).toEqual([]);
      expect(s.playedCount).toBe(0);
      expect(s.lastPlayed).toBeNull();
    }
  });

  /** @critical existing coaches' results recorded before the played rule must not vanish from stats */
  it('a legacy result typed by hand without the clock still counts', () => {
    const s = basic({ a: g({ gameDate: '2027-01-02', homeScore: 3, awayScore: 1 }) });
    expect(s.playedCount).toBe(1);
    expect(s.recent.map((r) => r.id)).toEqual(['a']);
  });

  it('an after-record draft (flagged not played) does not count', () => {
    const s = basic({ a: g({ gameDate: '2027-01-02', isPlayed: false, homeScore: 3, awayScore: 1 }) });
    expect(s.playedCount).toBe(0);
    expect(s.recent).toEqual([]);
  });

  it('a match under way is in the recent list as live, never as a result, and is not counted', () => {
    const s = buildHomeSummary(
      { live: g({ gameStatus: 'inProgress', timeElapsedInSeconds: 540, awayScore: 1 }), old: ended({ gameDate: '2027-01-02' }) },
      { today: TODAY },
    );
    expect(s.recent.map((r) => [r.id, r.live ?? false])).toEqual([['live', true], ['old', false]]);
    expect(s.playedCount).toBe(1);
    expect(s.lastPlayed?.id).toBe('old');
  });

  it('the resume card of a match under way carries no result', () => {
    const s = basic({ live: g({ gameStatus: 'periodEnd', timeElapsedInSeconds: 900, homeScore: 2 }) }, { currentGameId: 'live' });
    expect(s.resume?.isPlayed).toBe(false);
    expect(s.resume?.inProgress).toBe(true);
  });

  it('the season record counts ended, clock-run and legacy recorded games, never a live one', () => {
    const s = buildHomeSummary(
      {
        won: ended({ gameDate: '2026-12-01', homeScore: 2 }),
        handTyped: g({ gameDate: '2026-12-02', homeScore: 5 }),
        live: g({ gameDate: TODAY, gameStatus: 'inProgress', timeElapsedInSeconds: 60 }),
      },
      {
        today: TODAY,
        hasConfiguredSeasonDates: true,
        clubSeasonStartDate: '2026-06-01',
        clubSeasonEndDate: '2027-05-31',
      },
    );
    expect(s.vuosi?.gamesPlayed).toBe(2);
    expect(s.vuosi?.wins).toBe(2);
  });
});

describe('basic Home card states', () => {
  it('no games: the empty card', () => {
    expect(basic({}).basicCard).toEqual({ kind: 'empty' });
  });

  it('a future match: the next-match card, with no later match', () => {
    const s = basic({ next: g({ gameDate: '2027-01-16' }) });
    expect(s.basicCard).toMatchObject({ kind: 'next', game: { id: 'next', daysAway: 7 } });
    expect(s.hasLaterMatch).toBe(false);
    expect(s.missingResult).toBeNull();
  });

  it('knows when a later match than the card is booked', () => {
    const s = basic({ next: g({ gameDate: '2027-01-16' }), later: g({ gameDate: '2027-01-23' }) });
    expect(s.basicCard).toMatchObject({ kind: 'next', game: { id: 'next' } });
    expect(s.hasLaterMatch).toBe(true);
  });

  it('today, before and after kick-off until the day is over: the match-day card', () => {
    const today = g({ gameTime: '10:00' });
    expect(basic({ t: today }, { nowMinutes: 9 * 60 }).basicCard).toMatchObject({ kind: 'next', game: { daysAway: 0 } });
    // 10:00 + 2 x 15 min + 30 min grace = 11:00
    expect(basic({ t: today }, { nowMinutes: 10 * 60 + 59 }).basicCard).toMatchObject({ kind: 'next' });
  });

  it('a match running today: the running card wins over everything', () => {
    const s = basic({
      live: g({ gameStatus: 'inProgress', timeElapsedInSeconds: 540, currentPeriod: 1 }),
      next: g({ gameDate: '2027-01-16' }),
    });
    expect(s.basicCard).toMatchObject({ kind: 'running', game: { id: 'live', inProgress: true, isPlayed: false } });
    // Where the running clock on the card stops.
    const live = g({ gameStatus: 'inProgress', timeElapsedInSeconds: 540, periodDurationMinutes: 20, numberOfPeriods: 2 });
    const endOf = (currentPeriod?: number) =>
      buildHomeSummary({ live: { ...live, currentPeriod } as AppState }, { today: TODAY, currentGameId: 'live' }).resume?.periodEndSeconds;
    expect([endOf(1), endOf(2), endOf(undefined)]).toEqual([1200, 2400, 1200]);
  });

  it('a match at a period break today is running too', () => {
    const s = basic({ live: g({ gameStatus: 'periodEnd', timeElapsedInSeconds: 900, currentPeriod: 1 }) });
    expect(s.basicCard).toMatchObject({ kind: 'running' });
  });

  /** @critical c6stale: yesterday's match left running is never shown as live or as a result */
  it('a past match whose clock ran and that never ended: the stale card', () => {
    const s = basic({
      stale: g({ gameDate: '2027-01-08', gameStatus: 'inProgress', timeElapsedInSeconds: 1280, currentPeriod: 2, awayScore: 1 }),
    });
    expect(s.basicCard).toMatchObject({ kind: 'stale', game: { id: 'stale', isPlayed: false, currentPeriod: 2 }, daysAgo: 1 });
    expect(s.playedCount).toBe(0);
  });

  it('an ended newest game and nothing booked: the ended card, with both team names', () => {
    const s = basic({ done: ended({ gameDate: '2027-01-08', homeScore: 3, awayScore: 1 }) });
    expect(s.basicCard).toMatchObject({
      kind: 'ended',
      game: { id: 'done', teamName: 'Kotkat', opponent: 'Pallo-Veikot', ourScore: 3, theirScore: 1, isPlayed: true },
    });
  });

  it('a game ended today takes the card while nothing is booked', () => {
    const s = basic({ done: ended({ gameTime: '10:00' }) }, { nowMinutes: 10 * 60 + 40 });
    expect(s.basicCard).toMatchObject({ kind: 'ended', game: { id: 'done' } });
  });

  it('a booked future match wins over the ended game; the result stays in the lists', () => {
    const s = basic({ done: ended({ gameDate: '2027-01-08' }), next: g({ gameDate: '2027-01-16' }) });
    expect(s.basicCard).toMatchObject({ kind: 'next', game: { id: 'next' } });
    expect(s.recent.map((r) => r.id)).toEqual(['done']);
    expect(s.missingResult).toBeNull();
  });

  it('a past game that never kicked off: the past card, N days ago', () => {
    const s = basic({ past: g({ gameDate: '2027-01-05', gameTime: '10:00' }) });
    expect(s.basicCard).toMatchObject({ kind: 'past', game: { id: 'past', daysOverdue: 4 } });
  });

  it('today, after the kick-off window, never kicked off: the past card, today', () => {
    const s = basic({ past: g({ gameTime: '10:00' }) }, { nowMinutes: 11 * 60 });
    expect(s.basicCard).toMatchObject({ kind: 'past', game: { id: 'past', daysOverdue: 0 } });
  });

  it('a game with goals recorded afterwards but not finished is still the past card (a draft)', () => {
    const s = basic({
      draft: g({ gameDate: '2027-01-05', isPlayed: false, gameEvents: [{ id: 'e', type: 'goal', time: 0 }] }),
    });
    expect(s.basicCard).toMatchObject({ kind: 'past', game: { id: 'draft' } });
  });

  /** "Recording an older game never takes over Home." */
  it('the newest past game decides: an older ended game never takes over', () => {
    const s = basic({
      older: ended({ gameDate: '2027-01-02' }),
      newest: g({ gameDate: '2027-01-08' }),
    });
    expect(s.basicCard).toMatchObject({ kind: 'past', game: { id: 'newest' } });
  });

  describe('the missing-result row under a future match', () => {
    it('shows the newest unrecorded past game until the future match day', () => {
      const s = basic({ past: g({ gameDate: '2027-01-08' }), next: g({ gameDate: '2027-01-16' }) });
      expect(s.basicCard).toMatchObject({ kind: 'next', game: { id: 'next' } });
      expect(s.missingResult).toMatchObject({ id: 'past', opponent: 'Pallo-Veikot', date: '2027-01-08' });
    });

    it('is gone on the future match day', () => {
      const s = basic({ past: g({ gameDate: '2027-01-08' }), next: g({ gameTime: '18:00' }) }, { nowMinutes: 9 * 60 });
      expect(s.basicCard).toMatchObject({ kind: 'next', game: { id: 'next', daysAway: 0 } });
      expect(s.missingResult).toBeNull();
    });

    it('is only for the newest past game: an ended newer game hides an older unrecorded one', () => {
      const s = basic({
        old: g({ gameDate: '2027-01-02' }),
        done: ended({ gameDate: '2027-01-08' }),
        next: g({ gameDate: '2027-01-16' }),
      });
      expect(s.missingResult).toBeNull();
    });

    it('is not shown for a started, unended game (that one is ended, not recorded)', () => {
      const s = basic({
        stale: g({ gameDate: '2027-01-08', gameStatus: 'inProgress', timeElapsedInSeconds: 300 }),
        next: g({ gameDate: '2027-01-16' }),
      });
      expect(s.missingResult).toBeNull();
    });
  });

  it('the full layout gets no basic card', () => {
    const s = buildHomeSummary({ next: g({ gameDate: '2027-01-16' }) }, { today: TODAY });
    expect(s.basicCard).toBeUndefined();
  });
});
