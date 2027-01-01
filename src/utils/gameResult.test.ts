import { formatScore, formatMatchLine, formatTeams, resolveGameResult, RESULT_CLASSES, liveScoreNumeralClass, withGameSide } from './gameResult';
import { getShootoutTally, getShootoutWinner, hasDecidedShootout } from './shootout';
import type { ShootoutKick } from '@/types/game';

const kick = (team: 'home' | 'away', scored: boolean, order: number): ShootoutKick => ({
  id: `k${order}`,
  team,
  scored,
  order,
});

describe('shootout derivation', () => {
  it('tallies scored kicks per side', () => {
    const kicks = [kick('home', true, 0), kick('away', false, 1), kick('home', true, 2), kick('away', true, 3)];
    expect(getShootoutTally(kicks)).toEqual({ home: 2, away: 1 });
  });

  it('returns zero tally for undefined/empty', () => {
    expect(getShootoutTally(undefined)).toEqual({ home: 0, away: 0 });
    expect(getShootoutTally([])).toEqual({ home: 0, away: 0 });
  });

  it('picks the winner by higher tally', () => {
    expect(getShootoutWinner([kick('home', true, 0), kick('away', false, 1)])).toBe('home');
    expect(getShootoutWinner([kick('home', false, 0), kick('away', true, 1)])).toBe('away');
  });

  it('returns null for no kicks or a level/undecided shootout', () => {
    expect(getShootoutWinner(undefined)).toBeNull();
    expect(getShootoutWinner([])).toBeNull();
    expect(getShootoutWinner([kick('home', true, 0), kick('away', true, 1)])).toBeNull();
    expect(hasDecidedShootout([kick('home', true, 0), kick('away', true, 1)])).toBe(false);
  });

  it('handles free-form formats (single pair, best-of-3) by counting only', () => {
    // single-pair sudden death: home scores, away misses
    expect(getShootoutWinner([kick('home', true, 0), kick('away', false, 1)])).toBe('home');
    // best-of-3 ending 2-1
    const bo3 = [
      kick('home', true, 0), kick('away', true, 1),
      kick('home', false, 2), kick('away', false, 3),
      kick('home', true, 4), kick('away', false, 5),
    ];
    expect(getShootoutTally(bo3)).toEqual({ home: 2, away: 1 });
    expect(getShootoutWinner(bo3)).toBe('home');
  });
});

describe('resolveGameResult', () => {
  it('resolves regulation results by side (home perspective)', () => {
    expect(resolveGameResult({ homeScore: 2, awayScore: 1, homeOrAway: 'home' })).toBe('W');
    expect(resolveGameResult({ homeScore: 1, awayScore: 2, homeOrAway: 'home' })).toBe('L');
    expect(resolveGameResult({ homeScore: 1, awayScore: 1, homeOrAway: 'home' })).toBe('D');
  });

  it('inverts correctly when we are the away side', () => {
    expect(resolveGameResult({ homeScore: 2, awayScore: 1, homeOrAway: 'away' })).toBe('L');
    expect(resolveGameResult({ homeScore: 1, awayScore: 2, homeOrAway: 'away' })).toBe('W');
  });

  it('is identical to legacy logic for games without a shootout (back-compat)', () => {
    // level with no shootout stays a draw
    expect(resolveGameResult({ homeScore: 0, awayScore: 0, homeOrAway: 'home' })).toBe('D');
    expect(resolveGameResult({ homeScore: 3, awayScore: 3, homeOrAway: 'away', shootoutKicks: [] })).toBe('D');
  });

  it('breaks a level score via the penalty shootout (home perspective)', () => {
    const game = {
      homeScore: 3,
      awayScore: 3,
      homeOrAway: 'home' as const,
      shootoutKicks: [kick('home', true, 0), kick('away', false, 1)],
    };
    expect(resolveGameResult(game)).toBe('W');
  });

  it('breaks a level score via the penalty shootout (away perspective)', () => {
    const game = {
      homeScore: 2,
      awayScore: 2,
      homeOrAway: 'away' as const,
      shootoutKicks: [kick('home', true, 0), kick('away', false, 1)],
    };
    // home won the shootout, but we are away → Loss
    expect(resolveGameResult(game)).toBe('L');
  });

  it('resolves from a decided shootout on the kicks alone (no separate flag needed)', () => {
    // The logged kicks are the authority — a recorded shootout always resolves.
    const game = {
      homeScore: 3,
      awayScore: 3,
      homeOrAway: 'home' as const,
      shootoutKicks: [kick('home', true, 0), kick('away', false, 1)],
    };
    expect(resolveGameResult(game)).toBe('W');
  });

  it('a shootout never overrides a decided score', () => {
    // unequal score → shootout (if somehow present) is ignored
    const game = {
      homeScore: 4,
      awayScore: 2,
      homeOrAway: 'home' as const,
      shootoutKicks: [kick('away', true, 0)],
    };
    expect(resolveGameResult(game)).toBe('W');
  });

  it('a tied/incomplete shootout leaves the game a draw', () => {
    const game = {
      homeScore: 1,
      awayScore: 1,
      homeOrAway: 'home' as const,
      shootoutKicks: [kick('home', true, 0), kick('away', true, 1)],
    };
    expect(resolveGameResult(game)).toBe('D');
  });
});

describe('RESULT_CLASSES / liveScoreNumeralClass', () => {
  it('maps each result to the result tokens and N/A to a neutral score', () => {
    expect(RESULT_CLASSES.W).toEqual({ disc: 'bg-win/15 text-win', numeral: 's1-numeral-win', strip: 'bg-win' });
    expect(RESULT_CLASSES.L.numeral).toBe('s1-numeral-loss');
    expect(RESULT_CLASSES.D.numeral).toBe('s1-numeral-draw');
    expect(RESULT_CLASSES['N/A'].numeral).toBe('text-ink-3');
    // Green / red are for results only - no raw palette colours.
    for (const tone of Object.values(RESULT_CLASSES)) {
      expect(Object.values(tone).join(' ')).not.toMatch(/green|red|amber|action/);
    }
  });

  it('colours the live score by situation from our side (home)', () => {
    expect(liveScoreNumeralClass(2, 1, 'home')).toBe('s1-numeral-win');
    expect(liveScoreNumeralClass(0, 1, 'home')).toBe('s1-numeral-loss');
    expect(liveScoreNumeralClass(0, 0, 'home')).toBe('s1-numeral');
  });

  it('flips for an away game', () => {
    expect(liveScoreNumeralClass(0, 1, 'away')).toBe('s1-numeral-win');
    expect(liveScoreNumeralClass(2, 1, 'away')).toBe('s1-numeral-loss');
    expect(liveScoreNumeralClass(3, 3, 'away')).toBe('s1-numeral');
  });
});

/** @critical reading a score the wrong way round turns a win into a loss */
describe('formatScore / formatTeams', () => {
  it.each([
    ['home win', 3, 1, 'home', '3–1', 'Kotkat – Haukat'],
    ['home loss', 0, 2, 'home', '0–2', 'Kotkat – Haukat'],
    ['away win', 3, 1, 'away', '1–3', 'Haukat – Kotkat'],
    ['away loss', 0, 4, 'away', '4–0', 'Haukat – Kotkat'],
    ['away draw', 2, 2, 'away', '2–2', 'Haukat – Kotkat'],
    ['0-0', 0, 0, 'away', '0–0', 'Haukat – Kotkat'],
    ['no side stored', 3, 1, undefined, '3–1', 'Kotkat – Haukat'],
    ['neutral ground', 3, 1, 'neutral', '3–1', 'Kotkat – Haukat'],
  ])('%s', (_name, ours, theirs, side, score, teams) => {
    expect(formatScore(ours, theirs, side)).toBe(score);
    expect(formatTeams('Kotkat', 'Haukat', side)).toBe(teams);
  });

  it('names a match one way in every shared text: home first, the score never split', () => {
    expect(formatMatchLine('MePa', 'Rantakylän FC', 3, 2, 'home')).toBe('MePa–Rantakylän FC 3–\u20602');
    expect(formatMatchLine('MePa', 'Rantakylän FC', 3, 2, 'away')).toBe('Rantakylän FC–MePa 2–\u20603');
  });

  it('always gives back the stored home-away order, and the result stays ours', () => {
    for (const homeOrAway of ['home', 'away'] as const) {
      const game = { homeScore: 1, awayScore: 3, homeOrAway };
      const [ours, theirs] = homeOrAway === 'home' ? [1, 3] : [3, 1];
      expect(formatScore(ours, theirs, homeOrAway)).toBe('1–3');
      expect(resolveGameResult(game)).toBe(homeOrAway === 'home' ? 'L' : 'W');
    }
  });

  it('fills a missing side as home without touching the stored object', () => {
    const stored: { homeOrAway?: 'home' | 'away'; homeScore: number; awayScore: number } = { homeScore: 2, awayScore: 1 };
    expect(withGameSide(stored).homeOrAway).toBe('home');
    expect(stored).not.toHaveProperty('homeOrAway');
    const away = { homeOrAway: 'away' as const };
    expect(withGameSide(away)).toBe(away);
    expect(withGameSide(undefined)).toBeUndefined();
  });
});
