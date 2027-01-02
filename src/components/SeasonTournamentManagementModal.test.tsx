import React from 'react';
import { render, screen, act, waitFor, fireEvent, within } from '@testing-library/react';
import { todayIso } from '@/utils/todayIso';
import userEvent from '@testing-library/user-event';
import SeasonTournamentManagementModal from './SeasonTournamentManagementModal';
import { UseMutationResult } from '@tanstack/react-query';
import { Season, Tournament } from '@/types';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n'; // Your i18n instance
import { getFilteredGames } from '@/utils/savedGames';
import { ToastProvider } from '@/contexts/ToastProvider';
import { PremiumProvider } from '@/contexts/PremiumContext';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AppState } from '@/types/game';
import type { Player } from '@/types';
import { TestFixtures } from '../../tests/fixtures';

const createTestQueryClient = () => new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});

const mockGetSavedGames = jest.fn().mockResolvedValue({});
jest.mock('@/utils/savedGames', () => ({
  getFilteredGames: jest.fn().mockResolvedValue([]),
  getSavedGames: (...a: unknown[]) => mockGetSavedGames(...a),
}));
const mockPlans: Record<string, unknown> = {};
const mockLinks: Record<string, unknown> = {};
const mockSavePlan = jest.fn(async (p: unknown) => p);
jest.mock('@/utils/playtimePlanner/storage', () => ({
  getPlans: jest.fn(async () => mockPlans),
  getPlan: jest.fn(async (id: string) => mockPlans[id] ?? null),
  savePlan: (p: unknown) => mockSavePlan(p),
}));
jest.mock('@/utils/playtimePlanner/planLinks', () => ({ getAllPlanLinks: jest.fn(async () => mockLinks) }));
jest.mock('@/utils/seasons', () => ({ getSeasons: jest.fn().mockResolvedValue([]) }));

// Mock usePremium to avoid "Upgrade prompt handler not registered" warnings
jest.mock('@/hooks/usePremium', () => ({
  usePremium: () => ({
    isPremium: false,
    isLoading: false,
    hasLimits: true,
    grantPremiumAccess: jest.fn(),
    revokePremiumAccess: jest.fn(),
    PREMIUM_PRICE: '€ 4,99/kk',
  }),
  useResourceLimit: () => ({
    canAdd: true,
    remaining: 10,
    limit: 10,
    current: 0,
    checkAndPrompt: jest.fn().mockReturnValue(true),
  }),
}));

// Mock useDataStore for user-scoped storage
const mockStore = {
  getSeasonReferences: jest.fn().mockResolvedValue({ canDelete: true, counts: { games: 0, teams: 0 }, summary: '' }),
  getTournamentReferences: jest.fn().mockResolvedValue({ canDelete: true, counts: { games: 0, teams: 0 }, summary: '' }),
};
jest.mock('@/hooks/useDataStore', () => ({
  useDataStore: () => ({
    userId: 'test-user-123',
    getStore: jest.fn().mockResolvedValue(mockStore),
    isUserScoped: true,
  }),
}));

const mockMutation = () => ({
  mutate: jest.fn(),
  // The report text save resolves with the stored item (null = not found).
  mutateAsync: jest.fn().mockImplementation(async (item: unknown) => item),
  isPending: false,
});

const mockGetFilteredGames = getFilteredGames as jest.MockedFunction<typeof getFilteredGames>;

const defaultProps = {
  isOpen: true,
  onClose: jest.fn(),
  kind: 'season' as 'season' | 'tournament',
  seasons: [{ id: 's1', name: 'Season 1' }] as Season[],
  tournaments: [{ id: 't1', name: 'Tournament 1' }] as Tournament[],
  masterRoster: [{ id: 'p1', name: 'Test Player', jerseyNumber: '10' }],
  addSeasonMutation: mockMutation() as unknown as UseMutationResult<Season | null, Error, { name: string; }>,
  addTournamentMutation: mockMutation() as unknown as UseMutationResult<Tournament | null, Error, { name: string; }>,
  updateSeasonMutation: mockMutation() as unknown as UseMutationResult<Season | null, Error, { id: string; name: string; }>,
  deleteSeasonMutation: mockMutation() as unknown as UseMutationResult<boolean, Error, string>,
  updateTournamentMutation: mockMutation() as unknown as UseMutationResult<Tournament | null, Error, { id: string; name: string; }>,
  deleteTournamentMutation: mockMutation() as unknown as UseMutationResult<boolean, Error, string>,
};

const renderWithProviders = (props: Partial<typeof defaultProps> = {}) => {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <PremiumProvider>
        <I18nextProvider i18n={i18n}>
          <ToastProvider>
            <SeasonTournamentManagementModal {...defaultProps} {...props} />
          </ToastProvider>
        </I18nextProvider>
      </PremiumProvider>
    </QueryClientProvider>
  );
};

describe('SeasonTournamentManagementModal', () => {
  beforeEach(() => {
    // Reset mocks before each test
    jest.clearAllMocks();
    mockGetFilteredGames.mockResolvedValue([]);
  });

  it('renders the season list for kind=season and the tournament list for kind=tournament', async () => {
    // The manager is now kind-scoped (Kaudet vs Turnaukset), so each list shows
    // only in its own instance.
    const { unmount } = renderWithProviders({ kind: 'season' });
    await act(async () => {});
    expect(screen.getByText('Season 1')).toBeInTheDocument();
    expect(screen.queryByText('Tournament 1')).toBeNull();
    unmount();

    renderWithProviders({ kind: 'tournament' });
    await act(async () => {});
    expect(screen.getByText('Tournament 1')).toBeInTheDocument();
    expect(screen.queryByText('Season 1')).toBeNull();
  });

  it('allows creating a new season', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders();
    });
    await act(async () => {});

    const createSeasonButton = screen.getByRole('button', {
      name: i18n.t('seasonTournamentModal.addSeason', 'Add Season'),
    });
    await user.click(createSeasonButton);

    // Now a modal should open - find the input in the modal
    await waitFor(() => {
      expect(screen.getByText('Create League')).toBeInTheDocument();
    });

    const input = screen.getByPlaceholderText(/Enter a name/i);
    await user.type(input, 'New Amazing Season');

    // Find and click the Create button in the modal
    const saveButtons = screen.getAllByRole('button', { name: /Create/i });
    const createButton = saveButtons.find(btn => btn.textContent === 'Create');
    if (!createButton) throw new Error('Create button not found');
    await user.click(createButton);

    expect(defaultProps.addSeasonMutation.mutate).toHaveBeenCalled();
    const [[firstArg]] = (defaultProps.addSeasonMutation.mutate as jest.Mock).mock.calls;
    expect(firstArg).toMatchObject({ name: 'New Amazing Season' });
  });

  it('allows creating a new tournament', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({ kind: 'tournament' });
    });
    await act(async () => {});

    const createTournamentButton = screen.getByRole('button', {
      name: i18n.t('seasonTournamentModal.addTournament', 'Add Tournament'),
    });
    await user.click(createTournamentButton);

    // Now a modal should open - find the input in the modal
    await waitFor(() => {
      expect(screen.getByText('Create Tournament')).toBeInTheDocument();
    });

    const input = screen.getByPlaceholderText(/Enter tournament name/i);
    await user.type(input, 'New Awesome Tournament');

    // Find and click the Create button in the modal
    const saveButtons = screen.getAllByRole('button', { name: /Create/i });
    const createButton = saveButtons.find(btn => btn.textContent === 'Create');
    if (!createButton) throw new Error('Create button not found');
    await user.click(createButton);

    expect(defaultProps.addTournamentMutation.mutate).toHaveBeenCalled();
    const [[firstArg]] = (defaultProps.addTournamentMutation.mutate as jest.Mock).mock.calls;
    expect(firstArg).toMatchObject({ name: 'New Awesome Tournament' });
  });

  it('opens season details modal when clicking season item', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders();
    });
    await act(async () => {});

    const seasonItem = screen.getByText('Season 1');
    await user.click(seasonItem);

    // SeasonDetailsModal should open (title shows the season name)
    expect(await screen.findByRole('heading', { name: 'Season 1' })).toBeInTheDocument();
  });

  it('opens season details modal when clicking edit in actions menu', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders();
    });
    await act(async () => {});

    const actionsButton = screen.getByLabelText('Actions for Season 1');
    await user.click(actionsButton);

    const editOption = await screen.findByRole('button', { name: i18n.t('common.edit', 'Edit') });
    await user.click(editOption);

    // SeasonDetailsModal should open (title shows the season name)
    expect(await screen.findByRole('heading', { name: 'Season 1' })).toBeInTheDocument();
  });

  it('opens tournament details modal when clicking tournament item', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({ kind: 'tournament' });
    });
    await act(async () => {});

    const tournamentItem = screen.getByText('Tournament 1');
    await user.click(tournamentItem);

    // TournamentDetailsModal should open (title should be visible)
    expect(await screen.findByRole('heading', { name: 'Tournament 1' })).toBeInTheDocument();
  });

  it('opens tournament details modal when clicking edit in actions menu', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({ kind: 'tournament' });
    });
    await act(async () => {});

    const actionsButton = screen.getByLabelText('Actions for Tournament 1');
    await user.click(actionsButton);

    const editOption = await screen.findByRole('button', { name: i18n.t('common.edit', 'Edit') });
    await user.click(editOption);

    // TournamentDetailsModal should open
    expect(await screen.findByRole('heading', { name: 'Tournament 1' })).toBeInTheDocument();
  });

  it('allows deleting a season', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders();
    });
    await act(async () => {});

    const seasonActionsButton = screen.getByLabelText('Actions for Season 1');
    await user.click(seasonActionsButton);

    const deleteOption = await screen.findByRole('button', { name: i18n.t('common.delete', 'Delete') });
    await user.click(deleteOption);

    // Wait for confirmation modal to appear
    await waitFor(() => {
      expect(screen.getByText(i18n.t('common.confirmDelete'))).toBeInTheDocument();
    });

    // Click confirm button in modal
    const confirmButtons = screen.getAllByRole('button', { name: i18n.t('common.delete', 'Delete') });
    const modalConfirmButton = confirmButtons.find(btn => btn.closest('[role="dialog"]'));
    await user.click(modalConfirmButton!);

    expect(defaultProps.deleteSeasonMutation.mutate).toHaveBeenCalledWith('s1');
  });

  it('allows deleting a tournament', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({ kind: 'tournament' });
    });
    await act(async () => {});

    const tournamentActionsButton = screen.getByLabelText('Actions for Tournament 1');
    await user.click(tournamentActionsButton);

    const deleteOption = await screen.findByRole('button', { name: i18n.t('common.delete', 'Delete') });
    await user.click(deleteOption);

    // Wait for confirmation modal to appear
    await waitFor(() => {
      expect(screen.getByText(i18n.t('common.confirmDelete'))).toBeInTheDocument();
    });

    // Click confirm button in modal
    const confirmButtons = screen.getAllByRole('button', { name: i18n.t('common.delete', 'Delete') });
    const modalConfirmButton = confirmButtons.find(btn => btn.closest('[role="dialog"]'));
    await user.click(modalConfirmButton!);

    expect(defaultProps.deleteTournamentMutation.mutate).toHaveBeenCalledWith('t1');
  });

  it('filters items by search text', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({
        seasons: [
          { id: 's1', name: 'Winter Season' },
          { id: 's2', name: 'Summer Season' }
        ],
        tournaments: [
          { id: 't1', name: 'Autumn Cup' }
        ]
      });
    });
    await act(async () => {});

    const searchInput = screen.getByPlaceholderText(i18n.t('seasonTournamentModal.searchPlaceholder'));
    await user.type(searchInput, 'Winter');

    expect(screen.getByText('Winter Season')).toBeInTheDocument();
    expect(screen.queryByText('Summer Season')).toBeNull();
    expect(screen.queryByText('Autumn Cup')).toBeNull();
  });

  /** Review 7.L4: a search that hides everything said "No leagues yet. Create one…". */
  it('says nothing matches - not "no leagues yet" - when only the search hides them', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders();
    });
    await act(async () => {});
    await user.type(screen.getByPlaceholderText(i18n.t('seasonTournamentModal.searchPlaceholder')), 'zzz');
    expect(screen.getByTestId('competition-no-search-results')).toBeInTheDocument();
  });

  it('allows archiving a season', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders();
    });
    await act(async () => {});

    const seasonActionsButton = screen.getByLabelText('Actions for Season 1');
    await user.click(seasonActionsButton);

    const archiveOption = await screen.findByRole('button', { name: i18n.t('seasonTournamentModal.archive', 'Archive') });
    await user.click(archiveOption);

    expect(defaultProps.updateSeasonMutation.mutate).toHaveBeenCalledWith({
      id: 's1',
      name: 'Season 1',
      archived: true,
    });
  });

  it('allows unarchiving a season', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({
        seasons: [{ id: 's1', name: 'Season 1', archived: true }],
      });
    });
    await act(async () => {});

    // Enable show archived to see archived items
    const showArchivedCheckbox = screen.getByTestId('competitions-toggle-archived');
    await user.click(showArchivedCheckbox);

    const seasonActionsButton = screen.getByLabelText('Actions for Season 1');
    await user.click(seasonActionsButton);

    const unarchiveOption = await screen.findByRole('button', { name: i18n.t('seasonTournamentModal.unarchive', 'Unarchive') });
    await user.click(unarchiveOption);

    expect(defaultProps.updateSeasonMutation.mutate).toHaveBeenCalledWith({
      id: 's1',
      name: 'Season 1',
      archived: false,
    });
  });

  it('allows archiving a tournament', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({ kind: 'tournament' });
    });
    await act(async () => {});

    const tournamentActionsButton = screen.getByLabelText('Actions for Tournament 1');
    await user.click(tournamentActionsButton);

    const archiveOption = await screen.findByRole('button', { name: i18n.t('seasonTournamentModal.archive', 'Archive') });
    await user.click(archiveOption);

    expect(defaultProps.updateTournamentMutation.mutate).toHaveBeenCalledWith({
      id: 't1',
      name: 'Tournament 1',
      archived: true,
    });
  });

  it('allows unarchiving a tournament', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({
        kind: 'tournament',
        tournaments: [{ id: 't1', name: 'Tournament 1', archived: true }],
      });
    });
    await act(async () => {});

    // Enable show archived to see archived items
    const showArchivedCheckbox = screen.getByTestId('competitions-toggle-archived');
    await user.click(showArchivedCheckbox);

    const tournamentActionsButton = screen.getByLabelText('Actions for Tournament 1');
    await user.click(tournamentActionsButton);

    const unarchiveOption = await screen.findByRole('button', { name: i18n.t('seasonTournamentModal.unarchive', 'Unarchive') });
    await user.click(unarchiveOption);

    expect(defaultProps.updateTournamentMutation.mutate).toHaveBeenCalledWith({
      id: 't1',
      name: 'Tournament 1',
      archived: false,
    });
  });

  /**
   * Tournament Player Award Tests
   * @critical - Tests player award dropdown selection and display via dedicated modal
   */
  describe('Tournament Player Award Selection', () => {
    it('should open tournament details modal with player award dropdown', async () => {
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({
          kind: 'tournament',
          tournaments: [{ id: 't1', name: 'Championship Cup' }],
          masterRoster: [
            { id: 'p1', name: 'Alice', jerseyNumber: '10' },
            { id: 'p2', name: 'Bob', jerseyNumber: '7' },
          ],
        });
      });
      await act(async () => {});

      // The card opens the summary (#34); its "Muokkaa" opens the details form.
      const tournamentItem = screen.getByText('Championship Cup');
      await user.click(tournamentItem);
      await user.click(await screen.findByTestId('summary-edit'));

      // TournamentDetailsModal should open with player award dropdown (shows tournament name)
      expect(await screen.findByRole('combobox', { name: /select player of tournament/i })).toBeInTheDocument();

      const awardDropdown = screen.getByRole('combobox', { name: /select player of tournament/i });
      expect(awardDropdown).toBeInTheDocument();
    });

    it('should open tournament details modal via edit button', async () => {
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({
          kind: 'tournament',
          tournaments: [{ id: 't1', name: 'Championship Cup', awardedPlayerId: 'p1' } as Tournament],
          masterRoster: [{ id: 'p1', name: 'Alice', jerseyNumber: '10' }],
        });
      });
      await act(async () => {});

      // Open actions menu and choose edit
      const actionsButton = screen.getByLabelText('Actions for Championship Cup');
      await user.click(actionsButton);

      const editOption = await screen.findByRole('button', { name: i18n.t('common.edit', 'Edit') });
      await user.click(editOption);

      // TournamentDetailsModal should open (shows tournament name)
      expect(await screen.findByRole('heading', { name: 'Championship Cup' })).toBeInTheDocument();

      // Award dropdown should show the current award
      const awardDropdown = screen.getByRole('combobox', { name: /select player of tournament/i });
      expect(awardDropdown).toHaveValue('p1');
    });

    it('should handle deleted player gracefully (no trophy displayed)', async () => {
      await act(async () => {
        renderWithProviders({
          kind: 'tournament',
          tournaments: [{ id: 't1', name: 'Championship Cup', awardedPlayerId: 'deleted-player' } as Tournament],
          masterRoster: [{ id: 'p1', name: 'Alice', jerseyNumber: '10' }], // deleted-player not in roster
        });
      });
      await act(async () => {});

      // Trophy should not be displayed
      expect(screen.queryByText('🏆')).not.toBeInTheDocument();
    });
  });
});

/**
 * Premium limit enforcement tests for SeasonTournamentManagementModal
 * @critical - Tests that free users are blocked when hitting season/tournament limits
 */
describe('SeasonTournamentManagementModal - Premium Limit Enforcement', () => {
  let mockSeasonCheckAndPrompt: jest.Mock;
  let mockTournamentCheckAndPrompt: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockSeasonCheckAndPrompt = jest.fn();
    mockTournamentCheckAndPrompt = jest.fn();
    mockGetFilteredGames.mockResolvedValue([]);
  });

  /**
   * Tests season creation blocked when limit reached
   * @critical - Monetization: free users cannot exceed 1 season limit
   */
  it('blocks season creation when free limit is reached', async () => {
    const user = userEvent.setup();
    mockSeasonCheckAndPrompt.mockReturnValue(false);
    mockTournamentCheckAndPrompt.mockReturnValue(true);

    // Re-mock usePremium for this specific test
    const usePremiumModule = require('@/hooks/usePremium');
    const originalUseResourceLimit = usePremiumModule.useResourceLimit;

    usePremiumModule.useResourceLimit = jest.fn((resourceType: string) => {
      if (resourceType === 'season') {
        return {
          canAdd: false,
          remaining: 0,
          limit: 1,
          current: 1,
          checkAndPrompt: mockSeasonCheckAndPrompt,
        };
      }
      return {
        canAdd: true,
        remaining: 10,
        limit: 10,
        current: 0,
        checkAndPrompt: mockTournamentCheckAndPrompt,
      };
    });

    await act(async () => {
      renderWithProviders({
        seasons: [{ id: 's1', name: 'Existing Season' }],
        tournaments: [],
      });
    });
    await act(async () => {});

    // Click Add Season button
    const addSeasonButton = screen.getByRole('button', {
      name: i18n.t('seasonTournamentModal.addSeason', 'Add Season'),
    });
    await user.click(addSeasonButton);

    // checkAndPrompt should have been called
    expect(mockSeasonCheckAndPrompt).toHaveBeenCalled();

    // Modal should NOT open (no season create modal visible)
    expect(screen.queryByText('Create League')).not.toBeInTheDocument();

    // Restore original mock
    usePremiumModule.useResourceLimit = originalUseResourceLimit;
  });

  /**
   * Tests tournament creation blocked when limit reached
   * @critical - Monetization: free users cannot exceed 1 tournament limit
   */
  it('blocks tournament creation when free limit is reached', async () => {
    const user = userEvent.setup();
    mockSeasonCheckAndPrompt.mockReturnValue(true);
    mockTournamentCheckAndPrompt.mockReturnValue(false);

    const usePremiumModule = require('@/hooks/usePremium');
    const originalUseResourceLimit = usePremiumModule.useResourceLimit;

    usePremiumModule.useResourceLimit = jest.fn((resourceType: string) => {
      if (resourceType === 'tournament') {
        return {
          canAdd: false,
          remaining: 0,
          limit: 1,
          current: 1,
          checkAndPrompt: mockTournamentCheckAndPrompt,
        };
      }
      return {
        canAdd: true,
        remaining: 10,
        limit: 10,
        current: 0,
        checkAndPrompt: mockSeasonCheckAndPrompt,
      };
    });

    await act(async () => {
      renderWithProviders({
        kind: 'tournament',
        seasons: [],
        tournaments: [{ id: 't1', name: 'Existing Tournament' }],
      });
    });
    await act(async () => {});

    // Click Add Tournament button
    const addTournamentButton = screen.getByRole('button', {
      name: i18n.t('seasonTournamentModal.addTournament', 'Add Tournament'),
    });
    await user.click(addTournamentButton);

    // checkAndPrompt should have been called
    expect(mockTournamentCheckAndPrompt).toHaveBeenCalled();

    // Modal should NOT open
    expect(screen.queryByText('Create Tournament')).not.toBeInTheDocument();

    // Restore original mock
    usePremiumModule.useResourceLimit = originalUseResourceLimit;
  });

  /**
   * Tests season creation allowed when under limit
   */
  it('allows season creation when under limit', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({
        seasons: [],
        tournaments: [],
      });
    });
    await act(async () => {});

    const createSeasonButton = screen.getByRole('button', {
      name: i18n.t('seasonTournamentModal.addSeason', 'Add Season'),
    });
    await user.click(createSeasonButton);

    // Modal should open
    await waitFor(() => {
      expect(screen.getByText('Create League')).toBeInTheDocument();
    });
  });

  /**
   * Tests tournament creation allowed when under limit
   */
  it('allows tournament creation when under limit', async () => {
    const user = userEvent.setup();
    await act(async () => {
      renderWithProviders({
        kind: 'tournament',
        seasons: [],
        tournaments: [],
      });
    });
    await act(async () => {});

    const createTournamentButton = screen.getByRole('button', {
      name: i18n.t('seasonTournamentModal.addTournament', 'Add Tournament'),
    });
    await user.click(createTournamentButton);

    // Modal should open
    await waitFor(() => {
      expect(screen.getByText('Create Tournament')).toBeInTheDocument();
    });
  });

  /**
   * Tests season unarchive blocked when limit reached
   * @critical - Prevents circumventing limits via archive/unarchive
   */
  it('blocks season unarchive when free limit is reached', async () => {
    const user = userEvent.setup();
    mockSeasonCheckAndPrompt.mockReturnValue(false);

    const usePremiumModule = require('@/hooks/usePremium');
    const originalUseResourceLimit = usePremiumModule.useResourceLimit;

    usePremiumModule.useResourceLimit = jest.fn((resourceType: string) => {
      if (resourceType === 'season') {
        return {
          canAdd: false,
          remaining: 0,
          limit: 1,
          current: 1,
          checkAndPrompt: mockSeasonCheckAndPrompt,
        };
      }
      return {
        canAdd: true,
        remaining: 10,
        limit: 10,
        current: 0,
        checkAndPrompt: jest.fn().mockReturnValue(true),
      };
    });

    await act(async () => {
      renderWithProviders({
        seasons: [
          { id: 's1', name: 'Active Season' },
          { id: 's2', name: 'Archived Season', archived: true },
        ],
        tournaments: [],
      });
    });
    await act(async () => {});

    // Enable show archived
    const showArchivedCheckbox = screen.getByTestId('competitions-toggle-archived');
    await user.click(showArchivedCheckbox);

    // Find the archived season's actions button
    const archivedSeasonItem = screen.getByText('Archived Season');
    expect(archivedSeasonItem).toBeInTheDocument();

    // Get the actions button within the archived season's row
    await user.click(screen.getByLabelText('Actions for Archived Season'));

    const unarchiveOption = await screen.findByRole('button', { name: i18n.t('seasonTournamentModal.unarchive', 'Unarchive') });
    await user.click(unarchiveOption);

    // checkAndPrompt should have been called
    expect(mockSeasonCheckAndPrompt).toHaveBeenCalled();

    // Mutation should NOT have been called
    expect(defaultProps.updateSeasonMutation.mutate).not.toHaveBeenCalled();

    // Restore original mock
    usePremiumModule.useResourceLimit = originalUseResourceLimit;
  });

  /**
   * Tests tournament unarchive blocked when limit reached
   * @critical - Prevents circumventing limits via archive/unarchive
   */
  it('blocks tournament unarchive when free limit is reached', async () => {
    const user = userEvent.setup();
    mockTournamentCheckAndPrompt.mockReturnValue(false);

    const usePremiumModule = require('@/hooks/usePremium');
    const originalUseResourceLimit = usePremiumModule.useResourceLimit;

    usePremiumModule.useResourceLimit = jest.fn((resourceType: string) => {
      if (resourceType === 'tournament') {
        return {
          canAdd: false,
          remaining: 0,
          limit: 1,
          current: 1,
          checkAndPrompt: mockTournamentCheckAndPrompt,
        };
      }
      return {
        canAdd: true,
        remaining: 10,
        limit: 10,
        current: 0,
        checkAndPrompt: jest.fn().mockReturnValue(true),
      };
    });

    await act(async () => {
      renderWithProviders({
        kind: 'tournament',
        seasons: [],
        tournaments: [
          { id: 't1', name: 'Active Tournament' },
          { id: 't2', name: 'Archived Tournament', archived: true },
        ],
      });
    });
    await act(async () => {});

    // Enable show archived
    const showArchivedCheckbox = screen.getByTestId('competitions-toggle-archived');
    await user.click(showArchivedCheckbox);

    // Get the actions button for archived tournament
    await user.click(screen.getByLabelText('Actions for Archived Tournament'));

    const unarchiveOption = await screen.findByRole('button', { name: i18n.t('seasonTournamentModal.unarchive', 'Unarchive') });
    await user.click(unarchiveOption);

    // checkAndPrompt should have been called
    expect(mockTournamentCheckAndPrompt).toHaveBeenCalled();

    // Mutation should NOT have been called
    expect(defaultProps.updateTournamentMutation.mutate).not.toHaveBeenCalled();

    // Restore original mock
    usePremiumModule.useResourceLimit = originalUseResourceLimit;
  });

  /**
   * The sweep tool lives in the list header's ⋮ menu, next to the lists it
   * cleans; its count rides on the ⋮ button. Cheap test, but it is
   * the only thing standing between a wired modal and a dead button.
   */
  describe('team-name sweep', () => {
    /**
     * @critical - nobody opens a cleanup tool speculatively, so the badge is
     * what makes the tool reachable at all. It must appear only when there is
     * genuinely something to fix, or it trains the coach to ignore it.
     */
    it('shows no badge when every team is written one way', async () => {
      renderWithProviders();
      await waitFor(() => expect(screen.getByTestId('competitions-list-menu')).toBeInTheDocument());
      expect(screen.queryByTestId('opponent-sweep-badge')).not.toBeInTheDocument();
    });

    it('badges the count when one team is written two ways', async () => {
      mockGetSavedGames.mockResolvedValueOnce({
        g1: { opponentName: 'IPS' },
        g2: { opponentName: 'Ips' },
        // A different team, and one written consistently: neither is a conflict.
        g3: { opponentName: 'IPS/Sininen' },
        g4: { opponentName: 'KuPS' },
      });
      renderWithProviders();
      const badge = await screen.findByTestId('opponent-sweep-badge');
      expect(badge).toHaveTextContent('1');
    });

    it('opens the sweep tool from the competitions manager', async () => {
      renderWithProviders();
      expect(screen.queryByTestId('opponent-sweep-clean')).not.toBeInTheDocument();

      // The tool lives in the list header's ⋮ menu.
      expect(screen.queryByTestId('open-opponent-sweep')).not.toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByTestId('competitions-list-menu'));
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('open-opponent-sweep'));
      });
      // Nothing to fix with the default fixtures, which is still the sweep
      // modal rendering rather than the button doing nothing.
      expect(await screen.findByTestId('opponent-sweep-clean')).toBeInTheDocument();
    });
  });

});
/**
 * The list cards (owner, 2026-11-21, variant A): a meta line of only the parts
 * an item has, a played-games record line coloured by result, and a neutral
 * "starts in" chip for one that has not started.
 */
describe('competition cards', () => {
  const isoPlus = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return todayIso(d);
  };
  const game = (o: Record<string, unknown>) => ({
    teamName: 'Us', opponentName: 'Them', gameDate: '2026-08-08', homeOrAway: 'home',
    homeScore: 0, awayScore: 0, isPlayed: true, gameStatus: 'gameEnd', gameEvents: [], ...o,
  });
  /** Games per linked id, as getFilteredGames returns them. */
  const linkGames = (byId: Record<string, Array<Record<string, unknown>>>) => {
    mockGetFilteredGames.mockImplementation(async (f) => {
      const id = f.tournamentId ?? f.seasonId ?? '';
      return (byId[id] ?? []).map((g, i) => [`${id}-g${i}`, g]) as unknown as Awaited<ReturnType<typeof getFilteredGames>>;
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetFilteredGames.mockResolvedValue([]);
  });

  /** @critical the record must be the played games only, coloured by result */
  it('shows the played record and a positive goal difference in the win colour', async () => {
    linkGames({
      t1: [
        game({ homeScore: 3, awayScore: 1 }),                       // W
        game({ homeScore: 1, awayScore: 1 }),                       // D
        game({ homeOrAway: 'away', homeScore: 2, awayScore: 1 }),   // L (we are away)
        game({ homeScore: 4, awayScore: 0 }),                       // W
        game({ homeScore: 0, awayScore: 0, isPlayed: false, gameStatus: 'notStarted' }), // not played: ignored
      ],
    });
    renderWithProviders({ kind: 'tournament' });
    const record = await screen.findByTestId('competition-record');
    expect(record).toHaveTextContent('4 games');
    // Read aloud in words, singular for one ("1 draw", not "1 draws").
    expect(record).toHaveTextContent('2 wins, 1 draw, 1 loss');
    const wdl = screen.getByTestId('competition-wdl');
    expect(wdl).toHaveTextContent('2-1-1');
    const [w, , d, , l] = Array.from(wdl.children);
    expect(w).toHaveClass('text-win');
    expect(d).toHaveClass('text-draw');
    expect(l).toHaveClass('text-loss');
    const gd = screen.getByTestId('competition-goal-diff');
    expect(gd).toHaveTextContent('+5'); // +2, 0, -1, +4
    expect(gd).toHaveClass('text-win');
    expect(screen.queryByTestId('competition-starts-in')).toBeNull();
  });

  it('colours a negative goal difference as a loss (with a minus sign) and zero as a draw', async () => {
    linkGames({
      t1: [game({ homeScore: 0, awayScore: 2 })],
      t2: [game({ homeScore: 1, awayScore: 1 })],
    });
    renderWithProviders({
      kind: 'tournament',
      tournaments: [
        { id: 't1', name: 'Lost one', startDate: '2026-05-17' },
        { id: 't2', name: 'Drawn one', startDate: '2026-05-10' },
      ] as Tournament[],
    });
    await waitFor(() => expect(screen.getAllByTestId('competition-goal-diff')).toHaveLength(2));
    const [lost, drawn] = screen.getAllByTestId('competition-goal-diff');
    expect(lost).toHaveTextContent('\u22122');
    expect(lost).toHaveClass('text-loss');
    expect(drawn).toHaveTextContent(/^0$/);
    expect(drawn).toHaveClass('text-draw');
  });

  it('shows when an unplayed competition starts: today, tomorrow, in N days', async () => {
    renderWithProviders({
      kind: 'tournament',
      tournaments: [
        { id: 'a', name: 'Today Cup', startDate: isoPlus(0) },
        { id: 'b', name: 'Tomorrow Cup', startDate: isoPlus(1) },
        { id: 'c', name: 'Later Cup', startDate: isoPlus(12) },
      ] as Tournament[],
    });
    await waitFor(() => expect(screen.getAllByTestId('competition-starts-in')).toHaveLength(3));
    // Newest start date first.
    const chips = screen.getAllByTestId('competition-starts-in').map((c) => c.textContent);
    expect(chips).toEqual(['Starts in 12 days', 'Starts tomorrow', 'Starts today']);
    expect(screen.queryByTestId('competition-record')).toBeNull();
  });

  it('shows neither a record nor a chip for a past competition with no played games', async () => {
    linkGames({ t1: [game({ isPlayed: false, gameStatus: 'notStarted' })] });
    renderWithProviders({
      kind: 'tournament',
      tournaments: [{ id: 't1', name: 'Rained off', startDate: isoPlus(-3) }] as Tournament[],
    });
    await screen.findByText('Rained off');
    await act(async () => {});
    expect(screen.queryByTestId('competition-record')).toBeNull();
    expect(screen.queryByTestId('competition-starts-in')).toBeNull();
  });

  it('builds the meta line from the parts an item has, with no dangling separators', async () => {
    renderWithProviders({
      kind: 'season',
      seasons: [
        { id: 's1', name: 'Full league', clubSeason: '25/26', gender: 'boys', ageGroup: 'P12', startDate: '2026-02-01' },
        { id: 's2', name: 'Bare league', startDate: '2026-01-01' },
        { id: 's3', name: 'Girls league', gender: 'girls', startDate: '2025-12-01' },
      ] as Season[],
    });
    await screen.findByText('Full league');
    expect(within(screen.getByTestId('competition-card-s1')).getByTestId('competition-meta')).toHaveTextContent(/^25\/26 · Boys · P12$/);
    expect(within(screen.getByTestId('competition-card-s2')).queryByTestId('competition-meta')).toBeNull();
    expect(within(screen.getByTestId('competition-card-s3')).getByTestId('competition-meta')).toHaveTextContent(/^Girls$/);
  });

  it('leads a tournament\'s meta line with its dates and lists its levels', async () => {
    renderWithProviders({
      kind: 'tournament',
      tournaments: [{
        id: 't1', name: 'Summer Cup', startDate: '2026-08-08', endDate: '2026-08-09', gender: 'boys',
        series: [{ id: 'x', level: 'Harraste' }],
      }] as Tournament[],
    });
    const meta = await screen.findByTestId('competition-meta');
    // The date format follows the device's English variant; the order is the point.
    expect(meta.textContent).toMatch(/^\S+2026\s–\s\S+2026 · Boys · Recreational$/);
  });
});

/**
 * Home's Kilpailut tab (owner, 2026-11-19): a card opens that league or
 * tournament straight away - its summary page since #34 - an add row the add
 * sheet, and closing goes back to Home rather than to a list the coach never
 * asked for.
 */
describe('opened from a Home card', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetFilteredGames.mockResolvedValue([]);
  });

  const tree = (props: Record<string, unknown>) => (
    <QueryClientProvider client={createTestQueryClient()}>
      <PremiumProvider>
        <I18nextProvider i18n={i18n}>
          <ToastProvider>
            <SeasonTournamentManagementModal {...defaultProps} {...props} />
          </ToastProvider>
        </I18nextProvider>
      </PremiumProvider>
    </QueryClientProvider>
  );

  it('opens the item summary at once, and closing it closes the manager', async () => {
    const onClose = jest.fn();
    await act(async () => {
      render(tree({ openItemId: 's1', onClose }));
    });
    await act(async () => {});
    expect(screen.getByTestId('competition-summary-top')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  /** @critical the edit form is still reachable, and closing it returns to the summary */
  it('opened for one item, Muokkaa opens the edit sheet and Cancel returns to the summary', async () => {
    const onClose = jest.fn();
    await act(async () => {
      render(tree({ openItemId: 's1', onClose }));
    });
    await act(async () => {});
    fireEvent.click(screen.getByTestId('summary-edit'));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('competition-summary-top')).toBeInTheDocument();
  });

  it('waits for the list to load before opening the summary', async () => {
    const onClose = jest.fn();
    const view = render(tree({ seasons: [], openItemId: 's1', onClose }));
    await act(async () => {});
    expect(screen.queryByTestId('competition-summary-top')).not.toBeInTheDocument();
    await act(async () => {
      view.rerender(tree({ seasons: [{ id: 's1', name: 'Season 1' }], openItemId: 's1', onClose }));
    });
    expect(screen.getByTestId('competition-summary-top')).toBeInTheDocument();
  });

  it('opens the add sheet at once for an add row, and closing it closes the manager', async () => {
    const onClose = jest.fn();
    await act(async () => {
      render(tree({ kind: 'tournament', openCreate: true, onClose }));
    });
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('opened plainly, a card opens its summary and closing it keeps the list open', async () => {
    const onClose = jest.fn();
    await act(async () => {
      render(tree({ onClose }));
    });
    await act(async () => {});
    fireEvent.click(screen.getByText('Season 1'));
    await act(async () => {});
    expect(screen.getByTestId('competition-summary-top')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByTestId('competition-summary-top')).not.toBeInTheDocument();
    expect(screen.getByText('Season 1')).toBeInTheDocument();
  });

  it('the card menu\'s Edit still opens the edit sheet directly', async () => {
    await act(async () => {
      render(tree({}));
    });
    await act(async () => {});
    fireEvent.click(screen.getByLabelText('Actions for Season 1'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.queryByTestId('competition-summary-top')).not.toBeInTheDocument();
  });

  describe('competition report (Turnauksen raportti / Sarjaraportti)', () => {
    const played = (over: Partial<AppState>): AppState =>
      TestFixtures.games.completed({
        teamName: 'Kotkat P11',
        homeOrAway: 'home',
        availablePlayers: [{ id: 'p1', name: 'Test Player' } as Player],
        selectedPlayerIds: ['p1'],
        playersOnField: [],
        playerPositions: { p1: ['st'] },
        gameEvents: [],
        shootoutKicks: undefined,
        isPlayed: true,
        seasonId: 's1',
        tournamentId: 't1',
        ...over,
      });
    const actionsFor = (name: string) =>
      screen.getByLabelText(i18n.t('seasonTournamentModal.itemActions', { name, defaultValue: 'Actions for {{name}}' }));

    it('is not offered before the competition has a played game', async () => {
      renderWithProviders({ kind: 'tournament' });
      await act(async () => {});
      fireEvent.click(actionsFor('Tournament 1'));
      expect(screen.queryByTestId('competition-report-t1')).not.toBeInTheDocument();
    });

    /** @critical tournament report: same game-by-game layout, games in date/time order */
    it('opens the tournament report over its played games in date/time order', async () => {
      const games = {
        late: played({ gameDate: '2026-12-12', gameTime: '13:00', opponentName: 'Late FC', homeScore: 0, awayScore: 1 }),
        early: played({ gameDate: '2026-12-12', gameTime: '09:00', opponentName: 'Early FC', homeScore: 2, awayScore: 0 }),
        unplayed: played({ gameDate: '2026-12-13', opponentName: 'Tomorrow FC', gameStatus: 'notStarted', homeScore: 0, awayScore: 0 }),
      };
      mockGetFilteredGames.mockResolvedValue(Object.entries(games));
      mockGetSavedGames.mockResolvedValue(games);
      renderWithProviders({ kind: 'tournament' });
      await act(async () => {});
      fireEvent.click(actionsFor('Tournament 1'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('competition-report-t1'));
      });
      const view = await screen.findByTestId('plan-day-report');
      expect(within(view).getByTestId('day-report-game-1')).toHaveTextContent('Early FC');
      expect(within(view).getByTestId('day-report-game-2')).toHaveTextContent('Late FC');
      expect(within(view).queryByText('Tomorrow FC')).not.toBeInTheDocument();
      expect(within(view).queryByTestId('day-report-not-saved')).not.toBeInTheDocument();
    });

    /** @critical a text written on the day's plan shows here too, and moves here on Save */
    it("shows the text of the tournament's plan, and removes the plan's copy only after the save", async () => {
      const games = { a: played({ gameDate: '2026-12-12', opponentName: 'Early FC', homeScore: 2, awayScore: 0, tournamentId: 't1' }) };
      mockGetFilteredGames.mockResolvedValue(Object.entries(games));
      mockGetSavedGames.mockResolvedValue(games);
      mockPlans.p1 = { id: 'p1', name: 'Day', createdAt: '2026-12-01', games: [], dayReport: 'Suunnitelman teksti.' };
      mockLinks.a = { planId: 'p1', planGameId: 'g1' };
      try {
        renderWithProviders({ kind: 'tournament' });
        await act(async () => {});
        fireEvent.click(actionsFor('Tournament 1'));
        await act(async () => {
          fireEvent.click(screen.getByTestId('competition-report-t1'));
        });
        const view = await screen.findByTestId('plan-day-report');
        expect(within(view).getByTestId('day-report-open-editor')).toHaveTextContent('Suunnitelman teksti.');
        await act(async () => {
          fireEvent.click(within(view).getByTestId('day-report-open-editor'));
        });
        expect(mockSavePlan).not.toHaveBeenCalled();
        await act(async () => {
          fireEvent.click(within(view).getByTestId('day-report-save'));
        });
        expect(defaultProps.updateTournamentMutation.mutateAsync).toHaveBeenCalledWith(
          expect.objectContaining({ id: 't1', reportText: 'Suunnitelman teksti.' }),
        );
        await waitFor(() => expect(mockSavePlan).toHaveBeenCalledTimes(1));
        expect(mockSavePlan.mock.calls[0][0]).not.toHaveProperty('dayReport');
      } finally {
        delete mockPlans.p1;
        delete mockLinks.a;
      }
    });

    /** @critical the report text is saved on the tournament (migration 068), only on Save */
    it('saves the tournament report text on the tournament, and shows it as saved', async () => {
      const games = { a: played({ gameDate: '2026-12-12', opponentName: 'Early FC', homeScore: 2, awayScore: 0 }) };
      mockGetFilteredGames.mockResolvedValue(Object.entries(games));
      mockGetSavedGames.mockResolvedValue(games);
      renderWithProviders({
        kind: 'tournament',
        tournaments: [{ id: 't1', name: 'Tournament 1', location: 'Halli' }] as Tournament[],
      });
      await act(async () => {});
      fireEvent.click(actionsFor('Tournament 1'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('competition-report-t1'));
      });
      const view = await screen.findByTestId('plan-day-report');
      await act(async () => {
        fireEvent.click(within(view).getByTestId('day-report-open-editor'));
      });
      await act(async () => {
        fireEvent.change(within(view).getByTestId('day-report-text'), { target: { value: 'Hyvä turnaus.' } });
      });
      expect(defaultProps.updateTournamentMutation.mutateAsync).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(within(view).getByTestId('day-report-save'));
      });
      // The whole item with the text: its other fields go along unchanged.
      expect(defaultProps.updateTournamentMutation.mutateAsync).toHaveBeenCalledWith({
        id: 't1',
        name: 'Tournament 1',
        location: 'Halli',
        reportText: 'Hyvä turnaus.',
      });
      expect(within(view).getByTestId('day-report-open-editor')).toHaveTextContent('Hyvä turnaus.');
    });

    it('opens with the saved text, and clearing it removes the field', async () => {
      const games = { a: played({ gameDate: '2026-09-20', opponentName: 'Kallion Kiri', homeScore: 2, awayScore: 1 }) };
      mockGetFilteredGames.mockResolvedValue(Object.entries(games));
      mockGetSavedGames.mockResolvedValue(games);
      renderWithProviders({
        kind: 'season',
        seasons: [{ id: 's1', name: 'Season 1', reportText: 'Syksy meni hyvin.' }] as Season[],
      });
      await act(async () => {});
      fireEvent.click(actionsFor('Season 1'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('competition-report-s1'));
      });
      const view = await screen.findByTestId('plan-day-report');
      expect(within(view).getByTestId('day-report-open-editor')).toHaveTextContent('Syksy meni hyvin.');
      await act(async () => {
        fireEvent.click(within(view).getByTestId('day-report-open-editor'));
      });
      await act(async () => {
        fireEvent.change(within(view).getByTestId('day-report-text'), { target: { value: '' } });
      });
      await act(async () => {
        fireEvent.click(within(view).getByTestId('day-report-save'));
      });
      expect(defaultProps.updateSeasonMutation.mutateAsync).toHaveBeenCalledWith({ id: 's1', name: 'Season 1' });
    });

    it('tells the coach when the save fails', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
      const games = { a: played({ gameDate: '2026-12-12', opponentName: 'Early FC', homeScore: 2, awayScore: 0 }) };
      mockGetFilteredGames.mockResolvedValue(Object.entries(games));
      mockGetSavedGames.mockResolvedValue(games);
      (defaultProps.updateTournamentMutation.mutateAsync as jest.Mock).mockRejectedValueOnce(new Error('offline'));
      renderWithProviders({ kind: 'tournament' });
      await act(async () => {});
      fireEvent.click(actionsFor('Tournament 1'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('competition-report-t1'));
      });
      const view = await screen.findByTestId('plan-day-report');
      await act(async () => {
        fireEvent.click(within(view).getByTestId('day-report-open-editor'));
      });
      await act(async () => {
        fireEvent.change(within(view).getByTestId('day-report-text'), { target: { value: 'Teksti' } });
      });
      await act(async () => {
        fireEvent.click(within(view).getByTestId('day-report-save'));
      });
      expect(await screen.findByText('Could not save the summary. Try again.')).toBeInTheDocument();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Failed to save the report text'),
        expect.any(Error),
      );
      consoleErrorSpy.mockRestore();
    });

    it('opens the league report (totals) from the league\'s details sheet', async () => {
      const games = {
        a: played({ gameDate: '2026-09-20', opponentName: 'Kallion Kiri', homeScore: 2, awayScore: 1 }),
        b: played({ gameDate: '2026-09-27', opponentName: 'Harjun Haukat', homeScore: 0, awayScore: 0 }),
      };
      mockGetFilteredGames.mockResolvedValue(Object.entries(games));
      mockGetSavedGames.mockResolvedValue(games);
      renderWithProviders({ kind: 'season' });
      await act(async () => {});
      fireEvent.click(screen.getByText('Season 1'));
      fireEvent.click(await screen.findByTestId('summary-edit'));
      await act(async () => {
        fireEvent.click(await screen.findByTestId('competition-details-report'));
      });
      const view = await screen.findByTestId('plan-day-report');
      expect(within(view).getByTestId('series-report-game-1')).toHaveTextContent('20.9.');
      expect(within(view).getByTestId('series-report-players')).toHaveTextContent('ST ×2');
    });
  });
});


/**
 * The competition summary page (#34): a card opens it; its rows open games,
 * its stats link opens Tilastot filtered to it, and the report is at the bottom.
 */
describe('competition summary page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetFilteredGames.mockResolvedValue([]);
  });

  const game = (over: Partial<AppState>): AppState =>
    TestFixtures.games.completed({
      teamName: 'Kotkat P11',
      homeOrAway: 'home',
      availablePlayers: [{ id: 'p1', name: 'Test Player' } as Player],
      selectedPlayerIds: ['p1'],
      playersOnField: [],
      playerPositions: undefined,
      gameEvents: [],
      shootoutKicks: undefined,
      isPlayed: true,
      seasonId: '',
      tournamentId: 't1',
      ...over,
    });
  const games = {
    won: game({ gameDate: '2026-12-12', gameTime: '09:00', opponentName: 'Early FC', homeScore: 2, awayScore: 0,
      gameEvents: [{ id: 'e1', type: 'goal', time: 60, scorerId: 'p1' }] }),
    next: game({ gameDate: '2026-12-13', gameTime: '10:00', opponentName: 'Tomorrow FC', isPlayed: false,
      gameStatus: 'notStarted', homeScore: 0, awayScore: 0 }),
  };

  const openSummary = async (props: Record<string, unknown> = {}) => {
    renderWithProviders({ kind: 'tournament', ...props } as Partial<typeof defaultProps>);
    await act(async () => {});
    fireEvent.click(screen.getByText('Tournament 1'));
    await act(async () => {});
  };

  /** @critical tapping a competition opens its summary, not the edit form */
  it('a card opens the summary with the record, upcoming and played games', async () => {
    await openSummary({ savedGames: games });
    expect(screen.getByTestId('competition-summary-top')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /select player of tournament/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('summary-wdl')).toHaveTextContent('1-0-0');
    expect(screen.getByTestId('summary-upcoming-next')).toHaveTextContent('Tomorrow FC');
    expect(screen.getByTestId('summary-played-won')).toHaveTextContent('2–0');
    expect(screen.getByTestId('summary-top-scorers')).toHaveTextContent('Test1');
  });

  it('Muokkaa opens the unchanged edit form over the summary', async () => {
    await openSummary({ savedGames: games });
    fireEvent.click(screen.getByTestId('summary-edit'));
    expect(await screen.findByRole('combobox', { name: /select player of tournament/i })).toBeInTheDocument();
  });

  /** @critical a game row opens that game through the app's load path */
  it('a game row opens that game', async () => {
    const onOpenGame = jest.fn();
    await openSummary({ savedGames: games, onOpenGame });
    fireEvent.click(screen.getByTestId('summary-played-won'));
    fireEvent.click(screen.getByTestId('summary-upcoming-next'));
    expect(onOpenGame.mock.calls).toEqual([['won'], ['next']]);
  });

  it('"Show all stats" asks for Tilastot filtered to this competition', async () => {
    const onOpenStats = jest.fn();
    await openSummary({ savedGames: games, onOpenStats });
    fireEvent.click(screen.getByTestId('summary-open-stats'));
    expect(onOpenStats).toHaveBeenCalledWith('tournament', 't1');
  });

  it('offers no stats link for an archived competition', async () => {
    renderWithProviders({ kind: 'tournament', savedGames: games, onOpenStats: jest.fn(),
      tournaments: [{ id: 't1', name: 'Tournament 1', archived: true }] } as Partial<typeof defaultProps>);
    await act(async () => {});
    if (!screen.queryByText('Tournament 1')) fireEvent.click(screen.getByTestId('competitions-toggle-archived'));
    fireEvent.click(screen.getByText('Tournament 1'));
    await act(async () => {});
    expect(screen.getByTestId('summary-stats')).toBeInTheDocument();
    expect(screen.queryByTestId('summary-open-stats')).not.toBeInTheDocument();
  });

  it('opens the report, and the share view straight from "Share"', async () => {
    mockGetSavedGames.mockResolvedValue(games);
    await openSummary({ savedGames: games });
    await act(async () => {
      fireEvent.click(screen.getByTestId('summary-share'));
    });
    expect(await screen.findByText('Share tournament summary')).toBeInTheDocument();
  });

  it('offers no report before a game is played, and says when there are no games', async () => {
    await openSummary({ savedGames: { next: games.next } });
    expect(screen.queryByTestId('summary-report')).not.toBeInTheDocument();
    expect(screen.queryByTestId('summary-share')).not.toBeInTheDocument();
    expect(screen.queryByTestId('summary-stats')).not.toBeInTheDocument();
  });
});
