import { isGameInPlayerScope, calculatePlayerStats, withoutFairPlayCard, gameSquadForExport } from './playerStats';
import { Player, Season, Tournament, AppState, GameEvent, PlayerStatAdjustment } from '@/types';

describe('calculatePlayerStats', () => {
  const player: Player = { id: 'p1', name: 'John', nickname: 'John', color: '#fff', isGoalie: false };

  const seasons: Season[] = [{ id: 's1', name: 'Season 1' } as Season];
  const tournaments: Tournament[] = [{ id: 't1', name: 'Tourn 1' } as Tournament];

  const game1 = {
    teamName: 'A', opponentName: 'B', gameDate: '2024-01-01', homeScore: 2, awayScore: 1,
    gameNotes: '', homeOrAway: 'home' as const, numberOfPeriods: 2 as const, periodDurationMinutes: 1,
    currentPeriod: 1, gameStatus: 'gameEnd' as const, selectedPlayerIds: ['p1'], seasonId: 's1',
    tournamentId: '', gameLocation: '', gameTime: '',
    gameEvents: [{ id: 'g1', type: 'goal', time: 10, scorerId: 'p1' } as GameEvent],
    timeElapsedInSeconds: 0, startTimestamp: null,
    isTimerRunning: false, subIntervalMinutes: 1, nextSubDueTimeSeconds: 0,
    subAlertLevel: 'none' as const, lastSubConfirmationTimeSeconds: 0,
    completedIntervalDurations: [], showPlayerNames: true,
    assessments: {},
    playersOnField: [],
    opponents: [],
    drawings: [],
    availablePlayers: [],
    tacticalDiscs: [],
    tacticalBallPosition: null,
    tacticalDrawings: [],
  } as AppState;

  const game2 = {
    teamName: 'A', opponentName: 'C', gameDate: '2024-02-01', homeScore: 0, awayScore: 1,
    gameNotes: '', homeOrAway: 'home' as const, numberOfPeriods: 2 as const, periodDurationMinutes: 1,
    currentPeriod: 1, gameStatus: 'gameEnd' as const, selectedPlayerIds: ['p1'], seasonId: '',
    tournamentId: 't1', gameLocation: '', gameTime: '',
    gameEvents: [{ id: 'a1', type: 'goal', time: 20, scorerId: 'other', assisterId: 'p1' } as GameEvent],
    timeElapsedInSeconds: 0, startTimestamp: null,
    isTimerRunning: false, subIntervalMinutes: 1, nextSubDueTimeSeconds: 0,
    subAlertLevel: 'none' as const, lastSubConfirmationTimeSeconds: 0,
    completedIntervalDurations: [], showPlayerNames: true,
    assessments: {},
    playersOnField: [],
    opponents: [],
    drawings: [],
    availablePlayers: [],
    tacticalDiscs: [],
    tacticalBallPosition: null,
    tacticalDrawings: [],
  } as AppState;

  const savedGames = { g1: game1, g2: game2 };

  it('calculates totals correctly', () => {
    const stats = calculatePlayerStats(player, savedGames, seasons, tournaments);
    expect(stats.totalGames).toBe(2);
    expect(stats.totalGoals).toBe(1);
    expect(stats.totalAssists).toBe(1);
    expect(stats.avgGoalsPerGame).toBeCloseTo(0.5);
    expect(stats.performanceBySeason['s1'].gamesPlayed).toBe(1);
    expect(stats.performanceByTournament['t1'].gamesPlayed).toBe(1);
  });

  describe('game captains (captainId)', () => {
    it('counts the games this player wore the armband, and nobody else’s', () => {
      const games = {
        g1: { ...game1, captainId: 'p1' } as AppState,
        g2: { ...game2, captainId: 'p2' } as AppState,
      };
      expect(calculatePlayerStats(player, games, seasons, tournaments).totalCaptaincies).toBe(1);
      expect(calculatePlayerStats(player, savedGames, seasons, tournaments).totalCaptaincies).toBe(0);
    });

    /**
     * @edge-case - a captain id left behind after the player was dropped from
     * the squad is a stale record, not a game they played.
     */
    it('does not count a game the player was no longer in the squad for', () => {
      const dropped = { g1: { ...game1, selectedPlayerIds: ['p2'], captainId: 'p1' } as AppState };
      expect(calculatePlayerStats(player, dropped, seasons, tournaments).totalCaptaincies).toBe(0);
    });

    /**
     * @critical - the count must obey the same scope as every other number on
     * the page, or the summary disagrees with the table above it.
     */
    it('respects the friendly and team scope the rest of the stats use', () => {
      const friendly = {
        gf: { ...game1, isFriendly: true, captainId: 'p1', gameDate: '2024-03-01' } as AppState,
      };
      expect(calculatePlayerStats(player, friendly, seasons, tournaments).totalCaptaincies).toBe(0);
      expect(
        calculatePlayerStats(player, friendly, seasons, tournaments, undefined, undefined, true)
          .totalCaptaincies,
      ).toBe(1);
    });
  });

  describe('friendly matches (isFriendly)', () => {
    // A friendly that ALSO carries a season tag - the edge case the plan doc
    // says the friendly flag must win: never counted in the season breakdown.
    const friendlyWithSeason = {
      ...game1,
      seasonId: 's1',
      isFriendly: true,
      gameDate: '2024-03-01',
      gameEvents: [{ id: 'f1', type: 'goal', time: 5, scorerId: 'p1' } as GameEvent],
    } as AppState;
    const withFriendly = { ...savedGames, gf: friendlyWithSeason };

    it('excludes friendlies from a player’s totals by default', () => {
      const stats = calculatePlayerStats(player, withFriendly, seasons, tournaments);
      expect(stats.totalGames).toBe(2); // g1 + g2 only, the friendly is skipped
      expect(stats.totalGoals).toBe(1); // the friendly goal is not counted
    });

    it('includeFriendlies folds a friendly into the OVERALL total but NEVER into a season breakdown', () => {
      const stats = calculatePlayerStats(player, withFriendly, seasons, tournaments, undefined, undefined, true);
      expect(stats.totalGames).toBe(3); // friendly now counts toward the career total
      expect(stats.totalGoals).toBe(2);
      // ...but the friendly-with-season game must NOT leak into the season breakdown.
      expect(stats.performanceBySeason['s1'].gamesPlayed).toBe(1); // still only the competitive game
      expect(stats.performanceBySeason['s1'].goals).toBe(1);
    });
  });

  /**
   * Tests fair play card aggregation from game events
   * @critical
   */
  describe('Fair Play Card Aggregation', () => {
    it('should count fair play cards for a player across games', () => {
      const playerWithFairPlay = { ...player, receivedFairPlayCard: true };
      const gameWithFairPlay = {
        ...game1,
        playersOnField: [playerWithFairPlay],
        availablePlayers: [],
        gameEvents: [
          { id: 'g1', type: 'goal', time: 10, scorerId: 'p1' } as GameEvent,
        ],
      } as AppState;

      const game2WithFairPlay = {
        ...game2,
        playersOnField: [],
        availablePlayers: [playerWithFairPlay],
      } as AppState;

      const gamesWithFairPlay = { g1: gameWithFairPlay, g2: game2WithFairPlay };
      const stats = calculatePlayerStats(player, gamesWithFairPlay, seasons, tournaments);

      expect(stats.totalFairPlayCards).toBe(2);
    });

    it('should not count fair play cards for other players', () => {
      const otherPlayer = { id: 'other', name: 'Other', nickname: 'Other', color: '#fff', isGoalie: false, receivedFairPlayCard: true };
      const gameWithOtherPlayerFairPlay = {
        ...game1,
        playersOnField: [player, otherPlayer],
        availablePlayers: [],
        gameEvents: [
          { id: 'g1', type: 'goal', time: 10, scorerId: 'p1' } as GameEvent,
        ],
      } as AppState;

      const games = { g1: gameWithOtherPlayerFairPlay };
      const stats = calculatePlayerStats(player, games, seasons, tournaments);

      expect(stats.totalFairPlayCards).toBe(0);
    });

    it('should aggregate fair play cards in season performance', () => {
      const playerWithFairPlay = { ...player, receivedFairPlayCard: true };
      const gameWithFairPlay = {
        ...game1,
        seasonId: 's1',
        playersOnField: [playerWithFairPlay],
        availablePlayers: [],
        gameEvents: [
          { id: 'g1', type: 'goal', time: 10, scorerId: 'p1' } as GameEvent,
        ],
      } as AppState;

      const games = { g1: gameWithFairPlay };
      const stats = calculatePlayerStats(player, games, seasons, tournaments);

      expect(stats.performanceBySeason['s1'].fairPlayCards).toBe(1);
    });

    it('should aggregate fair play cards in tournament performance', () => {
      const playerWithFairPlay = { ...player, receivedFairPlayCard: true };
      const gameWithFairPlay = {
        ...game2,
        tournamentId: 't1',
        playersOnField: [],
        availablePlayers: [playerWithFairPlay],
        gameEvents: [
          { id: 'a1', type: 'goal', time: 20, scorerId: 'other', assisterId: 'p1' } as GameEvent,
        ],
      } as AppState;

      const games = { g2: gameWithFairPlay };
      const stats = calculatePlayerStats(player, games, seasons, tournaments);

      expect(stats.performanceByTournament['t1'].fairPlayCards).toBe(1);
    });

    it('should handle games with no fair play cards', () => {
      const stats = calculatePlayerStats(player, savedGames, seasons, tournaments);

      expect(stats.totalFairPlayCards).toBe(0);
      expect(stats.performanceBySeason['s1'].fairPlayCards).toBe(0);
      expect(stats.performanceByTournament['t1'].fairPlayCards).toBe(0);
    });
  });

  /**
   * Tests tournament winner detection
   * @critical
   */
  describe('Tournament Winner Detection', () => {
    it('should detect player as tournament winner when awardedPlayerId matches', () => {
      const tournamentWithAward: Tournament[] = [
        { id: 't1', name: 'Tourn 1', awardedPlayerId: 'p1' } as Tournament,
      ];

      const stats = calculatePlayerStats(player, savedGames, seasons, tournamentWithAward);

      expect(stats.performanceByTournament['t1'].isTournamentWinner).toBe(true);
    });

    it('should not detect player as tournament winner when awardedPlayerId does not match', () => {
      const tournamentWithDifferentAward: Tournament[] = [
        { id: 't1', name: 'Tourn 1', awardedPlayerId: 'other' } as Tournament,
      ];

      const stats = calculatePlayerStats(player, savedGames, seasons, tournamentWithDifferentAward);

      expect(stats.performanceByTournament['t1'].isTournamentWinner).toBe(false);
    });

    it('should handle tournaments with no award', () => {
      const tournamentWithoutAward: Tournament[] = [
        { id: 't1', name: 'Tourn 1' } as Tournament,
      ];

      const stats = calculatePlayerStats(player, savedGames, seasons, tournamentWithoutAward);

      // When awardedPlayerId is undefined, the comparison results in false
      expect(stats.performanceByTournament['t1'].isTournamentWinner).toBe(false);
    });

    it('should correctly identify winner across multiple tournaments', () => {
      const gameInT2 = {
        ...game2,
        tournamentId: 't2',
      } as AppState;

      const multipleTournaments: Tournament[] = [
        { id: 't1', name: 'Tourn 1', awardedPlayerId: 'p1' } as Tournament,
        { id: 't2', name: 'Tourn 2', awardedPlayerId: 'other' } as Tournament,
      ];

      const games = { g1: game2, g2: gameInT2 };
      const stats = calculatePlayerStats(player, games, seasons, multipleTournaments);

      expect(stats.performanceByTournament['t1'].isTournamentWinner).toBe(true);
      expect(stats.performanceByTournament['t2'].isTournamentWinner).toBe(false);
    });
  });

  /**
   * Tests combined scenarios with fair play cards and tournament awards
   * @integration
   */
  describe('Combined Fair Play and Tournament Awards', () => {
    it('should correctly aggregate both fair play cards and tournament winner status', () => {
      const playerWithFairPlay = { ...player, receivedFairPlayCard: true };
      const tournamentWithAward: Tournament[] = [
        { id: 't1', name: 'Championship', awardedPlayerId: 'p1' } as Tournament,
      ];

      const gameWithAll = {
        ...game2,
        tournamentId: 't1',
        playersOnField: [playerWithFairPlay],
        availablePlayers: [],
        gameEvents: [
          { id: 'g1', type: 'goal', time: 10, scorerId: 'p1' } as GameEvent,
        ],
      } as AppState;

      const games = { g1: gameWithAll };
      const stats = calculatePlayerStats(player, games, seasons, tournamentWithAward);

      expect(stats.totalFairPlayCards).toBe(1);
      expect(stats.performanceByTournament['t1'].fairPlayCards).toBe(1);
      expect(stats.performanceByTournament['t1'].isTournamentWinner).toBe(true);
      expect(stats.performanceByTournament['t1'].goals).toBe(1);
    });
  });

  /**
   * Tests fair play cards in manual adjustments (external games)
   * @critical
   */
  describe('external game positions (053)', () => {
    /**
     * @critical - an external game with positions must leave the same trail
     * as an own match: the per-game row carries them for the position summary.
     */
    it('carries positions and sport onto the external per-game row', () => {
      const adjustments: PlayerStatAdjustment[] = [
        {
          id: 'adj_pos',
          playerId: 'p1',
          gamesPlayedDelta: 1,
          goalsDelta: 0,
          assistsDelta: 0,
          appliedAt: '2024-03-01',
          positions: ['lm', 'st'],
          gameType: 'futsal',
        } as PlayerStatAdjustment,
      ];
      const stats = calculatePlayerStats(player, savedGames, seasons, tournaments, adjustments);
      const row = stats.gameByGameStats.find(g => g.gameId === 'external-adj_pos');
      expect(row?.positions).toEqual(['lm', 'st']);
      expect(row?.gameType).toBe('futsal');
    });

    it('carries the side of an added game, neutral when it names none', () => {
      const adj = (id: string, homeOrAway?: PlayerStatAdjustment['homeOrAway']): PlayerStatAdjustment => ({
        id, playerId: 'p1', gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0, appliedAt: '2024-03-01', scoreFor: 3, scoreAgainst: 2, homeOrAway,
      });
      const { gameByGameStats } = calculatePlayerStats(player, {}, seasons, tournaments, [adj('a', 'away'), adj('n')]);
      const row = (id: string) => gameByGameStats.find((r) => r.gameId === `external-${id}`);
      expect(row('a')).toMatchObject({ homeOrAway: 'away', ourScore: 3, theirScore: 2, result: 'W' });
      expect(row('n')).toMatchObject({ homeOrAway: 'neutral', result: 'W' });
    });

    it('leaves positions undefined on a row recorded before 053', () => {
      const adjustments: PlayerStatAdjustment[] = [
        { id: 'adj_old', playerId: 'p1', gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0, appliedAt: '2024-03-01' } as PlayerStatAdjustment,
      ];
      const stats = calculatePlayerStats(player, savedGames, seasons, tournaments, adjustments);
      expect(stats.gameByGameStats.find(g => g.gameId === 'external-adj_old')?.positions).toBeUndefined();
    });
  });

  describe('Fair Play Cards in Manual Adjustments', () => {
    it('should include fairPlayCardsDelta in total fair play cards', () => {
      const adjustments: PlayerStatAdjustment[] = [
        {
          id: 'adj1',
          playerId: 'p1',
          seasonId: 's1',
          gamesPlayedDelta: 2,
          goalsDelta: 1,
          assistsDelta: 0,
          fairPlayCardsDelta: 3,
          appliedAt: '2024-03-01',
          includeInSeasonTournament: true,
        } as PlayerStatAdjustment,
      ];

      const stats = calculatePlayerStats(player, savedGames, seasons, tournaments, adjustments);

      expect(stats.totalFairPlayCards).toBe(3); // 0 from games + 3 from adjustments
    });

    /**
     * Regression (review M1): a 0-game adjustment (goals/assists-only correction) must
     * count as 0 games, not 1. Previously `adj?.gamesPlayedDelta || 1` turned 0 into 1,
     * inflating totalGames and skewing the per-game averages.
     * @edge-case
     */
    it('counts a 0-games external adjustment as 0 games (not 1)', () => {
      const baseline = calculatePlayerStats(player, savedGames, seasons, tournaments, []);

      const adjustments: PlayerStatAdjustment[] = [
        {
          id: 'adj0',
          playerId: 'p1',
          seasonId: 's1',
          gamesPlayedDelta: 0,
          goalsDelta: 2,
          assistsDelta: 1,
          appliedAt: '2024-03-01',
          includeInSeasonTournament: true,
        } as PlayerStatAdjustment,
      ];

      const stats = calculatePlayerStats(player, savedGames, seasons, tournaments, adjustments);

      // Games count must NOT increase for a 0-game adjustment...
      expect(stats.totalGames).toBe(baseline.totalGames);
      // ...but its goals/assists still count.
      expect(stats.totalGoals).toBe(baseline.totalGoals + 2);
      expect(stats.totalAssists).toBe(baseline.totalAssists + 1);
    });

    it('should aggregate fairPlayCardsDelta in season performance', () => {
      const adjustments: PlayerStatAdjustment[] = [
        {
          id: 'adj1',
          playerId: 'p1',
          seasonId: 's1',
          gamesPlayedDelta: 1,
          goalsDelta: 0,
          assistsDelta: 0,
          fairPlayCardsDelta: 2,
          appliedAt: '2024-03-01',
          includeInSeasonTournament: true,
        } as PlayerStatAdjustment,
      ];

      const stats = calculatePlayerStats(player, savedGames, seasons, tournaments, adjustments);

      expect(stats.performanceBySeason['s1'].fairPlayCards).toBe(2);
    });

    it('should aggregate fairPlayCardsDelta in tournament performance', () => {
      const adjustments: PlayerStatAdjustment[] = [
        {
          id: 'adj1',
          playerId: 'p1',
          tournamentId: 't1',
          gamesPlayedDelta: 1,
          goalsDelta: 0,
          assistsDelta: 0,
          fairPlayCardsDelta: 1,
          appliedAt: '2024-03-01',
          includeInSeasonTournament: true,
        } as PlayerStatAdjustment,
      ];

      const stats = calculatePlayerStats(player, savedGames, seasons, tournaments, adjustments);

      expect(stats.performanceByTournament['t1'].fairPlayCards).toBe(1);
    });

    it('should handle undefined fairPlayCardsDelta gracefully', () => {
      const adjustments: PlayerStatAdjustment[] = [
        {
          id: 'adj1',
          playerId: 'p1',
          seasonId: 's1',
          gamesPlayedDelta: 1,
          goalsDelta: 1,
          assistsDelta: 1,
          // fairPlayCardsDelta is undefined
          appliedAt: '2024-03-01',
          includeInSeasonTournament: true,
        } as PlayerStatAdjustment,
      ];

      const stats = calculatePlayerStats(player, savedGames, seasons, tournaments, adjustments);

      expect(stats.totalFairPlayCards).toBe(0);
      expect(stats.performanceBySeason['s1'].fairPlayCards).toBe(0);
    });

    it('should combine game events and manual adjustments for fair play cards', () => {
      const playerWithFairPlay = { ...player, receivedFairPlayCard: true };
      const gameWithFairPlay = {
        ...game1,
        seasonId: 's1',
        playersOnField: [playerWithFairPlay],
        availablePlayers: [],
        gameEvents: [
          { id: 'g1', type: 'goal', time: 10, scorerId: 'p1' } as GameEvent,
        ],
      } as AppState;

      const adjustments: PlayerStatAdjustment[] = [
        {
          id: 'adj1',
          playerId: 'p1',
          seasonId: 's1',
          gamesPlayedDelta: 2,
          goalsDelta: 0,
          assistsDelta: 0,
          fairPlayCardsDelta: 2,
          appliedAt: '2024-03-01',
          includeInSeasonTournament: true,
        } as PlayerStatAdjustment,
      ];

      const games = { g1: gameWithFairPlay };
      const stats = calculatePlayerStats(player, games, seasons, tournaments, adjustments);

      expect(stats.totalFairPlayCards).toBe(3); // 1 from game + 2 from adjustments
      expect(stats.performanceBySeason['s1'].fairPlayCards).toBe(3); // Combined
    });
  });
});

/**
 * @critical - a coach reported 19 games for a team that had played 7. External
 * games recorded by hand were being counted toward whichever team was
 * selected, whether or not they were played for it.
 */
describe('calculatePlayerStats - external games belong to the team they were played for', () => {
  const player: Player = { id: 'p1', name: 'John' } as Player;
  const seasons: Season[] = [];
  const tournaments: Tournament[] = [];

  const teamGame = {
    teamId: 'teamA',
    gameDate: '2024-03-01',
    selectedPlayerIds: ['p1'],
    gameEvents: [],
    isPlayed: true, gameStatus: 'gameEnd' as const,
  } as unknown as AppState;

  const adj = (over: Partial<PlayerStatAdjustment>): PlayerStatAdjustment =>
    ({
      id: 'a1',
      playerId: 'p1',
      gamesPlayedDelta: 1,
      goalsDelta: 0,
      assistsDelta: 0,
      appliedAt: '2024-03-02T00:00:00Z',
      ...over,
    }) as PlayerStatAdjustment;

  it('counts an external game recorded against the selected team', () => {
    const stats = calculatePlayerStats(
      player, { g: teamGame }, seasons, tournaments, [adj({ teamId: 'teamA' })], 'teamA',
    );
    expect(stats.totalGames).toBe(2);
  });

  it('leaves out an external game played for another team', () => {
    const stats = calculatePlayerStats(
      player, { g: teamGame }, seasons, tournaments, [adj({ teamId: 'teamB' })], 'teamA',
    );
    expect(stats.totalGames).toBe(1);
  });

  /**
   * The one that produced the wrong number. An adjustment with no team on it
   * cannot be shown to belong to this team, so it is not counted toward it.
   */
  it('leaves out an external game that names no team at all', () => {
    const stats = calculatePlayerStats(
      player, { g: teamGame }, seasons, tournaments, [adj({})], 'teamA',
    );
    expect(stats.totalGames).toBe(1);
  });

  /**
   * @critical - "Legacy Games" is a scope of its own: the games that name no
   * team. The table already understood it; the drill-down did not, so opening
   * a player from that table showed every team's games and contradicted the
   * row that had just been tapped.
   */
  it('under Legacy Games, counts only what names no team', () => {
    const legacyGame = { ...teamGame, teamId: undefined } as unknown as AppState;
    const stats = calculatePlayerStats(
      player,
      { legacy: legacyGame, teamed: teamGame },
      seasons,
      tournaments,
      [adj({ id: 'a1', teamId: 'teamA' }), adj({ id: 'a2' })],
      'legacy',
    );
    // One untagged game and one untagged external game; nothing of team A's.
    expect(stats.totalGames).toBe(2);
  });

  it('still counts every external game when no team is selected', () => {
    const stats = calculatePlayerStats(
      player, { g: teamGame }, seasons, tournaments,
      [adj({ id: 'a1', teamId: 'teamB' }), adj({ id: 'a2' })],
    );
    // The player really did play them; they just are not team A's.
    expect(stats.totalGames).toBe(3);
  });
});

describe('isGameInPlayerScope', () => {
  /** One rule for the stats table and the player summary text. */
  it('applies played, friendlies opt-in, and the team filter including legacy', () => {
    const ended = { gameStatus: 'gameEnd' as const };
    // The played rule (C6): the flag alone neither counts nor excludes a game.
    expect(isGameInPlayerScope({ isPlayed: false })).toBe(false);
    expect(isGameInPlayerScope({ isPlayed: true })).toBe(false);
    expect(isGameInPlayerScope({ gameStatus: 'inProgress', timeElapsedInSeconds: 300 })).toBe(false);
    expect(isGameInPlayerScope({ ...ended, isFriendly: true })).toBe(false);
    expect(isGameInPlayerScope({ ...ended, isFriendly: true }, undefined, true)).toBe(true);
    expect(isGameInPlayerScope({ ...ended, teamId: 'a' }, 'a')).toBe(true);
    expect(isGameInPlayerScope({ ...ended, teamId: 'a' }, 'b')).toBe(false);
    expect(isGameInPlayerScope({ ...ended, teamId: '' }, 'legacy')).toBe(true);
    expect(isGameInPlayerScope({ ...ended, teamId: 'a' }, 'legacy')).toBe(false);
    expect(isGameInPlayerScope(ended)).toBe(true);
  });
});

describe('withoutFairPlayCard', () => {
  it('clears the per-game fair-play flag on every player', () => {
    const players: Player[] = [
      { id: 'a', name: 'A', receivedFairPlayCard: true },
      { id: 'b', name: 'B', receivedFairPlayCard: false },
      { id: 'c', name: 'C' },
    ];
    const out = withoutFairPlayCard(players);
    expect(out.map((p) => p.receivedFairPlayCard ?? false)).toEqual([false, false, false]);
    expect(players[0].receivedFairPlayCard).toBe(true); // input not mutated
  });

  it('returns the same array when nobody holds the card', () => {
    const players: Player[] = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', receivedFairPlayCard: false }];
    expect(withoutFairPlayCard(players)).toBe(players);
  });
});

/**
 * Review 5.4: one game's squad for export comes from the game's own lists.
 * @critical
 */
describe('gameSquadForExport', () => {
  const roster = [
    { id: 'p1', name: 'Roster Name', jerseyNumber: '7', receivedFairPlayCard: true },
    { id: 'p3', name: 'Only On Roster', receivedFairPlayCard: true },
  ] as Player[];

  it('uses the game\'s players and card; the roster only fills gaps', () => {
    const squad = gameSquadForExport({
      selectedPlayerIds: ['p1', 'p2', 'p3', 'p4'],
      availablePlayers: [{ id: 'p1', name: 'Name Then' } as Player, { id: 'p2', name: 'Left Club' } as Player],
      playersOnField: [{ id: 'p2', name: 'Left Club', receivedFairPlayCard: true } as Player],
    }, roster);
    expect(squad.map((p) => p.name)).toEqual(['Name Then', 'Left Club', 'Only On Roster']); // p4: nowhere
    expect(squad.find((p) => p.id === 'p1')).toMatchObject({ jerseyNumber: '7', receivedFairPlayCard: false });
    expect(squad.find((p) => p.id === 'p2')?.receivedFairPlayCard).toBe(true); // held on the field list
    expect(squad.find((p) => p.id === 'p3')?.receivedFairPlayCard).toBe(false); // a stale roster card is not this game's
  });
});
