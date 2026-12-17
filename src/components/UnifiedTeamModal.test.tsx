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
import type { Season, Team, Tournament } from '@/types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, defaultValue?: string | Record<string, unknown>) =>
      typeof defaultValue === 'string' ? defaultValue : key,
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1' }) }));
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));

const mockAddTeam = jest.fn();
jest.mock('@/hooks/useTeamQueries', () => ({
  useAddTeamMutation: () => ({ mutateAsync: mockAddTeam, isPending: false }),
  useUpdateTeamMutation: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useTeamRosterQuery: () => ({ data: [] }),
  useSetTeamRosterMutation: () => ({ mutateAsync: jest.fn(), isPending: false }),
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
