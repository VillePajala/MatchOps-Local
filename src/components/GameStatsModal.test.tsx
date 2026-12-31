import React from 'react';
import { screen, waitFor, within, fireEvent, act } from '@testing-library/react';
import { render } from '../../tests/utils/test-utils';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import GameStatsModal from './GameStatsModal';
import { Player, Season, Tournament } from '@/types';
import { GameEvent, SavedGamesCollection, AppState } from '@/types';
import * as seasonsUtils from '@/utils/seasons';
import * as tournamentsUtils from '@/utils/tournaments';
import * as appSettingsUtils from '@/utils/appSettings';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.test';

// Mock ResizeObserver for headlessui components
global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    value: 800,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    value: 600,
  });
  HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      width: 800,
      height: 600,
      top: 0,
      left: 0,
      bottom: 600,
      right: 800,
      x: 0,
      y: 0,
      toJSON: () => {},
    } as DOMRect;
  };
});

// Mocks
// The day-report prompts read plans, links and games; they have their own
// suites (useDayReportPrompt / dayReportPrompts / dayReportEntryPoints).
const mockLastDayGamePlan = jest.fn((): { planId: string; planName: string } | null => null);
jest.mock('@/hooks/useDayReportPrompt', () => ({
  useDayReportPrompt: () => null,
  useLastDayGamePlan: (...args: unknown[]) => mockLastDayGamePlan(...(args as [])),
}));
jest.mock('@/components/PlanDayReportLauncher', () => ({
  __esModule: true,
  default: ({ planId }: { planId: string }) => <div data-testid="day-report-launcher">{planId}</div>,
}));
jest.mock('@/utils/seasons');
jest.mock('@/utils/tournaments');
jest.mock('@/utils/appSettings');
jest.mock('@/utils/teams');
jest.mock('@/utils/playerAdjustments', () => ({
  ...jest.requireActual('@/utils/playerAdjustments'),
  getAdjustmentsForPlayer: jest.fn().mockResolvedValue([]),
}));

// Mock useDataStore — component calls getStore().getAllPlayerAdjustments() in loadData effect.
// CRITICAL: getStore must be a STABLE reference (not jest.fn() inline) because the component's
// useEffect depends on getStore — an unstable reference causes infinite re-render loops.
const mockGetStore = jest.fn().mockResolvedValue({
  getAllPlayerAdjustments: jest.fn().mockResolvedValue(new Map()),
});
const mockUseDataStoreReturn = {
  userId: 'test-user-123',
  getStore: mockGetStore,
  isUserScoped: true,
};
jest.mock('@/hooks/useDataStore', () => ({
  useDataStore: () => mockUseDataStoreReturn,
}));

// Voice-note clips live in their own on-device IndexedDB store; tests choose
// what it holds. Empty by default, so the inbox renders nothing.
let mockStoredClips: Array<Record<string, unknown>> = [];
jest.mock('@/utils/audioClipStore', () => ({
  ...jest.requireActual('@/utils/audioClipStore'),
  listClips: async () => mockStoredClips,
  rotateOldClips: async () => 0,
}));

import { resetLabsForTests, setLabsEnabled } from '@/utils/labs';
import { acceptAiConsent, clearAiProviderKey, revokeAiConsent, setAiProviderKey } from '@/utils/aiProvider';
import type { DictationControls } from '@/hooks/useDictationCapture';

import * as teamsUtils from '@/utils/teams';

const mockGetSeasons = seasonsUtils.getSeasons as jest.Mock;
const mockGetTournaments = tournamentsUtils.getTournaments as jest.Mock;
const mockGetAppSettings = appSettingsUtils.getAppSettings as jest.Mock;
const mockGetTeams = teamsUtils.getTeams as jest.Mock;

// Sample Data
const samplePlayers: Player[] = [
  { id: 'p1', name: 'Alice', jerseyNumber: '10', isGoalie: false, notes: '', receivedFairPlayCard: false },
  { id: 'p2', name: 'Bob', jerseyNumber: '7', isGoalie: false, notes: '', receivedFairPlayCard: true }, // Fair play winner
  { id: 'p3', name: 'Charlie', jerseyNumber: '1', isGoalie: true, notes: '', receivedFairPlayCard: false },
];

const sampleGameEvents: GameEvent[] = [
  { id: 'g1', type: 'goal', time: 120, scorerId: 'p1', assisterId: 'p2' },
  { id: 'g2', type: 'opponentGoal', time: 300 },
  { id: 'g3', type: 'goal', time: 500, scorerId: 'p2' },
];

const sampleSeasonsData: Season[] = [
  { id: 's1', name: 'Spring 2024' },
  { id: 's2', name: 'Summer 2024' },
];

const sampleTournamentsData: Tournament[] = [
  { id: 't1', name: 'Cup Finals' },
  { id: 't2', name: 'Invitational' },
];

// Create a minimal AppState object for the mock
const minimalMockAppState: AppState = {
  playersOnField: [],
  opponents: [],
  drawings: [],
  availablePlayers: samplePlayers, // Use sample players for consistency
  showPlayerNames: true,
  teamName: "Test Team", // Match default props
  gameEvents: [],
  opponentName: "Rivals", // Match default props
  gameDate: "2024-08-02", // Match default props
  homeScore: 0,
  awayScore: 0,
  gameNotes: '',
  homeOrAway: 'home',
  numberOfPeriods: 2,
  periodDurationMinutes: 10,
  currentPeriod: 1,
  gameStatus: 'notStarted',
  selectedPlayerIds: [],
  assessments: {},
  seasonId: '',
  tournamentId: '',
  gameLocation: '',
  gameTime: '',
  subIntervalMinutes: 5,
  completedIntervalDurations: [],
  lastSubConfirmationTimeSeconds: 0,
  tacticalDiscs: [],
  tacticalDrawings: [],
  tacticalBallPosition: null,
};

// Use the minimal AppState object for the mockSavedGames collection
const mockSavedGames: SavedGamesCollection = {
   'game1': minimalMockAppState, // Ensure the value conforms to AppState
   // A finished match, so the aggregate tabs have a game that counts as played
   // (the played rule: full time or a clock that ran, never the flag alone).
   'game0': { ...minimalMockAppState, gameDate: '2024-01-01', gameStatus: 'gameEnd' },
};

// Define a proper interface for the props used in tests
interface TestProps {
  isOpen: boolean;
  onClose: jest.Mock;
  teamName: string;
  opponentName: string;
  gameDate: string;
  homeScore: number;
  awayScore: number;
  homeOrAway: 'home' | 'away';
  availablePlayers: Player[];
  gameEvents: GameEvent[];
  selectedPlayerIds: string[];
  onOpenRoster?: () => void;
  savedGames: SavedGamesCollection;
  currentGameId: string | null;
  seasonId: string | null;
  tournamentId: string | null;
  onOpponentNameChange: jest.Mock;
  onGameDateChange: jest.Mock;
  onHomeScoreChange: jest.Mock;
  onAwayScoreChange: jest.Mock;
  onGameNotesChange: jest.Mock;
  onAddGameNote?: jest.Mock;
  onPlayerPositionsChange?: jest.Mock;
  onAddGoal?: jest.Mock;
  onOpenAssessments?: jest.Mock;
  onExportOneExcel?: jest.Mock;
  onOpenGameSettings?: jest.Mock;
  onFinishDone?: jest.Mock;
  onUpdateGameEvent: jest.Mock;
  onExportOneJson: jest.Mock;
  onExportOneCsv: jest.Mock;
  onDeleteGameEvent: jest.Mock;
  onExportAggregateJson: jest.Mock;
  onExportAggregateCsv: jest.Mock;
  gameLocation?: string;
  gameTime?: string;
  gameNotes?: string;
  masterRoster?: Player[]; // Full roster for tournament player award display
}

// Default Props function returning the specific type
const getDefaultProps = (): TestProps => ({
  isOpen: true,
  onClose: jest.fn(),
  teamName: 'Test Team',
  opponentName: 'Rivals',
  gameDate: '2024-08-02',
  homeScore: 2,
  awayScore: 1,
  homeOrAway: 'home',
  availablePlayers: samplePlayers,
  gameEvents: sampleGameEvents,
  selectedPlayerIds: ['p1', 'p2', 'p3'],
  savedGames: mockSavedGames,
  currentGameId: 'game1',
  seasonId: 's1',
  tournamentId: '',
  onOpponentNameChange: jest.fn(),
  onGameDateChange: jest.fn(),
  onHomeScoreChange: jest.fn(),
  onAwayScoreChange: jest.fn(),
  onGameNotesChange: jest.fn(),
  onUpdateGameEvent: jest.fn(),
  onExportOneJson: jest.fn(),
  onExportOneCsv: jest.fn(),
  onDeleteGameEvent: jest.fn(),
  onExportAggregateJson: jest.fn(),
  onExportAggregateCsv: jest.fn(),
});

// Helper to render with mocked context/providers
// Note: QueryClientProvider is automatically included from test-utils render
const renderComponent = (props: TestProps) => {
  return render(
    <div style={{ width: 800, height: 600 }}>
      <I18nextProvider i18n={i18n}>
        <GameStatsModal {...props} />
      </I18nextProvider>
    </div>
  );
};

describe('GameStatsModal', () => {
  beforeEach(async () => {
    mockGetSeasons.mockResolvedValue(sampleSeasonsData);
    mockGetTournaments.mockResolvedValue(sampleTournamentsData);
    mockGetTeams.mockResolvedValue([]); // Mock teams to prevent IndexedDB access
    mockGetAppSettings.mockResolvedValue({
      currentGameId: null,
      lastHomeTeamName: '',
      language: 'fi',
      hasSeenAppGuide: false,
      useDemandCorrection: false,
      clubSeasonStartDate: '2000-10-01',
      clubSeasonEndDate: '2000-05-01',
      hasConfiguredSeasonDates: false,
      // On for these tests; the setting is off by default (owner, 2026-09-09).
      assessmentsEnabled: true,
    });
    await i18n.changeLanguage('fi');
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test('initialTab lands the modal on the requested aggregate tab (menu Team stats entry)', async () => {
    const props = { ...getDefaultProps(), initialTab: 'season' as const };
    await act(async () => {
      renderComponent(props);
    });
    const seasonTab = screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.season') });
    expect(seasonTab).toHaveAttribute('aria-selected', 'true');
    const currentTab = screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') });
    expect(currentTab).toHaveAttribute('aria-selected', 'false');
  });

  test('aggregateOnly hides the current-game tab and lands on the aggregate side (L.4)', async () => {
    const props = { ...getDefaultProps(), aggregateOnly: true };
    await act(async () => {
      renderComponent(props);
    });
    // No current-game tab at all on the club-level surface.
    expect(
      screen.queryByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') }),
    ).not.toBeInTheDocument();
    const seasonTab = screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.season') });
    expect(seasonTab).toHaveAttribute('aria-selected', 'true');
  });

  test('aggregateOnly still honors an explicit initialTab (L.4)', async () => {
    const props = { ...getDefaultProps(), aggregateOnly: true, initialTab: 'overall' as const };
    await act(async () => {
      renderComponent(props);
    });
    expect(
      screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.overall') }),
    ).toHaveAttribute('aria-selected', 'true');
  });

  test('aggregateOnly + player deep-link (no explicit tab) lands on the player tab (L.4)', async () => {
    // Pins the precedence order: initialTab ?? deep-link ?? aggregate default.
    const props = {
      ...getDefaultProps(),
      aggregateOnly: true,
      initialSelectedPlayerId: 'p1',
    };
    await act(async () => {
      renderComponent(props);
    });
    expect(
      screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.player', 'Player') }),
    ).toHaveAttribute('aria-selected', 'true');
  });

  test('the Include-friendlies toggle lives in the filter panel on the Overall tab', async () => {
    const props = { ...getDefaultProps(), aggregateOnly: true, initialTab: 'overall' as const };
    await act(async () => {
      renderComponent(props);
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('stats-filter-bar'));
    });
    expect(
      screen.getByRole('checkbox', { name: i18n.t('gameStatsModal.includeFriendlies', 'Include friendly matches') }),
    ).toBeInTheDocument();
  });

  test('renders modal title and basic game info when open', async () => {
    const props = getDefaultProps();
    await act(async () => {
      renderComponent(props);
    });
    
    expect(screen.getByRole('heading', { name: i18n.t('gameStatsModal.titleCurrentGame', 'Finish this game') })).toBeInTheDocument();
    
    const gameInfoSection = screen.getByRole('heading', { name: i18n.t('gameStatsModal.gameInfoTitle', 'Game Information') });
    expect(gameInfoSection).toBeInTheDocument();

    const gameInfoContainer = gameInfoSection.parentElement as HTMLElement;
    
    // Check for team names and scores
    expect(within(gameInfoContainer).getByText(props.teamName)).toBeInTheDocument();
    expect(within(gameInfoContainer).getByText(props.opponentName)).toBeInTheDocument();
    expect(within(gameInfoContainer).getByText(`${props.homeScore}–${props.awayScore}`)).toBeInTheDocument();
    
    // Check for date
    expect(within(gameInfoContainer).getByText(/2\.8\.2024/)).toBeInTheDocument();
  });

  test('loads seasons and tournaments using utility functions on mount', async () => {
    await act(async () => {
      renderComponent(getDefaultProps());
    });
    await waitFor(() => {
      expect(mockGetSeasons).toHaveBeenCalledTimes(1);
      expect(mockGetTournaments).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * Settings -> Player names in statistics, wired from the settings query into
   * the player table and the goal log.
   * @integration
   */
  test('shows nicknames in the table and the goal log when the setting says so', async () => {
    mockGetAppSettings.mockResolvedValue({
      currentGameId: null,
      language: 'fi',
      clubSeasonStartDate: '2000-10-01',
      clubSeasonEndDate: '2000-05-01',
      statsNameStyle: 'nickname',
    });
    const players: Player[] = [
      { ...samplePlayers[0], name: 'Alice Anderson', nickname: 'Ali' },
      { ...samplePlayers[1], name: 'Bob Brown' },
      samplePlayers[2],
    ];
    await act(async () => {
      renderComponent({ ...getDefaultProps(), availablePlayers: players });
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('finish-player-stats-toggle'));
    });
    const playerStatsContainer = screen
      .getByRole('heading', { name: i18n.t('gameStatsModal.playerStatsTitle') })
      .closest('div') as HTMLElement;
    await waitFor(() =>
      expect(within(playerStatsContainer).getByRole('cell', { name: 'Ali' })).toBeInTheDocument(),
    );
    // No nickname: the full name.
    expect(within(playerStatsContainer).getByRole('cell', { name: /Bob Brown/ })).toBeInTheDocument();
    expect(screen.queryByText('Alice Anderson')).not.toBeInTheDocument();
  });

  test('displays current game stats by default', async () => {
    await act(async () => {
      renderComponent(getDefaultProps());
    });
    expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();

    // The finish view folds the player table away until asked for.
    expect(screen.queryByRole('heading', { name: i18n.t('gameStatsModal.playerStatsTitle') })).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('finish-player-stats-toggle'));
    });

    const playerStatsSection = screen.getByRole('heading', { name: i18n.t('gameStatsModal.playerStatsTitle') });
    expect(playerStatsSection).toBeInTheDocument();
    const playerStatsContainer = playerStatsSection.closest('div') as HTMLElement;

    expect(within(playerStatsContainer).getByRole('columnheader', { name: i18n.t('common.player') })).toBeInTheDocument();
    expect(within(playerStatsContainer).getByRole('cell', { name: 'Alice' })).toBeInTheDocument();
    expect(within(playerStatsContainer).getByRole('cell', { name: /Bob/ })).toBeInTheDocument();
    
    const aliceRow = within(playerStatsContainer).getByRole('row', { name: /Alice/i });
    if (!aliceRow) throw new Error("Row for Alice not found");
    // Alice: 1 Goal, 0 Assists = 1 Point. GP is 1. FP is 0.
    expect(aliceRow).toHaveTextContent('Alice'); // Name
    expect(aliceRow).toHaveTextContent('1');    // GP
    expect(aliceRow).toHaveTextContent('1');    // Goals
    expect(aliceRow).toHaveTextContent('0');    // Assists
    expect(aliceRow).toHaveTextContent('1');    // Total Points
  });

  test('shows totals row with aggregated stats', async () => {
    await act(async () => {
      renderComponent(getDefaultProps());
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('finish-player-stats-toggle'));
    });
    const totalsRow = screen.getByText(i18n.t('playerStats.totalsRow'));
    const cells = totalsRow.closest('tr')!.querySelectorAll('td');
    expect(cells[1]).toHaveTextContent('3'); // games played total
    expect(cells[2]).toHaveTextContent('2'); // goals total
    expect(cells[3]).toHaveTextContent('1'); // assists total
    expect(cells[4]).toHaveTextContent('3'); // total score
    expect(cells[5]).toHaveTextContent('1,0'); // average points - this suite runs in Finnish: decimal comma (review 8.4)
  });

  test('displays game event log correctly', async () => {
    await act(async () => {
      renderComponent(getDefaultProps());
    });
    const goalLogSection = await screen.findByRole('heading', { name: i18n.t('gameStatsModal.goalLogTitle', 'Match events') });
    const goalLogContainer = goalLogSection.parentElement as HTMLElement;

    // Check for the first goal (Alice from Bob)
    const firstGoalCard = within(goalLogContainer).getByText('02:00').closest('div.p-3');
    expect(firstGoalCard).not.toBeNull();
    if (firstGoalCard) {
      expect(within(firstGoalCard as HTMLElement).getByText('Alice')).toBeInTheDocument();
      expect(within(firstGoalCard as HTMLElement).getByText(new RegExp(i18n.t('common.assist', 'Assist') + '.*Bob'))).toBeInTheDocument();
    }

    // Check for the opponent goal
    const opponentGoalCard = within(goalLogContainer).getByText('05:00').closest('div.p-3');
    expect(opponentGoalCard).not.toBeNull();
    if (opponentGoalCard) {
      expect(within(opponentGoalCard as HTMLElement).getByText('Rivals')).toBeInTheDocument();
    }

    // Check for the third goal (Bob, unassisted)
    const thirdGoalCard = within(goalLogContainer).getByText('08:20').closest('div.p-3');
    expect(thirdGoalCard).not.toBeNull();
    if (thirdGoalCard) {
      expect(within(thirdGoalCard as HTMLElement).getByText('Bob')).toBeInTheDocument();
      // Ensure no assister text is present
      expect(within(thirdGoalCard as HTMLElement).queryByText(new RegExp(i18n.t('common.assist', 'Assist')))).not.toBeInTheDocument();
    }
  });

  test('calls onDeleteGameEvent when delete button on an event is clicked and confirmed', async () => {
    const mockProps = getDefaultProps();
    await act(async () => {
      renderComponent(mockProps);
    });

    const goalLogSection = await screen.findByRole('heading', { name: i18n.t('gameStatsModal.goalLogTitle', 'Match events') });
    const goalLogContainer = goalLogSection.parentElement as HTMLElement;

    const firstGoalCard = within(goalLogContainer).getByText('02:00').closest('div.p-3');
    expect(firstGoalCard).not.toBeNull();

    if (firstGoalCard) {
      // Click the actions menu button (3-dot menu)
      const actionsButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.actions', 'Actions') });
      await act(async () => {
        fireEvent.click(actionsButton);
      });

      // Wait for dropdown menu to appear, then click delete
      await waitFor(() => {
        const deleteButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.delete', 'Delete') });
        expect(deleteButton).toBeInTheDocument();
      });

      const deleteButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.delete', 'Delete') });
      await act(async () => {
        fireEvent.click(deleteButton);
      });
    }

    // Wait for confirmation modal to appear
    await waitFor(() => {
      expect(screen.getByText(i18n.t('gameStatsModal.confirmDeleteEvent'))).toBeInTheDocument();
    });

    // Click confirm button in modal (find the Delete button inside the dialog)
    const allDeleteButtons = screen.getAllByRole('button', { name: i18n.t('common.delete', 'Delete') });
    const modalConfirmButton = allDeleteButtons.find(btn => btn.closest('[role="dialog"]'));
    await act(async () => {
      fireEvent.click(modalConfirmButton!);
    });

    expect(mockProps.onDeleteGameEvent).toHaveBeenCalledWith('g1');
  });

  test('does not call onDeleteGameEvent if delete is cancelled', async () => {
    const mockProps = getDefaultProps();
    await act(async () => {
      renderComponent(mockProps);
    });

    const goalLogSection = await screen.findByRole('heading', { name: i18n.t('gameStatsModal.goalLogTitle', 'Match events') });
    const goalLogContainer = goalLogSection.parentElement as HTMLElement;

    const firstGoalCard = within(goalLogContainer).getByText('02:00').closest('div.p-3');
    expect(firstGoalCard).not.toBeNull();

    if (firstGoalCard) {
      // Click the actions menu button (3-dot menu)
      const actionsButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.actions', 'Actions') });
      await act(async () => {
        fireEvent.click(actionsButton);
      });

      // Wait for dropdown menu to appear, then click delete
      await waitFor(() => {
        const deleteButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.delete', 'Delete') });
        expect(deleteButton).toBeInTheDocument();
      });

      const deleteButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.delete', 'Delete') });
      await act(async () => {
        fireEvent.click(deleteButton);
      });
    }

    // Wait for confirmation modal to appear
    await waitFor(() => {
      expect(screen.getByText(i18n.t('gameStatsModal.confirmDeleteEvent'))).toBeInTheDocument();
    });

    // Click cancel button in modal
    const cancelButton = screen.getByRole('button', { name: i18n.t('common.cancel', 'Cancel') });
    await act(async () => {
      fireEvent.click(cancelButton);
    });

    expect(mockProps.onDeleteGameEvent).not.toHaveBeenCalled();
  });

  test('enters edit mode when edit button on an event is clicked', async () => {
    const mockProps = getDefaultProps();
    await act(async () => {
      renderComponent(mockProps);
    });

    const goalLogSection = await screen.findByRole('heading', { name: i18n.t('gameStatsModal.goalLogTitle', 'Match events') });
    const goalLogContainer = goalLogSection.parentElement as HTMLElement;

    const firstGoalCard = within(goalLogContainer).getByText('02:00').closest('div.p-3');
    expect(firstGoalCard).not.toBeNull();

    if (firstGoalCard) {
      // Click the actions menu button (3-dot menu)
      const actionsButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.actions', 'Actions') });
      await act(async () => {
        fireEvent.click(actionsButton);
      });

      // Wait for dropdown menu to appear, then click edit
      await waitFor(() => {
        const editButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.edit', 'Edit') });
        expect(editButton).toBeInTheDocument();
      });

      const editButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.edit', 'Edit') });
      fireEvent.click(editButton);

      // Check that edit mode is entered by looking for save/cancel buttons within the same card
      expect(await within(firstGoalCard as HTMLElement).findByRole('button', { name: i18n.t('common.save', 'Save Changes') })).toBeInTheDocument();
      expect(within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.cancel', 'Cancel') })).toBeInTheDocument();
    }

    // onUpdateGameEvent should NOT be called until save is clicked
    expect(mockProps.onUpdateGameEvent).not.toHaveBeenCalled();
  });

  test('displays correct data when switching tabs', async () => {
    const props = getDefaultProps();
    await act(async () => {
      renderComponent(props);
    });

    // Initial check (Current Game)
    expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();

    // Switch to Season tab and check for season-specific elements
    fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.season') }));
    // Filters live behind one bar now, so open it before looking for them.
    fireEvent.click(screen.getByTestId('stats-filter-bar'));
    await waitFor(() => {
      expect(screen.getAllByRole('combobox').length).toBeGreaterThan(0);
      // Check for the fallback text since translations might not be loaded in tests
      // Use getAllByText since it appears in both the dropdown and heading
      const allSeasons = screen.getAllByText('All Leagues');
      expect(allSeasons.length).toBeGreaterThan(0);
    });

    // Switch to Tournament tab and check for tournament-specific elements
    fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.tournament') }));
    fireEvent.click(screen.getByTestId('stats-filter-bar'));

    await waitFor(() => {
      expect(screen.getAllByRole('combobox').length).toBeGreaterThan(0);
      // Check for the fallback text since translations might not be loaded in tests
      // "All Tournaments" appears in the dropdown and potentially in the stats heading
      const allTournaments = screen.getAllByText('All Tournaments');
      expect(allTournaments.length).toBeGreaterThan(0);
    });
  });

  test('deletes a goal when delete is confirmed', async () => {
    const mockProps = getDefaultProps();

    await act(async () => {
      renderComponent(mockProps);
    });

    // Find the goal log section
    const goalLogSection = await screen.findByRole('heading', { name: i18n.t('gameStatsModal.goalLogTitle', 'Match events') });
    const goalLogContainer = goalLogSection.parentElement as HTMLElement;

    // Find the first goal card
    const firstGoalCard = within(goalLogContainer).getByText('02:00').closest('div.p-3');
    expect(firstGoalCard).not.toBeNull();

    if (firstGoalCard) {
      // Click the actions menu button (3-dot menu)
      const actionsButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.actions', 'Actions') });
      await act(async () => {
        fireEvent.click(actionsButton);
      });

      // Wait for dropdown menu to appear, then click delete
      await waitFor(() => {
        const deleteButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.delete', 'Delete') });
        expect(deleteButton).toBeInTheDocument();
      });

      const deleteButton = within(firstGoalCard as HTMLElement).getByRole('button', { name: i18n.t('common.delete', 'Delete') });
      await act(async () => {
        fireEvent.click(deleteButton);
      });
    }

    // Wait for confirmation modal to appear
    await waitFor(() => {
      expect(screen.getByText(i18n.t('gameStatsModal.confirmDeleteEvent'))).toBeInTheDocument();
    });

    // Click confirm button in modal (find by role to get the specific delete button in modal)
    const confirmButtons = screen.getAllByRole('button', { name: i18n.t('common.delete', 'Delete') });
    const modalConfirmButton = confirmButtons.find(btn => btn.closest('[role="dialog"]'));
    await act(async () => {
      fireEvent.click(modalConfirmButton!);
    });

    // Check that onDeleteGameEvent was called with the correct goal ID
    expect(mockProps.onDeleteGameEvent).toHaveBeenCalledWith('g1');
  });

  test('filters player list and selects with mouse', async () => {
    const props = getDefaultProps();
    await act(async () => {
      renderComponent(props);
    });

    fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.player', 'Player') }));

    const user = userEvent.setup();
    const input = await screen.findByPlaceholderText(
      i18n.t('playerStats.selectPlayerLabel', 'Select Player')
    );
    await user.type(input, 'Bob');
    const bobOption = await screen.findByRole('option', { name: 'Bob' });
    await user.click(bobOption);

    const bobHeadings = await screen.findAllByRole('heading', { name: 'Bob' });
    expect(bobHeadings.length).toBeGreaterThan(0);
  });

  test('allows selecting player with keyboard', async () => {
    const props = getDefaultProps();
    await act(async () => {
      renderComponent(props);
    });

    fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.player', 'Player') }));

    const input = await screen.findByPlaceholderText(
      i18n.t('playerStats.selectPlayerLabel', 'Select Player')
    );
    fireEvent.change(input, { target: { value: 'Cha' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    const charlieHeadings = await screen.findAllByRole('heading', { name: 'Charlie' });
    expect(charlieHeadings.length).toBeGreaterThan(0);
  });

  /**
   * Review 5.7: Player-tab "Export Excel" never silently does nothing. The table's name
   * filter does not hide the chosen player's row, and a player with no games in the
   * current filters gets a message instead of a dead button.
   * @critical
   */
  test('player export ignores the table name filter and explains when there is nothing to export', async () => {
    const onExportPlayerExcel = jest.fn();
    const props = {
      ...getDefaultProps(),
      masterRoster: [...samplePlayers, { id: 'p4', name: 'Diana' } as Player],
      savedGames: { game1: { ...minimalMockAppState, selectedPlayerIds: ['p1', 'p2'], isPlayed: true, gameStatus: 'gameEnd' as const } } as SavedGamesCollection,
      onExportPlayerExcel,
      initialTab: 'overall' as const,
    };
    await act(async () => { renderComponent(props); });
    // A name typed in the table filter...
    fireEvent.change(screen.getByPlaceholderText(i18n.t('common.filterByName', 'Filter By Name')), { target: { value: 'Bob' } });
    // ...then the Player tab, Alice chosen and exported.
    fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.player', 'Player') }));
    const input = await screen.findByPlaceholderText(i18n.t('playerStats.selectPlayerLabel', 'Select Player'));
    fireEvent.change(input, { target: { value: 'Alice' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findAllByRole('heading', { name: 'Alice' });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.exportExcel', 'Export Excel') }));
    expect(onExportPlayerExcel).toHaveBeenCalledWith('p1', expect.objectContaining({ id: 'p1' }), ['game1'], expect.any(Object));

    // Diana has no games: a message, no export call.
    onExportPlayerExcel.mockClear();
    fireEvent.change(input, { target: { value: 'Diana' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findAllByRole('heading', { name: 'Diana' });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.exportExcel', 'Export Excel') }));
    expect(onExportPlayerExcel).not.toHaveBeenCalled();
    expect(await screen.findByText(i18n.t('export.noGamesForPlayer', 'This player has no games in the current filters.'))).toBeInTheDocument();
  });

  test('player search uses master roster (not limited to available players)', async () => {
    const props = getDefaultProps();
    // Provide a master roster that includes a player not in availablePlayers
    const diana = { id: 'p4', name: 'Diana' } as Player;
    const withRoster = { ...props, masterRoster: [...props.availablePlayers, diana] };

    await act(async () => {
      renderComponent(withRoster);
    });

    // Go to Player tab and search for Diana
    fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.player', 'Player') }));
    const input = await screen.findByPlaceholderText(
      i18n.t('playerStats.selectPlayerLabel', 'Select Player')
    );
    fireEvent.change(input, { target: { value: 'Diana' } });

    // Option for Diana should be present even though not in availablePlayers
    const option = await screen.findByRole('option', { name: 'Diana' });
    expect(option).toBeInTheDocument();
  });

  /**
   * Tournament Player Award Tests
   * @critical - Tests tournament MVP award display functionality
   */
  describe('Tournament Player Award Display', () => {
    test('should handle deleted awarded player gracefully (no trophy displayed)', async () => {
      const tournamentWithDeletedPlayer: Tournament = {
        id: 't1',
        name: 'Championship Cup',
        awardedPlayerId: 'deleted-player-id', // Non-existent player
      };

      mockGetTournaments.mockResolvedValue([tournamentWithDeletedPlayer]);

      // Create a mock game with the tournament to ensure it appears in stats
      const tournamentGame: AppState = {
        playersOnField: [],
        opponents: [],
        drawings: [],
        availablePlayers: samplePlayers,
        showPlayerNames: true,
        teamName: "Test Team",
        gameEvents: [
          { id: 'tg1', type: 'goal', time: 100, scorerId: 'p1' },
          { id: 'tg2', type: 'goal', time: 200, scorerId: 'p2' },
          { id: 'tg3', type: 'goal', time: 300, scorerId: 'p1' },
        ],
        opponentName: "Tournament Opponent",
        gameDate: '2024-08-01',
        homeScore: 3,
        awayScore: 2,
        gameNotes: '',
        homeOrAway: 'home',
        numberOfPeriods: 2,
        periodDurationMinutes: 10,
        currentPeriod: 1,
        gameStatus: 'gameEnd',
        selectedPlayerIds: ['p1', 'p2'],
        assessments: {},
        seasonId: '',        // No season (empty string, not null)
        tournamentId: 't1',  // Tournament game
        gameLocation: '',
        gameTime: '',
        subIntervalMinutes: 5,
        completedIntervalDurations: [],
        lastSubConfirmationTimeSeconds: 0,
        tacticalDiscs: [],
        tacticalDrawings: [],
        tacticalBallPosition: null,
        isPlayed: true, // Mark as played
      };

      const mockSavedGamesWithTournament: SavedGamesCollection = {
        ...mockSavedGames,
        'tournament-game-1': tournamentGame,
      };

      const props = {
        ...getDefaultProps(),
        tournamentId: 't1',
        masterRoster: samplePlayers,
        savedGames: mockSavedGamesWithTournament,
      };

      await act(async () => {
        renderComponent(props);
      });

      // Wait for tournaments to load
      await waitFor(() => {
        expect(mockGetTournaments).toHaveBeenCalled();
      });

      // Switch to tournament tab and wait for stats to update
      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.tournament') }));
      });

      // The tournament picker lives behind the filter bar now.
      await act(async () => {
        fireEvent.click(screen.getByTestId('stats-filter-bar'));
      });
      await waitFor(
        () => {
          const tournamentElements = screen.getAllByText('Championship Cup');
          expect(tournamentElements.length).toBeGreaterThan(0);
        },
        { timeout: 3000 }
      );

      // Trophy should NOT be displayed for deleted player
      expect(screen.queryByText('🏆')).not.toBeInTheDocument();
    });

    test('should not display trophy when tournament tab is not active', async () => {
      const tournamentWithAward: Tournament = {
        id: 't1',
        name: 'Championship Cup',
        awardedPlayerId: 'p1',
      };

      mockGetTournaments.mockResolvedValue([tournamentWithAward]);

      const props = {
        ...getDefaultProps(),
        tournamentId: 't1',
        masterRoster: samplePlayers,
      };

      await act(async () => {
        renderComponent(props);
      });

      // Stay on Current Game tab (default)
      expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();

      // Trophy should not be visible on current game tab
      expect(screen.queryByText('🏆')).not.toBeInTheDocument();
    });
  });

  /**
   * Game Notes Save/Display Tests
   * @critical - Tests that game notes are displayed correctly after saving
   */
  describe('Game Notes Save/Display', () => {
    /**
     * Tests that notes are displayed correctly in view mode
     * @critical - Notes should display the prop value, not internal state
     */
    test('displays game notes in view mode', async () => {
      const props = {
        ...getDefaultProps(),
        gameNotes: 'Test game notes content',
      };

      await act(async () => {
        renderComponent(props);
      });

      // Notes should be visible in the game info section
      await waitFor(() => {
        expect(screen.getByText('Test game notes content')).toBeInTheDocument();
      });
    });

    /**
     * Tests that saving notes calls onGameNotesChange
     * @critical - User-entered notes should be saved via callback
     */
    test('calls onGameNotesChange when notes are saved', async () => {
      const mockOnNotesChange = jest.fn();
      const props = {
        ...getDefaultProps(),
        gameNotes: 'Original notes',
        onGameNotesChange: mockOnNotesChange,
      };

      await act(async () => {
        renderComponent(props);
      });

      // Find the notes section by heading, then find the edit button within it
      const notesHeading = await screen.findByText(i18n.t('gameStatsModal.notesTitle', 'Game Notes'));
      // The heading is h3 inside a flex div inside the main container div
      const notesSection = notesHeading.closest('div') as HTMLElement;
      // View mode is click-to-edit: tap the notes text to start editing.
      await act(async () => {
        fireEvent.click(within(notesSection).getByText('Original notes'));
      });

      // Find the notes textarea within the notes section (should now be editable)
      const notesTextarea = within(notesSection as HTMLElement).getByRole('textbox');
      await act(async () => {
        fireEvent.change(notesTextarea, { target: { value: 'Updated notes' } });
      });

      // Find and click save button within the notes section
      const saveButton = within(notesSection as HTMLElement).getByRole('button', { name: i18n.t('common.save', 'Save') });
      await act(async () => {
        fireEvent.click(saveButton);
      });

      expect(mockOnNotesChange).toHaveBeenCalledWith('Updated notes');
    });

    /**
     * Review 1.12: a report being typed is saved when the modal closes, by any path.
     * Tallenna is often behind the keyboard; hardware back unmounts the modal.
     * @critical
     */
    describe('report being typed survives closing', () => {
      const startTyping = async (text: string) => {
        const notesHeading = await screen.findByText(i18n.t('gameStatsModal.notesTitle', 'Game Notes'));
        const notesSection = notesHeading.closest('div') as HTMLElement;
        await act(async () => {
          fireEvent.click(within(notesSection).getByText('Original notes'));
        });
        const textarea = within(notesSection).getByRole('textbox');
        await act(async () => {
          fireEvent.change(textarea, { target: { value: text } });
        });
      };
      const wrap = (props: TestProps) => (
        <div style={{ width: 800, height: 600 }}>
          <I18nextProvider i18n={i18n}>
            <GameStatsModal {...props} />
          </I18nextProvider>
        </div>
      );

      test('hardware back (modal unmounted) saves the draft', async () => {
        const onGameNotesChange = jest.fn();
        const props = { ...getDefaultProps(), gameNotes: 'Original notes', onGameNotesChange };
        const { unmount } = await act(async () => renderComponent(props));
        await startTyping('Strong first half, tired after the break.');

        await act(async () => {
          unmount();
        });
        expect(onGameNotesChange).toHaveBeenCalledTimes(1);
        expect(onGameNotesChange).toHaveBeenCalledWith('Strong first half, tired after the break.');
      });

      test('the close button (parent sets isOpen false) saves the draft', async () => {
        const onGameNotesChange = jest.fn();
        const props = { ...getDefaultProps(), gameNotes: 'Original notes', onGameNotesChange };
        const { rerender } = await act(async () => renderComponent(props));
        await startTyping('Pressing worked.');

        await act(async () => {
          rerender(wrap({ ...props, isOpen: false }));
        });
        expect(onGameNotesChange).toHaveBeenCalledWith('Pressing worked.');
      });

      test('an emptied report is saved as empty (deliberate delete, like Tallenna)', async () => {
        const onGameNotesChange = jest.fn();
        const props = { ...getDefaultProps(), gameNotes: 'Original notes', onGameNotesChange };
        const { unmount } = await act(async () => renderComponent(props));
        await startTyping('');
        await act(async () => {
          unmount();
        });
        expect(onGameNotesChange).toHaveBeenCalledWith('');
      });

      test('no save when the text did not change, or when not editing', async () => {
        const onGameNotesChange = jest.fn();
        const props = { ...getDefaultProps(), gameNotes: 'Original notes', onGameNotesChange };
        const first = await act(async () => renderComponent(props));
        await startTyping('Original notes');
        await act(async () => {
          first.unmount();
        });
        const second = await act(async () => renderComponent(props));
        await act(async () => {
          second.unmount();
        });
        expect(onGameNotesChange).not.toHaveBeenCalled();
      });
    });

    /**
     * Tests that view mode shows updated notes after prop change
     * @critical - Bug fix: Notes should reflect prop updates, not stale internal state
     *
     * The fix ensures that when onGameNotesChange is called:
     * 1. The save handler doesn't immediately exit edit mode
     * 2. A useEffect watching gameNotes prop exits edit mode when prop updates
     * 3. This ensures view mode shows the updated value from props
     */
    test('updates view mode when gameNotes prop changes after save', async () => {
      const mockOnNotesChange = jest.fn();
      const initialProps = {
        ...getDefaultProps(),
        gameNotes: 'Initial notes',
        onGameNotesChange: mockOnNotesChange,
      };

      const { rerender } = await act(async () => {
        return renderComponent(initialProps);
      });

      // Verify initial notes displayed
      await waitFor(() => {
        expect(screen.getByText('Initial notes')).toBeInTheDocument();
      });

      // Simulate parent updating gameNotes prop (as would happen after save)
      const updatedProps = {
        ...initialProps,
        gameNotes: 'Updated from parent',
      };

      await act(async () => {
        rerender(
          <div style={{ width: 800, height: 600 }}>
            <I18nextProvider i18n={i18n}>
              <GameStatsModal {...updatedProps} />
            </I18nextProvider>
          </div>
        );
      });

      // View mode should now show the updated notes from props
      await waitFor(() => {
        expect(screen.getByText('Updated from parent')).toBeInTheDocument();
      });
    });

    /**
     * Tests cancelling edit mode restores original notes
     * @edge-case - User should see original value after cancelling
     */
    test('restores original notes when edit is cancelled', async () => {
      const props = {
        ...getDefaultProps(),
        gameNotes: 'Original notes',
        onGameNotesChange: jest.fn(),
      };

      await act(async () => {
        renderComponent(props);
      });

      // Find the notes section by heading, then find the edit button within it
      const notesHeading = await screen.findByText(i18n.t('gameStatsModal.notesTitle', 'Game Notes'));
      // The heading is h3 inside a flex div inside the main container div
      const notesSection = notesHeading.closest('div') as HTMLElement;
      // View mode is click-to-edit: tap the notes text to start editing.
      await act(async () => {
        fireEvent.click(within(notesSection).getByText('Original notes'));
      });

      // Modify notes within the notes section
      const notesTextarea = within(notesSection as HTMLElement).getByRole('textbox');
      await act(async () => {
        fireEvent.change(notesTextarea, { target: { value: 'Modified but not saved' } });
      });

      // Cancel edit within notes section
      const cancelButton = within(notesSection as HTMLElement).getByRole('button', { name: i18n.t('common.cancel', 'Cancel') });
      await act(async () => {
        fireEvent.click(cancelButton);
      });

      // onGameNotesChange should NOT have been called
      expect(props.onGameNotesChange).not.toHaveBeenCalled();

      // Original notes should be displayed
      await waitFor(() => {
        expect(screen.getByText('Original notes')).toBeInTheDocument();
      });
    });
  });

  describe('Game captain', () => {
    const captainLabel = () => i18n.t('gameSettingsModal.captainTitle', 'Captain');

    it('names the captain from the saved record', async () => {
      renderComponent({
        ...getDefaultProps(),
        savedGames: { game1: { ...minimalMockAppState, captainId: 'p2' } },
      });
      await waitFor(() => {
        expect(screen.getByText(captainLabel())).toBeInTheDocument();
      });
      // Scoped to the captain cell: "Bob" also appears in the stats table.
      expect(screen.getByText(captainLabel()).parentElement).toHaveTextContent('Bob');
    });

    it('says nothing when the game names no captain', async () => {
      renderComponent(getDefaultProps());
      await waitFor(() => {
        expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();
      });
      expect(screen.queryByText(captainLabel())).not.toBeInTheDocument();
    });

    /**
     * @edge-case - a captain deleted from the roster entirely resolves to no
     * name. A "Captain" label with nothing beside it would be worse than no
     * row, so the card must drop the row rather than render an empty one.
     */
    it('says nothing when the captain id no longer matches a player', async () => {
      renderComponent({
        ...getDefaultProps(),
        savedGames: { game1: { ...minimalMockAppState, captainId: 'deleted-player' } },
      });
      await waitFor(() => {
        expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();
      });
      expect(screen.queryByText(captainLabel())).not.toBeInTheDocument();
    });
  });

  /**
   * Owner decision 2026-11-23: a voice note is only a recording on the coach's
   * phone, so recording, listening, typing and discarding are for everyone.
   * Only the AI parts (transcription, the spoken report, drafting) wait for the
   * device's labs switch AND the coach's own connected provider.
   * @critical
   */
  describe('voice notes for everyone, AI only behind labs', () => {
    const twoClips = [
      { id: 'c1', gameId: 'game1', time: 300, period: 1, createdAt: '2026-11-23T10:00:00Z', durationMs: 2000, mimeType: 'audio/webm', sizeBytes: 10 },
      { id: 'c2', gameId: 'game1', time: 900, period: 2, createdAt: '2026-11-23T10:10:00Z', durationMs: 3000, mimeType: 'audio/webm', sizeBytes: 10 },
    ];
    const dictation: DictationControls = {
      isSupported: true,
      available: true,
      permission: 'granted',
      isRecording: false,
      clipCount: 2,
      needsIntro: false,
      lastClip: null,
      acknowledgeIntro: jest.fn(),
      start: jest.fn(),
      stop: jest.fn(),
    };
    const props = () => ({ ...getDefaultProps(), onAddGameNote: jest.fn(() => true), onApplyReportDraft: jest.fn(() => true), dictation });

    beforeEach(() => {
      mockStoredClips = twoClips;
      // A device that once set up the AI keeps its key and consent.
      setAiProviderKey('sk-test-1234');
      acceptAiConsent();
    });
    afterEach(() => {
      mockStoredClips = [];
      clearAiProviderKey();
      revokeAiConsent();
      setLabsEnabled(false);
      resetLabsForTests();
    });

    it('without labs: the inbox, the composer microphone and the wrap-up row are there; no AI action is', async () => {
      renderComponent(props());
      expect(await screen.findAllByTestId('dictation-clip')).toHaveLength(2);
      // The manual flow: listen, type, save or discard.
      expect(screen.getAllByRole('button', { name: i18n.t('dictation.play', 'Play') })).toHaveLength(2);
      expect(screen.getAllByTestId('dictation-text')).toHaveLength(2);
      expect(screen.getAllByTestId('dictation-discard')).toHaveLength(2);
      expect(screen.getByTestId('dictation-transcribe-hint')).toBeInTheDocument();
      expect(screen.getByTestId('note-composer-record')).toBeInTheDocument();
      expect(await screen.findByTestId('wrap-up-status-voiceNotes-todo')).toBeInTheDocument();
      // A stored key and consent are not enough: no transcription, no spoken
      // report, no AI draft or tidy.
      expect(screen.queryByTestId('dictation-transcribe')).not.toBeInTheDocument();
      expect(screen.queryByTestId('spoken-report-panel')).not.toBeInTheDocument();
      expect(screen.queryByTestId('report-draft-panel')).not.toBeInTheDocument();
      expect(screen.queryByTestId('report-draft-unavailable')).not.toBeInTheDocument();
    });

    it('with labs and the coach\'s own provider: transcription and the spoken report come back', async () => {
      act(() => setLabsEnabled(true));
      renderComponent(props());
      expect(await screen.findByTestId('dictation-transcribe')).toBeInTheDocument();
      expect(screen.queryByTestId('dictation-transcribe-hint')).not.toBeInTheDocument();
      expect(screen.getByTestId('spoken-report-panel')).toBeInTheDocument();
      expect(screen.getByTestId('spoken-report-cost')).toBeInTheDocument();
      expect(screen.getByTestId('report-draft-panel')).toBeInTheDocument();
    });
  });

  describe('Kirjuri inbox and the scratch game', () => {
    it('does not offer the dictation inbox on the unsaved scratch game', async () => {
      renderComponent({ ...getDefaultProps(), currentGameId: 'unsaved_game' });
      await waitFor(() => {
        expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();
      });
      expect(screen.queryByTestId('dictation-inbox')).not.toBeInTheDocument();
    });
  });

  describe('Phase 1b: positions editor lives on the stats page', () => {
    it('renders the positions editor when a change handler is wired', async () => {
      renderComponent({ ...getDefaultProps(), onPlayerPositionsChange: jest.fn() });
      await waitFor(() => {
        expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();
      });
      expect(screen.getByTestId('positions-editor')).toBeInTheDocument();
    });

    it('does not render the positions editor without a handler (aggregate hosts)', async () => {
      renderComponent(getDefaultProps());
      await waitFor(() => {
        expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();
      });
      expect(screen.queryByTestId('positions-editor')).not.toBeInTheDocument();
    });
  });

  /** @critical - the owner's report: a full-width button that does nothing. */
  it('hides the tab bar when there is only one tab to show', async () => {
    const props = { ...getDefaultProps(), currentGameOnly: true };
    await act(async () => {
      renderComponent(props);
    });

    // The match-level host hides the aggregate tabs, so a lone "Nykyinen" tab
    // is chrome that looks like navigation.
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    // The content itself is still the current game.
    expect(screen.getByTestId('finish-game-spine')).toBeInTheDocument();
  });

  it('keeps the tab bar where there is somewhere to navigate', async () => {
    await act(async () => {
      renderComponent(getDefaultProps());
    });

    expect(screen.getByRole('tablist')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').length).toBeGreaterThan(1);
  });

  describe('Phase 1b: aggregate cards survive the spine rewrite', () => {
    it('the overall tab still renders the team performance card', async () => {
      renderComponent(getDefaultProps());
      await waitFor(() => {
        expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.overall') }));
      await waitFor(() => {
        expect(screen.getAllByText(i18n.t('loadGameModal.allTeamsFilter', 'All Teams')).length).toBeGreaterThan(0);
      });
      expect(screen.getByText(i18n.t('common.gamesPlayed', 'Games Played'))).toBeInTheDocument();
    });
  });

  describe('Phase 1b: the Finish this game spine', () => {
    const tabReady = () =>
      waitFor(() => {
        expect(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.currentGame') })).toBeInTheDocument();
      });
    const stepKeys = () =>
      Array.from(screen.getByTestId('finish-game-spine').querySelectorAll('section[data-testid^="spine-"]')).map((el) =>
        el.getAttribute('data-testid'),
      );

    /**
     * Onboarding v3 (D3a, C9): result and the quick squad/goals check, then the
     * amber match sheet, then the match report with its Share, then the rest.
     * No step numbers.
     * @critical
     */
    it('renders the finish screen in the approved order with no step numbers', async () => {
      renderComponent({
        ...getDefaultProps(),
        onPlayerPositionsChange: jest.fn(),
        onOpenAssessments: jest.fn(),
        onAddGoal: jest.fn(),
        onExportOneExcel: jest.fn(),
      });
      await tabReady();
      await waitFor(() => expect(stepKeys()).toContain('spine-export'));
      // No assessments step: the feature is removed for now (2026-11).
      expect(stepKeys()).toEqual([
        'spine-goals', 'spine-taso', 'spine-report', 'spine-checklist',
        'spine-notes', 'spine-positions', 'spine-export',
      ]);
      expect(screen.queryByText(/Step \d+ of \d+/)).not.toBeInTheDocument();
      // The match sheet is the one amber action; Share sits inside the report section.
      expect(screen.getByTestId('spine-taso-helper').className).toContain('s1-primary');
      expect(within(screen.getByTestId('spine-report')).getByTestId('spine-share-report')).toBeInTheDocument();
    });

    /** "Suunnitelman viimeinen peli pelattu · <plan> · Raportti" (rule: dayReportPrompts.test) */
    it('offers the plan report after the report step when this was the plan\'s last game', async () => {
      mockLastDayGamePlan.mockReturnValue({ planId: 'plan1', planName: 'Kevätturnaus' });
      renderComponent({ ...getDefaultProps(), onExportOneExcel: jest.fn() });
      await tabReady();
      await waitFor(() => expect(stepKeys()).toContain('spine-dayReport'));
      const keys = stepKeys();
      expect(keys.indexOf('spine-dayReport')).toBe(keys.indexOf('spine-report') + 1);
      const button = screen.getByTestId('spine-day-report');
      expect(button).toHaveTextContent("The plan's last game is played");
      expect(button).toHaveTextContent('Kevätturnaus · Report');
      await act(async () => {
        fireEvent.click(button);
      });
      expect(screen.getByTestId('day-report-launcher')).toHaveTextContent('plan1');
      // Asked about THIS game, only on the finish tab of an open modal.
      expect(mockLastDayGamePlan).toHaveBeenCalledWith(getDefaultProps().currentGameId, expect.anything(), true);
      mockLastDayGamePlan.mockReturnValue(null);
    });

    it('offers no day report otherwise', async () => {
      mockLastDayGamePlan.mockReturnValue(null);
      renderComponent(getDefaultProps());
      await tabReady();
      expect(screen.queryByTestId('spine-day-report')).not.toBeInTheDocument();
    });

    it('shows the squad size with a way to change it', async () => {
      const onOpenGameSettings = jest.fn();
      renderComponent({ ...getDefaultProps(), onOpenGameSettings });
      await tabReady();
      const line = screen.getByTestId('spine-squad-line');
      expect(line).toHaveTextContent(`Squad: ${getDefaultProps().selectedPlayerIds.length} players`);
      fireEvent.click(screen.getByTestId('spine-squad-change'));
      expect(onOpenGameSettings).toHaveBeenCalledWith('roster');
    });

    /**
     * C7: the finish screen ends with a sticky "Valmis" that hands over to the
     * host (close + Home + toast). It never changes the match status itself.
     * @critical
     */
    it('offers a sticky Valmis on the finish screen that calls the host', async () => {
      const onFinishDone = jest.fn();
      const onUpdateGameEvent = jest.fn();
      renderComponent({ ...getDefaultProps(), onFinishDone, onUpdateGameEvent } as TestProps);
      await tabReady();
      const done = screen.getByTestId('finish-done');
      await act(async () => {
        fireEvent.click(done);
      });
      expect(onFinishDone).toHaveBeenCalledTimes(1);
      expect(onUpdateGameEvent).not.toHaveBeenCalled();
    });

    it('shows no Valmis when the host does not offer it', async () => {
      renderComponent(getDefaultProps());
      await tabReady();
      expect(screen.queryByTestId('finish-done')).not.toBeInTheDocument();
    });

    /**
     * C9: there is no standalone recap button any more; the same text is the
     * report's Share.
     */
    it('shares the match report from the report section, with no separate recap button', async () => {
      renderComponent(getDefaultProps());
      await tabReady();
      expect(screen.queryByRole('button', { name: /recap/i })).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId('spine-share-report'));
      const box = await screen.findByRole('textbox', { name: i18n.t('recap.title', 'Share match report') });
      expect((box as HTMLTextAreaElement).value).toContain(getDefaultProps().teamName);
    });

    /**
     * @critical - owner decision 2026-09-09: the rating feature is off by
     * default. A coach who never switched it on must meet no assessments step,
     * even when the host wires the handler.
     */
    it('omits the assessments step while the setting is off, whatever the host wires', async () => {
      mockGetAppSettings.mockResolvedValue({
        currentGameId: null, lastHomeTeamName: '', language: 'fi', hasSeenAppGuide: false,
        useDemandCorrection: false, clubSeasonStartDate: '2000-10-01', clubSeasonEndDate: '2000-05-01',
        hasConfiguredSeasonDates: false, assessmentsEnabled: false,
      });
      renderComponent({ ...getDefaultProps(), onOpenAssessments: jest.fn(), onPlayerPositionsChange: jest.fn() });
      await screen.findByTestId('finish-game-spine');
      await waitFor(() => expect(stepKeys()).not.toContain('spine-assessments'));
      expect(screen.queryByTestId('spine-open-assessments')).not.toBeInTheDocument();
    });

    /**
     * @critical - owner decision 2026-11: player assessments are removed for
     * everyone, so even an account whose stored setting is ON meets no step.
     */
    it('omits the assessments step even when the stored setting is on', async () => {
      // The default settings mock has assessmentsEnabled: true.
      renderComponent({ ...getDefaultProps(), onOpenAssessments: jest.fn(), onPlayerPositionsChange: jest.fn(), onExportOneExcel: jest.fn() });
      await tabReady();
      await waitFor(() => expect(stepKeys()).toContain('spine-export'));
      expect(stepKeys()).not.toContain('spine-assessments');
      expect(screen.queryByTestId('spine-open-assessments')).not.toBeInTheDocument();
    });

    /**
     * @critical - what the coach copies into the official Taso report. The
     * button must exist and the text must be the Taso order, not the recap.
     */
    it('offers the match sheet and opens it with squad and report', async () => {
      renderComponent(getDefaultProps());
      await screen.findByTestId('finish-game-spine');
      fireEvent.click(screen.getByTestId('spine-taso-helper'));
      const box = await screen.findByRole('textbox', { name: i18n.t('taso.title', 'Match sheet') });
      expect((box as HTMLTextAreaElement).value).toContain(i18n.t('taso.lineupTitle', 'Squad'));
      expect((box as HTMLTextAreaElement).value).toContain(i18n.t('taso.reportTitle', 'Match sheet'));
    });

    /**
     * Owner: Taso needs the numbers. The finish screen says how many of the
     * squad have none, and hands off to the roster where they are edited.
     */
    it('says how many squad players lack a shirt number and opens the roster', async () => {
      const onOpenRoster = jest.fn();
      const props = getDefaultProps();
      renderComponent({
        ...props,
        onOpenRoster,
        availablePlayers: props.availablePlayers.map((p) => (p.id === 'p2' ? { ...p, jerseyNumber: '' } : p)),
      });
      await screen.findByTestId('finish-game-spine');
      const hint = screen.getByTestId('spine-taso-missing-numbers');
      expect(hint).toHaveTextContent(
        i18n.t('taso.missingNumbers', { count: 1, defaultValue: '1 player is missing a shirt number – Taso needs the numbers' }) as string,
      );
      fireEvent.click(screen.getByTestId('spine-taso-missing-numbers-fix'));
      expect(onOpenRoster).toHaveBeenCalledTimes(1);
    });

    it('shows no shirt-number hint when every squad player has a number', async () => {
      renderComponent(getDefaultProps());
      await screen.findByTestId('finish-game-spine');
      expect(screen.queryByTestId('spine-taso-missing-numbers')).not.toBeInTheDocument();
    });

    it('offers a way to write a note about a player by hand', async () => {
      renderComponent({ ...getDefaultProps(), onAddGameNote: jest.fn(() => true) });
      await screen.findByTestId('finish-game-spine');
      expect(screen.getByTestId('note-composer')).toBeInTheDocument();
    });

    it('omits the positions, assessments and export sections when their handlers are absent', async () => {
      renderComponent(getDefaultProps());
      await tabReady();
      expect(stepKeys()).not.toContain('spine-positions');
      expect(stepKeys()).not.toContain('spine-assessments');
      expect(stepKeys()).not.toContain('spine-export');
      expect(stepKeys().slice(0, 3)).toEqual(['spine-goals', 'spine-taso', 'spine-report']);
      expect(screen.queryByTestId('spine-add-goal')).not.toBeInTheDocument();
      expect(screen.queryByTestId('spine-export-excel')).not.toBeInTheDocument();
    });

    it('the Goals step hands off to the goal log and the Share step exports the current game', async () => {
      const onAddGoal = jest.fn();
      const onExportOneExcel = jest.fn();
      const onOpenAssessments = jest.fn();
      renderComponent({ ...getDefaultProps(), onAddGoal, onExportOneExcel, onOpenAssessments });
      await tabReady();
      fireEvent.click(screen.getByTestId('spine-add-goal'));
      fireEvent.click(screen.getByTestId('spine-export-excel'));
      expect(onAddGoal).toHaveBeenCalledTimes(1);
      expect(onExportOneExcel).toHaveBeenCalledWith('game1');
      // Assessments are removed for now: no hand-off even when wired.
      expect(screen.queryByTestId('spine-open-assessments')).not.toBeInTheDocument();
      expect(onOpenAssessments).not.toHaveBeenCalled();
    });

    it('aggregate tabs keep their own layout with no spine', async () => {
      renderComponent(getDefaultProps());
      await tabReady();
      fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.overall') }));
      await waitFor(() => {
        expect(screen.queryByTestId('finish-game-spine')).not.toBeInTheDocument();
      });
      expect(screen.getByRole('heading', { name: i18n.t('gameStatsModal.playerStatsTitle') })).toBeInTheDocument();
    });

    /** @edge-case A tab with nothing to aggregate says so once, instead of zero tiles over an empty table. */
    it('a league tab with no league games shows one empty message and no tables', async () => {
      renderComponent(getDefaultProps());
      await tabReady();
      fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.season') }));
      expect(await screen.findByTestId('stats-empty-scope')).toHaveTextContent(/No league games yet/);
      expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    /** @edge-case unread games are never called "no games yet" */
    it.each([
      ['loading', { gamesLoading: true }, 0],
      ['failed', { gamesLoadFailed: true }, 1],
    ])('games %s: no "no games yet"', async (_name, flags, alerts) => {
      renderComponent({ ...getDefaultProps(), savedGames: {}, ...flags });
      await tabReady();
      fireEvent.click(screen.getByRole('tab', { name: i18n.t('gameStatsModal.tabs.season') }));
      await waitFor(() => expect(screen.queryAllByTestId('stats-load-error')).toHaveLength(alerts));
      expect(screen.queryByTestId('stats-empty-scope')).not.toBeInTheDocument();
    });
  });

  /**
   * The warning belongs where the damage shows. One team written several ways
   * is several opponents to every aggregate figure on this screen, and the
   * competitions manager - the only place this was surfaced before - is a
   * screen a coach opens twice a season.
   * @critical
   */
  describe('warning that team names split the figures', () => {
    const withVariants = () => ({
      ...getDefaultProps(),
      aggregateOnly: true,
      savedGames: {
        g1: { ...minimalMockAppState, opponentName: 'IPS/Musta' },
        g2: { ...minimalMockAppState, opponentName: 'ips musta' },
      },
    });

    it('warns when a team is written more than one way', async () => {
      renderComponent(withVariants() as TestProps);
      await waitFor(() => {
        expect(screen.getByTestId('stats-open-name-sweep')).toBeInTheDocument();
      });
    });

    it('says nothing when every team is written one way', async () => {
      renderComponent({
        ...getDefaultProps(),
        aggregateOnly: true,
        savedGames: {
          g1: { ...minimalMockAppState, opponentName: 'IPS/Musta' },
          g2: { ...minimalMockAppState, opponentName: 'IPS/Musta' },
        },
      } as TestProps);
      await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
      expect(screen.queryByTestId('stats-open-name-sweep')).not.toBeInTheDocument();
    });

    it('opens the tool that fixes it', async () => {
      renderComponent(withVariants() as TestProps);
      await waitFor(() => expect(screen.getByTestId('stats-open-name-sweep')).toBeInTheDocument());
      await act(async () => {
        fireEvent.click(screen.getByTestId('stats-open-name-sweep'));
      });
      // A second dialog on top of the stats one. Asserted by role rather than
      // by title: the sweep tool's strings are not in this suite's i18n bundle,
      // so it renders its English fallbacks and a t() lookup here would compare
      // the raw key against them.
      await waitFor(() => {
        expect(screen.getAllByRole('dialog').length).toBeGreaterThan(1);
      });
    });
  });

  /**
   * The first surface that reads opponentName as data rather than as a
   * caption, and the payoff for making the spelling stable.
   * @critical
   */
  describe('record by opponent', () => {
    const vs = (opponentName: string, our: number, theirs: number) => ({
      ...minimalMockAppState,
      opponentName,
      homeOrAway: 'home' as const,
      homeScore: our,
      awayScore: theirs,
      isPlayed: true, gameStatus: 'gameEnd' as const,
    });

    it('breaks the record down per opponent', async () => {
      renderComponent({
        ...getDefaultProps(),
        aggregateOnly: true,
        initialTab: 'overall',
        savedGames: { g1: vs('HJK', 2, 0), g2: vs('KuPS', 1, 3) },
      } as TestProps);
      await waitFor(() => {
        expect(screen.getByTestId('head-to-head-card')).toBeInTheDocument();
      });
      expect(screen.getByTestId('head-to-head-row-hjk')).toBeInTheDocument();
      expect(screen.getByTestId('head-to-head-row-kups')).toBeInTheDocument();
    });

    /** Two spellings of one club are one row - the whole reason this works. */
    it('counts both spellings of a team as that one team', async () => {
      renderComponent({
        ...getDefaultProps(),
        aggregateOnly: true,
        initialTab: 'overall',
        savedGames: {
          g1: vs('LauTP / Sininen', 1, 0),
          g2: vs('LAUTP/Sininen', 0, 2),
          g3: vs('HJK', 1, 1),
        },
      } as TestProps);
      await waitFor(() => {
        expect(screen.getByTestId('head-to-head-card')).toBeInTheDocument();
      });
      const row = screen.getByTestId('head-to-head-row-lautp sininen');
      expect(row).toHaveTextContent('2');
      expect(screen.queryAllByTestId(/^head-to-head-row-/)).toHaveLength(2);
    });

    /** With one opponent it would restate the record card directly above. */
    it('says nothing when there is only one opponent', async () => {
      renderComponent({
        ...getDefaultProps(),
        aggregateOnly: true,
        initialTab: 'overall',
        savedGames: { g1: vs('HJK', 2, 0), g2: vs('HJK', 1, 1) },
      } as TestProps);
      await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
      expect(screen.queryByTestId('head-to-head-card')).not.toBeInTheDocument();
    });
  });
});

/**
 * The checklist's "Competition & team" row (Onboarding v3): hidden in the basic
 * layout; in the full one a task only when the coach has an active season or
 * tournament to link the game to.
 * @critical
 */
describe('GameStatsModal - competition & team checklist row', () => {
  const settings = (appLayout?: 'basic' | 'full') => ({
    currentGameId: null,
    language: 'fi',
    clubSeasonStartDate: '2000-10-01',
    clubSeasonEndDate: '2000-05-01',
    assessmentsEnabled: false,
    ...(appLayout ? { appLayout } : {}),
  });

  /** Waits until every async source the row depends on has been read. */
  const renderLoaded = async () => {
    renderComponent(getDefaultProps());
    await waitFor(() => {
      expect(mockGetSeasons).toHaveBeenCalled();
      expect(mockGetTournaments).toHaveBeenCalled();
      expect(mockGetAppSettings).toHaveBeenCalled();
    });
    await act(async () => {});
    await screen.findByTestId('wrap-up-progress-count');
  };

  beforeEach(async () => {
    mockGetTeams.mockResolvedValue([]);
    await i18n.changeLanguage('fi');
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('shows and counts the row in the full layout when the coach has a season', async () => {
    mockGetSeasons.mockResolvedValue(sampleSeasonsData);
    mockGetTournaments.mockResolvedValue([]);
    mockGetAppSettings.mockResolvedValue(settings('full'));
    await renderLoaded();
    expect(await screen.findByTestId('wrap-up-status-competition-todo')).toBeInTheDocument();
  });

  it('hides the row in the basic layout, even with seasons', async () => {
    mockGetSeasons.mockResolvedValue(sampleSeasonsData);
    mockGetTournaments.mockResolvedValue(sampleTournamentsData);
    mockGetAppSettings.mockResolvedValue(settings('basic'));
    renderComponent(getDefaultProps());
    await waitFor(() => {
      expect(mockGetSeasons).toHaveBeenCalled();
      expect(mockGetTournaments).toHaveBeenCalled();
      expect(mockGetAppSettings).toHaveBeenCalled();
    });
    // Basic layout: the checklist sits under "More records" (review R7).
    const toggle = await screen.findByTestId('finish-more-records-toggle');
    await act(async () => {
      fireEvent.click(toggle);
    });
    await screen.findByTestId('wrap-up-progress-count');
    expect(screen.queryByTestId('wrap-up-status-competition-todo')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wrap-up-status-competition-done')).not.toBeInTheDocument();
  });

  it('hides the row in the full layout when every season and tournament is archived', async () => {
    mockGetSeasons.mockResolvedValue([{ id: 's9', name: 'Old', archived: true }]);
    mockGetTournaments.mockResolvedValue([{ id: 't9', name: 'Old cup', archived: true }]);
    mockGetAppSettings.mockResolvedValue(settings('full'));
    await renderLoaded();
    expect(screen.queryByTestId('wrap-up-status-competition-todo')).not.toBeInTheDocument();
  });
});

/**
 * Review R7: the basic layout's finish screen is result -> match sheet ->
 * match report; the checklist, player notes, positions, assessments and Excel
 * sit folded under one "More records". The full layout keeps everything open.
 * @critical
 */
describe('GameStatsModal - basic layout finish screen', () => {
  const settings = (appLayout: 'basic' | 'full') => ({
    currentGameId: null,
    language: 'fi',
    clubSeasonStartDate: '2000-10-01',
    clubSeasonEndDate: '2000-05-01',
    assessmentsEnabled: false,
    appLayout,
  });

  beforeEach(async () => {
    mockGetTeams.mockResolvedValue([]);
    mockGetSeasons.mockResolvedValue([]);
    mockGetTournaments.mockResolvedValue([]);
    await i18n.changeLanguage('fi');
  });
  afterEach(() => jest.clearAllMocks());

  it('shows sheet and report first and folds the rest under "More records"', async () => {
    mockGetAppSettings.mockResolvedValue(settings('basic'));
    renderComponent(getDefaultProps());
    await waitFor(() => {
      expect(mockGetSeasons).toHaveBeenCalled();
      expect(mockGetAppSettings).toHaveBeenCalled();
    });
    const toggle = await screen.findByTestId('finish-more-records-toggle');
    await act(async () => {});
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const sheet = screen.getByTestId('spine-taso');
    const report = screen.getByTestId('spine-report');
    expect(sheet.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(report.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const id of ['spine-checklist', 'spine-notes', 'spine-positions', 'spine-export']) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument();
    }

    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('spine-checklist')).toBeInTheDocument();
    expect(screen.getByTestId('spine-notes')).toBeInTheDocument();
  });

  it('keeps every section open in the full layout', async () => {
    mockGetAppSettings.mockResolvedValue(settings('full'));
    renderComponent(getDefaultProps());
    await waitFor(() => {
      expect(mockGetSeasons).toHaveBeenCalled();
      expect(mockGetAppSettings).toHaveBeenCalled();
    });
    await screen.findByTestId('wrap-up-progress-count');
    expect(screen.getByTestId('spine-notes')).toBeInTheDocument();
    expect(screen.queryByTestId('finish-more-records-toggle')).not.toBeInTheDocument();
  });

  it('offers the report template without opening the editor first', async () => {
    mockGetAppSettings.mockResolvedValue(settings('basic'));
    renderComponent({ ...getDefaultProps(), gameNotes: '' });
    await waitFor(() => {
      expect(mockGetSeasons).toHaveBeenCalled();
      expect(mockGetAppSettings).toHaveBeenCalled();
    });
    const template = await screen.findByTestId('report-editor-template');
    await act(async () => {});
    await act(async () => {
      fireEvent.click(template);
    });
    const editor = screen.getByTestId('report-editor-text') as HTMLTextAreaElement;
    expect(editor.value).toMatch(/:\n/);
  });
});
