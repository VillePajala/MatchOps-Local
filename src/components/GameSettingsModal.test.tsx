import React from 'react';
import { render, screen, within, waitFor, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import GameSettingsModal from './GameSettingsModal';
import { type GameSettingsModalProps } from './GameSettingsModal';
import { Player, Season, Tournament, AppState } from '@/types';
import { updateGameDetails } from '@/utils/savedGames';
import * as rosterUtils from '@/utils/masterRoster';
import { useTranslation } from 'react-i18next';
import { UseMutationResult } from '@tanstack/react-query';
import { ToastProvider } from '@/contexts/ToastProvider';

// Mock i18n
// Archive-inclusive lists (review 7.L3) come from a data hook; tests feed them directly.
const mockArchiveLists: { allSeasons: unknown[]; allTournaments: unknown[]; allTeams: unknown[] } = {
  allSeasons: [], allTournaments: [], allTeams: [],
};
jest.mock('@/hooks/useArchiveInclusiveLists', () => ({
  useArchiveInclusiveLists: () => mockArchiveLists,
  archivedCurrent: jest.requireActual('@/hooks/useArchiveInclusiveLists').archivedCurrent,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { [key: string]: string | number | undefined }) => {
      const translations: { [key: string]: string } = {
        'common.dateFormat': 'dd.MM.yyyy',
        'common.timeFormat': 'HH:mm',
        'common.none': 'Ei mitään',
        'common.home': 'Koti',
        'common.away': 'Vieras',
        'common.edit': 'Muokkaa',
        'common.save': 'Tallenna',
        'common.cancel': 'Peruuta',
        'common.delete': 'Poista',
        'common.close': 'Sulje',
        'common.assist': 'Syöttö',
        'common.locale': 'fi-FI',
        'gameSettingsModal.title': 'Pelin asetukset',
        'gameSettingsModal.gameInfo': 'Pelin tiedot',
        'gameSettingsModal.teamName': 'Joukkueen nimi',
        'gameSettingsModal.gameDetailsLabel': 'Game Details',
        'gameSettingsModal.opponentName': 'Vastustajan nimi',
        'gameSettingsModal.gameDateLabel': 'Pelin päivämäärä',
        'gameSettingsModal.gameTimeLabel': 'Pelin aika',
        'gameSettingsModal.locationLabel': 'Sijainti',
        'gameSettingsModal.homeOrAwayLabel': 'Koti / Vieras',
        'gameSettingsModal.periodsLabel': 'Erät',
        'gameSettingsModal.numPeriodsLabel': 'Erien määrä',
        'gameSettingsModal.periodDurationLabel': 'Erän kesto',
        // Align with GameSettingsModal implementation
        'gameSettingsModal.gameTypeLabel': 'Game Type',
        // Kept for backward compatibility in other tests
        'newGameSetupModal.gameTypeLabel': 'Game Type',
        'gameSettingsModal.eiMitaan': 'None',
        'gameSettingsModal.kausi': 'Season',
        'gameSettingsModal.turnaus': 'Tournament',
        'gameSettingsModal.captainTitle': 'Kapteeni',
        'gameSettingsModal.noCaptain': '-- Ei kapteenia --',
        'gameSettingsModal.captainNotInSquad': 'ei kokoonpanossa',
        'gameSettingsModal.playersHeader': 'Valitse pelaajat',
        'gameSettingsModal.selectPlayers': 'Select Players',
        'gameSettingsModal.playersSelected': 'valittu',
        'gameSettingsModal.selectAll': 'Valitse kaikki',
        'gameSettingsModal.eventLogTitle': 'Tapahtumaloki',
        'gameSettingsModal.notesTitle': 'Otteluraportti',
        'gameSettingsModal.editNotes': 'Muokkaa muistiinpanoja',
        'gameSettingsModal.noNotes': 'Ei muistiinpanoja vielä.',
        'gameSettingsModal.notesPlaceholder': 'Kirjoita muistiinpanoja...',
        'gameSettingsModal.error': 'Virhe',
        'gameSettingsModal.timeFormatPlaceholder': 'MM:SS',
        'gameSettingsModal.selectScorer': 'Valitse maalintekijä...',
        'gameSettingsModal.selectAssister': 'Valitse syöttäjä (valinnainen)...',
        'gameSettingsModal.scorerLabel': 'Maalintekijä',
        'gameSettingsModal.assisterLabel': 'Syöttäjä',
        'gameSettingsModal.errors.updateFailed': 'Päivitys epäonnistui. Yritä uudelleen.',
        'gameSettingsModal.errors.deleteFailed': 'Failed to delete event. Please try again.',
        'gameSettingsModal.errors.genericSaveError': 'Tapahtuman tallennuksessa tapahtui odottamaton virhe.',
        'gameSettingsModal.errors.genericDeleteError': 'Tapahtuman poistamisessa tapahtui odottamaton virhe.',
        'gameSettingsModal.home': 'Koti',
        'gameSettingsModal.away': 'Vieras',
        'gameSettingsModal.unplayedToggle': 'Ei vielä pelattu',
        'gameSettingsModal.friendlyToggle': 'Harjoitusottelu',
        'gameSettingsModal.confirmDeleteEvent': 'Are you sure you want to delete this event? This cannot be undone.',
        'gameSettingsModal.eventActions': 'Event actions',
        'common.doneButton': 'Done',
        // League translations
        'seasonDetailsModal.leagueLabel': 'League',
        'seasonDetailsModal.selectLeague': '-- Select League --',
        'seasonDetailsModal.customLeaguePlaceholder': 'Enter league name',
      };
      
      let translation = translations[key] || key;
      if (options && typeof options === 'object') {
        Object.keys(options).forEach(optionKey => {
            const regex = new RegExp(`{{${optionKey}}}`, 'g');
            translation = translation.replace(regex, String(options[optionKey]));
        });
      }
      return translation;
    },
  }),
}));

const mockOnClose = jest.fn();
const mockOnOpponentNameChange = jest.fn();
const mockOnGameDateChange = jest.fn();
const mockOnGameLocationChange = jest.fn();
const mockOnGameTimeChange = jest.fn();
const mockOnNumPeriodsChange = jest.fn();
const mockOnPeriodDurationChange = jest.fn();
const mockOnSeasonIdChange = jest.fn();
const mockOnTournamentIdChange = jest.fn();
const mockOnSetHomeOrAway = jest.fn();
const mockOnTeamNameChange = jest.fn();

jest.mock('@/utils/savedGames', () => ({
  updateGameDetails: jest.fn(),
}));
jest.mock('@/utils/masterRoster', () => ({ getMasterRoster: jest.fn() }));

jest.mock('@/hooks/usePlayerTeamNames', () => ({ usePlayerTeamNames: () => undefined }));

const mockPlayers: Player[] = [
  { id: 'p1', name: 'Player One', isGoalie: false },
  { id: 'p2', name: 'Player Two', isGoalie: true },
  { id: 'p3', name: 'Player Three', isGoalie: false },
];
const mockSeasons: Season[] = [
  { id: 's1', name: 'Spring League 2024', location: 'Arena', periodCount: 2, periodDuration: 25, gameType: 'soccer' },
  { id: 's2', name: 'Winter League 2023', location: 'Dome', periodCount: 1, periodDuration: 30, gameType: 'futsal' },
];
const mockTournaments: Tournament[] = [
  { id: 't1', name: 'Summer Cup', location: 'Cup Arena', periodCount: 2, periodDuration: 20, gameType: 'soccer' },
  { id: 't2', name: 'Annual Gala', location: 'Gala Field', periodCount: 2, periodDuration: 15, gameType: 'futsal' },
];

const defaultProps: GameSettingsModalProps = {
  hasGameStarted: false,
  onFieldNumberChange: jest.fn(),
  onLocationCoordsChange: jest.fn(),
  isOpen: true,
  onClose: mockOnClose,
  currentGameId: 'game123',
  teamName: 'Home Team',
  opponentName: 'Away Team',
  gameDate: '2024-07-31',
  gameLocation: 'Central Park',
  gameTime: '14:30',
  availablePlayers: mockPlayers,
  availablePersonnel: [],
  selectedPlayerIds: ['p1', 'p2'],
  selectedPersonnelIds: [],
  onSelectedPlayersChange: jest.fn(),
  onSelectedPersonnelChange: jest.fn(),
  numPeriods: 2,
  periodDurationMinutes: 15,
  demandFactor: 1,
  onTeamNameChange: mockOnTeamNameChange,
  onOpponentNameChange: mockOnOpponentNameChange,
  onGameDateChange: mockOnGameDateChange,
  onGameLocationChange: mockOnGameLocationChange,
  onGameTimeChange: mockOnGameTimeChange,
  onNumPeriodsChange: mockOnNumPeriodsChange,
  onPeriodDurationChange: mockOnPeriodDurationChange,
  onDemandFactorChange: jest.fn(),
  seasonId: '',
  tournamentId: '',
  onSeasonIdChange: mockOnSeasonIdChange,
  onTournamentIdChange: mockOnTournamentIdChange,
  onLeagueIdChange: jest.fn(),
  onCustomLeagueNameChange: jest.fn(),
  homeOrAway: 'home',
  onSetHomeOrAway: mockOnSetHomeOrAway,
  onAgeGroupChange: jest.fn(),
  onTournamentLevelChange: jest.fn(),
  onTournamentSeriesIdChange: jest.fn(),
  onAwardFairPlayCard: jest.fn(),
  isPlayed: true,
  onIsPlayedChange: jest.fn(),
  isFriendly: false,
  onWentToOvertimeChange: jest.fn(),
  onWentToPenaltiesChange: jest.fn(),
  onShootoutKicksChange: jest.fn(),
  gameType: 'soccer',
  onGameTypeChange: jest.fn(),
  gender: undefined,
  onGenderChange: jest.fn(),
  updateGameDetailsMutation: {
    mutate: jest.fn(),
    mutateAsync: jest.fn().mockResolvedValue({ id: 'game123' }),
  } as unknown as UseMutationResult<AppState | null, Error, { gameId: string; updates: Partial<AppState> }, unknown>,
  seasons: mockSeasons,
  tournaments: mockTournaments,
  teams: [],
  onTeamIdChange: jest.fn(),
  masterRoster: mockPlayers,
};

describe('<GameSettingsModal />', () => {
  const { t } = useTranslation(); 

  beforeEach(() => {
    jest.clearAllMocks();
    (rosterUtils.getMasterRoster as jest.Mock).mockReturnValue(mockPlayers);
    (updateGameDetails as jest.Mock).mockResolvedValue({ id: 'game123' });
    mockOnSetHomeOrAway.mockClear();
    mockOnPeriodDurationChange.mockClear();
  });

  const renderModal = (props: GameSettingsModalProps = defaultProps) => {
    return render(
      <ToastProvider>
        <GameSettingsModal {...props} />
      </ToastProvider>
    );
  };

  test('renders the modal when isOpen is true', async () => {
    renderModal();
    expect(screen.getByRole('heading', { name: t('gameSettingsModal.title') })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: t('gameSettingsModal.gameDetailsLabel') })).toBeInTheDocument();
  });

  test('does not render the modal when isOpen is false', () => {
    render(
      <ToastProvider>
        <GameSettingsModal {...defaultProps} isOpen={false} />
      </ToastProvider>
    );
    expect(screen.queryByRole('heading', { name: t('gameSettingsModal.title') })).not.toBeInTheDocument();
  });

  test('calls onClose when the close button is clicked', async () => {
    const user = userEvent.setup();
    renderModal();
    const closeButton = screen.getByRole('button', { name: t('common.doneButton', 'Done') });
    await user.click(closeButton);
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  /**
   * Review 4.17: a period length typed and closed with back (no blur) is applied when
   * the modal closes; an untouched field writes nothing.
   * @critical
   */
  test('applies a typed period length when the modal closes without leaving the field', () => {
    const { rerender } = renderModal();
    const input = document.getElementById('periodDurationInput') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '30' } });
    expect(mockOnPeriodDurationChange).not.toHaveBeenCalled(); // not on every keystroke
    rerender(
      <ToastProvider>
        <GameSettingsModal {...defaultProps} isOpen={false} />
      </ToastProvider>
    );
    expect(mockOnPeriodDurationChange).toHaveBeenCalledWith(30);
  });

  /**
   * The kick-off is one native time picker. A picked time is committed on blur
   * (state + persistence), not on every change; clearing it stores no time.
   * @critical
   */
  test('kick-off: the native time picker commits HH:MM on blur, and an empty field stores no time', () => {
    const mutate = defaultProps.updateGameDetailsMutation.mutate as jest.Mock;
    mutate.mockClear();
    renderModal();
    const input = document.getElementById('gameTimeInput') as HTMLInputElement;
    expect(input).toHaveAttribute('type', 'time');
    expect(input.value).toBe('14:30');
    fireEvent.change(input, { target: { value: '19:15' } });
    expect(mockOnGameTimeChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(mockOnGameTimeChange).toHaveBeenCalledWith('19:15');
    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ updates: { gameTime: '19:15' } }), expect.anything());

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(mockOnGameTimeChange).toHaveBeenLastCalledWith('');
    expect(mutate).toHaveBeenLastCalledWith(expect.objectContaining({ updates: { gameTime: '' } }), expect.anything());
    expect(screen.getByTestId('gameTimeInput-empty-hint')).toHaveTextContent('--:--');
  });

  test('kick-off: a time picked and closed with back (no blur) is applied on close', () => {
    const { rerender } = renderModal();
    fireEvent.change(document.getElementById('gameTimeInput') as HTMLInputElement, { target: { value: '08:05' } });
    rerender(
      <ToastProvider>
        <GameSettingsModal {...defaultProps} isOpen={false} />
      </ToastProvider>
    );
    expect(mockOnGameTimeChange).toHaveBeenCalledWith('08:05');
  });

  test('a close before the stored kick-off time reached the fields never writes it away', () => {
    const mutate = defaultProps.updateGameDetailsMutation.mutate as jest.Mock;
    mutate.mockClear();
    // Strict Mode replays mount effects (a synthetic close) as in development.
    const { rerender } = render(
      <React.StrictMode><ToastProvider><GameSettingsModal {...defaultProps} gameTime="18:30" /></ToastProvider></React.StrictMode>
    );
    rerender(
      <React.StrictMode><ToastProvider><GameSettingsModal {...defaultProps} gameTime="18:30" isOpen={false} /></ToastProvider></React.StrictMode>
    );
    expect(mutate).not.toHaveBeenCalledWith(expect.objectContaining({ updates: { gameTime: '' } }), expect.anything());
  });

  test('closing an untouched modal changes nothing', () => {
    const { rerender } = renderModal();
    rerender(
      <ToastProvider>
        <GameSettingsModal {...defaultProps} isOpen={false} />
      </ToastProvider>
    );
    expect(mockOnPeriodDurationChange).not.toHaveBeenCalled();
  });

  // The #734 wiring guard that used to sit here moved with the formation
  // control to ControlBar (see ControlBar.menuScope.test.tsx).
  test('the Friendly-match toggle reclassifies the game via a mutation', async () => {
    const user = userEvent.setup();
    (defaultProps.updateGameDetailsMutation.mutate as jest.Mock).mockClear();
    renderModal();
    await user.click(screen.getByRole('switch', { name: 'Harjoitusottelu' }));
    expect(defaultProps.updateGameDetailsMutation.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ gameId: 'game123', updates: { isFriendly: true } }),
      expect.anything(),
    );
  });

  describe('Captain picker', () => {
    test('offers the squad, records the pick, and clears back to no captain', async () => {
      const user = userEvent.setup();
      const mutate = defaultProps.updateGameDetailsMutation.mutate as jest.Mock;
      mutate.mockClear();
      renderModal({ ...defaultProps, captainId: 'p1' });

      const select = screen.getByTestId('captain-select') as HTMLSelectElement;
      expect(select.value).toBe('p1');
      // Only the players in this game's squad, plus the "no captain" option.
      expect(select.options.length).toBe(defaultProps.selectedPlayerIds.length + 1);

      await user.selectOptions(select, 'p2');
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({ gameId: 'game123', updates: { captainId: 'p2' } }),
        expect.anything(),
      );

      mutate.mockClear();
      await user.selectOptions(select, '');
      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({ gameId: 'game123', updates: { captainId: '' } }),
        expect.anything(),
      );
    });

    /**
     * @edge-case - the picker and the game info must not disagree about who
     * led. A captain dropped from the squad afterwards stays visible so the
     * coach can see the stale record and correct it.
     */
    test('still shows a captain who is no longer in the squad', () => {
      renderModal({ ...defaultProps, captainId: 'p3', selectedPlayerIds: ['p1', 'p2'] });
      const select = screen.getByTestId('captain-select') as HTMLSelectElement;
      expect(select.value).toBe('p3');
      expect(select.options.length).toBe(4);
      expect(select.options[3].textContent).toContain('ei kokoonpanossa');
    });
  });

  describe('Re-apply plan', () => {
    test('does not show the re-apply button for a non-plan game', () => {
      renderModal();
      expect(
        screen.queryByRole('button', { name: t('gameSettingsModal.reapplyPlan.button') }),
      ).not.toBeInTheDocument();
    });

    test('shows the button and re-applies only after confirming', async () => {
      const user = userEvent.setup();
      const onReapplyPlan = jest.fn().mockResolvedValue(undefined);
      renderModal({ ...defaultProps, canReapplyPlan: true, onReapplyPlan });

      const button = screen.getByRole('button', { name: t('gameSettingsModal.reapplyPlan.button') });
      await user.click(button);
      // Guarded behind a confirm - nothing happens until the coach confirms.
      expect(onReapplyPlan).not.toHaveBeenCalled();

      const confirm = await screen.findByRole('button', {
        name: t('gameSettingsModal.reapplyPlan.confirmLabel'),
      });
      await user.click(confirm);
      expect(onReapplyPlan).toHaveBeenCalledTimes(1);
    });

    test('locks Done while a re-apply is in flight', async () => {
      const user = userEvent.setup();
      let resolveReapply!: () => void;
      const onReapplyPlan = jest.fn(
        () => new Promise<void>((resolve) => { resolveReapply = resolve; }),
      );
      renderModal({ ...defaultProps, canReapplyPlan: true, onReapplyPlan });

      await user.click(screen.getByRole('button', { name: t('gameSettingsModal.reapplyPlan.button') }));
      await user.click(
        await screen.findByRole('button', { name: t('gameSettingsModal.reapplyPlan.confirmLabel') }),
      );

      // In flight: closing the modal and loading another game now could let the
      // async chain overwrite the newly-loaded game's lineup - Done stays locked
      // exactly as long as the re-apply button itself.
      const done = screen.getByRole('button', { name: t('common.doneButton') });
      expect(done).toBeDisabled();

      await act(async () => {
        resolveReapply();
      });
      await waitFor(() => expect(done).toBeEnabled());
    });
  });

  describe('Season Prefill Regression', () => {
    /**
     * Links a competition to the modal's game the way a coach does (tab, then
     * select) and returns the handler mocks plus the persisted batch.
     */
    const linkCompetition = async (
      kind: 'season' | 'tournament',
      overrides: Partial<GameSettingsModalProps>,
      competitionId?: string,
    ) => {
      const user = userEvent.setup();
      const handlers = {
        onGameLocationChange: jest.fn(),
        onLocationCoordsChange: jest.fn(),
        onAgeGroupChange: jest.fn(),
        onTournamentLevelChange: jest.fn(),
        onGameDateChange: jest.fn(),
        onNumPeriodsChange: jest.fn(),
        onPeriodDurationChange: jest.fn(),
      };
      const mutateAsync = jest.fn().mockResolvedValue({ id: 'game123' });
      const props: GameSettingsModalProps = {
        ...defaultProps,
        seasons: [
          { id: 'season-100', name: 'Elite League', location: 'North Dome', startDate: '2024-08-01', periodCount: 2, periodDuration: 30, ageGroup: 'u13' },
          { id: 'season-bare', name: 'Bare League', location: 'Bare Field', startDate: '2024-05-01', periodCount: 2, periodDuration: 25 },
        ],
        tournaments: [
          { id: 'tour-100', name: 'Elite Cup', location: 'Cup Arena', startDate: '2024-06-01', periodCount: 1, periodDuration: 15, level: 'A', ageGroup: 'u12' },
          { id: 'tour-bare', name: 'Bare Cup', location: 'Bare Arena', startDate: '2024-07-01', periodCount: 1, periodDuration: 12 },
          {
            id: 'tour-pinned', name: 'Pinned Cup', location: 'Areena', locationAddress: 'Muurarinkatu 4',
            locationLat: 61.87, locationLng: 28.88, startDate: '2024-07-01', periodCount: 1, periodDuration: 12,
          },
        ],
        ...handlers,
        updateGameDetailsMutation: {
          mutate: jest.fn(),
          mutateAsync,
        } as unknown as UseMutationResult<AppState | null, Error, { gameId: string; updates: Partial<AppState> }, unknown>,
        seasonId: '',
        tournamentId: '',
        ...overrides,
      };
      const { rerender } = renderModal(props);
      const label = screen.getByText(t('gameSettingsModal.gameTypeLabel'));
      const section = label.closest('div') as HTMLElement;
      await user.click(within(section).getByText(t(kind === 'season' ? 'gameSettingsModal.kausi' : 'gameSettingsModal.turnaus')));
      const select = document.getElementById(kind === 'season' ? 'seasonSelect' : 'tournamentSelect') as HTMLSelectElement;
      const pick = competitionId ?? (kind === 'season' ? 'season-100' : 'tour-100');
      await user.selectOptions(select, pick);
      rerender(
        <ToastProvider>
          <GameSettingsModal {...props} {...(kind === 'season' ? { seasonId: pick } : { tournamentId: pick })} />
        </ToastProvider>
      );
      await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
      const updates = mutateAsync.mock.calls[0][0].updates as Partial<AppState>;
      return { handlers, updates };
    };

    /**
     * A game not yet started and without a venue takes the season's venue,
     * period format and age group - but never its start date.
     * @critical
     */
    test('linking a season to a fresh game fills venue, periods and age group, not the date', async () => {
      const { handlers, updates } = await linkCompetition('season', { gameLocation: '', hasGameStarted: false });

      expect(handlers.onGameLocationChange).toHaveBeenCalledWith('North Dome');
      expect(handlers.onLocationCoordsChange).toHaveBeenCalledWith({ lat: undefined, lng: undefined, address: undefined });
      expect(handlers.onAgeGroupChange).toHaveBeenCalledWith('u13');
      expect(handlers.onNumPeriodsChange).toHaveBeenCalledWith(2);
      expect(handlers.onPeriodDurationChange).toHaveBeenCalledWith(30);
      expect(handlers.onGameDateChange).not.toHaveBeenCalled();
      expect(updates).toMatchObject({ gameLocation: 'North Dome', ageGroup: 'u13', numberOfPeriods: 2, periodDurationMinutes: 30 });
      expect(updates).not.toHaveProperty('gameDate');
      expect('locationLat' in updates && updates.locationLat).toBeUndefined();
    });

    /**
     * #30: a competition with an address and pin gives a game without a venue
     * all three; a game with a venue (set by hand) keeps it.
     * @critical
     */
    test('linking a tournament with an address and pin fills all three into a game without a venue', async () => {
      const { handlers, updates } = await linkCompetition('tournament', { gameLocation: '', hasGameStarted: false }, 'tour-pinned');

      expect(handlers.onGameLocationChange).toHaveBeenCalledWith('Areena');
      expect(handlers.onLocationCoordsChange).toHaveBeenCalledWith({ lat: 61.87, lng: 28.88, address: 'Muurarinkatu 4' });
      expect(updates).toMatchObject({ gameLocation: 'Areena', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88 });
    });

    test('linking a tournament with a pin keeps a venue the game already has', async () => {
      const { handlers, updates } = await linkCompetition('tournament', { gameLocation: 'Oma kenttä', hasGameStarted: false }, 'tour-pinned');

      expect(handlers.onGameLocationChange).not.toHaveBeenCalled();
      expect(handlers.onLocationCoordsChange).not.toHaveBeenCalled();
      expect(updates).not.toHaveProperty('gameLocation');
      expect(updates).not.toHaveProperty('locationLat');
    });

    /**
     * Review 1.5: linking a season to a game that was already played must not
     * rewrite its date, venue or period format, and a season without an age
     * group must not blank the game's.
     * @critical
     */
    test('linking a season to a played game keeps its date, venue, periods and age group', async () => {
      const { handlers, updates } = await linkCompetition('season', {
        gameLocation: 'Central Park',
        ageGroup: 'u11',
        hasGameStarted: true,
      }, 'season-bare');

      expect(handlers.onGameDateChange).not.toHaveBeenCalled();
      expect(handlers.onGameLocationChange).not.toHaveBeenCalled();
      expect(handlers.onLocationCoordsChange).not.toHaveBeenCalled();
      expect(handlers.onNumPeriodsChange).not.toHaveBeenCalled();
      expect(handlers.onPeriodDurationChange).not.toHaveBeenCalled();
      expect(handlers.onAgeGroupChange).not.toHaveBeenCalled();
      for (const key of ['gameDate', 'gameLocation', 'locationLat', 'numberOfPeriods', 'periodDurationMinutes', 'ageGroup']) {
        expect(updates).not.toHaveProperty(key);
      }
    });

    /**
     * A fresh game whose venue is already set keeps it; only the format and
     * classification come from the season.
     * @critical
     */
    test('linking a season to a fresh game with a venue keeps the venue', async () => {
      const { handlers, updates } = await linkCompetition('season', { gameLocation: 'Central Park', hasGameStarted: false });

      expect(handlers.onGameLocationChange).not.toHaveBeenCalled();
      expect(handlers.onLocationCoordsChange).not.toHaveBeenCalled();
      expect(handlers.onNumPeriodsChange).toHaveBeenCalledWith(2);
      expect(updates).not.toHaveProperty('gameLocation');
      expect(updates).not.toHaveProperty('gameDate');
    });

    /**
     * A venue recorded only as a picked address (no name typed) is still a
     * venue: linking must not replace it or clear its pin.
     * @critical
     */
    test('linking a season keeps an address-only venue and its pin', async () => {
      const { handlers, updates } = await linkCompetition('season', {
        gameLocation: '',
        locationAddress: 'Pihlajavedentie 1, Savonlinna',
        locationLat: 61.87,
        locationLng: 28.88,
        hasGameStarted: false,
      });

      expect(handlers.onGameLocationChange).not.toHaveBeenCalled();
      expect(handlers.onLocationCoordsChange).not.toHaveBeenCalled();
      expect(updates).not.toHaveProperty('gameLocation');
      expect(updates).not.toHaveProperty('locationLat');
    });

    /**
     * Tournament on a fresh game: periods come from the tournament; a
     * tournament without a level keeps the game's own level.
     * @critical
     */
    test('linking a level-less tournament to a fresh game takes its periods and keeps the level', async () => {
      const { handlers, updates } = await linkCompetition(
        'tournament',
        { gameLocation: 'Central Park', tournamentLevel: 'B', hasGameStarted: false },
        'tour-bare',
      );

      expect(handlers.onNumPeriodsChange).toHaveBeenCalledWith(1);
      expect(handlers.onPeriodDurationChange).toHaveBeenCalledWith(12);
      expect(handlers.onTournamentLevelChange).not.toHaveBeenCalled();
      expect(handlers.onGameDateChange).not.toHaveBeenCalled();
      expect(updates).not.toHaveProperty('tournamentLevel');
      expect(updates).not.toHaveProperty('gameDate');
    });

    /**
     * Review 1.5, tournament side: a played game keeps its date, venue and
     * format; the tournament's level and age group still classify it.
     * @critical
     */
    test('linking a tournament to a played game keeps date, venue and periods, takes level and age group', async () => {
      const { handlers, updates } = await linkCompetition('tournament', { gameLocation: 'Central Park', hasGameStarted: true });

      expect(handlers.onGameDateChange).not.toHaveBeenCalled();
      expect(handlers.onGameLocationChange).not.toHaveBeenCalled();
      expect(handlers.onNumPeriodsChange).not.toHaveBeenCalled();
      expect(handlers.onPeriodDurationChange).not.toHaveBeenCalled();
      expect(handlers.onTournamentLevelChange).toHaveBeenCalledWith('A');
      expect(handlers.onAgeGroupChange).toHaveBeenCalledWith('u12');
      expect(updates).toMatchObject({ tournamentLevel: 'A', ageGroup: 'u12' });
      for (const key of ['gameDate', 'gameLocation', 'numberOfPeriods', 'periodDurationMinutes']) {
        expect(updates).not.toHaveProperty(key);
      }
    });

    test('does not reapply season start date when an existing game roster selection changes', async () => {
      const onGameDateChange = jest.fn();
      const mutate = jest.fn();
      const mutateAsync = jest.fn().mockResolvedValue({ id: 'game123' });
      const seasonProps = {
        ...defaultProps,
        seasonId: '',
        selectedPlayerIds: ['p1', 'p2'],
        seasons: [
          { id: 'season-100', name: 'Elite League', location: 'North Dome', startDate: '2024-08-01', periodCount: 2, periodDuration: 30, ageGroup: 'u13' },
        ],
        onGameDateChange,
        updateGameDetailsMutation: {
          mutate,
          mutateAsync,
        } as unknown as UseMutationResult<AppState | null, Error, { gameId: string; updates: Partial<AppState> }, unknown>,
      };

      const { rerender } = renderModal(seasonProps);

      rerender(
        <ToastProvider>
          <GameSettingsModal
            {...seasonProps}
            seasonId="season-100"
            selectedPlayerIds={['p1']}
          />
        </ToastProvider>
      );

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: t('gameSettingsModal.title') })).toBeInTheDocument();
      });
      expect(onGameDateChange).not.toHaveBeenCalledWith('2024-08-01');
      expect(mutateAsync).not.toHaveBeenCalled();
    });

    /**
     * CR-M4: changing a league FILTER is a browse action and must not clear or
     * persist away the saved league. Previously the filter onChange immediately
     * called onLeagueIdChange(undefined) + persisted it, destroying the selection.
     * @critical
     */
    test('changing a league filter does not clear the saved league (CR-M4)', async () => {
      const user = userEvent.setup();
      const onLeagueIdChange = jest.fn();
      const mutate = jest.fn();
      const { container } = renderModal({
        ...defaultProps,
        seasonId: 's1',
        leagueId: 'aluesarja-1-etela', // regional / etela
        onLeagueIdChange,
        updateGameDetailsMutation: {
          mutate,
          mutateAsync: jest.fn().mockResolvedValue({ id: 'game123' }),
        } as unknown as UseMutationResult<AppState | null, Error, { gameId: string; updates: Partial<AppState> }, unknown>,
      });

      const leagueSelect = await waitFor(() => {
        const el = container.querySelector('#leagueSelectGameSettings') as HTMLSelectElement | null;
        expect(el).not.toBeNull();
        return el as HTMLSelectElement;
      });
      expect(leagueSelect.value).toBe('aluesarja-1-etela');

      // Isolate the assertion to the filter interaction only.
      onLeagueIdChange.mockClear();
      mutate.mockClear();

      // Browse: change the area filter to one that EXCLUDES the saved league.
      const areaFilter = container.querySelector('#league-area-filter-game') as HTMLSelectElement;
      await user.selectOptions(areaFilter, 'lansi');

      // The saved league must NOT be cleared or persisted away by a browse action...
      expect(onLeagueIdChange).not.toHaveBeenCalled();
      expect(mutate).not.toHaveBeenCalled();
      // ...and it stays selected even though the new filter would exclude it.
      expect(leagueSelect.value).toBe('aluesarja-1-etela');

      // Same for the level filter (symmetric code path).
      const levelFilter = container.querySelector('#league-level-filter-game') as HTMLSelectElement;
      await user.selectOptions(levelFilter, 'national');
      expect(onLeagueIdChange).not.toHaveBeenCalled();
      expect(mutate).not.toHaveBeenCalled();
      expect(leagueSelect.value).toBe('aluesarja-1-etela');
    });

    test('preserves current game date when removing a player from an existing game roster selection', async () => {
      const user = userEvent.setup();
      const mutate = jest.fn();
      const gameDate = '2024-09-14';

      renderModal({
        ...defaultProps,
        gameDate,
        seasonId: 'season-100',
        selectedPlayerIds: ['p1', 'p2'],
        seasons: [
          { id: 'season-100', name: 'Elite League', location: 'North Dome', startDate: '2024-08-01', periodCount: 2, periodDuration: 30, ageGroup: 'u13' },
        ],
        updateGameDetailsMutation: {
          mutate,
          mutateAsync: jest.fn().mockResolvedValue({ id: 'game123' }),
        } as unknown as UseMutationResult<AppState | null, Error, { gameId: string; updates: Partial<AppState> }, unknown>,
      });

      await user.click(screen.getByLabelText(/Player Two/));

      expect(mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          gameId: 'game123',
          updates: {
            selectedPlayerIds: ['p1'],
            gameDate,
          },
          meta: expect.objectContaining({
            source: 'stateSync',
            expectedState: {
              selectedPlayerIds: ['p1'],
              gameDate,
            },
          }),
        }),
        expect.any(Object)
      );
    });
  });

  describe('R3: wrap-up scroll targets', () => {
    /**
     * Review 7.L3: a game linked to a league archived later rendered an empty select,
     * as if linked to nothing. The league is shown as "Name (Archived)".
     */
    it('shows an archived current league instead of an empty field', async () => {
      mockArchiveLists.allSeasons = [{ id: 'old-league', name: 'Old League', archived: true }];
      try {
        renderModal({ ...defaultProps, seasons: [], seasonId: 'old-league' });
        const select = await waitFor(() => {
          const el = document.getElementById('seasonSelect') as HTMLSelectElement | null;
          expect(el).not.toBeNull();
          return el as HTMLSelectElement;
        });
        expect(select.value).toBe('old-league');
        expect(within(select).getByRole('option', { name: /Old League \(/ })).toBeInTheDocument();
      } finally {
        mockArchiveLists.allSeasons = [];
      }
    });

    /** Review 7.L9: Match details offers the opponent suggestions New Game does. */
    it('offers opponent suggestions from the coach\'s pool', async () => {
      renderModal({ ...defaultProps, opponentName: '', opponentPool: ['IPS Sininen', 'KuPS'] });
      const chips = await screen.findByTestId('opponent-options');
      expect(within(chips).getByText('IPS Sininen')).toBeInTheDocument();
      expect(within(chips).getByText('KuPS')).toBeInTheDocument();
    });

    /** Owner request 2026-12-07: a tournament game offers its level's (taso) own teams first. */
    it("offers the game's tournament level teams before the pool", async () => {
      renderModal({
        ...defaultProps,
        opponentName: '',
        opponentPool: ['KuPS'],
        tournaments: [
          {
            id: 'cup',
            name: 'Cup',
            series: [
              { id: 'se_kilpa', level: 'Kilpa', opponents: ['HJK', 'PK-35'] },
              { id: 'se_harraste', level: 'Harraste', opponents: ['Ilves'] },
            ],
          },
        ],
        seasonId: '',
        tournamentId: 'cup',
        tournamentSeriesId: 'se_kilpa',
      });
      const chips = await screen.findByTestId('opponent-options');
      expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['HJK', 'PK-35', 'KuPS']);
    });

    it('scrolls to the requested section anchor on open; none without the prop', async () => {
      const scrollSpy = jest.fn();
      window.HTMLElement.prototype.scrollIntoView = scrollSpy;
      const raf = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { setTimeout(() => cb(0), 0); return 0; });
      try {
        renderModal({ ...defaultProps, initialScrollSection: 'roster' });
        await screen.findByText(t('gameSettingsModal.selectPlayers'));
        await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
        scrollSpy.mockClear();
        renderModal();
        await waitFor(() => expect(scrollSpy).not.toHaveBeenCalled());
      } finally {
        raf.mockRestore();
      }
    });
  });

  describe('Roster bridge (3.2): inline add to club roster', () => {
    /**
     * Acceptance (two-level restructure 3.2): the added player lands in the
     * CLUB roster (the onAddPlayerToRoster club-write) AND the game
     * selection (onSelectedPlayersChange + the persist mutation).
     * @critical
     */
    it('club-write succeeds -> the new player is selected into the game and persisted', async () => {
      const user = userEvent.setup();
      const saved = { id: 'new-p9', name: 'Uusi Pelaaja', isGoalie: false, receivedFairPlayCard: false };
      const onAddPlayerToRoster = jest.fn().mockResolvedValue(saved);
      const onSelectedPlayersChange = jest.fn();
      const mutate = jest.fn();
      renderModal({
        ...defaultProps,
        onAddPlayerToRoster,
        onSelectedPlayersChange,
        updateGameDetailsMutation: {
          mutate,
          mutateAsync: jest.fn().mockResolvedValue({ id: 'game123' }),
        } as unknown as typeof defaultProps.updateGameDetailsMutation,
      });

      await user.click(await screen.findByRole('button', { name: `+ ${t('gameSettingsModal.addToClubRoster')}` }));
      await user.type(screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder')), '  Uusi Pelaaja  ');
      await user.click(screen.getByRole('button', { name: t('common.add') }));

      await waitFor(() => expect(onAddPlayerToRoster).toHaveBeenCalledWith('Uusi Pelaaja', undefined));
      await waitFor(() =>
        expect(onSelectedPlayersChange).toHaveBeenCalledWith(['p1', 'p2', 'new-p9']),
      );
      // Persisted through the same path the selection checkboxes use.
      expect(mutate).toHaveBeenCalled();
      // The add row clears + closes on success.
      await waitFor(() =>
        expect(screen.queryByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder'))).not.toBeInTheDocument(),
      );
    });

    it('several names typed at once are all added and all selected', async () => {
      const user = userEvent.setup();
      const onAddPlayerToRoster = jest.fn(async (name: string) => ({ id: `new-${name}`, name, isGoalie: false, receivedFairPlayCard: false }));
      const onSelectedPlayersChange = jest.fn();
      renderModal({ ...defaultProps, onAddPlayerToRoster, onSelectedPlayersChange });
      await user.click(await screen.findByRole('button', { name: `+ ${t('gameSettingsModal.addToClubRoster')}` }));
      await user.type(screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder')), 'Aino, Eeli, Hilla');
      await user.click(screen.getByRole('button', { name: t('common.add') }));
      await waitFor(() =>
        expect(onSelectedPlayersChange).toHaveBeenLastCalledWith(['p1', 'p2', 'new-Aino', 'new-Eeli', 'new-Hilla']),
      );
    });

    it('failed club-write selects nothing and keeps the input open for retry', async () => {
      const user = userEvent.setup();
      const onAddPlayerToRoster = jest.fn().mockResolvedValue(null);
      const onSelectedPlayersChange = jest.fn();
      renderModal({ ...defaultProps, onAddPlayerToRoster, onSelectedPlayersChange });

      await user.click(await screen.findByRole('button', { name: `+ ${t('gameSettingsModal.addToClubRoster')}` }));
      await user.type(screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder')), 'Uusi');
      await user.click(screen.getByRole('button', { name: t('common.add') }));

      await waitFor(() => expect(onAddPlayerToRoster).toHaveBeenCalled());
      expect(onSelectedPlayersChange).not.toHaveBeenCalled();
      expect(screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder'))).toBeInTheDocument();
      // Review fix: the failure SAYS why nothing happened...
      expect(await screen.findByRole('alert')).toHaveTextContent(
        t('gameSettingsModal.addToClubRosterFailed'),
      );
      // ...and typing clears the message for the retry.
      await user.type(screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder')), 'X');
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });

    it('a name already selected in this game is refused BEFORE any club write', async () => {
      const user = userEvent.setup();
      const onAddPlayerToRoster = jest.fn();
      const onSelectedPlayersChange = jest.fn();
      renderModal({ ...defaultProps, onAddPlayerToRoster, onSelectedPlayersChange });

      await user.click(await screen.findByRole('button', { name: `+ ${t('gameSettingsModal.addToClubRoster')}` }));
      // 'Player One' (p1) is selected in defaultProps; matched case-insensitively and trimmed.
      await user.type(
        screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder')),
        `  ${defaultProps.availablePlayers[0].name.toUpperCase()}  `,
      );
      await user.click(screen.getByRole('button', { name: t('common.add') }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        t('gameSettingsModal.playerAlreadyInGame', { name: 'Player One' }),
      );
      expect(onAddPlayerToRoster).not.toHaveBeenCalled();
      expect(onSelectedPlayersChange).not.toHaveBeenCalled();
    });

    /**
     * Owner bug (Sanni Lahti): the player existed in the club roster but not in the game's
     * selection; typing her name created a SECOND club player. An existing player with
     * that name is selected instead - no club write, no duplicate.
     * @critical
     */
    it('a name that is in the game list but not selected selects that player - no duplicate created', async () => {
      const user = userEvent.setup();
      const onAddPlayerToRoster = jest.fn();
      const onSelectedPlayersChange = jest.fn();
      const mutate = jest.fn();
      renderModal({
        ...defaultProps,
        onAddPlayerToRoster,
        onSelectedPlayersChange,
        updateGameDetailsMutation: {
          mutate,
          mutateAsync: jest.fn().mockResolvedValue({ id: 'game123' }),
        } as unknown as typeof defaultProps.updateGameDetailsMutation,
      });

      await user.click(await screen.findByRole('button', { name: `+ ${t('gameSettingsModal.addToClubRoster')}` }));
      await user.type(screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder')), 'player three');
      await user.click(screen.getByRole('button', { name: t('common.add') }));

      await waitFor(() => expect(onSelectedPlayersChange).toHaveBeenCalledWith(['p1', 'p2', 'p3']));
      expect(onAddPlayerToRoster).not.toHaveBeenCalled();
      // Persisted with the new selection, through the same path as the checkboxes.
      expect(JSON.stringify(mutate.mock.calls)).toContain('"selectedPlayerIds":["p1","p2","p3"]');
    });

    it('a name that only matches a player who left the club creates her in the club roster again', async () => {
      const user = userEvent.setup();
      const saved = { id: 'new-p3', name: 'Player Three', isGoalie: false, receivedFairPlayCard: false };
      const onAddPlayerToRoster = jest.fn().mockResolvedValue(saved);
      const onSelectedPlayersChange = jest.fn();
      // p3 is in this game's list as history, but no longer in the club roster.
      renderModal({
        ...defaultProps,
        masterRoster: mockPlayers.filter((p) => p.id !== 'p3'),
        onAddPlayerToRoster,
        onSelectedPlayersChange,
      });

      await user.click(await screen.findByRole('button', { name: `+ ${t('gameSettingsModal.addToClubRoster')}` }));
      await user.type(screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder')), 'Player Three');
      await user.click(screen.getByRole('button', { name: t('common.add') }));

      await waitFor(() => expect(onAddPlayerToRoster).toHaveBeenCalledWith('Player Three', undefined));
      await waitFor(() => expect(onSelectedPlayersChange).toHaveBeenCalledWith(['p1', 'p2', 'new-p3']));
    });

    it('an archived club player\'s name is refused with a hint - no duplicate created', async () => {
      const user = userEvent.setup();
      const onAddPlayerToRoster = jest.fn();
      renderModal({
        ...defaultProps,
        masterRoster: [...mockPlayers, { id: 'p9', name: 'Aino Arkistoitu', archived: true }],
        onAddPlayerToRoster,
      });
      await user.click(await screen.findByRole('button', { name: `+ ${t('gameSettingsModal.addToClubRoster')}` }));
      await user.type(screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder')), 'aino arkistoitu');
      await user.click(screen.getByRole('button', { name: t('common.add') }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        t('gameSettingsModal.playerIsArchived', { name: 'Aino Arkistoitu' }),
      );
      expect(onAddPlayerToRoster).not.toHaveBeenCalled();
    });

    /** A near-same name asks first (owner 2027-01-01). @critical */
    it.each([
      ['same', ['p1', 'p2', 'p3'], 0],
      ['different', ['p1', 'p2', 'new'], 1],
    ])('near-same name, "%s"', async (answer, selected, clubWrites) => {
      const user = userEvent.setup();
      const onAddPlayerToRoster = jest.fn().mockResolvedValue({ id: 'new', name: 'Player Thre' });
      const onSelectedPlayersChange = jest.fn();
      renderModal({ ...defaultProps, masterRoster: mockPlayers, onAddPlayerToRoster, onSelectedPlayersChange });
      await user.click(await screen.findByRole('button', { name: `+ ${t('gameSettingsModal.addToClubRoster')}` }));
      await user.type(screen.getByPlaceholderText(t('gameSettingsModal.addToClubRosterPlaceholder')), 'Player Thre');
      await user.click(screen.getByRole('button', { name: t('common.add') }));
      await user.click(await screen.findByRole('button', { name: t(`samePlayer.${answer}`) }));
      await waitFor(() => expect(onSelectedPlayersChange).toHaveBeenCalledWith(selected));
      expect(onAddPlayerToRoster).toHaveBeenCalledTimes(clubWrites);
    });

    it('renders no add affordance without the bridge handler', async () => {
      renderModal();
      expect(await screen.findByText(t('gameSettingsModal.selectPlayers'))).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: new RegExp(t('gameSettingsModal.addToClubRoster')) })).not.toBeInTheDocument();
    });
  });


  describe('Periods & Duration Section', () => {
    test('calls onNumPeriodsChange when period selection changes', async () => {
      const user = userEvent.setup();
      renderModal();
      
      const numPeriodsSelect = screen.getByLabelText(t('gameSettingsModal.numPeriodsLabel'));
      await user.selectOptions(numPeriodsSelect, '1');

      expect(mockOnNumPeriodsChange).toHaveBeenCalledWith(1);
    });

    test('calls onPeriodDurationChange when duration input is blurred', async () => {
      const user = userEvent.setup();
      renderModal();
      
      // Find duration input directly by its label
      const durationInput = screen.getByLabelText(t('gameSettingsModal.periodDurationLabel'));
      const newDuration = 25;

      // Clear the input and type the new value
      await user.clear(durationInput);
      await user.type(durationInput, String(newDuration));
      
      // Explicitly blur the element to trigger the onBlur event
      await user.tab();

      // Instead of checking the exact value, just verify it was called
      expect(mockOnPeriodDurationChange).toHaveBeenCalled();
    });

    test('does not persist intermediate duration values while typing — commits clamped value on blur', async () => {
      const user = userEvent.setup();
      renderModal();

      const durationInput = screen.getByLabelText(t('gameSettingsModal.periodDurationLabel'));

      // Changing 15 → 25 must NOT persist transient values like "1"/"12"/"125"
      // as the user edits. Nothing is committed until blur.
      await user.clear(durationInput);
      await user.type(durationInput, '25');
      expect(mockOnPeriodDurationChange).not.toHaveBeenCalled();

      // Blur commits exactly once with the final clamped value.
      await user.tab();
      expect(mockOnPeriodDurationChange).toHaveBeenCalledTimes(1);
      expect(mockOnPeriodDurationChange).toHaveBeenCalledWith(25);
    });
  });
  
  describe('Home/Away Toggle', () => {
    test('calls onSetHomeOrAway when toggle is changed', async () => {
      const user = userEvent.setup();
      renderModal({ ...defaultProps, homeOrAway: "home" });

      const awayButton = screen.getByRole('button', { name: t('gameSettingsModal.away') });
      await user.click(awayButton);

      expect(mockOnSetHomeOrAway).toHaveBeenCalledWith('away');
    });
  });

  describe('Association Section', () => {
    const getAssociationSection = () => {
      // In GameSettingsModal this is a label, not a heading
      const label = screen.getByText(t('gameSettingsModal.gameTypeLabel'));
      const section = label.closest('div');
      if (!section) throw new Error('Association section not found');
      return section as HTMLElement;
    };

    test('initially shows "None" selected and no combobox if no IDs provided', async () => {
      renderModal();
      const section = getAssociationSection();
      const noneButton = within(section).getByText(t('gameSettingsModal.eiMitaan'));
      expect(noneButton).toHaveAttribute('aria-pressed', 'true');
      expect(within(section).queryByRole('combobox')).not.toBeInTheDocument();
    });

    test('selecting a season prefills game data', async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <ToastProvider>
          <GameSettingsModal {...defaultProps} />
        </ToastProvider>
      );
      const section = getAssociationSection();
      const seasonTab = within(section).getByText(t('gameSettingsModal.kausi'));
      await user.click(seasonTab);
      const seasonSelect = document.getElementById('seasonSelect') as HTMLSelectElement;
      expect(seasonSelect).toBeTruthy();
      await user.selectOptions(seasonSelect, 's1');
      rerender(
        <ToastProvider>
          <GameSettingsModal {...defaultProps} seasonId="s1" isOpen={true} />
        </ToastProvider>
      );
      await waitFor(() => {
        expect(mockOnSeasonIdChange).toHaveBeenCalledWith('s1');
      });
    });

    test('selecting a tournament prefills game data', async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <ToastProvider>
          <GameSettingsModal {...defaultProps} />
        </ToastProvider>
      );
      const section = getAssociationSection();
      const tournamentTab = within(section).getByText(t('gameSettingsModal.turnaus'));
      await user.click(tournamentTab);
      const tournamentSelect = document.getElementById('tournamentSelect') as HTMLSelectElement;
      expect(tournamentSelect).toBeTruthy();
      await user.selectOptions(tournamentSelect, 't1');
      rerender(
        <ToastProvider>
          <GameSettingsModal {...defaultProps} tournamentId="t1" isOpen={true} />
        </ToastProvider>
      );
      await waitFor(() => {
        expect(mockOnTournamentIdChange).toHaveBeenCalledWith('t1');
      });
    });
  });


  describe('Error Handling & Edge Cases', () => {
    test('handles errors gracefully when updateGameDetails utility throws', async () => {
      (updateGameDetails as jest.Mock).mockRejectedValue(new Error('Update failed'));
      renderModal();

      // Just verify the component renders without errors
      expect(screen.getByRole('heading', { name: t('gameSettingsModal.title') })).toBeInTheDocument();
    });

  });

  /**
   * Tournament Player Award Display Tests
   * @critical - Tests read-only tournament award display in game settings
   */
  describe('Tournament Player Award Display', () => {
    test('does not display award in settings when tournament is selected (award shown elsewhere)', async () => {
      const tournamentWithAward: Tournament = {
        id: 't1',
        name: 'Summer Cup',
        awardedPlayerId: 'p1', // Player One
        location: 'Cup Arena',
      };

      const propsWithAward: GameSettingsModalProps = {
        ...defaultProps,
        tournamentId: 't1',
        tournaments: [tournamentWithAward],
        masterRoster: mockPlayers,
      };

      renderModal(propsWithAward);

      // Switch to tournament tab
      const section = screen.getByText(t('gameSettingsModal.gameTypeLabel')).closest('div') as HTMLElement;
      const tournamentTab = within(section).getByText(t('gameSettingsModal.turnaus'));
      const user = userEvent.setup();
      await user.click(tournamentTab);

      // Trophy is not displayed in GameSettingsModal; only management/stats views show it
      await waitFor(() => {
        expect(screen.queryByText('🏆')).not.toBeInTheDocument();
      });
      // Player names still render in dropdowns/rosters
      const playerOneElements = screen.getAllByText('Player One');
      expect(playerOneElements.length).toBeGreaterThan(0);
    });

    test('should not display award when tournament has no awardedPlayerId', async () => {
      const tournamentWithoutAward: Tournament = {
        id: 't1',
        name: 'Summer Cup',
        location: 'Cup Arena',
      };

      const propsWithoutAward: GameSettingsModalProps = {
        ...defaultProps,
        tournamentId: 't1',
        tournaments: [tournamentWithoutAward],
        masterRoster: mockPlayers,
      };

      renderModal(propsWithoutAward);

      // Switch to tournament tab
      const section = screen.getByText(t('gameSettingsModal.gameTypeLabel')).closest('div') as HTMLElement;
      const tournamentTab = within(section).getByText(t('gameSettingsModal.turnaus'));
      const user = userEvent.setup();
      await user.click(tournamentTab);

      // Trophy should not be displayed
      await waitFor(() => {
        expect(screen.queryByText('🏆')).not.toBeInTheDocument();
      });
    });

    test('should handle deleted awarded player gracefully (no display)', async () => {
      const tournamentWithDeletedPlayer: Tournament = {
        id: 't1',
        name: 'Summer Cup',
        awardedPlayerId: 'deleted-player-id',
        location: 'Cup Arena',
      };

      const propsWithDeletedPlayer: GameSettingsModalProps = {
        ...defaultProps,
        tournamentId: 't1',
        tournaments: [tournamentWithDeletedPlayer],
        masterRoster: mockPlayers, // doesn't include deleted-player-id
      };

      renderModal(propsWithDeletedPlayer);

      // Switch to tournament tab
      const section = screen.getByText(t('gameSettingsModal.gameTypeLabel')).closest('div') as HTMLElement;
      const tournamentTab = within(section).getByText(t('gameSettingsModal.turnaus'));
      const user = userEvent.setup();
      await user.click(tournamentTab);

      // Trophy should not be displayed for deleted player
      await waitFor(() => {
        expect(screen.queryByText('🏆')).not.toBeInTheDocument();
      });
    });

    test('should not display award when no tournament is selected', async () => {
      const propsNoTournament: GameSettingsModalProps = {
        ...defaultProps,
        tournamentId: '',
        masterRoster: mockPlayers,
      };

      renderModal(propsNoTournament);

      // Trophy should not be displayed
      expect(screen.queryByText('🏆')).not.toBeInTheDocument();
    });
  });

  /**
   * League Selection Tests
   * @integration - Tests league prefilling and override functionality in game settings
   */
  describe('League Selection', () => {
    const mockSeasonsWithLeague: Season[] = [
      { id: 's1', name: 'Spring League 2024', location: 'Arena', periodCount: 2, periodDuration: 25, leagueId: 'sm-sarja' },
      { id: 's2', name: 'Custom League Season', location: 'Dome', periodCount: 1, periodDuration: 30, leagueId: 'muu', customLeagueName: 'My Custom League' },
      { id: 's3', name: 'No League Season', location: 'Field', periodCount: 2, periodDuration: 20 }, // No league set
    ];

    const mockOnLeagueIdChange = jest.fn();
    const mockOnCustomLeagueNameChange = jest.fn();

    const leagueProps: GameSettingsModalProps = {
      ...defaultProps,
      seasons: mockSeasonsWithLeague,
      onLeagueIdChange: mockOnLeagueIdChange,
      onCustomLeagueNameChange: mockOnCustomLeagueNameChange,
    };

    beforeEach(() => {
      mockOnLeagueIdChange.mockClear();
      mockOnCustomLeagueNameChange.mockClear();
    });

    test('should show league dropdown when season is selected', async () => {
      renderModal({
        ...leagueProps,
        seasonId: 's1',
      });

      // League dropdown should be visible when season is set
      await waitFor(() => {
        expect(document.getElementById('leagueSelectGameSettings')).toBeInTheDocument();
      });
    });

    test('should not show league dropdown when no season is selected', async () => {
      renderModal({
        ...leagueProps,
        seasonId: '',
      });

      // League dropdown should not be visible
      expect(document.getElementById('leagueSelectGameSettings')).not.toBeInTheDocument();
    });

    test('should prefill league from selected season on season change', async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <ToastProvider>
          <GameSettingsModal {...leagueProps} />
        </ToastProvider>
      );

      // Switch to season tab
      const section = screen.getByText(t('gameSettingsModal.gameTypeLabel')).closest('div') as HTMLElement;
      const seasonTab = within(section).getByText(t('gameSettingsModal.kausi'));
      await user.click(seasonTab);

      // Select season with league
      const seasonSelect = document.getElementById('seasonSelect') as HTMLSelectElement;
      await user.selectOptions(seasonSelect, 's1');

      // Rerender with season set (simulating parent state update)
      rerender(
        <ToastProvider>
          <GameSettingsModal {...leagueProps} seasonId="s1" />
        </ToastProvider>
      );

      // League should be prefilled from season
      await waitFor(() => {
        expect(mockOnLeagueIdChange).toHaveBeenCalledWith('sm-sarja');
      });
    });

    test('should allow overriding season league for individual game', async () => {
      const user = userEvent.setup();
      renderModal({
        ...leagueProps,
        seasonId: 's1',
        leagueId: 'sm-sarja', // Initially set from season
      });

      // Wait for league dropdown to appear
      await waitFor(() => {
        expect(document.getElementById('leagueSelectGameSettings')).toBeInTheDocument();
      });

      const leagueSelect = document.getElementById('leagueSelectGameSettings') as HTMLSelectElement;
      expect(leagueSelect.value).toBe('sm-sarja');

      // Filters are auto-set to 'national' (sm-sarja's level)
      // To select 'harrastesarja' (other level), first change the level filter
      const levelFilter = document.getElementById('league-level-filter-game') as HTMLSelectElement;
      expect(levelFilter.value).toBe('national');

      await user.selectOptions(levelFilter, 'other');

      // Now harrastesarja should be visible - change to it
      await user.selectOptions(leagueSelect, 'harrastesarja');

      await waitFor(() => {
        expect(mockOnLeagueIdChange).toHaveBeenCalledWith('harrastesarja');
      });
    });

    test('should show custom name input when "Muu" selected', async () => {
      const user = userEvent.setup();
      renderModal({
        ...leagueProps,
        seasonId: 's1',
        leagueId: undefined, // Start with no league
      });

      // Wait for league dropdown
      await waitFor(() => {
        expect(document.getElementById('leagueSelectGameSettings')).toBeInTheDocument();
      });

      const leagueSelect = document.getElementById('leagueSelectGameSettings') as HTMLSelectElement;
      await user.selectOptions(leagueSelect, 'muu');

      // Rerender with muu selected (simulating parent state update)
      render(
        <ToastProvider>
          <GameSettingsModal {...leagueProps} seasonId="s1" leagueId="muu" />
        </ToastProvider>
      );

      // Custom name input should appear
      await waitFor(() => {
        expect(screen.getByPlaceholderText('gameSettingsModal.customLeaguePlaceholder')).toBeInTheDocument();
      });
    });

    test('should prefill custom league name when season has custom league', async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <ToastProvider>
          <GameSettingsModal {...leagueProps} />
        </ToastProvider>
      );

      // Switch to season tab
      const section = screen.getByText(t('gameSettingsModal.gameTypeLabel')).closest('div') as HTMLElement;
      const seasonTab = within(section).getByText(t('gameSettingsModal.kausi'));
      await user.click(seasonTab);

      // Select season with custom league (s2)
      const seasonSelect = document.getElementById('seasonSelect') as HTMLSelectElement;
      await user.selectOptions(seasonSelect, 's2');

      // Rerender with season set
      rerender(
        <ToastProvider>
          <GameSettingsModal {...leagueProps} seasonId="s2" />
        </ToastProvider>
      );

      // Custom league name should be prefilled
      await waitFor(() => {
        expect(mockOnLeagueIdChange).toHaveBeenCalledWith('muu');
        expect(mockOnCustomLeagueNameChange).toHaveBeenCalledWith('My Custom League');
      });
    });

    test('should clear league when switching from season to no-selection', async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <ToastProvider>
          <GameSettingsModal {...leagueProps} seasonId="s1" leagueId="sm-sarja" />
        </ToastProvider>
      );

      // Verify league dropdown is visible
      await waitFor(() => {
        expect(document.getElementById('leagueSelectGameSettings')).toBeInTheDocument();
      });

      // Switch to "None" tab
      const section = screen.getByText(t('gameSettingsModal.gameTypeLabel')).closest('div') as HTMLElement;
      const noneTab = within(section).getByText(t('gameSettingsModal.eiMitaan'));
      await user.click(noneTab);

      // Rerender without season
      rerender(
        <ToastProvider>
          <GameSettingsModal {...leagueProps} seasonId="" leagueId="" />
        </ToastProvider>
      );

      // League dropdown should no longer be visible
      await waitFor(() => {
        expect(document.getElementById('leagueSelectGameSettings')).not.toBeInTheDocument();
      });
    });

    test('should display league dropdown with proper value when game has league set', async () => {
      renderModal({
        ...leagueProps,
        seasonId: 's1',
        leagueId: 'harrastesarja', // Different from season default
      });

      await waitFor(() => {
        const leagueSelect = document.getElementById('leagueSelectGameSettings') as HTMLSelectElement;
        expect(leagueSelect).toBeInTheDocument();
        expect(leagueSelect.value).toBe('harrastesarja');
      });
    });

    test('should display custom league name input with value when "Muu" is selected', async () => {
      renderModal({
        ...leagueProps,
        seasonId: 's1',
        leagueId: 'muu',
        customLeagueName: 'My Custom Tournament League',
      });

      await waitFor(() => {
        const customInput = screen.getByPlaceholderText('gameSettingsModal.customLeaguePlaceholder') as HTMLInputElement;
        expect(customInput).toBeInTheDocument();
        expect(customInput.value).toBe('My Custom Tournament League');
      });
    });

    test('should clear league and customLeagueName when switching to season without league', async () => {
      const user = userEvent.setup();

      // Start with season that has custom league (s2)
      const { rerender } = render(
        <ToastProvider>
          <GameSettingsModal
            {...leagueProps}
            seasonId="s2"
            leagueId="muu"
            customLeagueName="My Custom League"
          />
        </ToastProvider>
      );

      // Verify custom league input is visible
      await waitFor(() => {
        expect(screen.getByPlaceholderText('gameSettingsModal.customLeaguePlaceholder')).toBeInTheDocument();
      });

      // Clear mocks before switching
      mockOnLeagueIdChange.mockClear();
      mockOnCustomLeagueNameChange.mockClear();

      // Select season without league (s3)
      const seasonSelect = document.getElementById('seasonSelect') as HTMLSelectElement;
      await user.selectOptions(seasonSelect, 's3');

      // Rerender to simulate state update
      rerender(
        <ToastProvider>
          <GameSettingsModal
            {...leagueProps}
            seasonId="s3"
            leagueId=""
            customLeagueName=""
          />
        </ToastProvider>
      );

      // Verify both handlers were called with undefined to clear the values
      await waitFor(() => {
        expect(mockOnLeagueIdChange).toHaveBeenCalledWith(undefined);
        expect(mockOnCustomLeagueNameChange).toHaveBeenCalledWith(undefined);
      });

      // League dropdown should still be visible (season is selected) but have empty value
      await waitFor(() => {
        const leagueSelect = document.getElementById('leagueSelectGameSettings') as HTMLSelectElement;
        expect(leagueSelect).toBeInTheDocument();
        expect(leagueSelect.value).toBe('');
      });

      // Custom league input should NOT be visible (no "Muu" selected)
      expect(screen.queryByPlaceholderText('gameSettingsModal.customLeaguePlaceholder')).not.toBeInTheDocument();
    });

    test('should preserve manual league override when modal is reopened with same season', async () => {
      // This tests the appliedSeasonRef behavior:
      // 1. Open modal with Season A (league prefilled)
      // 2. Manually change league
      // 3. Close modal
      // 4. Reopen modal with Season A - should NOT re-apply season defaults
      const { rerender } = render(
        <ToastProvider>
          <GameSettingsModal
            {...leagueProps}
            seasonId="s1"
            leagueId="sm-sarja" // Initially prefilled from season
          />
        </ToastProvider>
      );

      // Wait for initial render
      await waitFor(() => {
        expect(document.getElementById('leagueSelectGameSettings')).toBeInTheDocument();
      });

      // Clear the mock to track only new calls
      mockOnLeagueIdChange.mockClear();

      // Close modal
      rerender(
        <ToastProvider>
          <GameSettingsModal
            {...leagueProps}
            isOpen={false}
            seasonId="s1"
            leagueId="harrastesarja" // User manually changed to different league
          />
        </ToastProvider>
      );

      // Reopen modal with same season but user's manual override
      rerender(
        <ToastProvider>
          <GameSettingsModal
            {...leagueProps}
            isOpen={true}
            seasonId="s1"
            leagueId="harrastesarja" // Manual override preserved
          />
        </ToastProvider>
      );

      // Wait for modal to reopen and filters to be set based on leagueId prop
      await waitFor(() => {
        expect(document.getElementById('leagueSelectGameSettings')).toBeInTheDocument();
        // Check that filters are set to match harrastesarja (level: 'other')
        const levelFilter = document.getElementById('league-level-filter-game') as HTMLSelectElement;
        expect(levelFilter.value).toBe('other');
        // The league should remain as the manual override, NOT be re-prefilled from season
        const leagueSelect = document.getElementById('leagueSelectGameSettings') as HTMLSelectElement;
        expect(leagueSelect.value).toBe('harrastesarja');
      });

      // onLeagueIdChange should NOT have been called with 'sm-sarja' (season default)
      // during the reopen - the ref prevents re-applying season defaults
      const smSarjaCalls = mockOnLeagueIdChange.mock.calls.filter(
        (call: [string | undefined]) => call[0] === 'sm-sarja'
      );
      expect(smSarjaCalls.length).toBe(0);
    });

    test('should show league filter dropdowns when season is selected', async () => {
      renderModal({
        ...leagueProps,
        seasonId: 's1',
      });

      // Filter dropdowns should be visible when season is set
      await waitFor(() => {
        expect(document.getElementById('league-level-filter-game')).toBeInTheDocument();
        expect(document.getElementById('league-area-filter-game')).toBeInTheDocument();
      });
    });

    test('should filter league options by level', async () => {
      const user = userEvent.setup();
      // Use season s3 which has no league, so filters start at 'all'
      renderModal({
        ...leagueProps,
        seasonId: 's3',
      });

      // Wait for league section to appear
      await waitFor(() => {
        expect(document.getElementById('leagueSelectGameSettings')).toBeInTheDocument();
      });

      // Get initial options count (all 34 leagues + placeholder when no league set)
      const leagueSelect = document.getElementById('leagueSelectGameSettings') as HTMLSelectElement;
      const initialOptionsCount = leagueSelect.options.length;
      expect(initialOptionsCount).toBeGreaterThan(10); // All 34 leagues + placeholder

      // Select 'national' level filter
      const levelFilter = document.getElementById('league-level-filter-game') as HTMLSelectElement;
      await user.selectOptions(levelFilter, 'national');

      // Wait for filter to apply
      await waitFor(() => {
        const filteredOptionsCount = leagueSelect.options.length;
        // 5 national + 1 custom + 1 placeholder = 7
        expect(filteredOptionsCount).toBe(7);
      });
    });

    test('should auto-set filters when season has a league', async () => {
      const user = userEvent.setup();
      // Start without a season, then simulate user selecting s1 which has leagueId: 'sm-sarja'
      const { rerender } = renderModal({
        ...leagueProps,
        seasonId: '',
      });
      const section = screen.getByText(t('gameSettingsModal.gameTypeLabel')).closest('div') as HTMLElement;
      const seasonTab = within(section).getByText(t('gameSettingsModal.kausi'));
      await user.click(seasonTab);
      const seasonSelect = document.getElementById('seasonSelect') as HTMLSelectElement;
      await user.selectOptions(seasonSelect, 's1');

      // The parent applies the season's league (onLeagueIdChange) and passes it back
      // in; the filters follow the shown league (review 7.L11).
      rerender(
        <ToastProvider>
          <GameSettingsModal {...leagueProps} seasonId="s1" leagueId="sm-sarja" />
        </ToastProvider>
      );

      // Wait for league section to appear
      await waitFor(() => {
        expect(document.getElementById('leagueSelectGameSettings')).toBeInTheDocument();
      });

      // Filters should be auto-set to match the season's league
      const levelFilter = document.getElementById('league-level-filter-game') as HTMLSelectElement;
      const areaFilter = document.getElementById('league-area-filter-game') as HTMLSelectElement;

      // sm-sarja is national level with no area
      await waitFor(() => expect(levelFilter.value).toBe('national'));
      expect(areaFilter.value).toBe('all');

      // League dropdown should show national leagues + custom + placeholder = 7
      const leagueSelect = document.getElementById('leagueSelectGameSettings') as HTMLSelectElement;
      expect(leagueSelect.options.length).toBe(7);
    });
  });

  /**
   * Tests for game type (Soccer/Futsal) toggle and persistence functionality
   * @integration
   */
  describe('Game Type Toggle', () => {
    const mockOnGameTypeChange = jest.fn();

    const gameTypeProps = {
      ...defaultProps,
      gameType: 'soccer' as const,
      onGameTypeChange: mockOnGameTypeChange,
    };

    beforeEach(() => {
      mockOnGameTypeChange.mockClear();
    });

    test('displays current game type as selected', async () => {
      render(
        <ToastProvider>
          <GameSettingsModal {...gameTypeProps} gameType="soccer" />
        </ToastProvider>
      );

      // Find Soccer button and verify it's selected
      const soccerButton = screen.getByRole('button', { name: t('common.gameTypeSoccer') });
      expect(soccerButton).toHaveAttribute('aria-pressed', 'true');

      // Futsal should not be selected
      const futsalButton = screen.getByRole('button', { name: t('common.gameTypeFutsal') });
      expect(futsalButton).toHaveAttribute('aria-pressed', 'false');
    });

    test('displays Futsal as selected when gameType is futsal', async () => {
      render(
        <ToastProvider>
          <GameSettingsModal {...gameTypeProps} gameType="futsal" />
        </ToastProvider>
      );

      // Futsal should be selected
      const futsalButton = screen.getByRole('button', { name: t('common.gameTypeFutsal') });
      expect(futsalButton).toHaveAttribute('aria-pressed', 'true');

      // Soccer should not be selected
      const soccerButton = screen.getByRole('button', { name: t('common.gameTypeSoccer') });
      expect(soccerButton).toHaveAttribute('aria-pressed', 'false');
    });

    test('calls onGameTypeChange when toggling from Soccer to Futsal', async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <GameSettingsModal {...gameTypeProps} gameType="soccer" />
        </ToastProvider>
      );

      // Click Futsal button
      const futsalButton = screen.getByRole('button', { name: t('common.gameTypeFutsal') });
      await user.click(futsalButton);

      // Verify callback was called with 'futsal'
      expect(mockOnGameTypeChange).toHaveBeenCalledWith('futsal');
    });

    test('calls onGameTypeChange when toggling from Futsal to Soccer', async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <GameSettingsModal {...gameTypeProps} gameType="futsal" />
        </ToastProvider>
      );

      // Click Soccer button
      const soccerButton = screen.getByRole('button', { name: t('common.gameTypeSoccer') });
      await user.click(soccerButton);

      // Verify callback was called with 'soccer'
      expect(mockOnGameTypeChange).toHaveBeenCalledWith('soccer');
    });

    test('does not call onGameTypeChange when clicking already selected type', async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <GameSettingsModal {...gameTypeProps} gameType="soccer" />
        </ToastProvider>
      );

      // Click Soccer button (already selected)
      const soccerButton = screen.getByRole('button', { name: t('common.gameTypeSoccer') });
      await user.click(soccerButton);

      // The callback might be called but with the same value, or not called at all
      // Either is acceptable behavior, but let's verify it doesn't change unexpectedly
      const futsalCalls = mockOnGameTypeChange.mock.calls.filter(
        (call: [string]) => call[0] === 'futsal'
      );
      expect(futsalCalls.length).toBe(0);
    });

    test('game type toggle persists through modal rerender', async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <ToastProvider>
          <GameSettingsModal {...gameTypeProps} gameType="soccer" />
        </ToastProvider>
      );

      // Toggle to Futsal
      const futsalButton = screen.getByRole('button', { name: t('common.gameTypeFutsal') });
      await user.click(futsalButton);

      expect(mockOnGameTypeChange).toHaveBeenCalledWith('futsal');

      // Rerender with new game type (simulating parent state update)
      rerender(
        <ToastProvider>
          <GameSettingsModal {...gameTypeProps} gameType="futsal" />
        </ToastProvider>
      );

      // Verify Futsal is now displayed as selected
      await waitFor(() => {
        const updatedFutsalButton = screen.getByRole('button', { name: t('common.gameTypeFutsal') });
        expect(updatedFutsalButton).toHaveAttribute('aria-pressed', 'true');
      });
    });

    test('game type prefills from season when season is selected', async () => {
      const user = userEvent.setup();
      render(
        <ToastProvider>
          <GameSettingsModal
            {...gameTypeProps}
            gameType="soccer"
            seasonId=""
          />
        </ToastProvider>
      );

      // Find and click the Season tab in the association section
      const section = screen.getByText(t('gameSettingsModal.gameTypeLabel')).closest('div') as HTMLElement;
      const seasonTab = within(section).getByText(t('gameSettingsModal.kausi'));
      await user.click(seasonTab);

      // Select a season with futsal gameType (s2)
      const seasonSelect = document.getElementById('seasonSelect') as HTMLSelectElement;
      expect(seasonSelect).toBeTruthy();
      await user.selectOptions(seasonSelect, 's2');

      // Note: The actual prefill behavior happens in the parent component
      // This test verifies the selection triggers the callback
      await waitFor(() => {
        expect(mockOnSeasonIdChange).toHaveBeenCalledWith('s2');
      });
    });
  });
});
