import React from 'react';
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SeasonDetailsModal from './SeasonDetailsModal';
import { QueryClient, QueryClientProvider, UseMutationResult } from '@tanstack/react-query';
import { Season } from '@/types';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
    },
  },
});

// Mock useDataStore for user-scoped storage
jest.mock('@/utils/seasons', () => ({ getSeasons: jest.fn().mockResolvedValue([]) }));
let mockSavedGames: Record<string, Record<string, unknown>> = {};
const mockSaveGame = jest.fn(async (_id: string, game: unknown) => game);
jest.mock('@/utils/savedGames', () => ({
  getSavedGames: jest.fn(async () => mockSavedGames),
  getGame: jest.fn(async (id: string) => mockSavedGames[id] ?? null),
  saveGame: (id: string, game: unknown) => mockSaveGame(id, game),
}));

jest.mock('@/hooks/useDataStore', () => ({
  useDataStore: () => ({
    userId: 'test-user-123',
    getStore: jest.fn(),
    isUserScoped: true,
  }),
}));

const mockMutation = () => ({
  mutate: jest.fn((data, options) => {
    // Simulate successful mutation by calling onSuccess with the data (non-null)
    if (options?.onSuccess) {
      options.onSuccess(data);
    }
  }),
  isPending: false,
});

const mockSeason: Season = {
  id: 's1',
  name: 'Spring Season 2024',
  location: 'Main Stadium',
  ageGroup: 'U10',
  periodCount: 2,
  periodDuration: 20,
  startDate: '2024-03-01',
  endDate: '2024-06-01',
  notes: 'Main season notes',
  color: '#3B82F6',
  badge: '⭐',
  archived: false,
};

const defaultProps = {
  isOpen: true,
  onClose: jest.fn(),
  mode: 'edit' as const,
  season: mockSeason,
  updateSeasonMutation: mockMutation() as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
  stats: { games: 15, goals: 42 },
};

const renderWithProviders = (props: Partial<typeof defaultProps> = {}) => {
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <SeasonDetailsModal {...defaultProps} {...props} />
      </I18nextProvider>
    </QueryClientProvider>
  );
};

describe('SeasonDetailsModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The modal now registers with the module-level hardware-back stack; reset
    // it between tests so pushed sentinels/entries don't leak across cases.
    jest.requireActual('@/hooks/useModalHardwareBack').__resetModalHardwareBackForTests();
  });

  /**
   * The club season always resolves (stored dates, else the default), so the
   * form never warns that the season dates are missing - even when the coach
   * has never configured them.
   * @edge-case
   */
  it('shows no "season dates not configured" warning when only the default club season exists', async () => {
    const { queryKeys } = jest.requireActual('@/config/queryKeys');
    const { DEFAULT_APP_SETTINGS } = jest.requireActual('@/types/settings');
    queryClient.setQueryData([...queryKeys.settings.detail(), 'test-user-123'], {
      ...DEFAULT_APP_SETTINGS,
      hasConfiguredSeasonDates: false,
    });
    await act(async () => {
      renderWithProviders();
    });
    expect(screen.queryByText(/Season dates not configured|Seurakauden päivämääriä ei ole määritetty/)).not.toBeInTheDocument();
    queryClient.removeQueries();
  });

  it('renders season details when open', async () => {
    await act(async () => {
      renderWithProviders();
    });

    expect(screen.getByDisplayValue('Spring Season 2024')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Main Stadium')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Main season notes')).toBeInTheDocument();
  });

  it('does not render when isOpen is false', () => {
    renderWithProviders({ isOpen: false });

    expect(screen.queryByDisplayValue('Spring Season 2024')).not.toBeInTheDocument();
  });

  it('calls onClose when Cancel button is clicked', async () => {
    const onClose = jest.fn();
    const user = userEvent.setup();

    await act(async () => {
      renderWithProviders({ onClose });
    });

    const cancelButton = screen.getByRole('button', { name: i18n.t('common.cancel', 'Cancel') });
    await user.click(cancelButton);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cancels via hardware back (Android, where the header X is hidden)', async () => {
    // The nested dialog registers with the hardware-back stack so Android's back
    // button cancels IT, instead of falling through to the parent manager's
    // sentinel and closing the whole manager (discarding the edit).
    const { __resetModalHardwareBackForTests } = jest.requireActual('@/hooks/useModalHardwareBack');
    __resetModalHardwareBackForTests();
    const onClose = jest.fn();

    await act(async () => {
      renderWithProviders({ onClose });
    });

    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('allows editing season name', async () => {
    const user = userEvent.setup();

    await act(async () => {
      renderWithProviders();
    });

    const nameInput = screen.getByDisplayValue('Spring Season 2024');
    await user.clear(nameInput);
    await user.type(nameInput, 'Updated Season Name');

    expect(screen.getByDisplayValue('Updated Season Name')).toBeInTheDocument();
  });

  /**
   * Finnish shows P12 / T12 by the gender chosen in the form; what is saved is
   * always "U12" (validation and sync accept nothing else).
   * @critical
   */
  it('Finnish: the age group options follow the gender, the saved value stays U12', async () => {
    const user = userEvent.setup();
    const updateSeasonMutation = mockMutation();
    await act(async () => { await i18n.changeLanguage('fi'); });
    try {
      await act(async () => {
        renderWithProviders({ updateSeasonMutation: updateSeasonMutation as unknown as typeof defaultProps.updateSeasonMutation });
      });
      const select = screen.getByLabelText('Ikäluokka') as HTMLSelectElement;
      const shown = () => select.options[select.selectedIndex].text;
      await user.selectOptions(select, 'U12');
      expect(shown()).toBe('U12');
      await user.click(screen.getByRole('button', { name: 'Pojat' }));
      expect(shown()).toBe('P12');
      await user.click(screen.getByRole('button', { name: 'Tytöt' }));
      expect(shown()).toBe('T12');
      expect(select.value).toBe('U12');
      await user.click(screen.getByRole('button', { name: 'Tallenna' }));
      await waitFor(() => expect(updateSeasonMutation.mutate).toHaveBeenCalled());
      expect(updateSeasonMutation.mutate.mock.calls[0][0]).toMatchObject({ ageGroup: 'U12', gender: 'girls' });
    } finally {
      await act(async () => { await i18n.changeLanguage('en'); });
    }
  });

  it('allows editing all season fields', async () => {
    const user = userEvent.setup();

    await act(async () => {
      renderWithProviders();
    });

    // Edit location
    const locationInput = screen.getByDisplayValue('Main Stadium');
    await user.clear(locationInput);
    await user.type(locationInput, 'New Stadium');

    // Edit age group
    const ageGroupSelect = screen.getByDisplayValue('U10');
    await user.selectOptions(ageGroupSelect, 'U12');

    // Edit period count
    const periodCountInput = screen.getByDisplayValue('2');
    await user.clear(periodCountInput);
    await user.type(periodCountInput, '1');

    // Edit notes
    const notesTextarea = screen.getByDisplayValue('Main season notes');
    await user.clear(notesTextarea);
    await user.type(notesTextarea, 'Updated notes');

    expect(screen.getByDisplayValue('New Stadium')).toBeInTheDocument();
    expect(screen.getByDisplayValue('U12')).toBeInTheDocument();
    expect(screen.getByDisplayValue('1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Updated notes')).toBeInTheDocument();
  });

  it('saves changes when Save button is clicked', async () => {
    const updateMutation = mockMutation();
    const onClose = jest.fn();
    const user = userEvent.setup();

    await act(async () => {
      renderWithProviders({
        updateSeasonMutation: updateMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        onClose,
      });
    });

    // Edit the name
    const nameInput = screen.getByDisplayValue('Spring Season 2024');
    await user.clear(nameInput);
    await user.type(nameInput, 'Updated Season');

    // Click save
    const saveButton = screen.getByRole('button', { name: i18n.t('common.save', 'Save') });
    await user.click(saveButton);

    expect(updateMutation.mutate).toHaveBeenCalled();
    const [[firstArg]] = (updateMutation.mutate as jest.Mock).mock.calls;
    expect(firstArg).toMatchObject({
      id: 's1',
      name: 'Updated Season',
      location: 'Main Stadium',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables Save button when name is empty', async () => {
    const user = userEvent.setup();

    await act(async () => {
      renderWithProviders();
    });

    const nameInput = screen.getByDisplayValue('Spring Season 2024');
    await user.clear(nameInput);

    const saveButton = screen.getByRole('button', { name: i18n.t('common.save', 'Save') });
    expect(saveButton).toBeDisabled();
  });

  it('handles archived toggle', async () => {
    const user = userEvent.setup();

    await act(async () => {
      renderWithProviders();
    });

    // The archived setting is a switch (role=switch, aria-checked), not a checkbox.
    const archivedToggle = screen.getByRole('switch', { name: i18n.t('seasonDetailsModal.archivedLabel', 'Archived') });
    expect(archivedToggle).toHaveAttribute('aria-checked', 'false');

    await user.click(archivedToggle);
    expect(archivedToggle).toHaveAttribute('aria-checked', 'true');
  });

  it('handles date inputs correctly', async () => {
    const user = userEvent.setup();

    await act(async () => {
      renderWithProviders();
    });

    const startDateInput = screen.getByDisplayValue('2024-03-01');
    await user.clear(startDateInput);
    await user.type(startDateInput, '2024-04-01');

    const endDateInput = screen.getByDisplayValue('2024-06-01');
    await user.clear(endDateInput);
    await user.type(endDateInput, '2024-07-01');

    expect(screen.getByDisplayValue('2024-04-01')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2024-07-01')).toBeInTheDocument();
  });

  it('clamps an out-of-range period count to the allowed range when saving', async () => {
    const updateMutation = mockMutation();
    const user = userEvent.setup();

    await act(async () => {
      renderWithProviders({
        updateSeasonMutation: updateMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
      });
    });

    // Type an out-of-range period count (only 1 or 2 are valid)
    const periodCountInput = screen.getByDisplayValue('2');
    await user.clear(periodCountInput);
    // Emptied, the field stays empty - it is not turned into 0 while typing.
    expect(periodCountInput).toHaveValue('');
    await user.type(periodCountInput, '3');

    // Click save (leaving the field clamps it to the allowed range, visibly)
    const saveButton = screen.getByRole('button', { name: i18n.t('common.save', 'Save') });
    await user.click(saveButton);
    expect(periodCountInput).toHaveValue('2');

    expect(updateMutation.mutate).toHaveBeenCalled();
    const [[firstArg]] = (updateMutation.mutate as jest.Mock).mock.calls;
    expect(firstArg).toMatchObject({
      periodCount: 2,
    });
  });

  it('does not render when season is null', () => {
    renderWithProviders({ season: undefined });

    expect(screen.queryByDisplayValue('Spring Season 2024')).not.toBeInTheDocument();
  });

  it('initializes form with season data when season changes', async () => {
    const { rerender } = renderWithProviders();

    const newSeason: Season = {
      id: 's2',
      name: 'Winter Season 2024',
      location: 'Ice Arena',
      ageGroup: 'U14',
      periodCount: 1,
      periodDuration: 25,
      archived: true,
    };

    await act(async () => {
      rerender(
        <QueryClientProvider client={queryClient}>
          <I18nextProvider i18n={i18n}>
            <SeasonDetailsModal
              {...defaultProps}
              season={newSeason}
            />
          </I18nextProvider>
        </QueryClientProvider>
      );
    });

    expect(screen.getByDisplayValue('Winter Season 2024')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Ice Arena')).toBeInTheDocument();
    expect(screen.getByDisplayValue('U14')).toBeInTheDocument();
    expect(screen.getByDisplayValue('1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('25')).toBeInTheDocument();
  });

  describe('League Selection', () => {
    it('renders league dropdown with Finnish youth leagues', async () => {
      await act(async () => {
        renderWithProviders();
      });

      // Find the league dropdown by label
      const leagueLabel = screen.getByText(i18n.t('seasonDetailsModal.leagueLabel', 'League'));
      expect(leagueLabel).toBeInTheDocument();

      // Check some league options are present
      expect(screen.getByText('Valtakunnallinen SM-sarja')).toBeInTheDocument();
      expect(screen.getByText('Harrastesarja (Palloliitto)')).toBeInTheDocument();
      expect(screen.getByText('Muu (vapaa kuvaus)')).toBeInTheDocument();
    });

    it('shows custom league input when "Muu" is selected', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Custom league input should not be visible initially
      expect(screen.queryByPlaceholderText(i18n.t('seasonDetailsModal.customLeaguePlaceholder', 'Enter league name'))).not.toBeInTheDocument();

      // Select "Muu (vapaa kuvaus)" - find select by ID
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      await user.selectOptions(leagueSelect, 'muu');

      // Custom league input should now be visible
      expect(screen.getByPlaceholderText(i18n.t('seasonDetailsModal.customLeaguePlaceholder', 'Enter league name'))).toBeInTheDocument();
    });

    it('clears custom league name when switching from "Muu" to another league', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Find select by ID
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;

      // Select "Muu" and enter custom name
      await user.selectOptions(leagueSelect, 'muu');

      const customInput = screen.getByPlaceholderText(i18n.t('seasonDetailsModal.customLeaguePlaceholder', 'Enter league name'));
      await user.type(customInput, 'My Custom League');
      expect(customInput).toHaveValue('My Custom League');

      // Switch to a different league
      await user.selectOptions(leagueSelect, 'sm-sarja');

      // Custom input should be hidden
      expect(screen.queryByPlaceholderText(i18n.t('seasonDetailsModal.customLeaguePlaceholder', 'Enter league name'))).not.toBeInTheDocument();
    });

    it('saves leagueId when league is selected', async () => {
      const updateMutation = mockMutation();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          updateSeasonMutation: updateMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        });
      });

      // Find select by ID
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;

      // Select a league
      await user.selectOptions(leagueSelect, 'sm-sarja');

      // Click save
      const saveButton = screen.getByRole('button', { name: i18n.t('common.save', 'Save') });
      await user.click(saveButton);

      expect(updateMutation.mutate).toHaveBeenCalled();
      const [[firstArg]] = (updateMutation.mutate as jest.Mock).mock.calls;
      expect(firstArg).toMatchObject({
        leagueId: 'sm-sarja',
        customLeagueName: undefined, // Verify cleanup logic clears custom name
      });
    });

    it('saves customLeagueName when "Muu" is selected', async () => {
      const updateMutation = mockMutation();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          updateSeasonMutation: updateMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        });
      });

      // Find select by ID
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;

      // Select "Muu" and enter custom name
      await user.selectOptions(leagueSelect, 'muu');

      const customInput = screen.getByPlaceholderText(i18n.t('seasonDetailsModal.customLeaguePlaceholder', 'Enter league name'));
      await user.type(customInput, 'Custom Youth League');

      // Click save
      const saveButton = screen.getByRole('button', { name: i18n.t('common.save', 'Save') });
      await user.click(saveButton);

      expect(updateMutation.mutate).toHaveBeenCalled();
      const [[firstArg]] = (updateMutation.mutate as jest.Mock).mock.calls;
      expect(firstArg).toMatchObject({
        leagueId: 'muu',
        customLeagueName: 'Custom Youth League',
      });
    });

    it('loads existing leagueId when editing season with league', async () => {
      const seasonWithLeague: Season = {
        ...mockSeason,
        leagueId: 'harrastesarja',
      };

      await act(async () => {
        renderWithProviders({ season: seasonWithLeague });
      });

      // Find select by ID and verify value
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      expect(leagueSelect.value).toBe('harrastesarja');
    });

    it('loads existing customLeagueName when editing season with custom league', async () => {
      const seasonWithCustomLeague: Season = {
        ...mockSeason,
        leagueId: 'muu',
        customLeagueName: 'My Special League',
      };

      await act(async () => {
        renderWithProviders({ season: seasonWithCustomLeague });
      });

      // Find select by ID and verify value is "muu"
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      expect(leagueSelect.value).toBe('muu');

      // Custom name input should be visible and populated
      const customInput = screen.getByDisplayValue('My Special League');
      expect(customInput).toBeInTheDocument();
    });

    it('shows error when "Muu" is selected but custom name is empty', async () => {
      const updateMutation = mockMutation();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          updateSeasonMutation: updateMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        });
      });

      // Find and select "Muu" league
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      await user.selectOptions(leagueSelect, 'muu');

      // Don't enter any custom league name - leave it empty

      // Click save
      const saveButton = screen.getByRole('button', { name: i18n.t('common.save', 'Save') });
      await user.click(saveButton);

      // Should show error and NOT call mutation
      expect(screen.getByText(i18n.t('seasonDetailsModal.errors.customLeagueRequired', 'Please enter a custom league name or select a different league.'))).toBeInTheDocument();
      expect(updateMutation.mutate).not.toHaveBeenCalled();
    });

    it('shows error when custom league name is too short (1 character)', async () => {
      const updateMutation = mockMutation();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          updateSeasonMutation: updateMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        });
      });

      // Find and select "Muu" league
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      await user.selectOptions(leagueSelect, 'muu');

      // Enter only 1 character (too short)
      const customInput = screen.getByPlaceholderText(i18n.t('seasonDetailsModal.customLeaguePlaceholder', 'Enter league name'));
      await user.type(customInput, 'A');

      // Click save
      const saveButton = screen.getByRole('button', { name: i18n.t('common.save', 'Save') });
      await user.click(saveButton);

      // Should show error and NOT call mutation
      expect(screen.getByText(i18n.t('seasonDetailsModal.errors.customLeagueTooShort', 'Custom league name must be at least 2 characters.'))).toBeInTheDocument();
      expect(updateMutation.mutate).not.toHaveBeenCalled();
    });

    it('saves successfully when custom league name has exactly 2 characters', async () => {
      const updateMutation = mockMutation();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          updateSeasonMutation: updateMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        });
      });

      // Find and select "Muu" league
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      await user.selectOptions(leagueSelect, 'muu');

      // Enter exactly 2 characters (minimum valid length)
      const customInput = screen.getByPlaceholderText(i18n.t('seasonDetailsModal.customLeaguePlaceholder', 'Enter league name'));
      await user.type(customInput, 'AB');

      // Click save
      const saveButton = screen.getByRole('button', { name: i18n.t('common.save', 'Save') });
      await user.click(saveButton);

      // Should succeed - mutation called with the custom league name
      expect(updateMutation.mutate).toHaveBeenCalled();
      const [[firstArg]] = (updateMutation.mutate as jest.Mock).mock.calls;
      expect(firstArg).toMatchObject({
        leagueId: 'muu',
        customLeagueName: 'AB',
      });
    });
  });

  describe('Game Type Handling', () => {
    it('defaults to soccer game type for new seasons', async () => {
      const addMutation = mockMutation();
      const user = userEvent.setup();

      await act(async () => {
        render(
          <QueryClientProvider client={queryClient}>
            <I18nextProvider i18n={i18n}>
              <SeasonDetailsModal
                isOpen={true}
                onClose={jest.fn()}
                mode="create"
                season={undefined}
                addSeasonMutation={addMutation as unknown as UseMutationResult<Season | null, Error, Partial<Season> & { name: string }, unknown>}
              />
            </I18nextProvider>
          </QueryClientProvider>
        );
      });

      // Soccer button should be selected by default (has indigo background)
      const soccerButton = screen.getByRole('button', { name: i18n.t('common.gameTypeSoccer', 'Soccer') });
      expect(soccerButton).toHaveAttribute('aria-pressed', 'true');

      // Enter required name
      const nameInput = screen.getByPlaceholderText(i18n.t('seasonDetailsModal.namePlaceholder', 'e.g., Kevätkausi 2024'));
      await user.type(nameInput, 'Test Season');

      // Click create (not save - button text is "Create" in create mode)
      const createButton = screen.getByRole('button', { name: i18n.t('common.create', 'Create') });
      await user.click(createButton);

      // Should save with soccer as default
      expect(addMutation.mutate).toHaveBeenCalled();
      const [[firstArg]] = (addMutation.mutate as jest.Mock).mock.calls;
      expect(firstArg).toMatchObject({
        gameType: 'soccer',
      });
    });

    it('saves season with futsal game type when selected', async () => {
      const updateMutation = mockMutation();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          updateSeasonMutation: updateMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        });
      });

      // Click futsal button
      const futsalButton = screen.getByRole('button', { name: i18n.t('common.gameTypeFutsal', 'Futsal') });
      await user.click(futsalButton);

      // Futsal button should now be selected
      expect(futsalButton).toHaveAttribute('aria-pressed', 'true');

      // Click save
      const saveButton = screen.getByRole('button', { name: i18n.t('common.save', 'Save') });
      await user.click(saveButton);

      // Verify mutation called with gameType: 'futsal'
      expect(updateMutation.mutate).toHaveBeenCalled();
      const [[firstArg]] = (updateMutation.mutate as jest.Mock).mock.calls;
      expect(firstArg).toMatchObject({
        gameType: 'futsal',
      });
    });

    it('loads season with existing futsal gameType and shows futsal selected', async () => {
      const seasonWithFutsal: Season = {
        ...mockSeason,
        gameType: 'futsal',
      };

      await act(async () => {
        renderWithProviders({ season: seasonWithFutsal });
      });

      // Futsal button should be selected (has indigo background)
      const futsalButton = screen.getByRole('button', { name: i18n.t('common.gameTypeFutsal', 'Futsal') });
      expect(futsalButton).toHaveAttribute('aria-pressed', 'true');

      // Soccer button should NOT be selected
      const soccerButton = screen.getByRole('button', { name: i18n.t('common.gameTypeSoccer', 'Soccer') });
      expect(soccerButton).toHaveAttribute('aria-pressed', 'false');
    });

    it('loads season with existing soccer gameType and shows soccer selected', async () => {
      const seasonWithSoccer: Season = {
        ...mockSeason,
        gameType: 'soccer',
      };

      await act(async () => {
        renderWithProviders({ season: seasonWithSoccer });
      });

      // Soccer button should be selected (has indigo background)
      const soccerButton = screen.getByRole('button', { name: i18n.t('common.gameTypeSoccer', 'Soccer') });
      expect(soccerButton).toHaveAttribute('aria-pressed', 'true');

      // Futsal button should NOT be selected
      const futsalButton = screen.getByRole('button', { name: i18n.t('common.gameTypeFutsal', 'Futsal') });
      expect(futsalButton).toHaveAttribute('aria-pressed', 'false');
    });

    it('defaults to soccer when editing season without gameType set', async () => {
      // Season without gameType (legacy data)
      const legacySeason: Season = {
        ...mockSeason,
        gameType: undefined,
      };

      await act(async () => {
        renderWithProviders({ season: legacySeason });
      });

      // Soccer should be selected by default for legacy data
      const soccerButton = screen.getByRole('button', { name: i18n.t('common.gameTypeSoccer', 'Soccer') });
      expect(soccerButton).toHaveAttribute('aria-pressed', 'true');
    });

    it('allows switching between soccer and futsal', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      const soccerButton = screen.getByRole('button', { name: i18n.t('common.gameTypeSoccer', 'Soccer') });
      const futsalButton = screen.getByRole('button', { name: i18n.t('common.gameTypeFutsal', 'Futsal') });

      // Initially soccer is selected (default)
      expect(soccerButton).toHaveAttribute('aria-pressed', 'true');
      expect(futsalButton).toHaveAttribute('aria-pressed', 'false');

      // Click futsal
      await user.click(futsalButton);
      expect(futsalButton).toHaveAttribute('aria-pressed', 'true');
      expect(soccerButton).toHaveAttribute('aria-pressed', 'false');

      // Click soccer again
      await user.click(soccerButton);
      expect(soccerButton).toHaveAttribute('aria-pressed', 'true');
      expect(futsalButton).toHaveAttribute('aria-pressed', 'false');
    });
  });

  describe('League Filter Logic', () => {
    it('should filter leagues by level (national)', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Get level filter dropdown
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;

      // Select 'national' level filter
      await user.selectOptions(levelFilter, 'national');

      // Get the league dropdown
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      const options = Array.from(leagueSelect.options).map(o => o.textContent);

      // Should show 5 national leagues + placeholder + custom option = 7 options
      // National leagues: SM-sarja, SM-karsinta, Ykkönen, Kakkonen, Kolmonen
      expect(options).toContain('Valtakunnallinen SM-sarja');
      expect(options).toContain('Valtakunnallinen SM-karsintasarja');
      expect(options).toContain('Valtakunnallinen Ykkönen');
      expect(options).toContain('Valtakunnallinen Kakkonen');
      expect(options).toContain('Valtakunnallinen Kolmonen');
      expect(options).toContain('Muu (vapaa kuvaus)'); // Custom always shown

      // Should NOT show regional or local leagues
      expect(options).not.toContain('Aluesarja taso 1 – Etelä');
      expect(options).not.toContain('Paikallissarja taso 1 – Etelä');
      expect(options).not.toContain('Harrastesarja (Palloliitto)');
    });

    it('should filter leagues by level (regional)', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Select 'regional' level filter
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      await user.selectOptions(levelFilter, 'regional');

      // Get the league dropdown
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      const options = Array.from(leagueSelect.options).map(o => o.textContent);

      // Should show 12 regional leagues (4 areas × 3 levels) + placeholder + custom = 14 options
      expect(options).toContain('Aluesarja taso 1 – Etelä');
      expect(options).toContain('Aluesarja taso 2 – Länsi');
      expect(options).toContain('Aluesarja taso 3 – Pohjoinen');
      expect(options).toContain('Muu (vapaa kuvaus)');

      // Should NOT show national or local leagues
      expect(options).not.toContain('Valtakunnallinen SM-sarja');
      expect(options).not.toContain('Paikallissarja taso 1 – Etelä');
    });

    it('should filter leagues by area (etelä) when level is regional', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Select 'regional' level filter first
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      await user.selectOptions(levelFilter, 'regional');

      // Then select 'etela' area filter
      const areaFilter = document.getElementById('league-area-filter') as HTMLSelectElement;
      await user.selectOptions(areaFilter, 'etela');

      // Get the league dropdown
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      const options = Array.from(leagueSelect.options).map(o => o.textContent);

      // Should show only 3 regional Etelä leagues + placeholder + custom = 5 options
      expect(options).toContain('Aluesarja taso 1 – Etelä');
      expect(options).toContain('Aluesarja taso 2 – Etelä');
      expect(options).toContain('Aluesarja taso 3 – Etelä');
      expect(options).toContain('Muu (vapaa kuvaus)');

      // Should NOT show other areas
      expect(options).not.toContain('Aluesarja taso 1 – Länsi');
      expect(options).not.toContain('Aluesarja taso 1 – Itä');
      expect(options).not.toContain('Aluesarja taso 1 – Pohjoinen');
    });

    it('should show national leagues regardless of area filter', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Select 'national' level filter
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      await user.selectOptions(levelFilter, 'national');

      // Select 'etela' area filter
      const areaFilter = document.getElementById('league-area-filter') as HTMLSelectElement;
      await user.selectOptions(areaFilter, 'etela');

      // Get the league dropdown
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      const options = Array.from(leagueSelect.options).map(o => o.textContent);

      // National leagues have no area, so all 5 should still be visible
      // even when area filter is set to 'etela'
      expect(options).toContain('Valtakunnallinen SM-sarja');
      expect(options).toContain('Valtakunnallinen SM-karsintasarja');
      expect(options).toContain('Valtakunnallinen Ykkönen');
      expect(options).toContain('Valtakunnallinen Kakkonen');
      expect(options).toContain('Valtakunnallinen Kolmonen');
      expect(options).toContain('Muu (vapaa kuvaus)');
    });

    it('should show "other" leagues regardless of area filter', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Select 'other' level filter
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      await user.selectOptions(levelFilter, 'other');

      // Select 'pohjoinen' area filter - should have no effect
      const areaFilter = document.getElementById('league-area-filter') as HTMLSelectElement;
      await user.selectOptions(areaFilter, 'pohjoinen');

      // Get the league dropdown
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      const options = Array.from(leagueSelect.options).map(o => o.textContent);

      // "Other" leagues have no area, so all 4 should be visible
      expect(options).toContain('Harrastesarja (Palloliitto)');
      expect(options).toContain('Seuran oma harrasteliiga');
      expect(options).toContain('Koulusarja / Koululiiga');
      expect(options).toContain('Seuran oma pelitapahtuma / Miniliiga');
      expect(options).toContain('Muu (vapaa kuvaus)');
    });

    it('should show count of filtered leagues', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Initially no filter message (all selected)
      expect(screen.queryByText(/leagues$/i)).not.toBeInTheDocument();

      // Select 'national' level filter
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      await user.selectOptions(levelFilter, 'national');

      // Should show count: 5 national leagues (custom is excluded from count display)
      expect(screen.getByText('5 leagues')).toBeInTheDocument();
    });

    it('should clear league selection when changing filters', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Select a national league
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      await user.selectOptions(levelFilter, 'national');

      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      await user.selectOptions(leagueSelect, 'sm-sarja');
      expect(leagueSelect.value).toBe('sm-sarja');

      // Change the level filter
      await user.selectOptions(levelFilter, 'regional');

      // League selection should be cleared
      expect(leagueSelect.value).toBe('');
    });

    it('should always show custom option in filtered results', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      // Try each level filter
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;

      for (const level of ['national', 'regional', 'local', 'other']) {
        await user.selectOptions(levelFilter, level);

        const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
        const options = Array.from(leagueSelect.options).map(o => o.value);

        // Custom option should always be present
        expect(options).toContain('muu');
      }
    });

    it('should auto-set filters when editing season with regional league', async () => {
      // Season with a regional league in Etelä
      const seasonWithRegionalLeague: Season = {
        ...mockSeason,
        leagueId: 'aluesarja-1-etela',
      };

      await act(async () => {
        renderWithProviders({ season: seasonWithRegionalLeague });
      });

      // Filters should be auto-set based on the league
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      const areaFilter = document.getElementById('league-area-filter') as HTMLSelectElement;

      expect(levelFilter.value).toBe('regional');
      expect(areaFilter.value).toBe('etela');

      // The league should still be selected and visible in the dropdown
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      expect(leagueSelect.value).toBe('aluesarja-1-etela');
    });

    it('should auto-set level filter when editing season with national league', async () => {
      // Season with a national league
      const seasonWithNationalLeague: Season = {
        ...mockSeason,
        leagueId: 'sm-sarja',
      };

      await act(async () => {
        renderWithProviders({ season: seasonWithNationalLeague });
      });

      // Level filter should be set to 'national', area remains 'all' (national has no area)
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      const areaFilter = document.getElementById('league-area-filter') as HTMLSelectElement;

      expect(levelFilter.value).toBe('national');
      expect(areaFilter.value).toBe('all');

      // The league should still be selected
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      expect(leagueSelect.value).toBe('sm-sarja');
    });

    it('should keep filters at "all" when editing season without league', async () => {
      // Season without a league
      const seasonWithoutLeague: Season = {
        ...mockSeason,
        leagueId: undefined,
      };

      await act(async () => {
        renderWithProviders({ season: seasonWithoutLeague });
      });

      // Filters should remain at 'all'
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      const areaFilter = document.getElementById('league-area-filter') as HTMLSelectElement;

      expect(levelFilter.value).toBe('all');
      expect(areaFilter.value).toBe('all');
    });

    it('should auto-set filters when editing season with local league', async () => {
      // Season with a local league in Pohjoinen
      const seasonWithLocalLeague: Season = {
        ...mockSeason,
        leagueId: 'paikallissarja-2-pohjoinen',
      };

      await act(async () => {
        renderWithProviders({ season: seasonWithLocalLeague });
      });

      // Filters should be auto-set based on the league
      const levelFilter = document.getElementById('league-level-filter') as HTMLSelectElement;
      const areaFilter = document.getElementById('league-area-filter') as HTMLSelectElement;

      expect(levelFilter.value).toBe('local');
      expect(areaFilter.value).toBe('pohjoinen');

      // The league should still be selected
      const leagueSelect = document.getElementById('season-league') as HTMLSelectElement;
      expect(leagueSelect.value).toBe('paikallissarja-2-pohjoinen');
    });
  });

  /**
   * @critical - the list is where this feature's data comes from. If the form
   * does not load it, the coach silently loses their teams on the next save;
   * if it does not save it, the whole feature is inert.
   */
  describe('opponent list', () => {
    it('loads the league’s existing teams into the editor', async () => {
      await act(async () => {
        renderWithProviders({ season: { ...mockSeason, opponents: ['IPS', 'KuPS'] } });
      });
      const list = screen.getByTestId('opponent-list');
      expect(list).toHaveTextContent('IPS');
      expect(list).toHaveTextContent('KuPS');
    });

    it('saves an added team onto the season', async () => {
      const updateSeasonMutation = mockMutation();
      await act(async () => {
        renderWithProviders({
          season: { ...mockSeason, opponents: ['IPS'] },
          updateSeasonMutation: updateSeasonMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        });
      });

      await act(async () => {
        await userEvent.type(screen.getByTestId('opponent-input'), 'KuPS');
      });
      await act(async () => {
        await userEvent.click(screen.getByTestId('opponent-add'));
      });
      await act(async () => {
        await userEvent.click(screen.getByRole('button', { name: /save|tallenna/i }));
      });

      expect(updateSeasonMutation.mutate).toHaveBeenCalledWith(
        expect.objectContaining({ opponents: ['IPS', 'KuPS'] }),
        expect.anything(),
      );
    });

    /**
     * A league that never had a list must save an empty one rather than
     * undefined, so it reads back the same way as one whose list was cleared.
     */
    it('saves an empty list for a league that has none', async () => {
      const updateSeasonMutation = mockMutation();
      await act(async () => {
        renderWithProviders({
          updateSeasonMutation: updateSeasonMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        });
      });
      await act(async () => {
        await userEvent.click(screen.getByRole('button', { name: /save|tallenna/i }));
      });
      expect(updateSeasonMutation.mutate).toHaveBeenCalledWith(
        expect.objectContaining({ opponents: [] }),
        expect.anything(),
      );
    });
  });

  /**
   * #30: a league's venue uses VenueInput, and a changed venue may carry over
   * to its upcoming games still at the old (here legacy name-only) venue.
   * @critical
   */
  describe('venue (#30)', () => {
    afterEach(() => {
      mockSavedGames = {};
    });

    it('offers to update the upcoming games at the old venue, and updates them on Yes', async () => {
      const game = { seasonId: 's1', gameStatus: 'notStarted', gameEvents: [], gameDate: '2999-01-01', gameLocation: 'Main Stadium' };
      mockSavedGames = {
        future: game,
        past: { ...game, gameDate: '2000-01-01' },
        byHand: { ...game, gameLocation: 'Main Stadium', locationAddress: 'Oma katu 1', locationLat: 60, locationLng: 24 },
      };
      const updateMutation = mockMutation();
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({
          updateSeasonMutation: updateMutation as unknown as UseMutationResult<Season | null, Error, Season, unknown>,
        });
      });

      const nameInput = document.getElementById('seasonLocationInput') as HTMLInputElement;
      expect(nameInput).toHaveValue('Main Stadium');
      await user.clear(nameInput);
      await user.type(nameInput, 'North Field');
      await user.click(screen.getByRole('button', { name: i18n.t('common.save', 'Save') }));

      await screen.findByRole('dialog', { name: i18n.t('competitionVenue.updateGamesTitle') });
      await user.click(screen.getByRole('button', { name: i18n.t('common.yes') }));

      await waitFor(() => expect(mockSaveGame).toHaveBeenCalledTimes(1));
      expect(mockSaveGame).toHaveBeenCalledWith('future', expect.objectContaining({ gameLocation: 'North Field', locationLat: undefined }));
      expect(updateMutation.mutate).toHaveBeenCalledWith(expect.objectContaining({ location: 'North Field' }), expect.anything());
    });
  });
});
