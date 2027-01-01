import React from 'react';
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlayerDetailsModal from './PlayerDetailsModal';
import { Player } from '@/types';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';

jest.mock('@/hooks/usePlayerTeamNames', () => ({ usePlayerTeamNames: () => undefined }));

type PlayerDetailsModalProps = React.ComponentProps<typeof PlayerDetailsModal>;

const mockPlayers: Player[] = [
  { id: 'p1', name: 'John Doe', nickname: 'JD', jerseyNumber: '10', notes: '', isGoalie: false },
  { id: 'p2', name: 'Jane Smith', nickname: '', jerseyNumber: '1', notes: '', isGoalie: true },
];

const mockPlayer: Player = {
  id: 'p1',
  name: 'John Doe',
  nickname: 'JD',
  jerseyNumber: '10',
  notes: 'Excellent striker',
  isGoalie: false,
};

const defaultProps: PlayerDetailsModalProps = {
  isOpen: true,
  onClose: jest.fn(),
  mode: 'edit',
  player: mockPlayer,
  players: mockPlayers,
  onUpdatePlayer: jest.fn().mockResolvedValue(undefined),
  isRosterUpdating: false,
};

const renderWithProviders = (props: Partial<PlayerDetailsModalProps> = {}) => {
  return render(
    <I18nextProvider i18n={i18n}>
      <PlayerDetailsModal {...defaultProps} {...props} />
    </I18nextProvider>
  );
};

describe('PlayerDetailsModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The modal now registers with the module-level hardware-back stack; reset
    // it between tests so pushed sentinels/entries don't leak across cases.
    jest.requireActual('@/hooks/useModalHardwareBack').__resetModalHardwareBackForTests();
  });

  describe('Rendering', () => {
    it('renders player details when open in edit mode', async () => {
      await act(async () => {
        renderWithProviders();
      });

      expect(screen.getByDisplayValue('John Doe')).toBeInTheDocument();
      expect(screen.getByDisplayValue('JD')).toBeInTheDocument();
      expect(screen.getByDisplayValue('10')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Excellent striker')).toBeInTheDocument();
    });

    it('renders create form when in create mode', async () => {
      await act(async () => {
        renderWithProviders({
          mode: 'create',
          player: undefined,
          onAddPlayer: jest.fn(),
          onUpdatePlayer: undefined,
        });
      });

      expect(screen.getByText('Add Player')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Enter player name')).toHaveValue('');
    });

    it('does not render when isOpen is false', () => {
      renderWithProviders({ isOpen: false });

      expect(screen.queryByDisplayValue('John Doe')).not.toBeInTheDocument();
    });

    it('renders all form fields', async () => {
      await act(async () => {
        renderWithProviders();
      });

      expect(screen.getByPlaceholderText('Enter player name')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Optional nickname')).toBeInTheDocument();
      expect(screen.getByPlaceholderText('e.g., 10')).toBeInTheDocument();
      expect(screen.getByPlaceholderText(/Optional notes about this player/i)).toBeInTheDocument();
    });
  });

  describe('Form Interaction', () => {
    it('allows editing player name', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      const nameInput = screen.getByDisplayValue('John Doe');
      await user.clear(nameInput);
      await user.type(nameInput, 'Updated Name');

      expect(screen.getByDisplayValue('Updated Name')).toBeInTheDocument();
    });

    it('allows editing nickname', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      const nicknameInput = screen.getByDisplayValue('JD');
      await user.clear(nicknameInput);
      await user.type(nicknameInput, 'Johnny');

      expect(screen.getByDisplayValue('Johnny')).toBeInTheDocument();
    });

    it('allows editing jersey number', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      const jerseyInput = screen.getByDisplayValue('10');
      await user.clear(jerseyInput);
      await user.type(jerseyInput, '99');

      expect(screen.getByDisplayValue('99')).toBeInTheDocument();
    });

    it('allows editing notes', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      const notesInput = screen.getByDisplayValue('Excellent striker');
      await user.clear(notesInput);
      await user.type(notesInput, 'Great defender');

      expect(screen.getByDisplayValue('Great defender')).toBeInTheDocument();
    });
  });

  describe('Save Functionality', () => {
    it('saves changes when Save button is clicked', async () => {
      const onUpdatePlayer = jest.fn().mockResolvedValue(undefined);
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          onUpdatePlayer,
          onClose,
        });
      });

      const nameInput = screen.getByDisplayValue('John Doe');
      await user.clear(nameInput);
      await user.type(nameInput, 'Updated Player');

      const saveButton = screen.getByRole('button', { name: /Save/i });
      await user.click(saveButton);

      expect(onUpdatePlayer).toHaveBeenCalledWith('p1', {
        name: 'Updated Player',
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('marks a player as the keeper (review R4), edit mode only', async () => {
      const onUpdatePlayer = jest.fn().mockResolvedValue(undefined);
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ onUpdatePlayer });
      });
      const toggle = screen.getByTestId('player-goalie-toggle');
      expect(toggle).not.toBeChecked();
      await user.click(toggle);
      await user.click(screen.getByRole('button', { name: /Save/i }));
      expect(onUpdatePlayer).toHaveBeenCalledWith('p1', { isGoalie: true });
    });

    it('has no keeper toggle when adding a player', async () => {
      await act(async () => {
        renderWithProviders({ mode: 'create', player: null, onAddPlayer: jest.fn() });
      });
      expect(screen.queryByTestId('player-goalie-toggle')).not.toBeInTheDocument();
    });

    it('cancels via hardware back (Android, where the header X is hidden)', async () => {
      // Back must cancel THIS nested dialog, not fall through to the parent
      // roster manager and close it (discarding the add/edit).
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

    it('saves multiple field changes', async () => {
      const onUpdatePlayer = jest.fn().mockResolvedValue(undefined);
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          onUpdatePlayer,
          onClose,
        });
      });

      const nameInput = screen.getByDisplayValue('John Doe');
      await user.clear(nameInput);
      await user.type(nameInput, 'New Name');

      const nicknameInput = screen.getByDisplayValue('JD');
      await user.clear(nicknameInput);
      await user.type(nicknameInput, 'NN');

      const jerseyInput = screen.getByDisplayValue('10');
      await user.clear(jerseyInput);
      await user.type(jerseyInput, '7');

      const saveButton = screen.getByRole('button', { name: /Save/i });
      await user.click(saveButton);

      expect(onUpdatePlayer).toHaveBeenCalledWith('p1', {
        name: 'New Name',
        nickname: 'NN',
        jerseyNumber: '7',
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does not call onUpdatePlayer when no changes are made', async () => {
      const onUpdatePlayer = jest.fn().mockResolvedValue(undefined);
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          onUpdatePlayer,
          onClose,
        });
      });

      const saveButton = screen.getByRole('button', { name: /Save/i });
      await user.click(saveButton);

      expect(onUpdatePlayer).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('creates player when in create mode', async () => {
      const onAddPlayer = jest.fn();
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          mode: 'create',
          player: undefined,
          onAddPlayer,
          onUpdatePlayer: undefined,
          onClose,
        });
      });

      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'New Player');

      const nicknameInput = screen.getByPlaceholderText('Optional nickname');
      await user.type(nicknameInput, 'NP');

      const jerseyInput = screen.getByPlaceholderText('e.g., 10');
      await user.type(jerseyInput, '15');

      const createButton = screen.getByRole('button', { name: /^Add$/i });
      await user.click(createButton);

      expect(onAddPlayer).toHaveBeenCalledWith({
        name: 'New Player',
        nickname: 'NP',
        jerseyNumber: '15',
        notes: '',
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    /**
     * "Add next" saves the player and keeps the form open, empty, for the next
     * one; the plain Add still saves and closes.
     * @critical
     */
    it('"Add next" saves and keeps the form open, cleared, for the next player', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(true);
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, onAddPlayer, onUpdatePlayer: undefined, onClose });
      });

      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'First Kid');
      await user.type(screen.getByPlaceholderText('e.g., 10'), '7');
      await user.click(screen.getByTestId('player-add-next'));

      expect(onAddPlayer).toHaveBeenCalledWith({ name: 'First Kid', nickname: '', jerseyNumber: '7', notes: '' });
      expect(onClose).not.toHaveBeenCalled();
      await waitFor(() => expect(nameInput).toHaveValue(''));
      expect(screen.getByPlaceholderText('e.g., 10')).toHaveValue('');
      expect(screen.getByTestId('player-added-status')).toHaveTextContent('First Kid');
      expect(nameInput).toHaveFocus();

      await user.type(nameInput, 'Second Kid');
      expect(screen.queryByTestId('player-added-status')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /^Add$/i }));
      expect(onAddPlayer).toHaveBeenLastCalledWith({ name: 'Second Kid', nickname: '', jerseyNumber: '', notes: '' });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('several names separated by commas become several players; a taken one stays in the field', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(true);
      const onClose = jest.fn();
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, onAddPlayer, onUpdatePlayer: undefined, onClose });
      });
      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'Aino, John Doe, Hilla');
      await user.click(screen.getByRole('button', { name: /^Add$/i }));
      await waitFor(() => expect(nameInput).toHaveValue('John Doe'));
      expect(onAddPlayer.mock.calls.map(([p]) => p.name)).toEqual(['Aino', 'Hilla']);
      expect(screen.getByText('A player with this name already exists')).toBeInTheDocument();
      expect(screen.getByTestId('player-added-status')).toHaveTextContent('Aino, Hilla');
      expect(onClose).not.toHaveBeenCalled();

      await user.clear(nameInput);
      await user.type(nameInput, 'Eeli, Onni');
      await user.click(screen.getByRole('button', { name: /^Add$/i }));
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(onAddPlayer).toHaveBeenCalledTimes(4);
    });

    it('names with a comma in them stay whole in the field when they were not added', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(false);
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, onAddPlayer, onUpdatePlayer: undefined });
      });
      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'Virtanen, Aino; Eeli');
      await user.click(screen.getByRole('button', { name: /^Add$/i }));
      await waitFor(() => expect(onAddPlayer).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(nameInput).toHaveValue('Virtanen, Aino; Eeli'));
    });

    it('the separator around one name is not saved into it, and a taken name is still noticed', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(true);
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, onAddPlayer, onUpdatePlayer: undefined });
      });
      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'John Doe;');
      await user.click(screen.getByTestId('player-add-next'));
      expect(await screen.findByText('A player with this name already exists')).toBeInTheDocument();
      await user.clear(nameInput);
      await user.type(nameInput, 'Nguyen, Linh;');
      await user.type(screen.getByPlaceholderText('e.g., 10'), '9');
      await user.click(screen.getByTestId('player-add-next'));
      await waitFor(() => expect(onAddPlayer).toHaveBeenCalledTimes(1));
      expect(onAddPlayer.mock.calls[0][0].name).toBe('Nguyen, Linh');
    });

    it('a comma with a shirt number, or a surname first, is one player', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(true);
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, onAddPlayer, onUpdatePlayer: undefined });
      });
      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'Virtanen, Aino');
      await user.click(screen.getByTestId('player-add-next'));
      await waitFor(() => expect(nameInput).toHaveValue(''));
      await user.type(nameInput, 'Oja, Sami');
      await user.type(screen.getByPlaceholderText('e.g., 10'), '9');
      await user.click(screen.getByTestId('player-add-next'));
      await waitFor(() => expect(onAddPlayer).toHaveBeenCalledTimes(2));
      expect(onAddPlayer.mock.calls.map(([p]) => p.name)).toEqual(['Virtanen, Aino', 'Oja, Sami']);
    });

    it('"Add next" keeps what was typed when the save fails', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(false);
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, onAddPlayer, onUpdatePlayer: undefined });
      });
      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'First Kid');
      await user.click(screen.getByTestId('player-add-next'));
      expect(await screen.findByTestId('player-save-error')).toBeInTheDocument();
      expect(nameInput).toHaveValue('First Kid');
      expect(screen.queryByTestId('player-added-status')).not.toBeInTheDocument();
    });

    it('has no "Add next" when editing a player', async () => {
      await act(async () => {
        renderWithProviders();
      });
      expect(screen.queryByTestId('player-add-next')).not.toBeInTheDocument();
    });

    it('trims whitespace from inputs when saving', async () => {
      const onAddPlayer = jest.fn();
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          mode: 'create',
          player: undefined,
          onAddPlayer,
          onUpdatePlayer: undefined,
          onClose,
        });
      });

      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, '  Spaced Name  ');

      const nicknameInput = screen.getByPlaceholderText('Optional nickname');
      await user.type(nicknameInput, '  Nick  ');

      const createButton = screen.getByRole('button', { name: /^Add$/i });
      await user.click(createButton);

      expect(onAddPlayer).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Spaced Name',
          nickname: 'Nick',
        })
      );
    });
  });

  describe('Validation', () => {
    it('disables Save button when name is empty', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      const nameInput = screen.getByDisplayValue('John Doe');
      await user.clear(nameInput);

      const saveButton = screen.getByRole('button', { name: /Save/i });
      expect(saveButton).toBeDisabled();
    });

    /**
     * Tests duplicate name validation in create mode
     * @critical - Prevents data integrity issues with duplicate player names
     */
    it('shows error when creating player with duplicate name', async () => {
      const onAddPlayer = jest.fn();
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          mode: 'create',
          player: undefined,
          onAddPlayer,
          onUpdatePlayer: undefined,
          onClose,
        });
      });

      // Try to create a player with an existing name
      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'John Doe'); // Already exists in mockPlayers

      const createButton = screen.getByRole('button', { name: /^Add$/i });
      await user.click(createButton);

      // Should show error and NOT call onAddPlayer or close
      expect(screen.getByText(/player with this name already exists/i)).toBeInTheDocument();
      expect(onAddPlayer).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    /**
     * Review 7.10: a duplicate shirt number used to close the form and drop the
     * input; the only message was off-screen under the roster list.
     * @critical
     */
    it('keeps the form open with the message at the field for a duplicate number', async () => {
      const onAddPlayer = jest.fn();
      const onClose = jest.fn();
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, onAddPlayer, onUpdatePlayer: undefined, onClose });
      });
      await user.type(screen.getByPlaceholderText('Enter player name'), 'Aino');
      await user.type(screen.getByPlaceholderText(/e\.g\., 10/i), '1'); // Jane Smith has 1
      await user.click(screen.getByRole('button', { name: /^Add$/i }));

      expect(screen.getByTestId('player-number-error')).toBeInTheDocument();
      expect(onAddPlayer).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByPlaceholderText('Enter player name')).toHaveValue('Aino');
    });

    /** Review 7.11: the second tap of a double tap does not save again. */
    it('a double tap on Add saves once', async () => {
      let finish: (v: boolean) => void = () => {};
      const onAddPlayer = jest.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
      const onClose = jest.fn();
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, onAddPlayer, onUpdatePlayer: undefined, onClose });
      });
      await user.type(screen.getByPlaceholderText('Enter player name'), 'Aino');
      const add = screen.getByRole('button', { name: /^Add$/i });
      await user.click(add);
      await user.click(add);
      expect(onAddPlayer).toHaveBeenCalledTimes(1);
      await act(async () => { finish(true); });
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it('keeps the form and what was typed when the add fails', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(false);
      const onClose = jest.fn();
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, onAddPlayer, onUpdatePlayer: undefined, onClose });
      });
      await user.type(screen.getByPlaceholderText('Enter player name'), 'Aino');
      await user.click(screen.getByRole('button', { name: /^Add$/i }));

      await waitFor(() => expect(screen.getByTestId('player-save-error')).toBeInTheDocument());
      expect(onAddPlayer).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByPlaceholderText('Enter player name')).toHaveValue('Aino');
    });

    /**
     * Tests duplicate name validation is case-insensitive
     * @critical - Ensures "john doe" and "John Doe" are treated as duplicates
     */
    it('shows error for duplicate name regardless of case', async () => {
      const onAddPlayer = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          mode: 'create',
          player: undefined,
          onAddPlayer,
          onUpdatePlayer: undefined,
        });
      });

      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'JOHN DOE'); // Different case but same name

      const createButton = screen.getByRole('button', { name: /^Add$/i });
      await user.click(createButton);

      expect(screen.getByText(/player with this name already exists/i)).toBeInTheDocument();
      expect(onAddPlayer).not.toHaveBeenCalled();
    });

    /**
     * Tests that error clears when user modifies name
     * @edge-case - UX improvement to allow correction
     */
    it('clears duplicate name error when name is modified', async () => {
      const onAddPlayer = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          mode: 'create',
          player: undefined,
          onAddPlayer,
          onUpdatePlayer: undefined,
        });
      });

      const nameInput = screen.getByPlaceholderText('Enter player name');
      await user.type(nameInput, 'John Doe');

      const createButton = screen.getByRole('button', { name: /^Add$/i });
      await user.click(createButton);

      // Error should appear
      expect(screen.getByText(/player with this name already exists/i)).toBeInTheDocument();

      // Type more to modify name
      await user.type(nameInput, ' Jr');

      // Error should be cleared
      expect(screen.queryByText(/player with this name already exists/i)).not.toBeInTheDocument();
    });

    /**
     * Tests that editing a player can keep their own name
     * @critical - Player should be able to save without changing their name
     */
    it('allows keeping same name when editing existing player', async () => {
      const onUpdatePlayer = jest.fn().mockResolvedValue(undefined);
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          onUpdatePlayer,
          onClose,
        });
      });

      // Just click save without changing name
      const saveButton = screen.getByRole('button', { name: /Save/i });
      await user.click(saveButton);

      // Should close without error (no changes = no validation needed)
      expect(screen.queryByText(/player with this name already exists/i)).not.toBeInTheDocument();
      expect(onClose).toHaveBeenCalled();
    });

    /**
     * Tests duplicate validation in edit mode excludes self
     * @critical - Can't rename to another player's name
     */
    it('shows error when renaming to another existing player name', async () => {
      const onUpdatePlayer = jest.fn().mockResolvedValue(undefined);
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          onUpdatePlayer,
          onClose,
        });
      });

      // Try to rename John Doe to Jane Smith (another existing player)
      const nameInput = screen.getByDisplayValue('John Doe');
      await user.clear(nameInput);
      await user.type(nameInput, 'Jane Smith');

      const saveButton = screen.getByRole('button', { name: /Save/i });
      await user.click(saveButton);

      // Should show error
      expect(screen.getByText(/player with this name already exists/i)).toBeInTheDocument();
      expect(onUpdatePlayer).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('disables Add button when name is empty in create mode', async () => {
      await act(async () => {
        renderWithProviders({
          mode: 'create',
          player: undefined,
          onAddPlayer: jest.fn(),
          onUpdatePlayer: undefined,
        });
      });

      const addButton = screen.getByRole('button', { name: /^Add$/i });
      expect(addButton).toBeDisabled();
    });

    it('disables Save button when isRosterUpdating is true', async () => {
      await act(async () => {
        renderWithProviders({
          isRosterUpdating: true,
        });
      });

      const saveButton = screen.getByRole('button', { name: /Saving.../i });
      expect(saveButton).toBeDisabled();
    });

    it('enables Save button when name is whitespace-only then cleared and typed', async () => {
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders();
      });

      const nameInput = screen.getByDisplayValue('John Doe');
      await user.clear(nameInput);
      await user.type(nameInput, '   ');

      const saveButton = screen.getByRole('button', { name: /Save/i });
      expect(saveButton).toBeDisabled();

      await user.clear(nameInput);
      await user.type(nameInput, 'Valid Name');

      expect(saveButton).toBeEnabled();
    });
  });

  describe('Cancel Functionality', () => {
    it('calls onClose when Cancel button is clicked', async () => {
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({ onClose });
      });

      const cancelButton = screen.getByRole('button', { name: /Cancel/i });
      await user.click(cancelButton);

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('calls onClose without saving changes when cancelled', async () => {
      const onUpdatePlayer = jest.fn().mockResolvedValue(undefined);
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          onUpdatePlayer,
          onClose,
        });
      });

      const nameInput = screen.getByDisplayValue('John Doe');
      await user.clear(nameInput);
      await user.type(nameInput, 'Changed Name');

      const cancelButton = screen.getByRole('button', { name: /Cancel/i });
      await user.click(cancelButton);

      expect(onUpdatePlayer).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('Error Handling', () => {
    it('handles async update error gracefully', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
      const onUpdatePlayer = jest.fn().mockRejectedValue(new Error('Update failed'));
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          onUpdatePlayer,
        });
      });

      const nameInput = screen.getByDisplayValue('John Doe');
      await user.clear(nameInput);
      await user.type(nameInput, 'Updated Name');

      const saveButton = screen.getByRole('button', { name: /Save/i });
      await user.click(saveButton);

      expect(consoleErrorSpy).toHaveBeenCalledWith('Failed to save player:', expect.any(Error));
      consoleErrorSpy.mockRestore();
    });

    it('does not close modal when update fails', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
      const onUpdatePlayer = jest.fn().mockRejectedValue(new Error('Update failed'));
      const onClose = jest.fn();
      const user = userEvent.setup();

      await act(async () => {
        renderWithProviders({
          onUpdatePlayer,
          onClose,
        });
      });

      const nameInput = screen.getByDisplayValue('John Doe');
      await user.clear(nameInput);
      await user.type(nameInput, 'Updated Name');

      const saveButton = screen.getByRole('button', { name: /Save/i });
      await user.click(saveButton);

      // Wait for error to be logged using waitFor instead of setTimeout
      await waitFor(() => {
        expect(consoleErrorSpy).toHaveBeenCalled();
      });

      expect(onClose).not.toHaveBeenCalled();
      consoleErrorSpy.mockRestore();
    });
  });

  describe('Form Reset', () => {
    it('resets form when switching from edit to create mode', async () => {
      const { rerender } = renderWithProviders();

      expect(screen.getByDisplayValue('John Doe')).toBeInTheDocument();

      await act(async () => {
        rerender(
          <I18nextProvider i18n={i18n}>
            <PlayerDetailsModal
              {...defaultProps}
              mode="create"
              player={undefined}
              onAddPlayer={jest.fn()}
              onUpdatePlayer={undefined}
            />
          </I18nextProvider>
        );
      });

      expect(screen.getByPlaceholderText('Enter player name')).toHaveValue('');
      expect(screen.getByPlaceholderText('Optional nickname')).toHaveValue('');
      expect(screen.getByPlaceholderText('e.g., 10')).toHaveValue('');
    });

    it('loads player data when switching to edit mode', async () => {
      const { rerender } = renderWithProviders({
        mode: 'create',
        player: undefined,
        onAddPlayer: jest.fn(),
        onUpdatePlayer: undefined,
      });

      expect(screen.getByPlaceholderText('Enter player name')).toHaveValue('');

      await act(async () => {
        rerender(
          <I18nextProvider i18n={i18n}>
            <PlayerDetailsModal {...defaultProps} />
          </I18nextProvider>
        );
      });

      expect(screen.getByDisplayValue('John Doe')).toBeInTheDocument();
      expect(screen.getByDisplayValue('JD')).toBeInTheDocument();
      expect(screen.getByDisplayValue('10')).toBeInTheDocument();
    });
  });

  /** The shared player list holds each child once (owner 2027-01-01). */
  describe('A near-same name', () => {
    const open = async (onAddPlayer: jest.Mock, onClose: jest.Mock, typed: string, players = mockPlayers) => {
      const user = userEvent.setup();
      await act(async () => {
        renderWithProviders({ mode: 'create', player: undefined, players, onAddPlayer, onUpdatePlayer: undefined, onClose });
      });
      await user.type(screen.getByPlaceholderText('Enter player name'), typed);
      await user.click(screen.getByTestId('tour-save-player'));
      return user;
    };

    /** @critical */
    it('adds nobody when it is the same player', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(true);
      const onClose = jest.fn();
      const user = await open(onAddPlayer, onClose, 'John');
      await user.click(await screen.findByRole('button', { name: 'Same player' }));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(onAddPlayer).not.toHaveBeenCalled();
    });

    it('adds the player when it is a different one', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(true);
      const onClose = jest.fn();
      const user = await open(onAddPlayer, onClose, 'John');
      await user.click(await screen.findByRole('button', { name: 'Different player' }));
      await waitFor(() => expect(onAddPlayer).toHaveBeenCalledWith(expect.objectContaining({ name: 'John' })));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
    });

    it('asks only about the near-same one of several names, and adds the rest', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(true);
      const onClose = jest.fn();
      const user = await open(onAddPlayer, onClose, 'Aino, John, Eeli');
      await user.click(await screen.findByRole('button', { name: 'Same player' }));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(onAddPlayer.mock.calls.map(([data]) => data.name)).toEqual(['Aino', 'Eeli']);
    });

    it('keeps the names not yet added when the coach backs out of the question', async () => {
      const onAddPlayer = jest.fn().mockResolvedValue(true);
      const onClose = jest.fn();
      const user = await open(onAddPlayer, onClose, 'Aino, John, Eeli');
      await screen.findByRole('button', { name: 'Same player' });
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.getByPlaceholderText('Enter player name')).toHaveValue('John, Eeli'));
      expect(onAddPlayer).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('says so when the same player is archived', async () => {
      const onAddPlayer = jest.fn();
      const onClose = jest.fn();
      const user = await open(onAddPlayer, onClose, 'John', [{ ...mockPlayers[0], archived: true }]);
      await user.click(await screen.findByRole('button', { name: 'Same player' }));
      expect(await screen.findByText(/John Doe is archived/)).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    });
  });
});
