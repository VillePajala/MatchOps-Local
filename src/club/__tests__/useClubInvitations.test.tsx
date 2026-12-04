/**
 * The part 3 hooks (migration 074): off without the club layer, fetching with
 * it, and each action refreshing the reads it can change.
 */
import React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import {
  useClubActions,
  useClubEvents,
  useClubPending,
  useJoinClubSearch,
  useJoinClubTeams,
  useMyClubInvitations,
  useMyTeamAccessRequests,
} from '@/club/useClubInvitations';

let mockUserId: string | null = 'me';
jest.mock('@/club/useClubAccess', () => ({ useClubAccess: () => ({ userId: mockUserId }) }));

jest.mock('@/club/clubActions', () => ({
  MIN_CLUB_QUERY: 3,
  loadClubPending: jest.fn(),
  loadClubEvents: jest.fn(),
  loadMyInvitations: jest.fn(),
  loadMyRequests: jest.fn(),
  searchJoinClubs: jest.fn(),
  loadJoinClubTeams: jest.fn(),
  inviteCoach: jest.fn(),
  cancelInvitation: jest.fn(),
  decideRequest: jest.fn(),
  removeCoach: jest.fn(),
  respondInvitation: jest.fn(),
  requestTeamAccess: jest.fn(),
  withdrawRequest: jest.fn(),
}));
const api = jest.requireMock('@/club/clubActions') as Record<string, jest.Mock>;

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

beforeEach(() => {
  jest.clearAllMocks();
  mockUserId = 'me';
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.loadClubPending.mockResolvedValue([{ kind: 'invitation', id: 'i1' }]);
  api.loadClubEvents.mockResolvedValue([{ id: 'e1', kind: 'key_added' }]);
  api.loadMyInvitations.mockResolvedValue([{ id: 'i1', teamName: 'P2015' }]);
  api.loadMyRequests.mockResolvedValue([]);
  api.searchJoinClubs.mockResolvedValue([{ id: 'c1', name: 'Esimerkkiseura FC' }]);
  api.loadJoinClubTeams.mockResolvedValue([]);
  for (const fn of ['inviteCoach', 'cancelInvitation', 'decideRequest', 'removeCoach', 'respondInvitation', 'requestTeamAccess', 'withdrawRequest']) {
    api[fn].mockResolvedValue({ ok: true });
  }
});

afterEach(() => {
  client.clear();
});

describe('club part 3 reads', () => {
  it('fetch nothing and stay idle with the club layer off', () => {
    mockUserId = null;
    expect(renderHook(() => useClubPending('club_1'), { wrapper }).result.current.status).toBe('idle');
    expect(renderHook(() => useMyClubInvitations(), { wrapper }).result.current.items).toEqual([]);
    expect(renderHook(() => useJoinClubSearch('esim'), { wrapper }).result.current.status).toBe('idle');
    for (const fn of ['loadClubPending', 'loadMyInvitations', 'searchJoinClubs']) expect(api[fn]).not.toHaveBeenCalled();
  });

  it('load the pending list and the invitations with the club layer on', async () => {
    const pending = renderHook(() => useClubPending('club_1'), { wrapper });
    await waitFor(() => expect(pending.result.current.status).toBe('ready'));
    expect(pending.result.current.items).toEqual([{ kind: 'invitation', id: 'i1' }]);
    expect(api.loadClubPending).toHaveBeenCalledWith('club_1');
    const mine = renderHook(() => useMyClubInvitations(), { wrapper });
    await waitFor(() => expect(mine.result.current.items).toHaveLength(1));
  });

  it('search only from 3 characters; teams only for a chosen club', async () => {
    expect(renderHook(() => useJoinClubSearch('es'), { wrapper }).result.current.status).toBe('idle');
    const hits = renderHook(() => useJoinClubSearch('esim'), { wrapper });
    await waitFor(() => expect(hits.result.current.status).toBe('ready'));
    expect(api.searchJoinClubs).toHaveBeenCalledWith('esim');
    expect(renderHook(() => useJoinClubTeams(null), { wrapper }).result.current.status).toBe('idle');
    expect(renderHook(() => useMyTeamAccessRequests(false), { wrapper }).result.current.status).toBe('idle');
  });

  /** @edge-case */
  it('report an error when a read fails', async () => {
    api.loadMyRequests.mockRejectedValue(new Error('x'));
    const r = renderHook(() => useMyTeamAccessRequests(), { wrapper });
    await waitFor(() => expect(r.result.current.status).toBe('error'));
  });
});

describe('useClubActions', () => {
  /** @critical after accepting, the coach's own club access is re-read. */
  it('refreshes the affected reads after each action, also after a refusal', async () => {
    const spy = jest.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useClubActions(), { wrapper });

    await act(async () => {
      await expect(result.current.respondInvitation('i1', true)).resolves.toEqual({ ok: true });
    });
    expect(api.respondInvitation).toHaveBeenCalledWith('i1', true);
    expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual([
      queryKeys.myClubInvitations,
      queryKeys.myTeamAccessRequests,
      queryKeys.clubAccess,
    ]);

    spy.mockClear();
    api.decideRequest.mockResolvedValue({ ok: false, error: 'not_pending' });
    await act(async () => {
      await expect(result.current.decideRequest('r1', true)).resolves.toEqual({ ok: false, error: 'not_pending' });
    });
    expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual([queryKeys.clubPending, queryKeys.clubAccess, queryKeys.clubCoaches, queryKeys.clubEvents]);

    spy.mockClear();
    await act(async () => {
      await result.current.removeCoach('t1', 'u1');
      await result.current.invite('t1', 'c@example.com', null);
    });
    expect(api.removeCoach).toHaveBeenCalledWith('t1', 'u1');
    expect(api.inviteCoach).toHaveBeenCalledWith('t1', 'c@example.com', null);
    expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual([
      queryKeys.clubAccess,
      queryKeys.clubCoaches,
      queryKeys.clubEvents,
      queryKeys.clubPending,
      queryKeys.clubEvents,
    ]);
  });
});

describe('useClubEvents (076)', () => {
  it('loads the club\'s events for its club user; off without the club layer', async () => {
    const { result } = renderHook(() => useClubEvents('c1'), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.items).toEqual([{ id: 'e1', kind: 'key_added' }]);
    expect(api.loadClubEvents).toHaveBeenCalledWith('c1');
    mockUserId = null;
    const off = renderHook(() => useClubEvents('c1'), { wrapper });
    expect(off.result.current.status).toBe('idle');
  });

  it('club user actions refresh the event log', async () => {
    const spy = jest.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useClubActions(), { wrapper });
    await act(async () => {
      await result.current.invite('t1', 'a@example.com', null);
      await result.current.removeCoach('t1', 'u1');
    });
    const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    expect(keys.filter((k) => k === JSON.stringify(queryKeys.clubEvents))).toHaveLength(2);
  });
});
