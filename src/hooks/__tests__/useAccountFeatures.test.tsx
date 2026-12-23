import { PLAYBOOK_FEATURE } from '@/playbook/feature';
import { StrictMode, type ReactNode } from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import {
  useAccountFeatures,
  refreshAccountFeatures,
  __resetAccountFeaturesForTests,
} from '../useAccountFeatures';
import { AUTH_SESSION_REFRESHED_EVENT } from '@/sync/syncEvents';

type AuthState = { user: { id: string; isAnonymous: boolean } | null; mode: 'local' | 'cloud' };
let mockAuth: AuthState = { user: null, mode: 'local' };
jest.mock('@/contexts/AuthProvider', () => ({ useAuth: () => mockAuth }));

const mockEq = jest.fn();
const mockGetSession = jest.fn();
jest.mock('@/datastore/supabase/client', () => ({
  getSupabaseClient: () => ({
    auth: { getSession: mockGetSession },
    from: (table: string) => {
      if (table !== 'account_features') throw new Error(`unexpected table ${table}`);
      return { select: () => ({ eq: mockEq }) };
    },
  }),
}));

const USER = 'user-1';
const CACHE_KEY = `matchops_account_features_${USER}`;
const sessionFor = (id: string) => ({ data: { session: { user: { id } } } });

describe('useAccountFeatures', () => {
  const originalFlag = process.env.NEXT_PUBLIC_INTERNAL_TESTING;

  beforeEach(() => {
    __resetAccountFeaturesForTests();
    mockEq.mockReset();
    mockGetSession.mockReset().mockResolvedValue(sessionFor(USER));
    mockAuth = { user: { id: USER, isAnonymous: false }, mode: 'cloud' };
    delete process.env.NEXT_PUBLIC_INTERNAL_TESTING;
  });

  afterAll(() => {
    if (originalFlag === undefined) delete process.env.NEXT_PUBLIC_INTERNAL_TESTING;
    else process.env.NEXT_PUBLIC_INTERNAL_TESTING = originalFlag;
  });

  /**
   * The Playbook (Pelikirja) flag keeps its original stored value: accounts were
   * granted 'pelitapa' with SQL and clients cache it.
   * @critical
   */
  it('keeps the stored playbook flag value for compatibility', () => {
    expect(PLAYBOOK_FEATURE).toBe('pelitapa');
  });

  /** @critical the server decides; the client only reads its own enabled rows */
  it('turns a feature on once the server says so, and caches the answer per user', async () => {
    mockEq.mockResolvedValue({ data: [{ feature: PLAYBOOK_FEATURE }], error: null });
    const { result } = renderHook(() => useAccountFeatures());

    expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(false); // default off, never blocks
    await waitFor(() => expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true));
    expect(mockEq).toHaveBeenCalledWith('enabled', true);
    expect(JSON.parse(localStorage.getItem(CACHE_KEY) as string)).toEqual([PLAYBOOK_FEATURE]);
  });

  it('stays off when the account has no rows', async () => {
    mockEq.mockResolvedValue({ data: [], error: null });
    const { result } = renderHook(() => useAccountFeatures());
    await waitFor(() => expect(mockEq).toHaveBeenCalled());
    expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(false);
  });

  /** @edge-case offline arena: the last answer is used */
  it('uses the cached answer when the fetch fails', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify([PLAYBOOK_FEATURE]));
    mockEq.mockRejectedValue(new Error('Failed to fetch'));
    const { result } = renderHook(() => useAccountFeatures());
    expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true);
    await waitFor(() => expect(mockEq).toHaveBeenCalled());
    expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true);
  });

  /** @edge-case a query without this user's session would read as anon and return [] */
  it('does not clear a cached grant when there is no session for the user', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify([PLAYBOOK_FEATURE]));
    mockGetSession.mockResolvedValue({ data: { session: null } });
    const { result } = renderHook(() => useAccountFeatures());
    await waitFor(() => expect(mockGetSession).toHaveBeenCalled());
    await act(async () => {
      await refreshAccountFeatures(USER);
    });
    expect(mockEq).not.toHaveBeenCalled();
    expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true);
  });

  it('a revoked feature switches off on the next refresh (app resume)', async () => {
    mockEq.mockResolvedValueOnce({ data: [{ feature: PLAYBOOK_FEATURE }], error: null });
    const { result } = renderHook(() => useAccountFeatures());
    await waitFor(() => expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true));

    mockEq.mockResolvedValueOnce({ data: [], error: null });
    act(() => {
      window.dispatchEvent(new CustomEvent('app-resume'));
    });
    await waitFor(() => expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(false));
    expect(mockEq).toHaveBeenCalledTimes(2);
  });

  it('fetches once per session, however many components ask', async () => {
    mockEq.mockResolvedValue({ data: [{ feature: PLAYBOOK_FEATURE }], error: null });
    const a = renderHook(() => useAccountFeatures());
    renderHook(() => useAccountFeatures());
    await waitFor(() => expect(a.result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true));
    renderHook(() => useAccountFeatures());
    expect(mockEq).toHaveBeenCalledTimes(1);
  });

  it('local mode: off and no fetch', () => {
    mockAuth = { user: null, mode: 'local' };
    const { result } = renderHook(() => useAccountFeatures());
    expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(false);
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it('local mode with NEXT_PUBLIC_INTERNAL_TESTING=true: on (development override)', () => {
    process.env.NEXT_PUBLIC_INTERNAL_TESTING = 'true';
    mockAuth = { user: null, mode: 'local' };
    const { result } = renderHook(() => useAccountFeatures());
    expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true);
  });

  describe('right after a fresh sign-in (no session in the client yet)', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    /**
     * Owner's phone 2026-12-23: the first fetch found no session, nothing tried
     * again until the app was reopened, so Pelikirja stayed hidden.
     * @critical
     */
    it('retries a "No session" fetch with a backoff; the flag appears without an app-resume', async () => {
      jest.useFakeTimers();
      mockGetSession.mockResolvedValueOnce({ data: { session: null } });
      mockEq.mockResolvedValue({ data: [{ feature: PLAYBOOK_FEATURE }], error: null });
      const { result } = renderHook(() => useAccountFeatures());

      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(1);
      expect(mockEq).not.toHaveBeenCalled();
      expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(false);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_000);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(2);
      expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true);
      expect(jest.getTimerCount()).toBe(0); // answered: no retry left behind
    });

    /** @edge-case never a tight loop: 1 s, 3 s, 10 s, then it waits for the next trigger */
    it('stops after the capped retries', async () => {
      jest.useFakeTimers();
      mockGetSession.mockResolvedValue({ data: { session: null } });
      renderHook(() => useAccountFeatures());

      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(999);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(2);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(3_000);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(3);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10_000);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(4);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(4);
      expect(jest.getTimerCount()).toBe(0);
    });

    /** @critical the session arriving (SIGNED_IN / INITIAL_SESSION / TOKEN_REFRESHED) fetches at once */
    it('fetches again when the auth session arrives, without waiting for the retry', async () => {
      mockGetSession.mockResolvedValueOnce({ data: { session: null } });
      mockEq.mockResolvedValue({ data: [{ feature: PLAYBOOK_FEATURE }], error: null });
      const { result } = renderHook(() => useAccountFeatures());
      await waitFor(() => expect(mockGetSession).toHaveBeenCalledTimes(1));
      expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(false);

      act(() => {
        window.dispatchEvent(new Event(AUTH_SESSION_REFRESHED_EVENT));
      });
      await waitFor(() => expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true));
      expect(mockGetSession).toHaveBeenCalledTimes(2);
    });

    /** @edge-case a fetch that started before the session must not be reused by the session event */
    it('the session event does not reuse a fetch that started before the session', async () => {
      let answerFirst: (v: unknown) => void = () => {};
      mockGetSession
        .mockReturnValueOnce(new Promise((r) => { answerFirst = r; }))
        .mockResolvedValue(sessionFor(USER));
      mockEq.mockResolvedValue({ data: [{ feature: PLAYBOOK_FEATURE }], error: null });
      const { result } = renderHook(() => useAccountFeatures());
      await waitFor(() => expect(mockGetSession).toHaveBeenCalledTimes(1));

      act(() => {
        window.dispatchEvent(new Event(AUTH_SESSION_REFRESHED_EVENT));
      });
      await act(async () => {
        answerFirst({ data: { session: null } });
      });
      await waitFor(() => expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true));
      expect(mockGetSession).toHaveBeenCalledTimes(2);
    });

    it('a session event after the flags were fetched does not fetch again', async () => {
      mockEq.mockResolvedValue({ data: [{ feature: PLAYBOOK_FEATURE }], error: null });
      const { result } = renderHook(() => useAccountFeatures());
      await waitFor(() => expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(true));
      act(() => {
        window.dispatchEvent(new Event(AUTH_SESSION_REFRESHED_EVENT));
      });
      await act(async () => {});
      expect(mockGetSession).toHaveBeenCalledTimes(1);
    });

    /** @edge-case unmount or a user change mid-retry leaves no timer or listener behind */
    it('cleans up the pending retry and the listeners on unmount and on a user change', async () => {
      jest.useFakeTimers();
      mockGetSession.mockResolvedValue({ data: { session: null } });
      const { rerender, unmount } = renderHook(() => useAccountFeatures());
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(jest.getTimerCount()).toBe(1); // the 1 s retry

      // Another account signs in mid-retry: user-1's retry is dropped.
      mockAuth = { user: { id: 'user-2', isAnonymous: false }, mode: 'cloud' };
      rerender();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(2); // user-1 once, user-2 once
      expect(jest.getTimerCount()).toBe(1); // only user-2's retry

      unmount();
      expect(jest.getTimerCount()).toBe(0);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
        window.dispatchEvent(new Event(AUTH_SESSION_REFRESHED_EVENT));
        window.dispatchEvent(new CustomEvent('app-resume'));
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(2);
    });

    /** @edge-case StrictMode mounts, releases and watches again while the first fetch runs */
    it('StrictMode double effects: one fetch, one retry timer', async () => {
      jest.useFakeTimers();
      mockGetSession.mockResolvedValue({ data: { session: null } });
      const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
      const { unmount } = renderHook(() => useAccountFeatures(), { wrapper });
      await act(async () => {
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_000);
      });
      expect(mockGetSession).toHaveBeenCalledTimes(2);
      expect(jest.getTimerCount()).toBe(1);
      unmount();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('local mode: no listeners, no retries', async () => {
      jest.useFakeTimers();
      mockAuth = { user: null, mode: 'local' };
      renderHook(() => useAccountFeatures());
      await act(async () => {
        window.dispatchEvent(new Event(AUTH_SESSION_REFRESHED_EVENT));
        await jest.advanceTimersByTimeAsync(20_000);
      });
      expect(mockGetSession).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  it("one account's cached grant does not leak to another account", () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify([PLAYBOOK_FEATURE]));
    mockEq.mockReturnValue(new Promise(() => {})); // never answers
    mockAuth = { user: { id: 'user-2', isAnonymous: false }, mode: 'cloud' };
    mockGetSession.mockResolvedValue(sessionFor('user-2'));
    const { result } = renderHook(() => useAccountFeatures());
    expect(result.current.hasFeature(PLAYBOOK_FEATURE)).toBe(false);
  });
});
