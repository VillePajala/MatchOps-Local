/**
 * L.0a/L.0b: club/app-scope modals render at PAGE level - opening them never
 * mounts the match view, and hardware back closes the topmost modal
 * (modal governance contract).
 */
import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClubModalsHost from './ClubModalsHost';
import ModalProvider, { useModalContext } from '@/contexts/ModalProvider';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

// The venue book reads settings through react-query; this host is rendered bare here.
// Only the host-level sheets read the signed-in user; no AuthProvider here.
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u' }) }));
jest.mock('@/hooks/useKnownVenues', () => ({ useKnownVenues: () => [] }));

jest.mock('@/components/TrainingResourcesModal', () => ({
  __esModule: true,
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="training-modal"><button onClick={onClose}>close-training</button></div>
  ),
}));
jest.mock('@/components/RulesDirectoryModal', () => ({
  __esModule: true,
  default: () => <div data-testid="rules-modal" />,
}));
jest.mock('@/components/InstructionsModal', () => ({
  __esModule: true,
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="instructions-modal"><button onClick={onClose}>close-instructions</button></div>
  ),
}));
jest.mock('@/components/SettingsModal', () => ({
  __esModule: true,
  default: ({ onClose, initialTab }: { onClose: () => void; initialTab?: string }) => (
    <div data-testid="settings-modal" data-initial-tab={initialTab ?? ''}>
      <button onClick={onClose}>close-settings</button>
    </div>
  ),
}));

const mockController = {
  appLanguage: 'fi',
  setAppLanguage: jest.fn(),
  defaultTeamNameSetting: 'FC Test',
  setDefaultTeamNameSetting: jest.fn(),
  isResetting: false,
  showHardResetConfirm: false,
  setShowHardResetConfirm: jest.fn(),
  handleHardResetApp: jest.fn(),
  handleHardResetConfirmed: jest.fn(),
  handleResyncFromCloud: jest.fn(),
  handleFactoryReset: jest.fn(),
  handleCreateBackup: jest.fn(),
  handleCloudDataDownload: jest.fn(),
  handleShowAppGuide: jest.fn(),
};
jest.mock('@/hooks/useAppSettingsController', () => ({
  __esModule: true,
  useAppSettingsController: () => mockController,
  default: () => mockController,
}));

jest.mock('@/components/SeasonTournamentManagementModal', () => ({
  __esModule: true,
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="season-tournament-modal"><button onClick={onClose}>close-season</button></div>
  ),
}));
jest.mock('@/components/PersonnelManagerModal', () => ({
  __esModule: true,
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="personnel-modal"><button onClick={onClose}>close-personnel</button></div>
  ),
}));
const mockUpdateSeasonMutateAsync = jest.fn().mockResolvedValue(null);
jest.mock('@/hooks/useSeasonTournamentManagement', () => ({
  __esModule: true,
  useSeasonTournamentManagement: () => ({
    seasons: [{ id: 's1', name: 'Ita P11', opponents: ['IPS'] }],
    tournaments: [], masterRoster: [],
    allSeasons: [{ id: 's1', name: 'Ita P11', opponents: ['IPS'] }],
    allTournaments: [],
    addSeasonMutation: {}, addTournamentMutation: {},
    updateSeasonMutation: { mutateAsync: mockUpdateSeasonMutateAsync },
    deleteSeasonMutation: {}, updateTournamentMutation: {}, deleteTournamentMutation: {},
  }),
}));
jest.mock('@/hooks/usePersonnelManager', () => ({
  __esModule: true,
  usePersonnelManager: () => ({
    personnel: [], isLoading: false, error: null,
    addPersonnel: jest.fn(), updatePersonnel: jest.fn(), removePersonnel: jest.fn(),
  }),
}));

jest.mock('@/components/RosterSettingsModal', () => ({
  __esModule: true,
  default: ({ onOpenPlayerStats, onOpenExternalGames, onClose }: { onOpenPlayerStats: (id: string) => void; onOpenExternalGames?: (id: string) => void; onClose: () => void }) => (
    <div data-testid="roster-modal">
      <button onClick={() => onOpenPlayerStats('p1')}>player-stats-p1</button>
      <button onClick={() => onOpenExternalGames?.('p1')}>external-games-p1</button>
      <button onClick={onClose}>close-roster</button>
    </div>
  ),
}));
jest.mock('@/components/ExternalGamesModal', () => ({
  __esModule: true,
  default: ({ initialPlayerId, onClose }: { initialPlayerId: string | null; onClose: () => void }) => (
    <div data-testid="external-games-modal">
      <span data-testid="external-games-player">{initialPlayerId ?? 'none'}</span>
      <button onClick={onClose}>close-external-games</button>
    </div>
  ),
}));
jest.mock('@/components/TeamManagerModal', () => ({
  __esModule: true,
  default: () => <div data-testid="team-manager-modal" />,
}));
const mockRosterController = {
  availablePlayers: [{ id: 'p1', name: 'Testaaja' }],
  isRosterUpdating: false,
  rosterError: null,
  handleUpdatePlayerForModal: jest.fn(),
  handleRenamePlayerForModal: jest.fn(),
  handleSetJerseyNumberForModal: jest.fn(),
  handleSetPlayerNotesForModal: jest.fn(),
  handleRemovePlayerForModal: jest.fn(),
  handleAddPlayerForModal: jest.fn(),
};
jest.mock('@/hooks/useRosterSettingsController', () => ({
  __esModule: true,
  useRosterSettingsController: () => mockRosterController,
}));
jest.mock('@/hooks/useTeamQueries', () => ({
  useTeamsQuery: () => ({ data: [] }),
  useAllTeamsQuery: () => ({ data: [] }),
}));

jest.mock('@/components/LoadGameModal', () => ({
  __esModule: true,
  default: ({ onLoad, onAfterRecord }: { onLoad: (id: string) => void; onAfterRecord?: (id: string) => void }) => (
    <div data-testid="load-game-modal">
      <button onClick={() => onLoad('g1')}>pick-g1</button>
      {onAfterRecord && <button onClick={() => onAfterRecord('g1')}>record-g1</button>}
    </div>
  ),
}));
jest.mock('@/components/AfterRecordModal', () => ({
  __esModule: true,
  default: ({ gameId, onClose, onSaved, onRecorded }: { gameId: string; onClose: () => void; onSaved?: (id: string) => void; onRecorded?: (id: string) => void }) => (
    <div data-testid="after-record-modal" data-game-id={gameId}>
      <button onClick={() => onSaved?.(gameId)}>after-record-save</button>
      <button onClick={() => { onRecorded?.(gameId); onClose(); }}>after-record-done</button>
      <button onClick={onClose}>after-record-close</button>
    </div>
  ),
}));
const mockLoadGameController = {
  savedGames: {},
  currentGameId: undefined,
  isLoadingGamesList: false,
  loadGamesListError: null,
  isGameLoading: false,
  isGameDeleting: false,
  gameDeleteError: null,
  processingGameId: null,
  handleLoadGame: jest.fn(),
  handleDeleteGame: jest.fn(),
  handleExportOneJson: jest.fn(),
  handleExportOneExcel: jest.fn(),
};
let capturedLoadGameArgs: { onEnterMatch: () => void } | undefined;
jest.mock('@/hooks/useLoadGameController', () => ({
  __esModule: true,
  useLoadGameController: (args: { onEnterMatch: () => void }) => {
    capturedLoadGameArgs = args;
    return mockLoadGameController;
  },
}));

jest.mock('@/components/NewGameSetupModal', () => ({
  __esModule: true,
  default: ({ onStart, onCancel, onAddOpponentToSeason, onRenameOpponent, knownOpponents, playedOpponentsByCompetition, planSource, keptFormRef, onStartOver, onManageTeamRoster }: {
    onStart: (...args: unknown[]) => void;
    onCancel: () => void;
    planSource?: { plan: { id: string }; planGameId: string } | null;
    keptFormRef?: { current: unknown };
    onStartOver?: () => void;
    onManageTeamRoster?: () => void;
    onAddOpponentToSeason?: (seasonId: string, name: string) => Promise<void>;
    onRenameOpponent?: (from: string, to: string) => Promise<unknown>;
    knownOpponents?: string[];
    playedOpponentsByCompetition?: Record<string, string[]>;
  }) => (
    <div data-testid="new-game-setup-modal">
      <span data-testid="plan-source">{planSource ? `${planSource.plan.id}/${planSource.planGameId}` : 'none'}</span>
      <span data-testid="known-opponents">{(knownOpponents ?? []).join('|')}</span>
      <span data-testid="played-by-competition">
        {JSON.stringify(playedOpponentsByCompetition ?? {})}
      </span>
      <input aria-label="kept-form" defaultValue={String(keptFormRef?.current ?? '')} onChange={(e) => { keptFormRef!.current = e.target.value; }} />
      <button onClick={onStartOver}>start-over</button>
      <button onClick={onManageTeamRoster}>add-players</button>
      <button onClick={() => onStart(['p1'], 'Home', 'Away')}>confirm-new-game</button>
      <button onClick={onCancel}>cancel-new-game</button>
      <button onClick={() => onAddOpponentToSeason?.('s1', 'KuPS')}>add-opponent</button>
      <button onClick={() => onAddOpponentToSeason?.('nope', 'KuPS')}>add-opponent-bad-season</button>
      <button onClick={() => onRenameOpponent?.('ips musta', 'IPS/Musta')}>rename-opponent</button>
    </div>
  ),
}));
const mockNewGameSetupController = {
  savedGames: {},
  masterRoster: [{ id: 'p1', name: 'Testaaja', isGoalie: false }],
  isRosterLoading: false,
  newGameDemandFactor: 1,
  setNewGameDemandFactor: jest.fn(),
  handleStartNewGameWithSetup: jest.fn(),
  handleCancelNewGameSetup: jest.fn(),
};
let capturedNewGameArgs: { onGameCreated: (gameId: string) => void } | undefined;
// The rename hook reaches for auth + the query cache, which this suite does not
// stand up. Its own behaviour is covered by the sweep tool and the game form;
// here we only care that the host hands the callback down.
const mockRenameOpponent = jest.fn().mockResolvedValue({ gamesChanged: 1, listsChanged: 0 });
jest.mock('@/hooks/useOpponentRename', () => ({
  __esModule: true,
  useOpponentRename: () => ({ renameOpponent: mockRenameOpponent, isRenaming: false }),
}));

jest.mock('@/hooks/useNewGameSetupController', () => ({
  __esModule: true,
  useNewGameSetupController: (args: { onGameCreated: (gameId: string) => void }) => {
    capturedNewGameArgs = args;
    return mockNewGameSetupController;
  },
}));

jest.mock('@/components/GameStatsModal', () => ({
  __esModule: true,
  default: ({ aggregateOnly, initialTab, initialSelectedPlayerId, onGameClick, onOpenSettings }: {
    aggregateOnly?: boolean;
    initialTab?: string;
    initialSelectedPlayerId?: string | null;
    onGameClick?: (id: string) => void;
    onOpenSettings?: () => void;
  }) => (
    <div data-testid="club-stats-modal">
      <span data-testid="club-stats-shape">
        {aggregateOnly ? 'aggregate' : 'full'}:{initialTab ?? 'default'}:{initialSelectedPlayerId ?? 'none'}
      </span>
      <button onClick={() => onGameClick?.('g1')}>stats-open-g1</button>
      <button onClick={() => onOpenSettings?.()}>stats-open-settings</button>
    </div>
  ),
}));
const mockClubStatsController = {
  savedGames: {},
  masterRoster: [],
  handleExportAggregateExcel: jest.fn(),
  handleExportPlayerExcel: jest.fn(),
};
jest.mock('@/hooks/useClubStatsController', () => ({
  __esModule: true,
  useClubStatsController: () => mockClubStatsController,
}));

jest.mock('@/components/PlaytimePlannerModal', () => ({
  __esModule: true,
  default: ({ onFlushLiveGame, onCreateGame, initialTarget }: {
    onFlushLiveGame?: () => Promise<void>;
    onCreateGame?: (plan: { id: string }, planGameId: string) => void;
    initialTarget?: { planId: string; planGameId: string; tab?: string } | null;
  }) => (
    <div data-testid="playtime-planner-modal">
      <span data-testid="planner-target">{initialTarget ? `${initialTarget.planId}/${initialTarget.planGameId}/${initialTarget.tab}` : 'none'}</span>
      <button onClick={() => onFlushLiveGame?.()} disabled={!onFlushLiveGame}>
        planner-flush
      </button>
      <button onClick={() => onCreateGame?.({ id: 'plan1' }, 'g2')}>planner-create-game</button>
    </div>
  ),
}));

const mockFlushLiveGame = jest.fn().mockResolvedValue(undefined);

function Opener() {
  const {
    setIsTrainingResourcesOpen,
    setIsRulesDirectoryOpen,
    setIsInstructionsModalOpen,
    setIsSettingsModalOpen,
    openSettingsToTab,
    setIsSeasonTournamentModalOpen,
    setIsPersonnelManagerOpen,
    setIsRosterModalOpen,
    setIsTeamManagerOpen,
    setIsLoadGameModalOpen,
    setIsNewGameSetupModalOpen,
    setIsPlaytimePlannerOpen,
    setPlannerLiveGameHooks,
    openClubStatsToTab,
  } = useModalContext();
  return (
    <>
      <button onClick={() => setIsTrainingResourcesOpen(true)}>open-training</button>
      <button onClick={() => setIsRulesDirectoryOpen(true)}>open-rules</button>
      <button onClick={() => setIsInstructionsModalOpen(true)}>open-instructions</button>
      <button onClick={() => setIsSettingsModalOpen(true)}>open-settings</button>
      <button onClick={() => openSettingsToTab('data')}>open-settings-data</button>
      <button onClick={() => setIsSeasonTournamentModalOpen(true)}>open-season</button>
      <button onClick={() => setIsPersonnelManagerOpen(true)}>open-personnel</button>
      <button onClick={() => setIsRosterModalOpen(true)}>open-roster</button>
      <button onClick={() => setIsTeamManagerOpen(true)}>open-teams</button>
      <button onClick={() => setIsLoadGameModalOpen(true)}>open-load</button>
      <button onClick={() => setIsNewGameSetupModalOpen(true)}>open-new-game</button>
      <button onClick={() => setIsPlaytimePlannerOpen(true)}>open-planner</button>
      <button onClick={() => openClubStatsToTab('season')}>open-club-stats</button>
      <button
        onClick={() =>
          setPlannerLiveGameHooks({
            onFlushLiveGame: mockFlushLiveGame,
            onLinkedGamesUpdated: jest.fn(),
          })
        }
      >
        register-live-hooks
      </button>
    </>
  );
}

function StatsProbe() {
  const { selectedPlayerForStats, isGameStatsModalOpen } = useModalContext();
  return (
    <div data-testid="stats-probe">
      {selectedPlayerForStats?.name ?? 'none'}:{isGameStatsModalOpen ? 'open' : 'closed'}
    </div>
  );
}

const renderHost = () =>
  render(
    <ModalProvider>
      <Opener />
      <ClubModalsHost />
    </ModalProvider>,
  );

describe('ClubModalsHost (L.0a/L.0b)', () => {
  let backSpy: jest.SpyInstance;

  beforeEach(() => {
    __resetModalHardwareBackForTests();
    mockController.isResetting = false;
    mockController.showHardResetConfirm = false;
    // No-op implementation: jsdom's real back() fires an async popstate that
    // would race the assertions; the suppression counter is reset above.
    backSpy = jest.spyOn(window.history, 'back').mockImplementation(() => {});
  });

  afterEach(() => {
    backSpy.mockRestore();
    jest.clearAllMocks();
  });

  it('renders nothing until a club modal opens, then renders it at host level', async () => {
    renderHost();
    expect(screen.queryByTestId('training-modal')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('open-training'));
    await waitFor(() => expect(screen.getByTestId('training-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('open-rules'));
    await waitFor(() => expect(screen.getByTestId('rules-modal')).toBeInTheDocument());
  });

  it('renders SeasonTournament and Personnel at host level, back closes them (L.1)', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-season'));
    await waitFor(() => expect(screen.getByTestId('season-tournament-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('open-personnel'));
    await waitFor(() => expect(screen.getByTestId('personnel-modal')).toBeInTheDocument());
    // Hardware back (governance): closes topmost (Personnel) first, then Season.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByTestId('personnel-modal')).not.toBeInTheDocument());
    expect(screen.getByTestId('season-tournament-modal')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByTestId('season-tournament-modal')).not.toBeInTheDocument());
  });

  /**
   * Review 7.8: "Määritä ajanjakso" opens Settings ON TOP of club stats. Back used
   * to close the stats underneath (their sub-guard entry was consumed first) and
   * leave Settings open; it must close Settings and return to the stats.
   * @critical
   */
  it('back from Settings opened over club stats returns to the stats', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-club-stats'));
    await waitFor(() => expect(screen.getByTestId('club-stats-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('stats-open-settings'));
    await waitFor(() => expect(screen.getByTestId('settings-modal')).toBeInTheDocument());

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByTestId('settings-modal')).not.toBeInTheDocument());
    expect(screen.getByTestId('club-stats-modal')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByTestId('club-stats-modal')).not.toBeInTheDocument());
  });

  it('renders Roster and TeamManager at host level (L.2)', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-roster'));
    await waitFor(() => expect(screen.getByTestId('roster-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('open-teams'));
    await waitFor(() => expect(screen.getByTestId('team-manager-modal')).toBeInTheDocument());
    // Hardware back closes topmost (TeamManager) first, Roster stays.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByTestId('team-manager-modal')).not.toBeInTheDocument());
    expect(screen.getByTestId('roster-modal')).toBeInTheDocument();
  });

  it('roster player-stats shortcut opens HOST club stats on the player deep-link - no match mount (L.4)', async () => {
    const onEnterMatch = jest.fn();
    render(
      <ModalProvider>
        <Opener />
        <StatsProbe />
        <ClubModalsHost onEnterMatch={onEnterMatch} />
      </ModalProvider>,
    );
    fireEvent.click(screen.getByText('open-roster'));
    await waitFor(() => expect(screen.getByTestId('roster-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('player-stats-p1'));
    // Roster closes; the club-stats surface opens with the player deep-link.
    // The L.2 interim (enter the match to show stats) is retired.
    await waitFor(() => expect(screen.queryByTestId('roster-modal')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('club-stats-modal')).toBeInTheDocument());
    expect(screen.getByTestId('club-stats-shape')).toHaveTextContent('aggregate:player:p1');
    expect(onEnterMatch).not.toHaveBeenCalled();
  });

  /** Phase 3: the roster menu's "Ulkoiset pelit" swaps the roster for the external-games modal on that player. */
  it('roster external-games shortcut opens the host modal on the player and closes the roster', async () => {
    render(
      <ModalProvider>
        <Opener />
        <ClubModalsHost />
      </ModalProvider>,
    );
    fireEvent.click(screen.getByText('open-roster'));
    await waitFor(() => expect(screen.getByTestId('roster-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('external-games-p1'));
    await waitFor(() => expect(screen.queryByTestId('roster-modal')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('external-games-modal')).toBeInTheDocument());
    expect(screen.getByTestId('external-games-player')).toHaveTextContent('p1');
    fireEvent.click(screen.getByText('close-external-games'));
    await waitFor(() => expect(screen.queryByTestId('external-games-modal')).not.toBeInTheDocument());
  });

  it('club stats renders at host level; a game-row tap is the LoadGame level crossing (L.4)', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-club-stats'));
    await waitFor(() => expect(screen.getByTestId('club-stats-modal')).toBeInTheDocument());
    expect(screen.getByTestId('club-stats-shape')).toHaveTextContent('aggregate:season:none');
    // Tapping a game row hands the pick to the load controller. The surface
    // must NOT close yet - a stale row (game deleted elsewhere) errors and
    // keeps it open, so only the controller's success callback closes it.
    fireEvent.click(screen.getByText('stats-open-g1'));
    expect(mockLoadGameController.handleLoadGame).toHaveBeenCalledWith('g1');
    expect(screen.getByTestId('club-stats-modal')).toBeInTheDocument();
    // Simulate the successful load: the controller fires onEnterMatch.
    act(() => capturedLoadGameArgs!.onEnterMatch());
    await waitFor(() => expect(screen.queryByTestId('club-stats-modal')).not.toBeInTheDocument());
  });

  it('renders LoadGame at host level and delegates the pick to the controller (L.3a)', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-load'));
    await waitFor(() => expect(screen.getByTestId('load-game-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('pick-g1'));
    expect(mockLoadGameController.handleLoadGame).toHaveBeenCalledWith('g1');
  });

  it('Kaikki ottelut\u2019s "Kirjaa tulos" asks the page to open the after-record screen', async () => {
    const onOpenAfterRecord = jest.fn();
    render(
      <ModalProvider>
        <Opener />
        <ClubModalsHost onOpenAfterRecord={onOpenAfterRecord} />
      </ModalProvider>,
    );
    fireEvent.click(screen.getByText('open-load'));
    await waitFor(() => expect(screen.getByTestId('load-game-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('record-g1'));
    expect(onOpenAfterRecord).toHaveBeenCalledWith('g1');
    // Never loads the game into the match session.
    expect(mockLoadGameController.handleLoadGame).not.toHaveBeenCalled();
  });

  it('renders the after-record screen at host level and reports a change on close', async () => {
    const onCloseAfterRecord = jest.fn();
    const onRecorded = jest.fn();
    const queryClient = new QueryClient();
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
      <ModalProvider>
        <ClubModalsHost afterRecordGameId="g7" onCloseAfterRecord={onCloseAfterRecord} onRecorded={onRecorded} />
      </ModalProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('after-record-modal')).toHaveAttribute('data-game-id', 'g7');
    fireEvent.click(screen.getByText('after-record-save'));
    fireEvent.click(screen.getByText('after-record-close'));
    expect(onCloseAfterRecord).toHaveBeenCalledWith(true);

    rerender(
      <QueryClientProvider client={queryClient}>
      <ModalProvider>
        <ClubModalsHost afterRecordGameId="g8" onCloseAfterRecord={onCloseAfterRecord} onRecorded={onRecorded} />
      </ModalProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText('after-record-done'));
    expect(onRecorded).toHaveBeenCalledWith('g8');
    // "Valmis" already reported the change.
    expect(onCloseAfterRecord).toHaveBeenLastCalledWith(false);
  });

  it('renders NewGameSetup at host level and delegates the confirm to the controller (L.3b)', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-new-game'));
    await waitFor(() => expect(screen.getByTestId('new-game-setup-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('confirm-new-game'));
    expect(mockNewGameSetupController.handleStartNewGameWithSetup).toHaveBeenCalledWith(['p1'], 'Home', 'Away');
    // Cancel closes in place and resets the controller's slider state. (The
    // provider's anti-flash guard ignores a close within 200ms of opening -
    // step Date.now past it instead of sleeping: a full minute, as a computer's
    // clock can be set back a little in the middle of a test.)
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    try {
      fireEvent.click(screen.getByText('cancel-new-game'));
      await waitFor(() => expect(screen.queryByTestId('new-game-setup-modal')).not.toBeInTheDocument());
    } finally {
      nowSpy.mockRestore();
    }
    expect(mockNewGameSetupController.handleCancelNewGameSetup).toHaveBeenCalled();
  });

  /**
   * Review C4: an empty club roster opens the setup itself (its player list
   * offers the inline add), never an add-players confirm or a roster detour.
   * @critical
   */
  it('opens NewGameSetup even when the club roster is empty, without the add-players confirm (C4)', async () => {
    mockNewGameSetupController.masterRoster = [];
    try {
      renderHost();
      fireEvent.click(screen.getByText('open-new-game'));
      await waitFor(() => expect(screen.getByTestId('new-game-setup-modal')).toBeInTheDocument());
      expect(screen.queryByText('No players')).not.toBeInTheDocument();
      expect(screen.queryByTestId('roster-modal')).not.toBeInTheDocument();
    } finally {
      mockNewGameSetupController.masterRoster = [{ id: 'p1', name: 'Testaaja', isGoalie: false }];
    }
  });

  it('does not render the setup modal while the roster query is still loading (L.3b)', async () => {
    mockNewGameSetupController.masterRoster = [];
    mockNewGameSetupController.isRosterLoading = true;
    try {
      renderHost();
      fireEvent.click(screen.getByText('open-new-game'));
      // No empty-roster setup-form flash, no premature confirm - the surface
      // is picked once the roster has actually loaded.
      await waitFor(() =>
        expect(screen.queryByTestId('new-game-setup-modal')).not.toBeInTheDocument(),
      );
      expect(screen.queryByText('No players')).not.toBeInTheDocument();
    } finally {
      mockNewGameSetupController.isRosterLoading = false;
      mockNewGameSetupController.masterRoster = [{ id: 'p1', name: 'Testaaja', isGoalie: false }];
    }
  });

  it('renders the planner at host level; live-game hooks flow only when the match registered them (L.3c)', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-planner'));
    await waitFor(() => expect(screen.getByTestId('playtime-planner-modal')).toBeInTheDocument());
    // No match mounted - no live hooks registered - the flush hook is absent
    // (the planner then operates on storage alone).
    expect(screen.getByText('planner-flush')).toBeDisabled();

    // The match registers its hooks -> the planner reaches the live game.
    fireEvent.click(screen.getByText('register-live-hooks'));
    await waitFor(() => expect(screen.getByText('planner-flush')).toBeEnabled());
    fireEvent.click(screen.getByText('planner-flush'));
    expect(mockFlushLiveGame).toHaveBeenCalledTimes(1);
  });

  /** "Luo ottelu" in the planner: the form takes over, prefilled; Cancel returns to the plan. */
  it('opens the new-game form from a planned game and returns to the plan on cancel', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-planner'));
    await waitFor(() => expect(screen.getByTestId('playtime-planner-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('planner-create-game'));

    await waitFor(() => expect(screen.getByTestId('new-game-setup-modal')).toBeInTheDocument());
    expect(screen.queryByTestId('playtime-planner-modal')).not.toBeInTheDocument();
    expect(screen.getByTestId('plan-source')).toHaveTextContent('plan1/g2');

    // Step past the provider's 200ms anti-flash close guard (see above).
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    try {
      fireEvent.click(screen.getByText('cancel-new-game'));
      await waitFor(() => expect(screen.getByTestId('playtime-planner-modal')).toBeInTheDocument());
      expect(screen.getByTestId('planner-target')).toHaveTextContent('plan1/g2/plan');
      expect(screen.queryByTestId('new-game-setup-modal')).not.toBeInTheDocument();
    } finally {
      nowSpy.mockRestore();
    }

    // A plain new game afterwards carries no plan.
    fireEvent.click(screen.getByText('open-new-game'));
    await waitFor(() => expect(screen.getByTestId('plan-source')).toHaveTextContent('none'));
  });

  /**
   * "Keskeneräinen ottelu": the form left unfinished is handed to the next
   * opening, until the match is created, the coach starts over or the account
   * changes. (What the form does with it: NewGameSetupModal.test.tsx.)
   * @critical
   */
  describe('the new-game form left unfinished', () => {
    const tree = (userId?: string) => (
      <ModalProvider currentUserId={userId}>
        <Opener />
        <ClubModalsHost />
      </ModalProvider>
    );
    const keptForm = () => screen.getByLabelText('kept-form');
    const openForm = async () => {
      fireEvent.click(screen.getByText('open-new-game'));
      await waitFor(() => expect(keptForm()).toBeInTheDocument());
    };
    const phoneBack = async () => {
      act(() => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await waitFor(() => expect(screen.queryByTestId('new-game-setup-modal')).not.toBeInTheDocument());
    };
    /** Past the provider's 200ms anti-flash close guard (see above). */
    const pastAntiFlash = async (run: () => void) => {
      const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
      try {
        act(run);
        await waitFor(() => expect(screen.queryByTestId('new-game-setup-modal')).not.toBeInTheDocument());
      } finally {
        nowSpy.mockRestore();
      }
    };

    it('survives the phone\'s back, Cancel and leaving to add players', async () => {
      render(tree('coach-a'));
      await openForm();
      fireEvent.change(keptForm(), { target: { value: 'Rival' } });
      await phoneBack();
      await openForm();
      expect(keptForm()).toHaveValue('Rival');
      await pastAntiFlash(() => { fireEvent.click(screen.getByText('cancel-new-game')); });
      await openForm();
      expect(keptForm()).toHaveValue('Rival');
      await pastAntiFlash(() => { fireEvent.click(screen.getByText('add-players')); });
      expect(await screen.findByTestId('team-manager-modal')).toBeInTheDocument();
      await openForm();
      expect(keptForm()).toHaveValue('Rival');
    });

    it('is gone once the match is created', async () => {
      render(tree('coach-a'));
      await openForm();
      fireEvent.change(keptForm(), { target: { value: 'Rival' } });
      await pastAntiFlash(() => { capturedNewGameArgs!.onGameCreated('g-new'); });
      await openForm();
      expect(keptForm()).toHaveValue('');
    });

    it('a creation that was blocked or failed keeps it', async () => {
      render(tree('coach-a'));
      await openForm();
      fireEvent.change(keptForm(), { target: { value: 'Rival' } });
      fireEvent.click(screen.getByText('confirm-new-game')); // the controller never reports a created game
      await phoneBack();
      await openForm();
      expect(keptForm()).toHaveValue('Rival');
    });

    it('"Start over" mounts a new form with nothing kept and the difficulty reset', async () => {
      render(tree('coach-a'));
      await openForm();
      fireEvent.change(keptForm(), { target: { value: 'Rival' } });
      mockNewGameSetupController.handleCancelNewGameSetup.mockClear();
      fireEvent.click(screen.getByText('start-over'));
      expect(keptForm()).toHaveValue('');
      expect(mockNewGameSetupController.handleCancelNewGameSetup).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['another account', 'coach-b'],
      ['a sign-out and back in', undefined],
    ])('is never shown after %s', async (_what, nextUser) => {
      const view = render(tree('coach-a'));
      await openForm();
      fireEvent.change(keptForm(), { target: { value: 'Rival' } });
      await phoneBack();
      view.rerender(tree(nextUser));
      if (!nextUser) view.rerender(tree('coach-a'));
      await openForm();
      expect(keptForm()).toHaveValue('');
    });
  });

  it('renders Settings and Instructions at host level (L.0b)', async () => {
    renderHost();
    expect(screen.queryByTestId('settings-modal')).not.toBeInTheDocument();
    expect(screen.queryByTestId('instructions-modal')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('open-settings'));
    await waitFor(() => expect(screen.getByTestId('settings-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('open-instructions'));
    await waitFor(() => expect(screen.getByTestId('instructions-modal')).toBeInTheDocument());
  });

  it('passes settingsInitialTab through to SettingsModal (openSettingsToTab contract)', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-settings-data'));
    await waitFor(() =>
      expect(screen.getByTestId('settings-modal')).toHaveAttribute('data-initial-tab', 'data'),
    );
  });

  it('hardware back closes the open modal (governance contract)', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-settings'));
    await waitFor(() => expect(screen.getByTestId('settings-modal')).toBeInTheDocument());
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByTestId('settings-modal')).not.toBeInTheDocument());
    // Closed by the back press itself - no programmatic back needed.
    expect(backSpy).not.toHaveBeenCalled();
  });

  it('hardware back closes only the TOPMOST modal when two are stacked', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-training'));
    await waitFor(() => expect(screen.getByTestId('training-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('open-rules'));
    await waitFor(() => expect(screen.getByTestId('rules-modal')).toBeInTheDocument());
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    // Rules opened last -> it closes; Training underneath stays open.
    await waitFor(() => expect(screen.queryByTestId('rules-modal')).not.toBeInTheDocument());
    expect(screen.getByTestId('training-modal')).toBeInTheDocument();
    // A second back press closes the remaining modal.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByTestId('training-modal')).not.toBeInTheDocument());
  });

  it('closing via the modal UI consumes the pushed history entry', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-training'));
    await waitFor(() => expect(screen.getByTestId('training-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('close-training'));
    await waitFor(() => expect(screen.queryByTestId('training-modal')).not.toBeInTheDocument());
    // The hook consumed its own history entry exactly once...
    expect(backSpy).toHaveBeenCalledTimes(1);
    // ...and the popstate that back() fires is swallowed - it must not
    // close or reopen anything.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByTestId('training-modal')).not.toBeInTheDocument();
  });

  it('closing the topmost sub-guard modal via UI retires its own entry; the one under it stays until back', async () => {
    // Training / Rules / Club stats can be opened over the MATCH view, so they
    // register as PREEMPTIVE sub-guards (each owns its own history entry) rather
    // than sharing the sentinel. Realistic stacking is LIFO (the visible/top
    // modal is the one you can close), so open Rules first, Training on top.
    renderHost();
    fireEvent.click(screen.getByText('open-rules'));
    await waitFor(() => expect(screen.getByTestId('rules-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByText('open-training'));
    await waitFor(() => expect(screen.getByTestId('training-modal')).toBeInTheDocument());
    // Close the TOPMOST (training) via UI - it retires exactly its own entry
    // with one suppressed back(); Rules under it stays open.
    fireEvent.click(screen.getByText('close-training'));
    await waitFor(() => expect(screen.queryByTestId('training-modal')).not.toBeInTheDocument());
    expect(screen.getByTestId('rules-modal')).toBeInTheDocument();
    expect(backSpy).toHaveBeenCalledTimes(1);
    // That programmatic back's popstate is swallowed (a real WebView fires it;
    // here history.back is mocked, so dispatch it manually) - closes nothing.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByTestId('rules-modal')).toBeInTheDocument();
    // The next real back closes the remaining modal via its own sub-guard.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByTestId('rules-modal')).not.toBeInTheDocument());
  });

  it('renders the resetting overlay when a reset is in progress (L.0b)', () => {
    mockController.isResetting = true;
    renderHost();
    expect(screen.getByTestId('reset-overlay')).toBeInTheDocument();
  });

  it('unmounts all lifted modals during a reset wipe - overlay only (L.0b)', async () => {
    renderHost();
    fireEvent.click(screen.getByText('open-settings'));
    await waitFor(() => expect(screen.getByTestId('settings-modal')).toBeInTheDocument());
    // The wipe starts (re-render via a context change so the host re-reads
    // the controller flag): everything under the overlay must unmount.
    mockController.isResetting = true;
    fireEvent.click(screen.getByText('open-settings-data'));
    await waitFor(() => expect(screen.getByTestId('reset-overlay')).toBeInTheDocument());
    expect(screen.queryByTestId('settings-modal')).not.toBeInTheDocument();
  });

  it('hard-reset confirm dialog confirms through the controller (L.0b)', () => {
    mockController.showHardResetConfirm = true;
    renderHost();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(mockController.handleHardResetConfirmed).toHaveBeenCalledTimes(1);
  });

  it('hardware back closes the hard-reset confirm, NOT the Settings underneath (L.0b)', async () => {
    renderHost();
    // 1. Settings opens first and registers on the back stack.
    fireEvent.click(screen.getByText('open-settings'));
    await waitFor(() => expect(screen.getByTestId('settings-modal')).toBeInTheDocument());
    // 2. The confirm dialog opens ON TOP (re-render via a context change so
    //    its hardware-back effect re-runs and pushes it above Settings).
    mockController.showHardResetConfirm = true;
    fireEvent.click(screen.getByText('open-settings-data'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument());
    // 3. Hardware back must target the TOPMOST entry: the confirm dialog.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(mockController.setShowHardResetConfirm).toHaveBeenCalledWith(false);
    // Settings must stay open - no orphaned destructive dialog scenario.
    expect(screen.getByTestId('settings-modal')).toBeInTheDocument();
  });

  /**
   * The game form emits this rather than owning a QueryClient; the host holds
   * the mutation. If the wiring is wrong the coach taps "add to this league"
   * and nothing is remembered, with no error to tell them.
   */
  describe('remembering an opponent on the league', () => {
    it('appends the name to the season it names', async () => {
      renderHost();
      await act(async () => {
        fireEvent.click(screen.getByText('open-new-game'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('add-opponent'));
      });
      expect(mockUpdateSeasonMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ id: 's1', opponents: ['IPS', 'KuPS'] }),
      );
    });

    it('does nothing for a season that no longer exists', async () => {
      renderHost();
      await act(async () => {
        fireEvent.click(screen.getByText('open-new-game'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('add-opponent-bad-season'));
      });
      expect(mockUpdateSeasonMutateAsync).not.toHaveBeenCalled();
    });
  });

  /**
   * The escape hatch from adoption reaches the data through this host.
   * @critical
   */
  describe('pushing the coach\u2019s own spelling over the history', () => {
    it('performs the rename the game form asks for', async () => {
      renderHost();
      await act(async () => {
        fireEvent.click(screen.getByText('open-new-game'));
      });
      await act(async () => {
        fireEvent.click(screen.getByText('rename-opponent'));
      });
      expect(mockRenameOpponent).toHaveBeenCalledWith('ips musta', 'IPS/Musta');
    });
  });

  /**
   * The pools the game form matches against. Ranking happens HERE, so this is
   * the only place the "most used wins" promise can be checked end to end.
   * @critical
   */
  describe('ranking the opponent pools', () => {
    const gamesWithVariants = {
      g1: { opponentName: 'ips musta', seasonId: 's1' },
      g2: { opponentName: 'IPS/Musta', seasonId: 's1' },
      g3: { opponentName: 'IPS/Musta', seasonId: 's1' },
      g4: { opponentName: 'IPS/Musta', seasonId: 's1' },
    };

    /**
     * The coach's question: typed wrong once, right three times after. The
     * one-off must not keep winning just because its game came back first.
     */
    it('offers the most-used spelling, not the first one stored', async () => {
      mockNewGameSetupController.savedGames = gamesWithVariants;
      renderHost();
      await act(async () => {
        fireEvent.click(screen.getByText('open-new-game'));
      });
      // Only one spelling survives, and it is the one used three times.
      expect(screen.getByTestId('known-opponents')).toHaveTextContent('IPS/Musta');
      expect(screen.getByTestId('known-opponents')).not.toHaveTextContent('ips musta');
      mockNewGameSetupController.savedGames = {};
    });

    it('ranks a competition\u2019s own list the same way', async () => {
      mockNewGameSetupController.savedGames = gamesWithVariants;
      renderHost();
      await act(async () => {
        fireEvent.click(screen.getByText('open-new-game'));
      });
      expect(JSON.parse(screen.getByTestId('played-by-competition').textContent ?? '{}')).toEqual({
        s1: ['IPS/Musta'],
      });
      mockNewGameSetupController.savedGames = {};
    });

    /** A curated name is a deliberate choice and outranks a frequent one. */
    it('lets the curated spelling beat a more frequent one', async () => {
      mockNewGameSetupController.savedGames = {
        g1: { opponentName: 'ips', seasonId: 's1' },
        g2: { opponentName: 'ips', seasonId: 's1' },
        g3: { opponentName: 'ips', seasonId: 's1' },
      };
      renderHost();
      await act(async () => {
        fireEvent.click(screen.getByText('open-new-game'));
      });
      // Season s1 is curated as ['IPS'] in this suite's fixtures.
      expect(screen.getByTestId('known-opponents')).toHaveTextContent('IPS');
      expect(screen.getByTestId('known-opponents').textContent).not.toContain('ips');
      mockNewGameSetupController.savedGames = {};
    });
  });

});
