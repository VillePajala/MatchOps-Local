/**
 * Team form, league / tournament choice with no competitions yet (setup audit
 * 2026-11-29): a hint instead of a silent empty list, and "+ New league /
 * tournament" that opens the competition's own create form over the team form
 * and comes back with the new competition chosen.
 */
import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, act, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider, type UseMutationResult } from '@tanstack/react-query';
import UnifiedTeamModal from './UnifiedTeamModal';
import type { Player, Season, Team, TeamPlayer, Tournament } from '@/types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, defaultValue?: string | Record<string, unknown>) =>
      typeof defaultValue === 'string' ? defaultValue : key,
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1' }) }));
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));

let mockTeamNames: ReadonlyMap<string, string> | undefined;
jest.mock('@/hooks/usePlayerTeamNames', () => ({ usePlayerTeamNames: () => mockTeamNames }));

const mockAddTeam = jest.fn();
const mockSetRoster = jest.fn();
const mockNoRoster: TeamPlayer[] = [];
let mockRosters: Record<string, TeamPlayer[]> = {};
let mockRosterState = { isSuccess: true, isError: false };
jest.mock('@/hooks/useTeamQueries', () => ({
  useAddTeamMutation: () => ({ mutateAsync: mockAddTeam, isPending: false }),
  useUpdateTeamMutation: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useTeamRosterQuery: (id: string | null) => ({ data: (id && mockRosters[id]) || mockNoRoster, ...mockRosterState }),
  useSetTeamRosterMutation: () => ({ mutateAsync: mockSetRoster, isPending: false }),
}));

let mockSeasons: Season[] = [];
let mockTournaments: Tournament[] = [];
const mockAddSeason = jest.fn();
const mockAddTournament = jest.fn();
jest.mock('@/utils/seasons', () => ({
  getSeasons: jest.fn(async () => mockSeasons),
  addSeason: (...args: unknown[]) => mockAddSeason(...args),
  updateTeamPlacement: jest.fn(),
}));
jest.mock('@/utils/tournaments', () => ({
  getTournaments: jest.fn(async () => mockTournaments),
  addTournament: (...args: unknown[]) => mockAddTournament(...args),
  updateTeamPlacement: jest.fn(),
}));
jest.mock('@/utils/savedGames', () => ({ getSavedGames: jest.fn(async () => ({})) }));

/**
 * The competition create forms are their own tested components; here they
 * stand in as the part that matters to this form - submitting through the
 * mutation they are given, then closing on success, as the real ones do.
 */
type AddMutation<T> = UseMutationResult<T | null, Error, Partial<T> & { name: string }, unknown>;
jest.mock('./SeasonDetailsModal', () => ({
  __esModule: true,
  default: ({ onClose, addSeasonMutation }: { onClose: () => void; addSeasonMutation: AddMutation<Season> }) => (
    <div role="dialog" aria-label="Create league">
      <button
        type="button"
        onClick={() => addSeasonMutation.mutate({ name: 'Spring League' }, { onSuccess: (r) => r && onClose() })}
      >
        Save league
      </button>
    </div>
  ),
}));
jest.mock('./TournamentDetailsModal', () => ({
  __esModule: true,
  default: ({ onClose, addTournamentMutation }: { onClose: () => void; addTournamentMutation: AddMutation<Tournament> }) => (
    <div role="dialog" aria-label="Create tournament">
      <button
        type="button"
        onClick={() => addTournamentMutation.mutate({ name: 'Winter Cup' }, { onSuccess: (r) => r && onClose() })}
      >
        Save tournament
      </button>
    </div>
  ),
}));

const renderForm = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <UnifiedTeamModal isOpen onClose={jest.fn()} mode="create" teams={[] as Team[]} masterRoster={[]} />
    </QueryClientProvider>,
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSeasons = [];
  mockTournaments = [];
  mockRosters = {};
  mockRosterState = { isSuccess: true, isError: false };
  mockTeamNames = undefined;
});
afterEach(() => cleanup());

describe('UnifiedTeamModal - league / tournament with none created yet', () => {
  /** @critical setup audit: no dead end in front of an empty list */
  it('says there are no leagues yet, creates one over the form and comes back with it chosen', async () => {
    mockAddSeason.mockImplementation(async (name: string) => {
      const created = { id: 's-new', name, gameType: 'futsal' } as Season;
      mockSeasons = [created];
      return created;
    });
    renderForm();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'League' }));
    });
    expect(screen.getByTestId('team-no-seasons-hint')).toHaveTextContent('No leagues yet.');

    await act(async () => {
      fireEvent.click(screen.getByTestId('team-create-season'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save league' }));
    });

    // Back on the team form, the new league chosen and its game type taken.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create league' })).not.toBeInTheDocument());
    expect(mockAddSeason).toHaveBeenCalledWith('Spring League', {}, 'u1');
    await waitFor(() => expect(screen.getByDisplayValue('Spring League')).toBeInTheDocument());
    expect(screen.queryByTestId('team-no-seasons-hint')).not.toBeInTheDocument();
    expect(screen.getByText('Futsal')).toBeInTheDocument();
  });

  it('does the same for a tournament, switching the choice to it', async () => {
    mockAddTournament.mockImplementation(async (name: string) => {
      const created = { id: 'tn-new', name } as Tournament;
      mockTournaments = [created];
      return created;
    });
    renderForm();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Tournament' }));
    });
    expect(screen.getByTestId('team-no-tournaments-hint')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('team-create-tournament'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save tournament' }));
    });
    await waitFor(() => expect(screen.getByDisplayValue('Winter Cup')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Tournament' })).toHaveAttribute('aria-pressed', 'true');
  });

  /** @edge-case a duplicate name keeps the create form open and chooses nothing */
  it('chooses nothing when the competition could not be created', async () => {
    mockAddSeason.mockResolvedValue(null);
    renderForm();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'League' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('team-create-season'));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save league' }));
    });
    await waitFor(() => expect(mockAddSeason).toHaveBeenCalled());
    expect(screen.getByRole('dialog', { name: 'Create league' })).toBeInTheDocument();
    expect(screen.getByTestId('team-no-seasons-hint')).toBeInTheDocument();
  });
});

describe('UnifiedTeamModal - sport as segments (owner r19)', () => {
  /** @critical the team's sport is the app's segmented choice; "Any" (empty) stays the first option */
  it('starts on Any, picks Futsal with one tap and saves it; Any saves no sport', async () => {
    mockAddTeam.mockResolvedValue({ id: 't1', name: 'Blue' });
    renderForm();
    const group = screen.getByTestId('team-game-type');
    expect(group).toHaveAttribute('role', 'group');
    const any = screen.getByTestId('team-game-type-any');
    expect(group.firstElementChild).toBe(any);
    expect(any).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('team-game-type-futsal')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('combobox', { name: /game type/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Enter team name'), { target: { value: 'Blue' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('team-game-type-futsal'));
    });
    expect(screen.getByTestId('team-game-type-futsal')).toHaveAttribute('aria-pressed', 'true');
    expect(any).toHaveAttribute('aria-pressed', 'false');
    await act(async () => {
      fireEvent.click(screen.getByTestId('tour-save-team'));
    });
    await waitFor(() => expect(mockAddTeam).toHaveBeenCalledWith(expect.objectContaining({ name: 'Blue', gameType: 'futsal' })));

    // Back to Any: the team has no sport of its own.
    mockAddTeam.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByTestId('team-game-type-any'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('tour-save-team'));
    });
    await waitFor(() => expect(mockAddTeam).toHaveBeenCalledWith(expect.objectContaining({ gameType: undefined })));
  });
});

/** Adding a player to the shared list from a team's picker (owner 2027-01-01). */
describe('UnifiedTeamModal - a new player from the player picker', () => {
  const teamA = { id: 'A', name: 'Veto P15' } as Team;
  const teamB = { id: 'B', name: 'Veto T16' } as Team;
  const emmi = { id: 'k', name: 'Emmi K.' } as Player;
  const aaro = { id: 'a', name: 'Aaro' } as Player;
  const add = jest.fn();

  /** The club roster grows when a player is added, as the real one does. */
  const Host: React.FC<{ team: Team | null; start?: Player[] }> = ({ team, start = [aaro, emmi] }) => {
    const [client] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    const [roster, setRoster] = React.useState(start);
    return (
      <QueryClientProvider client={client}>
        <UnifiedTeamModal
          isOpen={!!team}
          onClose={jest.fn()}
          mode="edit"
          teamId={team?.id ?? null}
          team={team}
          teams={[teamA, teamB]}
          masterRoster={roster}
          onAddPlayerToRoster={async (name, nickname) => {
            add(name, nickname);
            const saved = { id: `new-${name}`, name, nickname } as Player;
            setRoster((prev) => [...prev, saved]);
            return saved;
          }}
        />
      </QueryClientProvider>
    );
  };
  const click = async (name: string) => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  };
  const addName = async (name: string) => {
    await click('+ Add new player');
    fireEvent.change(screen.getByPlaceholderText('New player name'), { target: { value: name } });
    await click('Add');
  };
  const ticked = () =>
    screen.getAllByRole('checkbox').slice(1).filter((c) => (c as HTMLInputElement).checked).map((c) => c.closest('label')?.textContent);
  const savedIds = () => mockSetRoster.mock.calls[0][0].roster.map((p: TeamPlayer) => p.id).sort();

  /** @critical the new player is in the saved team, and the other changes survive */
  it('adds the player to the shared list, ticks them and keeps the ticks made before', async () => {
    mockRosters = { A: [aaro] };
    render(<Host team={teamA} />);
    await click('Edit players');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Emmi K.' }));
    await addName('Hilla');
    expect(add).toHaveBeenCalledWith('Hilla', undefined);
    expect(ticked()).toEqual(['Aaro', 'Hilla', 'Emmi K.']);
    await click('Done');
    await click('Save Changes');
    expect(savedIds()).toEqual(['a', 'k', 'new-Hilla']);
  });

  /** @critical no second Emmi */
  it('ticks the existing player when the near-same name is the same player', async () => {
    render(<Host team={teamA} />);
    await click('Edit players');
    await addName('Emmi');
    await click('Same player');
    expect(add).not.toHaveBeenCalled();
    expect(ticked()).toEqual(['Emmi K.']);
    expect(screen.queryByPlaceholderText('New player name')).not.toBeInTheDocument();
  });

  it('refuses an equal name and keeps what was typed', async () => {
    render(<Host team={teamA} />);
    await click('Edit players');
    await addName('aaro');
    expect(screen.getByRole('alert')).toHaveTextContent('A player with this name already exists');
    expect(screen.getByPlaceholderText('New player name')).toHaveValue('aaro');
    expect(add).not.toHaveBeenCalled();
  });

  it('adds nobody when the coach backs out of the question, with no error', async () => {
    render(<Host team={teamA} />);
    await click('Edit players');
    await addName('Hilla, Emmi, Onni');
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(add.mock.calls.map(([name]) => name)).toEqual(['Hilla']);
    expect(screen.getByPlaceholderText('New player name')).toHaveValue('Emmi, Onni');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says an archived player is archived instead of adding a second one', async () => {
    render(<Host team={teamA} start={[aaro, { ...emmi, archived: true }]} />);
    await click('Edit players');
    await addName('Emmi');
    await click('Same player');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(add).not.toHaveBeenCalled();
  });

  it("shows each player's team under the name", async () => {
    mockTeamNames = new Map([['k', 'Veto P15']]);
    render(<Host team={teamB} />);
    await click('Edit players');
    expect(screen.getByText('Emmi K.').textContent).toBe('Emmi K.Veto P15');
    expect(screen.getByText('Aaro').textContent).toBe('AaroNo team');
  });

  /** @critical a save before the players are read must not write an empty list over them */
  it("leaves the team's players alone until they have loaded", async () => {
    mockRosterState = { isSuccess: false, isError: false };
    const { rerender } = render(<Host team={teamA} />);
    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit players' })).toBeDisabled();
    expect(screen.getByTestId('team-add-players')).toBeDisabled();
    await click('Save Changes');
    expect(mockSetRoster).not.toHaveBeenCalled();

    mockRosterState = { isSuccess: false, isError: true };
    rerender(<Host team={teamA} />);
    expect(screen.getByText('Something went wrong. Please try again.')).toBeInTheDocument();

    mockRosterState = { isSuccess: true, isError: false };
    mockRosters = { A: [aaro] };
    rerender(<Host team={teamA} />);
    expect(screen.getByText('Players (1)')).toBeInTheDocument();
    await click('Save Changes');
    expect(savedIds()).toEqual(['a']);
  });

  /** @critical the players of the team opened before never end up in an empty team */
  it('opens an empty team with no players after another team', async () => {
    mockRosters = { A: [aaro] };
    const { rerender } = render(<Host team={teamA} />);
    expect(screen.getByText('Players (1)')).toBeInTheDocument();
    rerender(<Host team={null} />);
    rerender(<Host team={teamB} />);
    expect(screen.getByText('Players (0)')).toBeInTheDocument();
  });
});
