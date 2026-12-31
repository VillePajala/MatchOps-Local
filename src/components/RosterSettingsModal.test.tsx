import React from 'react';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom';

import RosterSettingsModal from './RosterSettingsModal';
import type { Player } from '@/types';
import { ToastProvider } from '@/contexts/ToastProvider';
import { PremiumProvider } from '@/contexts/PremiumContext';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string | undefined) => fallback || key,
  }),
}));

// Mock usePremium to enable limit testing
// Default mock allows all operations (checkAndPrompt returns true)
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
    limit: 18,
    current: 2,
    checkAndPrompt: jest.fn().mockReturnValue(true),
  }),
}));

const mockOnClose = jest.fn();
const mockOnAddPlayer = jest.fn();
const mockOnRemovePlayer = jest.fn();
const mockOnRenamePlayer = jest.fn();
const mockOnSetJerseyNumber = jest.fn();
const mockOnSetPlayerNotes = jest.fn();
const mockOnOpenPlayerStats = jest.fn();
const mockOnUpdatePlayer = jest.fn();

const mockPlayers: Player[] = [
  { id: 'p1', name: 'Player One', nickname: 'P1', jerseyNumber: '10', notes: 'Note 1' },
  { id: 'p2', name: 'Player Two', nickname: 'P2', jerseyNumber: '20', notes: 'Note 2' },
];

const defaultProps = {
  isOpen: true,
  onClose: mockOnClose,
  availablePlayers: mockPlayers,
  onUpdatePlayer: mockOnUpdatePlayer,
  onRenamePlayer: mockOnRenamePlayer,
  onSetJerseyNumber: mockOnSetJerseyNumber,
  onSetPlayerNotes: mockOnSetPlayerNotes,
  onRemovePlayer: mockOnRemovePlayer,
  onAddPlayer: mockOnAddPlayer,
  selectedPlayerIds: [],
  onOpenPlayerStats: mockOnOpenPlayerStats,
};

// Test wrapper with required providers
const createTestQueryClient = () => new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});

const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={createTestQueryClient()}>
    <PremiumProvider>
      <ToastProvider>
        {children}
      </ToastProvider>
    </PremiumProvider>
  </QueryClientProvider>
);

describe('<RosterSettingsModal />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders the modal when isOpen is true', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );
    expect(screen.getByText('All Players')).toBeInTheDocument();
    expect(screen.getByText('Player One')).toBeInTheDocument();
    expect(screen.getByText('Player Two')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Player/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Done/i })).toBeInTheDocument();
  });

  test('shows each player\'s shirt number in the list', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );
    const numbers = screen.getAllByTestId('roster-player-number').map((n) => n.textContent);
    expect(numbers).toEqual(expect.arrayContaining(['10', '20']));
  });

  test('does not render when isOpen is false', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} isOpen={false} />
      </TestWrapper>
    );
    expect(screen.queryByText('All Players')).not.toBeInTheDocument();
  });

  test('calls onClose when Done button is clicked', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );
    const doneButton = screen.getByRole('button', { name: /Done/i });
    fireEvent.click(doneButton);
    expect(mockOnClose).toHaveBeenCalledTimes(1);
  });

  test('shows add player form when Add Player button is clicked', async () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );
    const addButton = screen.getByRole('button', { name: /Add Player/i });
    fireEvent.click(addButton);

    // Should open PlayerDetailsModal
    await waitFor(() => {
      expect(screen.getByPlaceholderText(/Enter player name/i)).toBeInTheDocument();
    });
  });

  test('adds a new player when form is submitted', async () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );

    // Open modal
    const addButton = screen.getByRole('button', { name: /Add Player/i });
    fireEvent.click(addButton);

    // Wait for modal to open
    await waitFor(() => {
      expect(screen.getByPlaceholderText(/Enter player name/i)).toBeInTheDocument();
    });

    // Fill form in modal
    const newPlayer = {
      name: 'New Player',
      nickname: 'NP',
      jerseyNumber: '99',
      notes: 'Test notes',
    };

    fireEvent.change(screen.getByPlaceholderText(/Enter player name/i), { target: { value: newPlayer.name }});
    fireEvent.change(screen.getByPlaceholderText(/Optional nickname/i), { target: { value: newPlayer.nickname }});
    fireEvent.change(screen.getByPlaceholderText(/e\.g\., 10/i), { target: { value: newPlayer.jerseyNumber }});
    fireEvent.change(screen.getByPlaceholderText(/Optional notes about this player/i), { target: { value: newPlayer.notes }});

    // Submit - click the Add button in the modal footer
    const submitButtons = screen.getAllByRole('button', { name: /Add/i });
    const addButton2 = submitButtons.find(btn => btn.textContent === 'Add');
    if (!addButton2) throw new Error('Add button not found in modal');
    fireEvent.click(addButton2);

    await waitFor(() => {
      expect(mockOnAddPlayer).toHaveBeenCalledWith(newPlayer);
    });
  });

  /**
   * Review 7.11: the second tap of a double tap on Add lands on the roster row that
   * was under the button once the form closes - it must not open that player.
   */
  test('a tap on a row right after the add form closes is ignored, a later one opens it', async () => {
    jest.useFakeTimers();
    try {
      mockOnAddPlayer.mockResolvedValue(true);
      render(
        <TestWrapper>
          <RosterSettingsModal {...defaultProps} />
        </TestWrapper>
      );
      fireEvent.click(screen.getByRole('button', { name: /Add Player/i }));
      fireEvent.change(screen.getByPlaceholderText(/Enter player name/i), { target: { value: 'Uusi' } });
      const add = screen.getAllByRole('button', { name: /Add/i }).find((b) => b.textContent === 'Add');
      if (!add) throw new Error('Add button not found in modal');
      await act(async () => { fireEvent.click(add); });
      expect(screen.queryByPlaceholderText(/Enter player name/i)).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Player One')); // the double tap's second half
      expect(screen.queryByText(/Player Details/i)).not.toBeInTheDocument();

      act(() => { jest.advanceTimersByTime(500); });
      fireEvent.click(screen.getByText('Player One'));
      expect(screen.getByText(/Player Details/i)).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  test('edits player when edit form is submitted', async () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );

    // Click on player name to open edit modal
    const playerName = screen.getByText('Player One');
    fireEvent.click(playerName);

    // Wait for edit modal to open
    await waitFor(() => {
      expect(screen.getByText(/Player Details/i)).toBeInTheDocument();
    });

    // Fill edit form in modal
    const updatedData = {
      name: 'Updated Name',
      nickname: 'UN',
      jerseyNumber: '11',
      notes: 'Updated notes'
    };

    fireEvent.change(screen.getByDisplayValue('Player One'), { target: { value: updatedData.name }});
    fireEvent.change(screen.getByDisplayValue('P1'), { target: { value: updatedData.nickname }});
    fireEvent.change(screen.getByDisplayValue('10'), { target: { value: updatedData.jerseyNumber }});
    fireEvent.change(screen.getByDisplayValue('Note 1'), { target: { value: updatedData.notes }});

    // Save - click the Save button in the modal footer
    const saveButton = screen.getByRole('button', { name: /^Save$/i });
    fireEvent.click(saveButton);

    // Should call unified update with all changed fields
    await waitFor(() => {
      expect(mockOnUpdatePlayer).toHaveBeenCalledWith('p1', {
        name: updatedData.name,
        nickname: updatedData.nickname,
        jerseyNumber: updatedData.jerseyNumber,
        notes: updatedData.notes
      });
    });
  });

  test('removes player when remove button is clicked', async () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );

    // Open the actions menu for first player (P1)
    const actionsButtons = screen.getAllByTitle('Actions');
    fireEvent.click(actionsButtons[0]);

    // Click Delete in the dropdown
    const deleteButton = screen.getByRole('button', { name: /Delete/i });
    fireEvent.click(deleteButton);

    // Wait for confirmation modal to appear
    await waitFor(() => {
      expect(screen.getByText(/Past games keep the player in their statistics/i)).toBeInTheDocument();
    });

    // Click Remove in the confirmation modal (not the Delete buttons)
    const allButtons = screen.getAllByRole('button');
    const removeButton = allButtons.find(btn =>
      btn.textContent === 'Remove' && btn.className.includes('bg-[#d13438]')
    );
    fireEvent.click(removeButton!);

    await waitFor(() => {
      expect(mockOnRemovePlayer).toHaveBeenCalledWith('p1');
    });
  });



  test('opens player stats', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );

    // Open the actions menu for first player (P1)
    const actionsButtons = screen.getAllByTitle('Actions');
    fireEvent.click(actionsButtons[0]);

    // Click Stats in the dropdown
    const statsButton = screen.getByRole('button', { name: /Stats/i });
    fireEvent.click(statsButton);

    expect(mockOnOpenPlayerStats).toHaveBeenCalledWith('p1');
  });

  /** Phase 3 entry point: a player's menu in Seura opens Ulkoiset pelit for that player. */
  test('opens external games for the player from the actions menu', () => {
    const onOpenExternalGames = jest.fn();
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} onOpenExternalGames={onOpenExternalGames} />
      </TestWrapper>
    );
    fireEvent.click(screen.getAllByTitle('Actions')[1]);
    fireEvent.click(screen.getByRole('button', { name: /Add to stats/i }));
    expect(onOpenExternalGames).toHaveBeenCalledWith('p2');
  });

  test('hides the external games item when no handler is given', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );
    fireEvent.click(screen.getAllByTitle('Actions')[0]);
    expect(screen.queryByRole('button', { name: /Add to stats/i })).not.toBeInTheDocument();
  });

  test('filters players by search input', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );
    const searchInput = screen.getByPlaceholderText('Search players...');
    fireEvent.change(searchInput, { target: { value: 'Two' } });
    expect(screen.queryByText('Player One')).not.toBeInTheDocument();
    expect(screen.getByText('Player Two')).toBeInTheDocument();
  });

  /** Review 7.L7: an empty roster card used to say nothing. */
  test('says why the list is empty: no search hits, or no players yet', () => {
    const { unmount } = render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );
    fireEvent.change(screen.getByPlaceholderText('Search players...'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('roster-empty')).toHaveTextContent('No player matches'); // this mock does not interpolate
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText('Player One')).toBeInTheDocument();
    unmount();
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} availablePlayers={[]} />
      </TestWrapper>
    );
    expect(screen.getByTestId('roster-empty')).toHaveTextContent('No players yet');
    expect(screen.getAllByTestId('tour-add-player')).toHaveLength(1);
  });

  /** @edge-case an unread roster is never called empty */
  test('says loading or failed, not "no players yet", while the roster is unknown', () => {
    const { unmount } = render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} availablePlayers={[]} isRosterLoading />
      </TestWrapper>
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading...');
    expect(screen.queryByTestId('roster-empty')).not.toBeInTheDocument();
    unmount();
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} availablePlayers={[]} rosterLoadFailed />
      </TestWrapper>
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the players');
    expect(screen.queryByTestId('roster-empty')).not.toBeInTheDocument();
  });

  /** Review 7.L6: players are also found by shirt number. */
  test('finds a player by shirt number', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} />
      </TestWrapper>
    );
    fireEvent.change(screen.getByPlaceholderText('Search players...'), { target: { value: '20' } });
    expect(screen.queryByText('Player One')).not.toBeInTheDocument();
    expect(screen.getByText('Player Two')).toBeInTheDocument();
  });

});

/**
 * Archiving (arkistoi): a player who left stays in history but is hidden from the
 * roster list by default, with a toggle to show archived players and restore them.
 * @critical
 */
describe('RosterSettingsModal - archived players', () => {
  const withArchived: Player[] = [
    ...mockPlayers,
    { id: 'p3', name: 'Left Club', archived: true },
  ];
  const renderWith = (players: Player[]) =>
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} availablePlayers={players} />
      </TestWrapper>
    );

  beforeEach(() => jest.clearAllMocks());

  test('hides archived players until the toggle shows them, marked as archived', () => {
    renderWith(withArchived);
    expect(screen.queryByText('Left Club')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('roster-toggle-archived'));
    expect(screen.getByText('Left Club')).toBeInTheDocument();
    expect(screen.getByText('archived')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('roster-toggle-archived'));
    expect(screen.queryByText('Left Club')).not.toBeInTheDocument();
  });

  test('shows no toggle when nobody is archived', () => {
    renderWith(mockPlayers);
    expect(screen.queryByTestId('roster-toggle-archived')).not.toBeInTheDocument();
  });

  test('Archive sets archived: true through onUpdatePlayer (nothing is deleted)', async () => {
    renderWith(withArchived);
    fireEvent.click(screen.getAllByTitle('Actions')[0]);
    fireEvent.click(screen.getByRole('button', { name: /Archive/ }));
    await waitFor(() => expect(mockOnUpdatePlayer).toHaveBeenCalledWith('p1', { archived: true }));
    expect(mockOnRemovePlayer).not.toHaveBeenCalled();
  });

  test('Restore clears the flag', async () => {
    renderWith(withArchived);
    fireEvent.click(screen.getByTestId('roster-toggle-archived'));
    // The list sorts by last name; open the menu on Left Club's own row.
    const row = screen.getByText('Left Club').closest('.cursor-pointer') as HTMLElement;
    fireEvent.click(within(row).getByTitle('Actions'));
    fireEvent.click(screen.getByRole('button', { name: /Restore/ }));
    await waitFor(() => expect(mockOnUpdatePlayer).toHaveBeenCalledWith('p3', { archived: false }));
  });
});

/**
 * Roster sorting functionality tests
 * @integration - Tests sorting options for master roster
 */
describe('RosterSettingsModal - Sorting', () => {
  // Create players with different names and creation timestamps in IDs
  const sortTestPlayers: Player[] = [
    { id: 'player_1000000001_abc', name: 'Charlie Brown', nickname: 'CB', jerseyNumber: '10', notes: '' },
    { id: 'player_1000000003_def', name: 'Alice Smith', nickname: 'AS', jerseyNumber: '20', notes: '' },
    { id: 'player_1000000002_ghi', name: 'Bob Johnson', nickname: 'BJ', jerseyNumber: '30', notes: '' },
  ];

  const sortProps = {
    ...defaultProps,
    availablePlayers: sortTestPlayers,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  /**
   * Tests default sorting by last name
   * @critical - Last name A-Z should be default sort
   */
  test('sorts by last name (A-Z) by default', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...sortProps} />
      </TestWrapper>
    );

    // Get all player names in order
    const playerNames = screen.getAllByTitle(/Charlie Brown|Alice Smith|Bob Johnson/);

    // Should be sorted by last name: Brown, Johnson, Smith
    expect(playerNames[0]).toHaveTextContent('Charlie Brown');
    expect(playerNames[1]).toHaveTextContent('Bob Johnson');
    expect(playerNames[2]).toHaveTextContent('Alice Smith');
  });

  /**
   * Tests sorting by newest creation date
   * @integration - Verifies timestamp extraction from player IDs
   */
  test('sorts by newest first when selected', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...sortProps} />
      </TestWrapper>
    );

    // Change sort to Newest
    const sortSelect = screen.getByRole('combobox', { name: /Sort by/i });
    fireEvent.change(sortSelect, { target: { value: 'creationNewest' } });

    // Get all player cards in order
    const playerCards = screen.getAllByTitle(/Charlie Brown|Alice Smith|Bob Johnson/);

    // Should be sorted by timestamp descending: Alice (3), Bob (2), Charlie (1)
    expect(playerCards[0]).toHaveTextContent('Alice Smith');
    expect(playerCards[1]).toHaveTextContent('Bob Johnson');
    expect(playerCards[2]).toHaveTextContent('Charlie Brown');
  });

  /**
   * Tests sorting by oldest creation date
   * @integration - Verifies timestamp extraction from player IDs
   */
  test('sorts by oldest first when selected', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...sortProps} />
      </TestWrapper>
    );

    // Change sort to Oldest
    const sortSelect = screen.getByRole('combobox', { name: /Sort by/i });
    fireEvent.change(sortSelect, { target: { value: 'creationOldest' } });

    // Get all player cards in order
    const playerCards = screen.getAllByTitle(/Charlie Brown|Alice Smith|Bob Johnson/);

    // Should be sorted by timestamp ascending: Charlie (1), Bob (2), Alice (3)
    expect(playerCards[0]).toHaveTextContent('Charlie Brown');
    expect(playerCards[1]).toHaveTextContent('Bob Johnson');
    expect(playerCards[2]).toHaveTextContent('Alice Smith');
  });

  /**
   * Tests last name extraction from full name
   * @edge-case - Handles various name formats
   */
  test('extracts last name correctly from multi-word names', () => {
    const multiWordNamePlayers: Player[] = [
      { id: 'player_1_a', name: 'Mary Jane Watson', nickname: '', jerseyNumber: '1', notes: '' },
      { id: 'player_2_b', name: 'Peter Parker', nickname: '', jerseyNumber: '2', notes: '' },
      { id: 'player_3_c', name: 'Norman Osborn', nickname: '', jerseyNumber: '3', notes: '' },
    ];

    render(
      <TestWrapper>
        <RosterSettingsModal {...sortProps} availablePlayers={multiWordNamePlayers} />
      </TestWrapper>
    );

    // Default sort by last name: Osborn, Parker, Watson
    const playerCards = screen.getAllByTitle(/Mary Jane Watson|Peter Parker|Norman Osborn/);
    expect(playerCards[0]).toHaveTextContent('Norman Osborn');
    expect(playerCards[1]).toHaveTextContent('Peter Parker');
    expect(playerCards[2]).toHaveTextContent('Mary Jane Watson');
  });

  /**
   * Tests sort selector displays correct options
   */
  test('displays all sort options', () => {
    render(
      <TestWrapper>
        <RosterSettingsModal {...sortProps} />
      </TestWrapper>
    );

    const sortSelect = screen.getByRole('combobox', { name: /Sort by/i });

    // Check all options exist
    expect(sortSelect).toContainHTML('Last Name');
    expect(sortSelect).toContainHTML('Newest');
    expect(sortSelect).toContainHTML('Oldest');
  });

  /**
   * Tests sorting works with search filter
   * @integration - Sorting should apply to filtered results
   */
  test('sorting works together with search filter', () => {
    const playersWithCommonName: Player[] = [
      { id: 'player_1000000001_a', name: 'John Zebra', nickname: '', jerseyNumber: '1', notes: '' },
      { id: 'player_1000000002_b', name: 'John Apple', nickname: '', jerseyNumber: '2', notes: '' },
      { id: 'player_1000000003_c', name: 'Jane Banana', nickname: '', jerseyNumber: '3', notes: '' },
    ];

    render(
      <TestWrapper>
        <RosterSettingsModal {...sortProps} availablePlayers={playersWithCommonName} />
      </TestWrapper>
    );

    // Filter to only Johns
    const searchInput = screen.getByPlaceholderText('Search players...');
    fireEvent.change(searchInput, { target: { value: 'John' } });

    // Should show only Johns, sorted by last name: Apple, Zebra
    const filteredPlayers = screen.getAllByTitle(/John Zebra|John Apple/);
    expect(filteredPlayers).toHaveLength(2);
    expect(filteredPlayers[0]).toHaveTextContent('John Apple');
    expect(filteredPlayers[1]).toHaveTextContent('John Zebra');
  });
});

/**
 * Premium limit enforcement tests
 * @critical - Tests that free users are blocked when hitting player limit
 */
describe('RosterSettingsModal - Premium Limit Enforcement', () => {
  let mockCheckAndPrompt: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCheckAndPrompt = jest.fn();
  });

  /** Archived players have left the squad: they do not count toward the limit. */
  test('counts only active players toward the player limit', () => {
    const usePremiumModule = require('@/hooks/usePremium');
    const original = usePremiumModule.useResourceLimit;
    const spy = jest.fn(() => ({ canAdd: true, remaining: 1, limit: 18, current: 2, checkAndPrompt: mockCheckAndPrompt }));
    usePremiumModule.useResourceLimit = spy;
    try {
      render(
        <TestWrapper>
          <RosterSettingsModal
            {...defaultProps}
            availablePlayers={[...mockPlayers, { id: 'p3', name: 'Left Club', archived: true }]}
          />
        </TestWrapper>
      );
      expect(spy).toHaveBeenCalledWith('player', 2);
    } finally {
      usePremiumModule.useResourceLimit = original;
    }
  });

  /**
   * Tests player creation blocked when limit reached
   * @critical - Monetization: free users cannot exceed 18 player limit
   */
  test('blocks player creation when free limit is reached', async () => {
    mockCheckAndPrompt.mockReturnValue(false);

    // Re-mock usePremium for this specific test
    const usePremiumModule = require('@/hooks/usePremium');
    const originalUseResourceLimit = usePremiumModule.useResourceLimit;

    usePremiumModule.useResourceLimit = jest.fn(() => ({
      canAdd: false,
      remaining: 0,
      limit: 18,
      current: 18,
      checkAndPrompt: mockCheckAndPrompt,
    }));

    // Create 18 players to hit the limit
    const playersAtLimit: Player[] = Array.from({ length: 18 }, (_, i) => ({
      id: `p${i + 1}`,
      name: `Player ${i + 1}`,
      nickname: `P${i + 1}`,
      jerseyNumber: `${i + 1}`,
      notes: '',
    }));

    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} availablePlayers={playersAtLimit} />
      </TestWrapper>
    );

    // The Add Player button should still be visible
    const addButton = screen.getByRole('button', { name: /Add Player/i });
    expect(addButton).toBeInTheDocument();

    // Click the button
    fireEvent.click(addButton);

    // checkAndPrompt should have been called
    expect(mockCheckAndPrompt).toHaveBeenCalled();

    // Modal should NOT open (no player name input visible)
    expect(screen.queryByPlaceholderText(/Enter player name/i)).not.toBeInTheDocument();

    // Restore original mock
    usePremiumModule.useResourceLimit = originalUseResourceLimit;
  });

  /**
   * Tests player creation allowed when under limit
   */
  test('allows player creation when under limit', async () => {
    // With only 2 players, we're well under the 18 player limit
    render(
      <TestWrapper>
        <RosterSettingsModal {...defaultProps} availablePlayers={mockPlayers} />
      </TestWrapper>
    );

    const addButton = screen.getByRole('button', { name: /Add Player/i });
    fireEvent.click(addButton);

    // Should open PlayerDetailsModal since we're under limit
    await waitFor(() => {
      expect(screen.getByPlaceholderText(/Enter player name/i)).toBeInTheDocument();
    });
  });
});