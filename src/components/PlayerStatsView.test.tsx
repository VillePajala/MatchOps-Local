import React from 'react';
import { within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { render, screen, waitFor, fireEvent, act } from '../../tests/utils/test-utils';
import PlayerStatsView from './PlayerStatsView';
import { AppState, Player, Season, Tournament } from '@/types';

jest.mock('./MetricTrendChart', () => {
  const Mock = () => <div data-testid="metric-trend-chart" />;
  Mock.displayName = 'MockMetricTrendChart';
  return Mock;
});

jest.mock('./RatingBar', () => {
  const Mock = ({ value }: { value: number }) => <div data-testid="rating-bar">{value}</div>;
  Mock.displayName = 'MockRatingBar';
  return Mock;
});

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValueOrOptions?: string | { defaultValue?: string }, options?: { name?: string }) =>
      typeof defaultValueOrOptions === 'string'
        ? defaultValueOrOptions.replace('{{name}}', options?.name ?? '{{name}}')
        : defaultValueOrOptions?.defaultValue || '',
    i18n: { language: 'en', changeLanguage: jest.fn() },
  }),
}));

jest.mock('@/utils/appSettings', () => ({
  getAppSettings: jest.fn().mockResolvedValue({
    useDemandCorrection: false,
    clubSeasonStartDate: '2000-10-01',
    clubSeasonEndDate: '2000-05-01',
  }),
  updateAppSettings: jest.fn(),
}));

jest.mock('@/utils/playerAdjustments', () => ({
  getAdjustmentsForPlayer: jest.fn().mockResolvedValue([]),
  addPlayerAdjustment: jest.fn(),
  updatePlayerAdjustment: jest.fn(),
  deletePlayerAdjustment: jest.fn(),
}));

// Read while an added game is edited. Unmocked it retried real storage, and failed the test on a slow machine.
jest.mock('@/hooks/useArchiveInclusiveLists', () => ({
  ...jest.requireActual('@/hooks/useArchiveInclusiveLists'),
  useArchiveInclusiveLists: () => ({ allSeasons: [], allTournaments: [], allTeams: [] }),
}));

jest.mock('@/utils/assessmentStats', () => ({
  calculatePlayerAssessmentAverages: jest.fn().mockReturnValue(null),
  calculatePlayerDevelopment: jest.fn().mockReturnValue(null),
  getPlayerAssessmentTrends: jest.fn().mockReturnValue(null),
  getPlayerAssessmentNotes: jest.fn().mockReturnValue([]),
}));

const player: Player = {
  id: 'player-1',
  name: 'Alex Striker',
  jerseyNumber: '10',
  isGoalie: false,
  receivedFairPlayCard: false,
};

const createGame = (overrides: Partial<AppState>): AppState => ({
  playersOnField: [player],
  opponents: [],
  drawings: [],
  availablePlayers: [player],
  showPlayerNames: true,
  teamName: 'Home Team',
  gameEvents: [],
  opponentName: 'Opponent',
  gameDate: '2024-01-01',
  homeScore: 2,
  awayScore: 1,
  gameNotes: '',
  homeOrAway: 'home',
  numberOfPeriods: 2,
  periodDurationMinutes: 20,
  currentPeriod: 1,
  gameStatus: 'gameEnd',
  selectedPlayerIds: [player.id],
  assessments: {},
  seasonId: '',
  tournamentId: '',
  tacticalDiscs: [],
  tacticalDrawings: [],
  tacticalBallPosition: null,
  isPlayed: true,
  ...overrides,
});

const baseProps = {
  player,
  onGameClick: jest.fn(),
  seasons: [] as Season[],
  tournaments: [] as Tournament[],
  selectedClubSeason: 'all',
  clubSeasonStartDate: '2000-10-01',
  clubSeasonEndDate: '2000-05-01',
};

beforeAll(() => {
  (global as typeof globalThis).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe('PlayerStatsView game type filtering', () => {
  const buildSavedGames = () => ({
    'soccer-game': createGame({
      opponentName: 'Soccer Opponent',
      gameDate: '2024-02-15',
      gameType: 'soccer',
    }),
    'futsal-game': createGame({
      opponentName: 'Futsal Opponent',
      gameDate: '2024-03-20',
      gameType: 'futsal',
    }),
    'legacy-game': createGame({
      opponentName: 'Legacy Opponent',
      gameDate: '2024-01-10',
    }),
  });

  /**
   * @critical - the page a coach hands to a head coach. It must open from the
   * numbers it is built from and carry the player's name and the games.
   */
  /** @integration the game log is one hairline list led by the home screen's result disc. */
  it('leads each game-log row with the W/D/L result disc', async () => {
    const games = {
      win: createGame({ opponentName: 'Win Opp', gameDate: '2024-02-01', homeScore: 3, awayScore: 1 }),
      loss: createGame({ opponentName: 'Loss Opp', gameDate: '2024-02-08', homeScore: 0, awayScore: 2 }),
      draw: createGame({ opponentName: 'Draw Opp', gameDate: '2024-02-15', homeScore: 1, awayScore: 1 }),
    };
    render(<PlayerStatsView {...baseProps} savedGames={games} />);
    const winRow = await screen.findByTestId('player-game-row-win');
    expect(within(winRow).getByTestId('player-game-result')).toHaveTextContent('W');
    expect(within(winRow).getByTestId('player-game-result')).toHaveClass('text-win');
    expect(within(screen.getByTestId('player-game-row-loss')).getByTestId('player-game-result')).toHaveTextContent('L');
    expect(within(screen.getByTestId('player-game-row-draw')).getByTestId('player-game-result')).toHaveTextContent('D');
    // Rows are split by hairlines, not drawn as boxes.
    expect(winRow.className).toContain('before:bg-hairline');
    expect(winRow.className).not.toMatch(/\bborder\b/);
  });

  /**
   * The team's score sits next to the disc, coloured by result from the
   * team's side (away games flipped); the player's own G+A is white, 0+0 dim.
   * @integration
   */
  it('colours each game-log score by result and dims a 0+0 figure', async () => {
    const games = {
      win: createGame({ opponentName: 'Win Opp', gameDate: '2024-02-01', homeScore: 3, awayScore: 1 }),
      // Away 0-4: ours is the away number, so this is a 4-0 win.
      awayWin: createGame({ opponentName: 'Away Opp', gameDate: '2024-02-05', homeScore: 0, awayScore: 4, homeOrAway: 'away' }),
      loss: createGame({ opponentName: 'Loss Opp', gameDate: '2024-02-08', homeScore: 0, awayScore: 2 }),
      draw: createGame({
        opponentName: 'Draw Opp', gameDate: '2024-02-15', homeScore: 1, awayScore: 1,
        gameEvents: [{ id: 'g1', type: 'goal', time: 60, scorerId: player.id }],
      }),
    };
    render(<PlayerStatsView {...baseProps} savedGames={games} />);
    const score = (id: string) => within(screen.getByTestId(`player-game-row-${id}`)).getByTestId('player-game-score');
    const ga = (id: string) => within(screen.getByTestId(`player-game-row-${id}`)).getByTestId('player-game-ga');
    await screen.findByTestId('player-game-row-win');

    expect(score('win')).toHaveTextContent('3–1');
    expect(score('win')).toHaveClass('s1-numeral-win');
    // Home team first, still coloured as our win and marked as an away game.
    expect(score('awayWin')).toHaveTextContent('0–4');
    expect(within(screen.getByTestId('player-game-row-awayWin')).getByTestId('home-away-mark')).toHaveTextContent('Away');
    expect(within(screen.getByTestId('player-game-row-win')).getByTestId('home-away-mark')).toHaveTextContent('Home');
    expect(score('awayWin')).toHaveClass('s1-numeral-win');
    expect(score('loss')).toHaveClass('s1-numeral-loss');
    expect(score('draw')).toHaveClass('s1-numeral-draw');

    expect(ga('draw')).toHaveTextContent('1+0');
    expect(ga('draw')).toHaveClass('text-ink');
    expect(ga('loss')).toHaveTextContent('0+0');
    expect(ga('loss')).toHaveClass('text-ink-3');
  });

  /** Owner: the totals only - no "0,9/game" averages under them, here or in the shared summary. */
  it('shows the totals without per-game averages', async () => {
    const games = {
      a: createGame({
        opponentName: 'A Opp', gameDate: '2024-02-01', homeScore: 1, awayScore: 0,
        gameEvents: [{ id: 'g1', type: 'goal', time: 60, scorerId: player.id }],
      }),
      b: createGame({ opponentName: 'B Opp', gameDate: '2024-02-08', homeScore: 0, awayScore: 0 }),
    };
    render(<PlayerStatsView {...baseProps} savedGames={games} />);
    await screen.findByTestId('player-game-row-a');
    expect(screen.getAllByText('Goals').length).toBeGreaterThan(0);
    expect(screen.queryByText(/\/game/)).not.toBeInTheDocument();
    expect(screen.queryByText(/0[.,]5/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('player-evidence'));
    const box = await screen.findByRole('textbox', { name: 'Player summary' });
    expect((box as HTMLTextAreaElement).value).not.toMatch(/0[.,]5|\/game|per game/i);
  });

  /** Owner, 2027-01-02: goals and assists are two rows, never stacked on each other. */
  it('draws goals and assists in rows of their own, the same games in both, oldest first', async () => {
    const games = {
      a: createGame({
        gameDate: '2024-02-01',
        gameEvents: [
          { id: 'g1', type: 'goal', time: 60, scorerId: player.id },
          { id: 'g2', type: 'goal', time: 90, scorerId: player.id },
          { id: 'g3', type: 'goal', time: 95, scorerId: 'other', assisterId: player.id },
        ],
      }),
      b: createGame({ gameDate: '2024-02-08' }),
    };
    render(<PlayerStatsView {...baseProps} savedGames={games} />);
    const values = (row: string) =>
      within(screen.getByTestId(`by-game-${row}`)).getAllByTestId('by-game-bar').map((b) => b.getAttribute('data-value'));
    await screen.findByTestId('goals-assists-by-game');
    expect(values('goals')).toEqual(['2', '0']);
    expect(values('assists')).toEqual(['1', '0']);
    expect(screen.getByRole('img', { name: 'Goals and assists by game: Goals 2, Assists 1' })).toBeInTheDocument();
  });

  it('leaves the bars out when there is no goal or assist to draw', async () => {
    render(<PlayerStatsView {...baseProps} savedGames={{ a: createGame({}) }} />);
    await screen.findByTestId('player-game-row-a');
    expect(screen.queryByTestId('goals-assists-by-game')).not.toBeInTheDocument();
  });

  it('opens the match evidence text for the player from the summary card', async () => {
    render(<PlayerStatsView {...baseProps} savedGames={buildSavedGames()} />);
    await waitFor(() => expect(screen.getByTestId('player-evidence')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('player-evidence'));
    const box = await screen.findByRole('textbox', { name: 'Player summary' });
    expect((box as HTMLTextAreaElement).value).toContain(`${player.name} – player summary\nAll time`);
    // The card over it: the same player and the same totals.
    expect(screen.getByTestId('report-hero')).toHaveTextContent(new RegExp(`${player.name}.*All time.*Games Played.*Goals.*Assists`));
    expect((box as HTMLTextAreaElement).value).toContain('Games:');
  });

  it('shows only futsal games when futsal filter is selected', async () => {
    const savedGames = buildSavedGames();

    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={savedGames}
        selectedGameTypeFilter="futsal"
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Games Played')).toBeInTheDocument();
    });

    const gamesPlayedLabel = screen.getByText('Games Played');
    expect(gamesPlayedLabel.previousElementSibling).toHaveTextContent('1');

    expect(screen.getByText(/Futsal Opponent/)).toBeInTheDocument();
    expect(screen.queryByText(/Soccer Opponent/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Legacy Opponent/)).not.toBeInTheDocument();
    expect(screen.getByText('Futsal')).toBeInTheDocument();
  });

  it('treats legacy games as soccer when filtering for soccer', async () => {
    const savedGames = buildSavedGames();

    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={savedGames}
        selectedGameTypeFilter="soccer"
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Games Played')).toBeInTheDocument();
    });

    const gamesPlayedLabel = screen.getByText('Games Played');
    expect(gamesPlayedLabel.previousElementSibling).toHaveTextContent('2');

    expect(screen.getByText(/Soccer Opponent/)).toBeInTheDocument();
    expect(screen.getByText(/Legacy Opponent/)).toBeInTheDocument();
    expect(screen.queryByText(/Futsal Opponent/)).not.toBeInTheDocument();
    expect(screen.queryByText('Futsal')).not.toBeInTheDocument();
  });
});

describe('External game cards styling', () => {
  const mockAdjustment = {
    id: 'adj-1',
    seasonId: 'season-1',
    tournamentId: 'tournament-1',
    gamesPlayedDelta: 1,
    goalsDelta: 2,
    assistsDelta: 1,
    fairPlayCardsDelta: 0,
    note: 'Great game',
    homeOrAway: 'home' as const,
    externalTeamName: 'My Team',
    opponentName: 'External Opponent',
    gameDate: '2024-03-15',
    scoreFor: 3,
    scoreAgainst: 1,
    includeInSeasonTournament: false,
    appliedAt: '2024-03-15T12:00:00Z',
  };

  const mockSeason: Season = {
    id: 'season-1',
    name: 'Spring 2024',
    startDate: '2024-01-01',
    endDate: '2024-06-30',
    gameType: 'soccer',
  };

  const mockTournament: Tournament = {
    id: 'tournament-1',
    name: 'Cup Tournament',
    startDate: '2024-03-01',
    endDate: '2024-03-31',
    gameType: 'soccer',
  };

  beforeEach(() => {
    jest.clearAllMocks();
     
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([mockAdjustment]);
  });

  it('should display two-row layout with date on bottom left and badges on bottom right', async () => {
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        seasons={[mockSeason]}
        tournaments={[mockTournament]}
      />
    );

    // Wait for external games section to load
    await waitFor(() => {
      expect(screen.getByText('Added stats')).toBeInTheDocument();
    });

    // Expand the external games section
    await act(async () => {
      fireEvent.click(screen.getByText('Added stats'));
    });

    await waitFor(() => {
      // Check score display is present (top row)
      expect(screen.getByText(/My Team 3 - 1 External Opponent/)).toBeInTheDocument();
    });

    // Check date is displayed (bottom row left)
    expect(screen.getByText(/Mar 15, 2024|15\.3\.2024/)).toBeInTheDocument();

    // Check EXT badge is displayed (bottom row right)
    expect(screen.getByText('ADDED')).toBeInTheDocument();
  });

  it('should show colored dot indicators for badges (EXT, season, tournament)', async () => {
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        seasons={[mockSeason]}
        tournaments={[mockTournament]}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Added stats')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Added stats'));
    });

    await waitFor(() => {
      expect(screen.getByText('ADDED')).toBeInTheDocument();
    });

    // Find EXT badge and verify it has the chip styling
    const extBadge = screen.getByText('ADDED').closest('span');
    expect(extBadge).toHaveClass('bg-white/[0.06]');

    // Find purple dot inside EXT badge
    const purpleDot = extBadge?.querySelector('.bg-pink-300');
    expect(purpleDot).toBeInTheDocument();

    // Find season badge with blue dot
    const seasonBadge = screen.getByText('Spring 2024').closest('span');
    expect(seasonBadge).toHaveClass('bg-white/[0.06]');
    const blueDot = seasonBadge?.querySelector('.bg-sky-400');
    expect(blueDot).toBeInTheDocument();

    // Find tournament badge with amber dot
    const tournamentBadge = screen.getByText('Cup Tournament (2024)').closest('span');
    expect(tournamentBadge).toHaveClass('bg-white/[0.06]');
    const amberDot = tournamentBadge?.querySelector('.bg-orange-300');
    expect(amberDot).toBeInTheDocument();
  });

  /** An added away game: opponent (home) first, like its score. */
  it('names both teams of an added away game home team first', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([{ ...mockAdjustment, playerId: player.id, homeOrAway: 'away' }]);
    render(<PlayerStatsView {...baseProps} savedGames={{}} />);

    const row = await screen.findByTestId('player-game-row-external-adj-1');
    expect(row).toHaveTextContent(/External Opponent vs My Team/);
    const score = within(row).getByTestId('player-game-score');
    expect(score).toHaveTextContent('1–3');
    expect(score).toHaveClass('s1-numeral-win');
  });

  it('should not display home/away/neutral text in external game cards', async () => {
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        seasons={[mockSeason]}
        tournaments={[mockTournament]}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Added stats')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Added stats'));
    });

    await waitFor(() => {
      expect(screen.getByText('ADDED')).toBeInTheDocument();
    });

    // Verify home/away/neutral text is NOT displayed
    expect(screen.queryByText('(Home)')).not.toBeInTheDocument();
    expect(screen.queryByText('(Away)')).not.toBeInTheDocument();
    expect(screen.queryByText('(Neutral)')).not.toBeInTheDocument();
  });

  it('should display note in external game card when present', async () => {
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        seasons={[mockSeason]}
        tournaments={[mockTournament]}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('Added stats')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByText('Added stats'));
    });

    await waitFor(() => {
      // Note should be displayed with quotes
      expect(screen.getByText(/Great game/)).toBeInTheDocument();
    });
  });

  it('shows the Positions played card and flags a single-line player as narrow', async () => {
    const savedGames = {
      g1: createGame({ playerPositions: { 'player-1': ['st'] }, gameDate: '2024-03-01' }),
      g2: createGame({ playerPositions: { 'player-1': ['st'] }, gameDate: '2024-03-08' }),
      g3: createGame({ playerPositions: { 'player-1': ['lw'] }, gameDate: '2024-03-15' }),
    };
    render(<PlayerStatsView {...baseProps} savedGames={savedGames} />);
    await waitFor(() => expect(screen.getByText('Positions played')).toBeInTheDocument());
    // st + st + lw are all attacking -> one line across 3 games -> narrow
    expect(screen.getByText('Narrow')).toBeInTheDocument();
    // exact positions are listed (ST played twice)
    expect(screen.getByText(/ST/)).toBeInTheDocument();
  });
});

/**
 * Correcting an existing entry.
 *
 * @critical - every external game recorded before this feature has no team on
 * it, so the edit form is the only way to say that one of them was in fact
 * your own team's match.
 */
describe('PlayerStatsView - editing which team an external game was for', () => {
  const myTeam = { id: 'teamA', name: 'FC Oma' } as never;
  const existing = {
    id: 'adj-1',
    playerId: 'player-1',
    teamId: 'teamA',
    externalTeamName: 'FC Oma',
    opponentName: 'Vastus',
    gamesPlayedDelta: 1,
    goalsDelta: 0,
    assistsDelta: 0,
    appliedAt: '2024-12-02T00:00:00Z',
  };

  const openEditForm = async () => {
    await waitFor(() => expect(screen.getByText('Added stats')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByText('Added stats'));
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Actions'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Edit'));
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([existing]);
  });

  it('opens showing the team the game is already recorded against', async () => {
    render(<PlayerStatsView {...baseProps} savedGames={{}} teams={[myTeam]} />);
    await openEditForm();
    expect((screen.getByTestId('edit-team-select') as HTMLSelectElement).value).toBe('teamA');
  });

  /**
   * @critical - this path exists to correct entries made before the question
   * was asked, so picking a team here has to fill the rest in exactly as the
   * add form does. Otherwise the coach retypes what the app already knows.
   */
  it('fills in the team details when correcting an old entry', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([
      { ...existing, teamId: undefined, externalTeamName: 'Joku muu' },
    ]);
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        teams={[{ id: 'teamA', name: 'FC Oma', boundSeasonId: 'season-1' } as never]}
        seasons={[{ id: 'season-1', name: 'Aluesarja' } as never]}
      />,
    );
    await openEditForm();

    fireEvent.change(screen.getByTestId('edit-team-select'), { target: { value: 'teamA' } });

    await waitFor(() =>
      expect((screen.getByTestId('edit-external-team') as HTMLInputElement).value).toBe('FC Oma'),
    );
  });
});

/**
 * Saying which team an external game was for.
 *
 * @critical - this is the only thing that separates "my team played and I
 * could not track it" from "he guested for another team". Without it the app
 * has to guess, and any guess is wrong for one of those.
 */
describe('PlayerStatsView - which team was this external game for', () => {
  const myTeam = { id: 'teamA', name: 'FC Oma', boundSeasonId: 'season-1' } as never;

  const openAddForm = async () => {
    await waitFor(() => expect(screen.getByText('Added stats')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByText('Added stats'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
  });

  it('defaults to another team, because that is the common case', async () => {
    render(<PlayerStatsView {...baseProps} savedGames={{}} teams={[myTeam]} />);
    await openAddForm();
    expect((screen.getByTestId('adj-team-select') as HTMLSelectElement).value).toBe('');
  });

  it('offers the coach own teams alongside it', async () => {
    render(<PlayerStatsView {...baseProps} savedGames={{}} teams={[myTeam]} />);
    await openAddForm();
    expect(screen.getByRole('option', { name: 'FC Oma' })).toBeInTheDocument();
  });

  it('saves the team so the game can count toward it', async () => {
    const { addPlayerAdjustment } = require('@/utils/playerAdjustments');
    addPlayerAdjustment.mockResolvedValue({ id: 'new', playerId: player.id, gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0, appliedAt: '2024-12-02T00:00:00Z' });
    render(<PlayerStatsView {...baseProps} savedGames={{}} teams={[myTeam]} />);
    await openAddForm();

    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamA' } });
    fireEvent.change(screen.getByPlaceholderText('Opponent name'), { target: { value: 'Vastus' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-external-game'));
    });

    expect(addPlayerAdjustment).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: 'teamA' }),
      undefined,
    );
  });

  it('carries the team own competition across, the way new game setup does', async () => {
    render(<PlayerStatsView {...baseProps} savedGames={{}} teams={[myTeam]} seasons={[{ id: 'season-1', name: 'Aluesarja' } as never]} />);
    await openAddForm();
    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamA' } });
    // The team is bound to a season, so the season comes with it.
    await waitFor(() =>
      expect((screen.getByTestId('adj-season-select') as HTMLSelectElement).value).toBe('season-1'),
    );
  });

  /**
   * @critical - leaving the team's name in the box under "another team"
   * describes a game that did not happen, and the coach has to remember to
   * clear it.
   */
  it('undoes what the team filled in when you change your mind back', async () => {
    render(<PlayerStatsView {...baseProps} savedGames={{}} teams={[myTeam]} seasons={[{ id: 'season-1', name: 'Aluesarja' } as never]} />);
    await openAddForm();

    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamA' } });
    await waitFor(() =>
      expect((screen.getByPlaceholderText('Team name') as HTMLInputElement).value).toBe('FC Oma'),
    );

    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: '' } });

    expect((screen.getByPlaceholderText('Team name') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('adj-season-select')).not.toBeInTheDocument();
  });

  /**
   * @critical - team A is bound to a season, team B is bound to nothing.
   * Switching A to B used to leave A's season in place, describing B's game as
   * played in a competition it had nothing to do with. New game setup still
   * has this gap; this deliberately does not inherit it.
   */
  it('does not leave one team competition on another team game', async () => {
    const unbound = { id: 'teamB', name: 'FC Toinen' } as never;
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        teams={[myTeam, unbound]}
        seasons={[{ id: 'season-1', name: 'Aluesarja' } as never]}
      />,
    );
    await openAddForm();

    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamA' } });
    await waitFor(() => expect(screen.getByTestId('adj-season-select')).toBeInTheDocument());

    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamB' } });
    expect(screen.queryByTestId('adj-season-select')).not.toBeInTheDocument();
    expect((screen.getByPlaceholderText('Team name') as HTMLInputElement).value).toBe('FC Toinen');
  });

  it('keeps a name the coach typed when switching to another team', async () => {
    render(<PlayerStatsView {...baseProps} savedGames={{}} teams={[myTeam]} />);
    await openAddForm();

    fireEvent.change(screen.getByPlaceholderText('Team name'), { target: { value: 'Alue-joukkue' } });
    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: '' } });

    // Nothing of ours to undo, so their own words survive.
    expect((screen.getByPlaceholderText('Team name') as HTMLInputElement).value).toBe('Alue-joukkue');
  });

  it('sends no team when the game was for somebody else', async () => {
    const { addPlayerAdjustment } = require('@/utils/playerAdjustments');
    addPlayerAdjustment.mockResolvedValue({ id: 'new', playerId: player.id, gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0, appliedAt: '2024-12-02T00:00:00Z' });
    render(<PlayerStatsView {...baseProps} savedGames={{}} teams={[myTeam]} />);
    await openAddForm();

    fireEvent.change(screen.getByPlaceholderText('Team name'), { target: { value: 'Alue-joukkue' } });
    fireEvent.change(screen.getByPlaceholderText('Opponent name'), { target: { value: 'Vastus' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-external-game'));
    });

    expect(addPlayerAdjustment).toHaveBeenCalledWith(
      expect.objectContaining({ teamId: undefined }),
      undefined,
    );
  });
});

/**
 * @critical - the wiring, not the rule.
 *
 * Two of the four review rounds on this fix were the same shape: the rule was
 * right and the component was not handed what it needed to apply it. Pure and
 * hook-level tests could not see either. These render the component.
 */
describe('PlayerStatsView - external games respect the filters on screen', () => {
  const teamGame = createGame({
    teamId: 'teamA',
    gameDate: '2024-12-01',
    selectedPlayerIds: [player.id],
  } as Partial<AppState>);

  const external = (over: Record<string, unknown> = {}) => ({
    id: `adj-${Math.random()}`,
    playerId: player.id,
    gamesPlayedDelta: 1,
    goalsDelta: 0,
    assistsDelta: 0,
    appliedAt: '2024-12-02T00:00:00Z',
    ...over,
  });

  const setAdjustments = (list: unknown[]) => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue(list);
  };

  const gamesPlayedShown = async (): Promise<string> => {
    const label = await screen.findByText('Games Played');
    return label.previousElementSibling?.textContent ?? '';
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('counts an external game recorded against the selected team', async () => {
    setAdjustments([external({ teamId: 'teamA' })]);
    render(<PlayerStatsView {...baseProps} savedGames={{ g1: teamGame }} teamId="teamA" />);
    await waitFor(async () => expect(await gamesPlayedShown()).toBe('2'));
  });

  it('leaves out one played for another team', async () => {
    setAdjustments([external({ teamId: 'teamB' })]);
    render(<PlayerStatsView {...baseProps} savedGames={{ g1: teamGame }} teamId="teamA" />);
    await waitFor(async () => expect(await gamesPlayedShown()).toBe('1'));
  });

  /** The gap the review found: the table dropped these, this view kept them. */
  it('leaves out every external game once a sport is chosen', async () => {
    setAdjustments([external({ teamId: 'teamA' })]);
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{ g1: teamGame }}
        teamId="teamA"
        selectedGameTypeFilter="soccer"
      />,
    );
    // The team game itself is soccer and still counts; the external one cannot
    // be shown to be soccer, so it does not.
    await waitFor(async () => expect(await gamesPlayedShown()).toBe('1'));
  });

  /**
   * @critical - the list is captioned "added to totals". Once a filter starts
   * excluding some of them that caption is a lie, and a list disagreeing with
   * its own numbers is the exact fault this change exists to fix. Every game
   * stays visible and editable; the uncounted ones say so.
   */
  it('marks the external games a filter has excluded, rather than hiding or miscounting them', async () => {
    setAdjustments([external({ teamId: 'teamA' }), external({ teamId: 'teamB' })]);
    render(<PlayerStatsView {...baseProps} savedGames={{ g1: teamGame }} teamId="teamA" />);

    await waitFor(() => expect(screen.getByText('Added stats')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByText('Added stats'));
    });

    // Both are still listed, so neither looks lost and both stay editable.
    await waitFor(() => {
      expect(screen.getAllByTestId('external-game-counted')).toHaveLength(1);
      expect(screen.getAllByTestId('external-game-uncounted')).toHaveLength(1);
    });
    // ...and the total counts only the one that belongs, plus the team game.
    expect(await gamesPlayedShown()).toBe('2');
  });

  it('under Legacy Games, counts only what names no team', async () => {
    setAdjustments([external({ teamId: 'teamA' }), external({})]);
    const legacyGame = createGame({
      gameDate: '2024-12-01',
      selectedPlayerIds: [player.id],
    } as Partial<AppState>);
    render(
      <PlayerStatsView {...baseProps} savedGames={{ g1: legacyGame }} teamId="legacy" />,
    );
    await waitFor(async () => expect(await gamesPlayedShown()).toBe('2'));
  });
});

describe('PlayerStatsView Kirjuri notes', () => {
  it('lists notes about the player across games, newest game first, never other players', async () => {
    const savedGames = {
      g1: createGame({
        opponentName: 'First Opp',
        gameDate: '2024-02-15',
        gameEvents: [{ id: 'n1', type: 'note', time: 120, period: 1, entityId: player.id, text: 'hieno syöttö', source: 'dictation' }],
      }),
      g2: createGame({
        opponentName: 'Second Opp',
        gameDate: '2024-03-20',
        gameEvents: [
          { id: 'n2', type: 'note', time: 1834, period: 2, entityId: 'someone-else', text: 'not mine', source: 'dictation' },
          { id: 'n3', type: 'note', time: 600, period: 1, entityId: player.id, text: 'hyvä paine', source: 'manual' },
        ],
      }),
    };
    render(<PlayerStatsView {...baseProps} savedGames={savedGames} />);
    const card = await screen.findByTestId('player-notes');
    const items = within(card).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('hyvä paine');
    expect(items[0]).toHaveTextContent('Second Opp');
    expect(items[1]).toHaveTextContent('hieno syöttö');
    expect(within(card).queryByText('not mine')).not.toBeInTheDocument();
  });
});

/**
 * Positions and scope on an external game (053).
 *
 * @critical - the add and edit forms are the only way these fields get onto a
 * row, and the edit form must send `undefined` when a sport is toggled off, or
 * the stores keep the old value and the game stays under the wrong filter.
 */
describe('PlayerStatsView - external game positions and scope (053)', () => {
  const existing = {
    id: 'adj-1',
    playerId: 'player-1',
    externalTeamName: 'KuPS P13',
    opponentName: 'Vastus',
    gamesPlayedDelta: 1,
    goalsDelta: 0,
    assistsDelta: 0,
    appliedAt: '2024-12-02T00:00:00Z',
    positions: ['gk'],
    gameType: 'futsal' as const,
    gender: 'girls' as const,
    ageGroup: 'U12',
  };

  const expandExternal = async () => {
    await waitFor(() => expect(screen.getByText('Added stats')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByText('Added stats'));
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('saves sport, gender and age group from the add form', async () => {
    const { getAdjustmentsForPlayer, addPlayerAdjustment } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
    addPlayerAdjustment.mockResolvedValue({ ...existing, id: 'new' });
    render(<PlayerStatsView {...baseProps} savedGames={{}} />);
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });

    fireEvent.change(screen.getByPlaceholderText('Team name'), { target: { value: 'KuPS P13' } });
    fireEvent.change(screen.getByPlaceholderText('Opponent name'), { target: { value: 'Vastus' } });
    fireEvent.click(screen.getByTestId('adj-sport-futsal'));
    fireEvent.click(screen.getByTestId('adj-gender-girls'));
    fireEvent.change(screen.getByLabelText('Age Group (Optional)'), { target: { value: 'U12' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-external-game'));
    });

    expect(addPlayerAdjustment).toHaveBeenCalledWith(
      expect.objectContaining({ gameType: 'futsal', gender: 'girls', ageGroup: 'U12', positions: undefined }),
      undefined,
    );
  });

  it('hydrates the row into the edit form and clears a sport that is toggled off', async () => {
    const { getAdjustmentsForPlayer, updatePlayerAdjustment } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([existing]);
    updatePlayerAdjustment.mockResolvedValue({ ...existing, gameType: undefined });
    render(<PlayerStatsView {...baseProps} savedGames={{}} />);
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Actions'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Edit'));
    });

    const futsal = screen.getByTestId('edit-adj-1-sport-futsal');
    expect(futsal).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('edit-adj-1-gender-girls')).toHaveAttribute('aria-pressed', 'true');
    expect((screen.getByLabelText('Age Group (Optional)') as HTMLSelectElement).value).toBe('U12');

    fireEvent.click(futsal);
    await act(async () => {
      fireEvent.click(screen.getByText('Save'));
    });

    expect(updatePlayerAdjustment).toHaveBeenCalledWith(
      'player-1',
      'adj-1',
      expect.objectContaining({ positions: ['gk'], gameType: undefined, gender: 'girls', ageGroup: 'U12' }),
      undefined,
    );
  });

  /** Soccer and futsal have different position sets; a sport change must not keep a position the new sport lacks. */
  it('drops positions the new sport does not have when the sport changes', async () => {
    const { getAdjustmentsForPlayer, updatePlayerAdjustment } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([{ ...existing, positions: ['gk', 'lb'], gameType: 'soccer' }]);
    updatePlayerAdjustment.mockResolvedValue({ ...existing, positions: ['gk'], gameType: 'futsal' });
    render(<PlayerStatsView {...baseProps} savedGames={{}} />);
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Actions'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Edit'));
    });

    fireEvent.click(screen.getByTestId('edit-adj-1-sport-futsal'));
    await act(async () => {
      fireEvent.click(screen.getByText('Save'));
    });

    expect(updatePlayerAdjustment).toHaveBeenCalledWith(
      'player-1',
      'adj-1',
      expect.objectContaining({ positions: ['gk'], gameType: 'futsal' }),
      undefined,
    );
  });

  /**
   * @critical - the linked team, season or tournament already knows the
   * sport, gender and age group; typing them again is what makes coaches skip
   * the fields. Only empty fields are filled, and a cleared link clears what it
   * filled.
   */
  it('fills sport, gender and age group from the picked team and its season', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        teams={[{ id: 'teamA', name: 'FC Oma', boundSeasonId: 'season-1', gameType: 'futsal', ageGroup: 'U12' } as never]}
        seasons={[{ id: 'season-1', name: 'Aluesarja', gameType: 'futsal', gender: 'girls', ageGroup: 'U12' } as never]}
      />,
    );
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });

    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamA' } });
    await waitFor(() => expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByTestId('adj-gender-girls')).toHaveAttribute('aria-pressed', 'true');
    expect((screen.getByLabelText('Age Group (Optional)') as HTMLSelectElement).value).toBe('U12');

    // Clearing the team clears what it filled in.
    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: '' } });
    await waitFor(() => expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.getByTestId('adj-gender-girls')).toHaveAttribute('aria-pressed', 'false');
    expect((screen.getByLabelText('Age Group (Optional)') as HTMLSelectElement).value).toBe('');
  });

  it('never overwrites a sport the coach already chose', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        teams={[{ id: 'teamA', name: 'FC Oma', gameType: 'futsal', ageGroup: 'U12' } as never]}
      />,
    );
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });

    fireEvent.click(screen.getByTestId('adj-sport-soccer'));
    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamA' } });
    await waitFor(() => expect((screen.getByLabelText('Age Group (Optional)') as HTMLSelectElement).value).toBe('U12'));
    expect(screen.getByTestId('adj-sport-soccer')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'false');
  });

  it('fills the scope from a season picked directly', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        seasons={[{ id: 'season-1', name: 'Aluesarja', gameType: 'soccer', gender: 'boys', ageGroup: 'U13' } as never]}
      />,
    );
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });

    const form = screen.getByTestId('save-external-game').closest('form') as HTMLElement;
    fireEvent.click(within(form).getByRole('button', { name: 'League' }));
    fireEvent.change(screen.getByTestId('adj-season-select'), { target: { value: 'season-1' } });
    await waitFor(() => expect(screen.getByTestId('adj-gender-boys')).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByTestId('adj-sport-soccer')).toHaveAttribute('aria-pressed', 'true');
    expect((screen.getByLabelText('Age Group (Optional)') as HTMLSelectElement).value).toBe('U13');
  });

  /** Opening an old row must not change it: the link fills nothing until the coach changes a link. */
  it('does not backfill an old row from its link when opened for edit', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([{ ...existing, teamId: 'teamA', positions: undefined, gameType: undefined, gender: undefined, ageGroup: undefined }]);
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        teams={[{ id: 'teamA', name: 'FC Oma', gameType: 'futsal', ageGroup: 'U12' } as never]}
      />,
    );
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Actions'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Edit'));
    });
    expect(screen.getByTestId('edit-adj-1-sport-futsal')).toHaveAttribute('aria-pressed', 'false');
    expect((screen.getByLabelText('Age Group (Optional)') as HTMLSelectElement).value).toBe('');
  });

  /** A link that flips the sport prunes positions the new sport lacks, like a manual switch does. */
  it('prunes positions when a picked team flips the sport', async () => {
    const { getAdjustmentsForPlayer, updatePlayerAdjustment } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([{ ...existing, positions: ['gk', 'lb'], gameType: undefined, gender: undefined, ageGroup: undefined }]);
    updatePlayerAdjustment.mockResolvedValue({ ...existing });
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        teams={[{ id: 'teamA', name: 'FC Oma', gameType: 'futsal' } as never]}
      />,
    );
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Actions'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Edit'));
    });
    fireEvent.change(screen.getByTestId('edit-team-select'), { target: { value: 'teamA' } });
    await waitFor(() => expect(screen.getByTestId('edit-adj-1-sport-futsal')).toHaveAttribute('aria-pressed', 'true'));
    await act(async () => {
      fireEvent.click(screen.getByText('Save'));
    });
    expect(updatePlayerAdjustment).toHaveBeenCalledWith(
      'player-1', 'adj-1',
      expect.objectContaining({ positions: ['gk'], gameType: 'futsal' }),
      undefined,
    );
  });

  /** Two link changes back to back must each see the other's result, not the last render's sport. */
  it('follows two link changes in a row without a stale sport', async () => {
    const { getAdjustmentsForPlayer, updatePlayerAdjustment } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([{ ...existing, positions: ['gk', 'lb'], gameType: undefined, gender: undefined, ageGroup: undefined }]);
    updatePlayerAdjustment.mockResolvedValue({ ...existing });
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        teams={[{ id: 'teamA', name: 'FC Oma', gameType: 'futsal' } as never]}
        seasons={[{ id: 'season-1', name: 'Aluesarja', gameType: 'soccer', gender: 'boys' } as never]}
      />,
    );
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Actions'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Edit'));
    });
    // Team flips the sport to futsal (prunes lb); the season then carries soccer and boys.
    const form = screen.getByText('Save').closest('form') as HTMLElement;
    fireEvent.change(screen.getByTestId('edit-team-select'), { target: { value: 'teamA' } });
    fireEvent.click(within(form).getByRole('button', { name: 'League' }));
    fireEvent.change(screen.getByTestId('edit-season-select'), { target: { value: 'season-1' } });
    await waitFor(() => expect(screen.getByTestId('edit-adj-1-sport-soccer')).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByTestId('edit-adj-1-gender-boys')).toHaveAttribute('aria-pressed', 'true');
    await act(async () => {
      fireEvent.click(screen.getByText('Save'));
    });
    expect(updatePlayerAdjustment).toHaveBeenCalledWith(
      'player-1', 'adj-1',
      expect.objectContaining({ positions: ['gk'], gameType: 'soccer', gender: 'boys' }),
      undefined,
    );
  });

  it('starts the add form clean after it was cancelled', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
    render(<PlayerStatsView {...baseProps} savedGames={{}} />);
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });
    fireEvent.click(screen.getByTestId('adj-sport-futsal'));
    expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
    await act(async () => {
      fireEvent.click(screen.getByText('Cancel'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });
    expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'false');
  });

  /** A value the coach picked by hand stays even when it equals what a link filled and the link then changes. */
  it('keeps a hand-picked sport that happens to equal the auto value when the link changes', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        teams={[{ id: 'teamA', name: 'FC Oma', gameType: 'futsal' } as never]}
      />,
    );
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });
    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamA' } });
    await waitFor(() => expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'true'));
    // The coach confirms futsal by hand: tap it off and on again.
    fireEvent.click(screen.getByTestId('adj-sport-futsal'));
    fireEvent.click(screen.getByTestId('adj-sport-futsal'));
    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: '' } });
    await waitFor(() => expect((screen.getByTestId('adj-team-select') as HTMLSelectElement).value).toBe(''));
    expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
  });

  /** Clearing a filled field by hand means "not recorded"; the next link change may fill it again. */
  it('refills a sport the coach cleared when the link changes again', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
    render(
      <PlayerStatsView
        {...baseProps}
        savedGames={{}}
        teams={[
          { id: 'teamA', name: 'FC Oma', gameType: 'futsal' } as never,
          { id: 'teamB', name: 'FC Toinen', gameType: 'soccer' } as never,
        ]}
      />,
    );
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });
    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamA' } });
    await waitFor(() => expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(screen.getByTestId('adj-sport-futsal')); // cleared by hand
    expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.change(screen.getByTestId('adj-team-select'), { target: { value: 'teamB' } });
    await waitFor(() => expect(screen.getByTestId('adj-sport-soccer')).toHaveAttribute('aria-pressed', 'true'));
  });

  /** Phase 2 name adoption: the opponent box settles on the spelling the coach already uses, unless they insist. */
  it('adopts an earlier opponent spelling on blur and keeps one typed again', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
    render(<PlayerStatsView {...baseProps} savedGames={{}} seasons={[{ id: 's1', name: 'Liiga', opponents: ['IPS'] } as never]} />);
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });
    const box = screen.getByTestId('adj-opponent-input') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'ips' } });
    fireEvent.blur(box);
    await waitFor(() => expect(box.value).toBe('IPS'));
    fireEvent.change(box, { target: { value: 'ips' } });
    fireEvent.blur(box);
    await waitFor(() => expect(box.value).toBe('ips'));
  });

  /** A name the coach saved on purpose is theirs: leaving the edit box without typing changes nothing. */
  it('keeps a stored spelling on a bare blur in the edit form, and still adopts a newly typed one', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([
      { id: 'adj_1', playerId: 'p1', gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0, appliedAt: '2024-03-01T00:00:00Z', externalTeamName: 'KuPS P13', opponentName: 'ips' },
    ]);
    render(<PlayerStatsView {...baseProps} savedGames={{}} seasons={[{ id: 's1', name: 'Liiga', opponents: ['IPS', 'KuPS'] } as never]} />);
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Actions'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Edit'));
    });
    const box = screen.getByTestId('edit-opponent-input') as HTMLInputElement;
    expect(box.value).toBe('ips');
    fireEvent.focus(box);
    fireEvent.blur(box);
    expect(box.value).toBe('ips');
    fireEvent.change(box, { target: { value: 'kups' } });
    fireEvent.blur(box);
    await waitFor(() => expect(box.value).toBe('KuPS'));
  });

  /** "Keep mine" belongs to one game: the next add form adopts again. */
  it('does not carry an insisted spelling into the next add form', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([]);
    render(<PlayerStatsView {...baseProps} savedGames={{}} seasons={[{ id: 's1', name: 'Liiga', opponents: ['IPS'] } as never]} />);
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });
    let box = screen.getByTestId('adj-opponent-input') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'ips' } });
    fireEvent.blur(box);
    fireEvent.change(box, { target: { value: 'ips' } });
    fireEvent.blur(box);
    await waitFor(() => expect(box.value).toBe('ips'));
    await act(async () => {
      fireEvent.click(screen.getByText('Cancel'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });
    box = screen.getByTestId('adj-opponent-input') as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'ips' } });
    fireEvent.blur(box);
    await waitFor(() => expect(box.value).toBe('IPS'));
  });

  /** The team box offers the names from this player's earlier added games. */
  it('suggests team names from the player\'s earlier added games', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([
      { id: 'adj_1', playerId: 'p1', gamesPlayedDelta: 1, goalsDelta: 0, assistsDelta: 0, appliedAt: '2024-03-01T00:00:00Z', externalTeamName: 'KuPS P13', opponentName: 'IPS' },
    ]);
    render(<PlayerStatsView {...baseProps} savedGames={{}} />);
    await expandExternal();
    await act(async () => {
      fireEvent.click(screen.getByTestId('add-external-game'));
    });
    await waitFor(() => expect(screen.getByTestId('adj-team-options')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'KuPS P13' }));
    expect((screen.getByTestId('adj-external-team') as HTMLInputElement).value).toBe('KuPS P13');
  });

  /**
   * @critical - the positions card merges own matches and external games
   * through computePositionDiversity, which reads only `playerPositions`; the
   * counts must add up across both, one game each, with no double counting.
   */
  it('counts positions across own matches and external games, one game each', async () => {
    const { getAdjustmentsForPlayer } = require('@/utils/playerAdjustments');
    getAdjustmentsForPlayer.mockResolvedValue([existing, { ...existing, id: 'adj-2', positions: ['gk', 'st'] }]);
    const own = createGame({
      opponentName: 'Own Opponent', gameDate: '2024-02-15', gameType: 'soccer',
      playerPositions: { 'player-1': ['gk', 'lb'] },
      selectedPlayerIds: ['player-1'],
    } as Partial<AppState>);
    render(<PlayerStatsView {...baseProps} savedGames={{ 'own-game': own }} />);
    await expandExternal();

    const card = screen.getByText('Positions played', { selector: 'h3' }).closest('div')?.parentElement as HTMLElement;
    expect(card).toHaveTextContent(/GK\s*3/);
    expect(card).toHaveTextContent(/LB\s*1/);
    expect(card).toHaveTextContent(/ST\s*1/);
    expect(card).toHaveTextContent(/Includes .* added games with recorded positions/);
    expect(screen.getAllByTitle('Positions played')[0]).toHaveTextContent('GK');
  });
});

/**
 * Settings -> Player names in statistics: the view's heading follows the style;
 * the player summary is a shared document and keeps the full name.
 * @critical
 */
describe('PlayerStatsView - name style', () => {
  const nicknamed: Player = { ...player, nickname: 'Lexi' };
  const games = { g1: createGame({ opponentName: 'Opp', gameDate: '2024-02-01' }) };

  it('heads the view with the full name by default', async () => {
    render(<PlayerStatsView {...baseProps} player={nicknamed} savedGames={games} />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Alex Striker' })).toBeInTheDocument();
  });

  it('heads the view with the nickname, and keeps the full name in the player summary', async () => {
    render(<PlayerStatsView {...baseProps} player={nicknamed} savedGames={games} nameStyle="nickname" />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Lexi' })).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('player-evidence'));
    const box = await screen.findByRole('textbox', { name: 'Player summary' });
    expect((box as HTMLTextAreaElement).value).toContain('Alex Striker – player summary');
  });

  it('falls back to the full name for a player without a nickname', async () => {
    render(<PlayerStatsView {...baseProps} savedGames={games} nameStyle="nickname" />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Alex Striker' })).toBeInTheDocument();
  });
});
