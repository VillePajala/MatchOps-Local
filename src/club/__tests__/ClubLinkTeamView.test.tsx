/**
 * "Liitä oma joukkue seuran joukkueeseen" (club layer part 5, plan 7.8): the
 * whole flow - pick the teams, choose what moves, confirm player and game
 * matches, see the summary with the warning, confirm. The matching rules and
 * the RPC contract are in linkTeam.test.ts.
 * @integration
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClubLinkTeamView from '@/club/ClubLinkTeamView';
import type { ClubAccess } from '@/types/club';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, fallback?: string, options?: Record<string, unknown>) => {
      const text = fallback || key;
      if (!options) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(options[name] ?? ''));
    },
  }),
}));
jest.mock('@/styles/modalStyles', () => ({ useModalCloseVisible: () => true }));
jest.mock('@/hooks/useModalHardwareBack', () => ({ useModalHardwareBack: jest.fn(), useHardwareBackSubLevel: jest.fn() }));

let mockPending = 0;
jest.mock('@/hooks/useSyncStatus', () => ({ useSyncStatus: () => ({ pendingCount: mockPending }) }));

const access: ClubAccess = {
  clubs: [{ id: 'c1', name: 'Esimerkkiseura FC', tasoClubId: null, status: 'active', theme: null }],
  clubTeams: [{ id: 'ct1', clubId: 'c1', tasoTeamId: '1', name: 'P2015', categoryName: null, kitColor: null, crestPath: null, enabled: true, lastSyncedAt: null }],
  clubMembers: [],
  teamAccess: [{ clubTeamId: 'ct1', userId: 'u1', source: 'invite', grantedAt: '2026-12-01' }],
};
jest.mock('@/club/useClubAccess', () => ({ useClubAccess: () => ({ userId: 'u1', access, status: 'ready', refetch: jest.fn() }) }));

const mockStore = {
  getTeams: jest.fn(async () => [
    { id: 'own', name: 'Kotkat P11', createdAt: '', updatedAt: '' },
    { id: 'other', name: 'Linked elsewhere', clubTeamId: 'ctX', createdAt: '', updatedAt: '' },
  ]),
  getTeamRoster: jest.fn(async () => [
    { id: 'pa', name: 'Aada Aalto', jerseyNumber: '7' },
    { id: 'pb', name: 'Bea Berg', jerseyNumber: '10' },
  ]),
  getPlayers: jest.fn(async () => []),
  getGames: jest.fn(async () => ({
    g1: { teamId: 'own', gameDate: '2026-10-01', opponentName: 'FC Kontu' },
    g2: { teamId: 'own', gameDate: '2026-09-01', opponentName: 'Nobody' },
  })),
  updateTeam: jest.fn(async () => null),
  saveGame: jest.fn(async (_id: string, g: unknown) => g),
};
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1', getStore: async () => mockStore }) }));

const mockExport = jest.fn();
jest.mock('@/utils/fullBackup', () => ({ exportFullBackup: (...args: unknown[]) => mockExport(...args) }));

const mockLink = jest.fn();
jest.mock('@/club/linkTeam', () => {
  const actual = jest.requireActual('@/club/linkTeam');
  return {
    ...actual,
    linkOwnTeam: (...args: unknown[]) => mockLink(...args),
    loadClubTeamRoster: async () => [
      { tasoPlayerId: 't1', firstName: 'Aada', lastName: 'Aalto', shirtNumber: '7' },
      { tasoPlayerId: 't2', firstName: 'Bea', lastName: 'Berg', shirtNumber: '9' },
    ],
    loadAllClubTeamFixtures: async () => [
      {
        clubTeamId: 'ct1', tasoMatchId: 'm1', date: '2026-10-01', time: '18:00', status: 'played', isHome: true, opponentName: 'FC Kontu',
        venueName: null, venueCity: null, venueLat: null, venueLon: null, competitionType: 'league', tasoCompetitionId: null,
        competitionName: null, categoryName: null, groupName: null, periodCount: null, periodMinutes: null, officialScore: null,
      },
    ],
  };
});

const counts = (over: Record<string, unknown> = {}) => ({
  mode: 'history', players: 2, games: 2, plans: 1, sessions: 3, adjustments: 0, reports: 1, playerLinks: 1, fixtureLinks: 1,
  toMove: 9, teamLinked: false, changed: 0, mergedPlayerIds: [], conflictGameIds: [], ...over,
});

const renderView = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = jest.fn();
  render(
    <QueryClientProvider client={qc}>
      <ClubLinkTeamView onClose={onClose} />
    </QueryClientProvider>,
  );
  return { onClose };
};

const next = async () => {
  await act(async () => {
    fireEvent.click(screen.getByTestId('club-link-next'));
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockPending = 0;
  mockLink.mockImplementation(async (_req: unknown, dry: boolean) => ({ ok: true, counts: counts(dry ? {} : { changed: 9 }) }));
});

async function walkToSummary() {
  await waitFor(() => expect(screen.getAllByTestId('club-link-own-team')).toHaveLength(1));
  // A team linked to another club team is not offered.
  expect(screen.queryByText('Linked elsewhere')).not.toBeInTheDocument();
  expect(screen.getByTestId('club-link-next')).toBeDisabled();
  await act(async () => {
    fireEvent.click(screen.getByText('Kotkat P11'));
  });
  await next();
  await act(async () => {
    fireEvent.click(screen.getByTestId('club-link-mode-history'));
  });
  await next();
  await waitFor(() => expect(screen.getAllByTestId('club-link-player')).toHaveLength(2));
  const selects = screen.getAllByTestId('club-link-player-select') as HTMLSelectElement[];
  // Aada: name + number -> preselected. Bea: other number -> suggested, not chosen.
  expect(selects[0].value).toBe('t1');
  expect(selects[1].value).toBe('');
  expect(screen.getByText(/Bea Berg #9 has another shirt number/)).toBeInTheDocument();
  await next();
  await waitFor(() => expect(screen.getAllByTestId('club-link-game')).toHaveLength(1));
  expect(screen.getByRole('checkbox')).toBeChecked();
  await next();
  await waitFor(() => expect(screen.getByTestId('club-link-sum-games')).toBeInTheDocument());
}

describe('ClubLinkTeamView', () => {
  /** @critical the summary shows the warning and what moves before anything is moved. */
  it('walks to the summary: warning, server counts, nothing moved yet', async () => {
    renderView();
    await walkToSummary();
    expect(screen.getByTestId('club-link-warning')).toHaveTextContent('The club sees the data that moves.');
    expect(screen.getByTestId('club-link-warning')).toHaveTextContent('The move cannot be undone.');
    expect(mockLink).toHaveBeenCalledTimes(1);
    expect(mockLink).toHaveBeenCalledWith(
      {
        teamId: 'own',
        clubTeamId: 'ct1',
        mode: 'history',
        playerLinks: [{ playerId: 'pa', tasoPlayerId: 't1' }],
        gameLinks: [{ gameId: 'g1', tasoMatchId: 'm1' }],
      },
      true,
    );
    expect(screen.getByTestId('club-link-sum-players')).toHaveTextContent('1 linked to Taso players');
    expect(mockStore.updateTeam).not.toHaveBeenCalled();
  });

  /** "Lataa kopio" (plan section 13, requirement 3): an optional device copy before the move. */
  it('offers a download of the data before the move, without moving anything', async () => {
    mockExport.mockResolvedValueOnce('{}');
    renderView();
    await walkToSummary();
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-link-download-copy'));
    });
    await waitFor(() => expect(screen.getByTestId('club-link-copy-done')).toBeInTheDocument());
    expect(mockExport).toHaveBeenCalledWith(undefined, 'u1', 'download');
    expect(mockLink).toHaveBeenCalledTimes(1); // only the dry run
    expect(screen.getByTestId('club-link-confirm')).toBeEnabled();
  });

  it('a failed copy says so and still lets the coach continue', async () => {
    mockExport.mockRejectedValueOnce(new Error('disk full'));
    renderView();
    await walkToSummary();
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-link-download-copy'));
    });
    await waitFor(() => expect(screen.getByTestId('club-link-copy-failed')).toBeInTheDocument());
    expect(screen.getByTestId('club-link-confirm')).toBeEnabled();
  });

  it('confirm moves once, then updates this device', async () => {
    renderView();
    await walkToSummary();
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-link-confirm'));
    });
    await waitFor(() => expect(screen.getByTestId('club-link-done')).toBeInTheDocument());
    expect(mockLink).toHaveBeenLastCalledWith(expect.objectContaining({ teamId: 'own', mode: 'history' }), false);
    expect(mockStore.updateTeam).toHaveBeenCalledWith('own', { clubTeamId: 'ct1' });
    expect(mockStore.saveGame).toHaveBeenCalledWith('g1', expect.objectContaining({ tasoMatchId: 'm1', opponentName: 'FC Kontu' }));
  });

  it('a refused move shows why and moves nothing on this device', async () => {
    renderView();
    await walkToSummary();
    mockLink.mockResolvedValueOnce({ ok: false, error: 'bad_link' });
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-link-confirm'));
    });
    await waitFor(() => expect(screen.getByTestId('club-link-error')).toHaveTextContent('no longer valid'));
    expect(mockStore.updateTeam).not.toHaveBeenCalled();
  });

  /**
   * A club team another coach already linked (owner decision 2026-12-05): the
   * summary says which players join an existing one and which games the club
   * already has; the conflicting game gets no Taso link on this device.
   */
  it('second coach: shows what joins and what stays own; a conflicting game is not linked locally', async () => {
    mockLink.mockImplementation(async (_req: unknown, dry: boolean) => ({
      ok: true,
      counts: counts({ mergedPlayerIds: ['pa'], conflictGameIds: ['g1'], games: 1, fixtureLinks: 0, ...(dry ? {} : { changed: 5 }) }),
    }));
    renderView();
    await walkToSummary();
    expect(screen.getByTestId('club-link-sum-players')).toHaveTextContent('1 already in the club team (joined), 1 new');
    expect(screen.getByTestId('club-link-merged')).toHaveTextContent('Aada Aalto #7');
    expect(screen.getByTestId('club-link-conflicts')).toHaveTextContent('FC Kontu');
    expect(screen.getByTestId('club-link-conflicts')).toHaveTextContent('yours does not move');
    expect(screen.queryByText('Games linked to Taso matches')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-link-confirm'));
    });
    await waitFor(() => expect(screen.getByTestId('club-link-done')).toBeInTheDocument());
    expect(mockStore.updateTeam).toHaveBeenCalledWith('own', { clubTeamId: 'ct1' });
    expect(mockStore.saveGame).not.toHaveBeenCalled();
  });

  /** @edge-case unsynced local changes would be missing from the move. */
  it('waits for pending sync before confirming', async () => {
    mockPending = 2;
    renderView();
    await walkToSummary();
    expect(screen.getByTestId('club-link-pending')).toBeInTheDocument();
    expect(screen.getByTestId('club-link-confirm')).toBeDisabled();
  });

  it('a Taso player chosen twice blocks the next step', async () => {
    renderView();
    await waitFor(() => expect(screen.getAllByTestId('club-link-own-team')).toHaveLength(1));
    await act(async () => {
      fireEvent.click(screen.getByText('Kotkat P11'));
    });
    await next();
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-link-mode-forward'));
    });
    await next();
    await waitFor(() => expect(screen.getAllByTestId('club-link-player-select')).toHaveLength(2));
    await act(async () => {
      fireEvent.change(screen.getAllByTestId('club-link-player-select')[1], { target: { value: 't1' } });
    });
    expect(screen.getAllByText('This Taso player is chosen twice.')).toHaveLength(2);
    expect(screen.getByTestId('club-link-next')).toBeDisabled();
  });
});
