/**
 * The part 4 hooks (migration 075): off without the club layer, the coach's
 * own club teams only, and each action refreshing what it can change.
 */
import React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { useClubOfficials, useClubTasoActions, useClubTasoStatus, useCoachFixtures, useFixtureGames } from '@/club/useClubTaso';
import type { ClubAccess } from '@/types/club';

let mockUserId: string | null = 'me';
let mockAccess: ClubAccess | null = null;
jest.mock('@/club/useClubAccess', () => ({ useClubAccess: () => ({ userId: mockUserId, access: mockAccess }) }));

jest.mock('@/club/clubTaso', () => ({
  coachFixtureWindow: () => ({ from: '2026-11-20', to: '2027-02-02' }),
  loadClubFixtures: jest.fn(),
  loadClubTasoStatus: jest.fn(),
  loadOfficialSuggestions: jest.fn(),
  setClubTasoKey: jest.fn(),
  removeClubTasoKey: jest.fn(),
  syncClubNow: jest.fn(),
}));
const api = jest.requireMock('@/club/clubTaso') as Record<string, jest.Mock>;

jest.mock('@/club/fixtureGame', () => ({ openFixtureAsGame: jest.fn(), createTournamentGames: jest.fn() }));
const games = jest.requireMock('@/club/fixtureGame') as Record<string, jest.Mock>;
const mockStore = { name: 'store' };
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'me', getStore: async () => mockStore }) }));

const team = (id: string, clubId: string, name: string) => ({
  id, clubId, tasoTeamId: null, name, categoryName: null, kitColor: null, crestPath: null, enabled: true, lastSyncedAt: null,
});
const ACCESS: ClubAccess = {
  clubs: [
    { id: 'c1', name: 'Esimerkkiseura FC', tasoClubId: '990001', status: 'active', theme: null },
    { id: 'c2', name: 'Paused FC', tasoClubId: null, status: 'suspended', theme: null },
  ],
  // t3 is a team the user only ADMINISTERS (no team_access): not on the coach list.
  clubTeams: [team('t1', 'c1', 'P2015'), team('t2', 'c2', 'T2014'), team('t3', 'c1', 'P2017')],
  clubMembers: [{ clubId: 'c1', userId: 'me', role: 'club_admin' }],
  teamAccess: [
    { clubTeamId: 't1', userId: 'me', source: 'operator', grantedAt: '' },
    { clubTeamId: 't2', userId: 'me', source: 'operator', grantedAt: '' },
    { clubTeamId: 't3', userId: 'someone', source: 'operator', grantedAt: '' },
  ],
};

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

beforeEach(() => {
  jest.clearAllMocks();
  mockUserId = 'me';
  mockAccess = ACCESS;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.loadClubFixtures.mockResolvedValue([
    { clubTeamId: 't1', tasoMatchId: 'm1' },
    { clubTeamId: 't2', tasoMatchId: 'm2' },
  ]);
  api.loadClubTasoStatus.mockImplementation(async (clubId: string) =>
    clubId === 'c1' ? { role: 'coach', connected: true, state: 'key_rejected' } : null,
  );
  api.loadOfficialSuggestions.mockResolvedValue([{ name: 'Aino', role: null }]);
  for (const fn of ['setClubTasoKey', 'removeClubTasoKey', 'syncClubNow']) api[fn].mockResolvedValue({ ok: true });
});

afterEach(() => {
  client.clear();
});

describe('off without the club layer', () => {
  it('fetches nothing and answers empty', () => {
    mockUserId = null;
    const { result } = renderHook(
      () => ({ status: useClubTasoStatus('c1'), fixtures: useCoachFixtures(), officials: useClubOfficials('t1') }),
      { wrapper },
    );
    expect(result.current.status).toEqual(expect.objectContaining({ status: null, load: 'idle' }));
    expect(result.current.fixtures.groups).toEqual([]);
    expect(result.current.fixtures.load).toBe('idle');
    expect(result.current.officials).toEqual([]);
    expect(api.loadClubTasoStatus).not.toHaveBeenCalled();
    expect(api.loadClubFixtures).not.toHaveBeenCalled();
    expect(api.loadOfficialSuggestions).not.toHaveBeenCalled();
  });
});

describe('useCoachFixtures', () => {
  /** @critical a coach sees only the teams they coach (their own team_access). */
  it('groups the fixtures of the coached teams, with pause and connection state', async () => {
    const { result } = renderHook(() => useCoachFixtures(), { wrapper });
    await waitFor(() => expect(result.current.load).toBe('ready'));
    expect(api.loadClubFixtures).toHaveBeenCalledWith(['t1', 't2'], { from: '2026-11-20', to: '2027-02-02' });
    await waitFor(() => expect(result.current.groups[0].tasoState).toBe('key_rejected'));
    const [g1, g2] = result.current.groups;
    expect(g1).toEqual(expect.objectContaining({ paused: false, tasoConnected: true }));
    expect(g1.team.id).toBe('t1');
    expect(g1.fixtures.map((f) => f.tasoMatchId)).toEqual(['m1']);
    expect(g2).toEqual(expect.objectContaining({ paused: true, tasoState: null, tasoConnected: false }));
    expect(result.current.groups.map((g) => g.team.id)).not.toContain('t3');
  });

  it('is idle for an account that coaches no club team', () => {
    mockAccess = { ...ACCESS, teamAccess: [] };
    const { result } = renderHook(() => useCoachFixtures(), { wrapper });
    expect(result.current).toEqual(expect.objectContaining({ groups: [], load: 'idle' }));
    expect(api.loadClubFixtures).not.toHaveBeenCalled();
  });

  it('reports a failed read', async () => {
    api.loadClubFixtures.mockRejectedValue(new Error('x'));
    const { result } = renderHook(() => useCoachFixtures(), { wrapper });
    await waitFor(() => expect(result.current.load).toBe('error'));
  });
});

describe('actions', () => {
  it('each key / sync action refreshes the status, the club rows and the fixtures', async () => {
    const spy = jest.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useClubTasoActions('c1'), { wrapper });
    await act(async () => {
      await result.current.setKey('KEY');
      await result.current.syncNow();
      await result.current.removeKey();
    });
    expect(api.setClubTasoKey).toHaveBeenCalledWith('c1', 'KEY');
    expect(api.syncClubNow).toHaveBeenCalledWith('c1');
    expect(api.removeClubTasoKey).toHaveBeenCalledWith('c1');
    const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    for (const k of [queryKeys.clubTasoStatus, queryKeys.clubAccess, queryKeys.clubFixtures]) expect(keys).toContain(JSON.stringify(k));
  });

  it('opening a fixture uses the data store and refreshes the saved games', async () => {
    games.openFixtureAsGame.mockResolvedValue({ gameId: 'g1', created: true });
    games.createTournamentGames.mockResolvedValue({ created: 2, existing: 0, failed: 0 });
    const spy = jest.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useFixtureGames(), { wrapper });
    const f = { tasoMatchId: 'm1' } as never;
    const t = ACCESS.clubTeams[0];
    await act(async () => {
      await expect(result.current.open(f, t, 'Club')).resolves.toEqual({ gameId: 'g1', created: true });
      await expect(result.current.createAll([f], t, 'Club')).resolves.toEqual({ created: 2, existing: 0, failed: 0 });
    });
    expect(games.openFixtureAsGame).toHaveBeenCalledWith(mockStore, f, t, 'Club');
    expect(spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey))).toContain(JSON.stringify(queryKeys.savedGames));
  });

  it('officials are fetched for the given team only', async () => {
    const { result } = renderHook(() => useClubOfficials('t1'), { wrapper });
    await waitFor(() => expect(result.current).toEqual([{ name: 'Aino', role: null }]));
    expect(api.loadOfficialSuggestions).toHaveBeenCalledWith('t1');
  });
});
