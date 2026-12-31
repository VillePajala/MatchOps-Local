import { computeTeamRecord, computeCompetitionRecord } from './teamRecord';
import type { AppState } from '@/types';

const g = (o: Partial<AppState> = {}): AppState => ({
  teamName: 'Meidän', opponentName: 'Vastustaja', gameDate: '2024-06-01', homeOrAway: 'home',
  homeScore: 0, awayScore: 0, isPlayed: true, gameStatus: 'gameEnd', seasonId: '', tournamentId: '', teamId: '',
  selectedPlayerIds: [], assessments: {}, ...o,
} as AppState);

describe('computeTeamRecord', () => {
  it('tallies W/D/L and goals from the coach perspective (honours homeOrAway)', () => {
    const rec = computeTeamRecord([
      g({ homeOrAway: 'home', homeScore: 3, awayScore: 1 }), // W, GF3 GA1
      g({ homeOrAway: 'away', homeScore: 2, awayScore: 2 }), // D, GF2 GA2
      g({ homeOrAway: 'away', homeScore: 3, awayScore: 1 }), // our=1 their=3 -> L, GF1 GA3
    ]);
    expect(rec.gamesPlayed).toBe(3);
    expect(rec.wins).toBe(1);
    expect(rec.ties).toBe(1);
    expect(rec.losses).toBe(1);
    expect(rec.goalsFor).toBe(6);
    expect(rec.goalsAgainst).toBe(6);
    expect(rec.goalDifference).toBe(0);
  });

  it('counts an old game without a side as a home game', () => {
    const rec = computeTeamRecord([g({ homeOrAway: undefined, homeScore: 3, awayScore: 1 })]);
    expect(rec).toMatchObject({ wins: 1, losses: 0, goalsFor: 3, goalsAgainst: 1 });
  });

  it('is empty for no games', () => {
    expect(computeTeamRecord([])).toEqual({
      gamesPlayed: 0, wins: 0, losses: 0, ties: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0,
    });
  });
});

describe('computeCompetitionRecord', () => {
  /** The played rule (C6): ended, or the clock ran and it is not under way - never the flag alone. */
  it('counts only played games: ended, or clocked and not under way; legacy games without the flag included', () => {
    const rec = computeCompetitionRecord([
      g({ homeScore: 3, awayScore: 1 }),
      g({ homeScore: 0, awayScore: 0, isPlayed: false, gameStatus: 'notStarted' }),
      g({ homeScore: 1, awayScore: 2, isPlayed: undefined }),
      // Flag only (a "Uusi ottelu" game that defaulted to played): not a 0-0.
      g({ homeScore: 0, awayScore: 0, isPlayed: true, gameStatus: 'notStarted' }),
      // Under way: never a result yet.
      g({ homeScore: 5, awayScore: 0, gameStatus: 'inProgress', timeElapsedInSeconds: 600 }),
    ]);
    expect(rec.gamesPlayed).toBe(2);
    expect(rec.wins).toBe(1);
    expect(rec.losses).toBe(1);
    expect(rec.goalDifference).toBe(1);
  });

  it('is empty when nothing has been played', () => {
    expect(computeCompetitionRecord([g({ isPlayed: false, gameStatus: 'notStarted' })]).gamesPlayed).toBe(0);
  });
});
