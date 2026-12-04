/**
 * The club layer's React hooks: off (and no fetch) without the flag, in local
 * mode or signed out; the club user's clubs and a club's coaches with it.
 */
import React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAdminClubs, useClubAccess, useClubCoaches } from '@/club/useClubAccess';
import { CLUB_LAYER_FEATURE } from '@/club/feature';
import type { ClubAccess } from '@/types/club';

let mockAuth: { user: { id: string; isAnonymous: boolean } | null; mode: 'cloud' | 'local' } = {
  user: { id: 'me', isAnonymous: false },
  mode: 'cloud',
};
let mockFlags = new Set<string>([CLUB_LAYER_FEATURE]);
jest.mock('@/contexts/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('@/hooks/useAccountFeatures', () => ({
  useAccountFeatures: () => ({ hasFeature: (f: string) => mockFlags.has(f) }),
  hasCachedAccountFeature: (_userId: string, f: string) => mockFlags.has(f),
}));

const mockStore = {
  getClubAccess: jest.fn<Promise<ClubAccess>, []>(),
  getClubCoaches: jest.fn(),
};
jest.mock('@/hooks/useDataStore', () => ({
  useDataStore: () => ({ userId: 'me', getStore: async () => mockStore, isUserScoped: true }),
}));

const access: ClubAccess = {
  clubs: [
    { id: 'club_1', name: 'Esimerkkiseura FC', tasoClubId: null, status: 'active', theme: null },
    { id: 'club_2', name: 'Coached', tasoClubId: null, status: 'active', theme: null },
  ],
  clubTeams: [],
  clubMembers: [{ clubId: 'club_1', userId: 'me', role: 'club_admin' }],
  teamAccess: [],
};

let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockAuth = { user: { id: 'me', isAnonymous: false }, mode: 'cloud' };
  mockFlags = new Set([CLUB_LAYER_FEATURE]);
  mockStore.getClubAccess.mockResolvedValue(access);
  mockStore.getClubCoaches.mockResolvedValue([{ userId: 'c1', email: 'c1@example.com', name: 'Aino' }]);
});

afterEach(() => {
  client.clear();
});

describe('useClubAccess', () => {
  it('is off and fetches nothing without the club_layer flag', () => {
    mockFlags = new Set();
    const { result } = renderHook(() => useClubAccess(), { wrapper });
    expect(result.current.status).toBe('off');
    expect(result.current.access).toBeNull();
    expect(mockStore.getClubAccess).not.toHaveBeenCalled();
  });

  it('is off in local mode and for an anonymous user', () => {
    mockAuth = { user: { id: 'me', isAnonymous: false }, mode: 'local' };
    expect(renderHook(() => useClubAccess(), { wrapper }).result.current.status).toBe('off');
    mockAuth = { user: { id: 'anon', isAnonymous: true }, mode: 'cloud' };
    expect(renderHook(() => useClubAccess(), { wrapper }).result.current.status).toBe('off');
    expect(mockStore.getClubAccess).not.toHaveBeenCalled();
  });

  it('loads the club rows with the flag', async () => {
    const { result } = renderHook(() => useClubAccess(), { wrapper });
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.access).toEqual(access);
    expect(result.current.userId).toBe('me');
  });

  /** @edge-case "could not load" is not "no clubs". */
  it('reports an error when the read fails, and retries on refetch', async () => {
    mockStore.getClubAccess.mockRejectedValueOnce(new Error('Network error'));
    const { result } = renderHook(() => useClubAccess(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('error'));
    await act(async () => {
      result.current.refetch();
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(mockStore.getClubAccess).toHaveBeenCalledTimes(2);
  });
});

describe('useAdminClubs', () => {
  it('lists only the clubs the account is a club user of', async () => {
    const { result } = renderHook(() => useAdminClubs(), { wrapper });
    await waitFor(() => expect(result.current.map((c) => c.id)).toEqual(['club_1']));
  });

  it('is empty without the flag', () => {
    mockFlags = new Set();
    const { result } = renderHook(() => useAdminClubs(), { wrapper });
    expect(result.current).toEqual([]);
  });
});

describe('useClubCoaches', () => {
  it('is idle without a club and fetches nothing', () => {
    const { result } = renderHook(() => useClubCoaches(null), { wrapper });
    expect(result.current).toEqual({ coaches: [], status: 'idle' });
    expect(mockStore.getClubCoaches).not.toHaveBeenCalled();
  });

  it('loads the coaches of the given club', async () => {
    const { result } = renderHook(() => useClubCoaches('club_1'), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.coaches).toEqual([{ userId: 'c1', email: 'c1@example.com', name: 'Aino' }]);
    expect(mockStore.getClubCoaches).toHaveBeenCalledWith('club_1');
  });

  it('reports an error when the read fails', async () => {
    mockStore.getClubCoaches.mockRejectedValueOnce(new Error('Network error'));
    const { result } = renderHook(() => useClubCoaches('club_1'), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.coaches).toEqual([]);
  });

  it('is idle without the flag', () => {
    mockFlags = new Set();
    const { result } = renderHook(() => useClubCoaches('club_1'), { wrapper });
    expect(result.current.status).toBe('idle');
  });
});
