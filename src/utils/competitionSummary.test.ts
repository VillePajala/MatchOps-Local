/**
 * Competition summary (#34): played / upcoming split by the report's rule,
 * ordering, taso grouping (legacy games included) and the stats digest.
 */
import type { AppState, GameEvent } from '@/types/game';
import type { Player } from '@/types';
import { TestFixtures } from '../../tests/fixtures';
import type { DayReportTranslate } from '@/utils/playtimePlanner/dayReport';
import { buildCompetitionSummary, seriesIdForGame } from './competitionSummary';
import { orderCompetitionGames } from './competitionReport';

const t: DayReportTranslate = (_key, fallback) => fallback;

const EELI = { id: 'eeli', name: 'Eeli Esimerkki' } as Player;
const ONNI = { id: 'onni', name: 'Onni Malli' } as Player;
const AAPO = { id: 'aapo', name: 'Aapo Testi' } as Player;
const roster = [EELI, ONNI, AAPO];

const goal = (id: string, scorerId: string, assisterId?: string): GameEvent => ({
  id,
  type: 'goal',
  time: 60,
  scorerId,
  ...(assisterId ? { assisterId } : {}),
});

const played = (over: Partial<AppState>): AppState =>
  TestFixtures.games.completed({
    teamName: 'Kotkat P11',
    homeOrAway: 'home',
    availablePlayers: roster,
    playersOnField: [],
    selectedPlayerIds: ['eeli', 'onni'],
    gameEvents: [],
    playerPositions: undefined,
    shootoutKicks: undefined,
    isPlayed: true,
    homeScore: 1,
    awayScore: 0,
    seasonId: '',
    tournamentId: 't1',
    ...over,
  });

const upcoming = (over: Partial<AppState>): AppState =>
  played({ isPlayed: false, gameStatus: 'notStarted', homeScore: 0, awayScore: 0, gameEvents: [], ...over });

const SERIES = [
  { id: 's_kilpa', level: 'Kilpa' },
  { id: 's_harraste', level: 'Harraste' },
];
const tournament = { id: 't1', name: 'Joulufutis', series: SERIES };

describe('buildCompetitionSummary', () => {
  /** @critical lists agree with the report: same played games */
  it('splits played and upcoming by the report rule and excludes other competitions', () => {
    const games: Record<string, AppState> = {
      p1: played({ gameDate: '2026-12-01', opponentName: 'A', tournamentSeriesId: 's_kilpa' }),
      // Marked played but never started and no score: not played by the report rule.
      ghost: played({ gameDate: '2026-12-02', gameStatus: 'notStarted', homeScore: 0, awayScore: 0, opponentName: 'G' }),
      // A fixture marked not played, even with a score, is never "played".
      fixture: upcoming({ gameDate: '2026-12-03', homeScore: 2, opponentName: 'F' }),
      other: played({ tournamentId: 't2', gameDate: '2026-12-01' }),
    };
    const summary = buildCompetitionSummary(games, 'tournament', { id: 't1', name: 'Joulufutis' }, roster, t);
    const reportIds = orderCompetitionGames(games, 'tournament', 't1').map((i) => i.gameId);
    expect(summary.groups).toHaveLength(1);
    expect(summary.groups[0].played.map((r) => r.gameId)).toEqual(reportIds);
    expect(summary.groups[0].played.map((r) => r.gameId)).toEqual(['p1']);
    expect(summary.groups[0].upcoming.map((r) => r.gameId)).toEqual(['ghost', 'fixture']);
    expect(summary.playedCount).toBe(1);
    expect(summary.upcomingCount).toBe(2);
    expect(summary.grouped).toBe(false);
  });

  it('orders upcoming oldest first (date, kick-off, undated last) and played newest first', () => {
    const games: Record<string, AppState> = {
      u_late: upcoming({ gameDate: '2026-12-13', gameTime: '14:00' }),
      u_none: upcoming({ gameDate: '' }),
      u_early: upcoming({ gameDate: '2026-12-13', gameTime: '09:00' }),
      u_first: upcoming({ gameDate: '2026-12-12', gameTime: '18:00' }),
      p_old: played({ gameDate: '2026-11-01', gameTime: '10:00' }),
      p_new: played({ gameDate: '2026-11-08', gameTime: '10:00' }),
      p_mid: played({ gameDate: '2026-11-08', gameTime: '09:00' }),
    };
    const s = buildCompetitionSummary(games, 'tournament', { id: 't1', name: 'X' }, roster, t);
    expect(s.groups[0].upcoming.map((r) => r.gameId)).toEqual(['u_first', 'u_early', 'u_late', 'u_none']);
    expect(s.groups[0].played.map((r) => r.gameId)).toEqual(['p_new', 'p_mid', 'p_old']);
  });

  it('computes the record and scores from our side over played games only', () => {
    const games: Record<string, AppState> = {
      w: played({ gameDate: '2026-11-01', homeScore: 3, awayScore: 1 }),
      l: played({ gameDate: '2026-11-02', homeOrAway: 'away', homeScore: 2, awayScore: 0 }),
      d: played({ gameDate: '2026-11-03', homeScore: 1, awayScore: 1 }),
      future: upcoming({ gameDate: '2026-12-30' }),
    };
    const s = buildCompetitionSummary(games, 'tournament', { id: 't1', name: 'X' }, roster, t);
    expect(s.record).toMatchObject({ gamesPlayed: 3, wins: 1, losses: 1, ties: 1, goalsFor: 4, goalsAgainst: 4 });
    const loss = s.groups[0].played.find((r) => r.gameId === 'l')!;
    expect(loss).toMatchObject({ result: 'L', ourScore: 0, theirScore: 2 });
  });

  /** @critical tournaments with several taso are grouped by taso */
  it('groups a tournament with two or more taso, in the tournament\'s taso order, ungrouped last', () => {
    const games: Record<string, AppState> = {
      h1: played({ gameDate: '2026-12-12', tournamentSeriesId: 's_harraste' }),
      k1: played({ gameDate: '2026-12-12', tournamentSeriesId: 's_kilpa' }),
      kUp: upcoming({ gameDate: '2026-12-13', tournamentSeriesId: 's_kilpa' }),
      // Legacy: no series id, matched by its level (case-insensitive).
      legacy: played({ gameDate: '2026-12-11', tournamentSeriesId: undefined, tournamentLevel: 'harraste' }),
      // Neither: goes to the ungrouped bucket.
      loose: played({ gameDate: '2026-12-10', tournamentSeriesId: undefined, tournamentLevel: '' }),
    };
    const s = buildCompetitionSummary(games, 'tournament', tournament, roster, t);
    expect(s.grouped).toBe(true);
    expect(s.groups.map((g) => g.seriesId)).toEqual(['s_kilpa', 's_harraste', null]);
    expect(s.groups[0]).toMatchObject({ level: 'Kilpa' });
    expect(s.groups[0].played.map((r) => r.gameId)).toEqual(['k1']);
    expect(s.groups[0].upcoming.map((r) => r.gameId)).toEqual(['kUp']);
    expect(s.groups[1].played.map((r) => r.gameId)).toEqual(['h1', 'legacy']);
    expect(s.groups[2].played.map((r) => r.gameId)).toEqual(['loose']);
  });

  it('does not group a tournament with one taso, nor a league', () => {
    const games: Record<string, AppState> = {
      a: played({ gameDate: '2026-12-12', tournamentSeriesId: 's_kilpa' }),
      b: played({ gameDate: '2026-12-13', tournamentId: '', seasonId: 'season1' }),
    };
    const one = buildCompetitionSummary(games, 'tournament', { ...tournament, series: [SERIES[0]] }, roster, t);
    expect(one.grouped).toBe(false);
    expect(one.groups).toHaveLength(1);
    const league = buildCompetitionSummary(games, 'season', { id: 'season1', name: 'Sarja' }, roster, t);
    expect(league.grouped).toBe(false);
    expect(league.groups[0].played.map((r) => r.gameId)).toEqual(['b']);
  });

  it('drops empty taso groups and returns no groups when there are no games', () => {
    const s = buildCompetitionSummary({}, 'tournament', tournament, roster, t);
    expect(s.groups).toEqual([]);
    expect(s.playedCount).toBe(0);
    expect(s.record.gamesPlayed).toBe(0);
    expect(buildCompetitionSummary(null, 'season', { id: 'x', name: 'X' }, roster, t).groups).toEqual([]);
  });

  /** @critical stats: goals, assists and appearances only - never minutes */
  it('aggregates top scorers, top assisters and appearances over played games', () => {
    const games: Record<string, AppState> = {
      g1: played({
        gameDate: '2026-11-01',
        homeScore: 3,
        selectedPlayerIds: ['eeli', 'onni'],
        gameEvents: [goal('e1', 'eeli', 'onni'), goal('e2', 'eeli'), goal('e3', 'onni', 'eeli')],
      }),
      g2: played({
        gameDate: '2026-11-02',
        homeScore: 1,
        selectedPlayerIds: ['eeli', 'aapo'],
        gameEvents: [goal('e4', 'aapo', 'onni')],
      }),
      // Not played: its goal and squad do not count.
      fixture: upcoming({ gameDate: '2026-12-01', selectedPlayerIds: ['aapo'], gameEvents: [goal('e5', 'aapo')] }),
    };
    const s = buildCompetitionSummary(games, 'tournament', { id: 't1', name: 'X' }, roster, t, 2);
    expect(s.topScorers.map((p) => [p.playerId, p.goals])).toEqual([['eeli', 2], ['onni', 1]]);
    expect(s.topAssisters.map((p) => [p.playerId, p.assists])).toEqual([['onni', 2], ['eeli', 1]]);
    expect(s.appearances.map((p) => [p.playerId, p.games])).toEqual([['eeli', 2], ['aapo', 1], ['onni', 1]]);
    expect(Object.keys(s.appearances[0]).sort()).toEqual(['assists', 'games', 'goals', 'name', 'playerId']);
  });
});

describe('seriesIdForGame', () => {
  it('prefers the game\'s series id, falls back to its level, else null', () => {
    expect(seriesIdForGame(played({ tournamentSeriesId: 's_harraste' }), SERIES)).toBe('s_harraste');
    expect(seriesIdForGame(played({ tournamentSeriesId: 'gone', tournamentLevel: 'Kilpa' }), SERIES)).toBe('s_kilpa');
    expect(seriesIdForGame(played({ tournamentSeriesId: undefined, tournamentLevel: undefined }), SERIES)).toBeNull();
    expect(seriesIdForGame(played({ tournamentSeriesId: 's_kilpa' }), undefined)).toBeNull();
  });
});
