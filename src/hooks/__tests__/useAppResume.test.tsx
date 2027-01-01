/**
 * Tests for useAppResume hook
 * @critical - Addresses blank screen bug on Android TWA resume
 *
 * Tests cover:
 * - visibilitychange event handling
 * - pageshow event handling (bfcache restoration)
 * - pagehide event handling (iOS Safari bfcache entry)
 * - Rapid pageshow debouncing (iOS Safari gesture navigation)
 * - Background time threshold logic
 * - React Query cache invalidation
 * - Event listener cleanup
 */

import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { isReloadPending } from '@/utils/reloadPendingSignal';
import {
  useAppResume,
  shouldPullCloudOnResume,
  FORCE_RELOAD_AFTER_BACKGROUND_MS,
  CLOUD_PULL_AFTER_BACKGROUND_MS,
  type ResumeCloudPullState,
} from '../useAppResume';
import { setMatchTimerRunning, setMatchLive } from '@/utils/matchTimerSignal';
import { holdUnsavedInput, __resetUnsavedInputForTests } from '@/utils/unsavedInputSignal';

// Mock logger
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: {
    log: jest.fn(),
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

describe('useAppResume', () => {
  let queryClient: QueryClient;
  let originalDateNow: () => number;
  let mockNow: number;
  let reloadMock: jest.Mock;

  // Store original document.hidden descriptor
  const originalHiddenDescriptor = Object.getOwnPropertyDescriptor(
    document,
    'hidden'
  );

  // Store original location for restoration
  let originalLocation: Location;

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  beforeAll(() => {
    // Store original location once before all tests
    originalLocation = window.location;
  });

  beforeEach(() => {
    // Default: no live match (existing tests expect force-reload to happen).
    setMatchTimerRunning(false);
    setMatchLive(false);
    __resetUnsavedInputForTests();

    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    // Mock Date.now for controlling time
    originalDateNow = Date.now;
    mockNow = 1000000;
    Date.now = jest.fn(() => mockNow);

    // Reset document.hidden to false
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });

    // Mock window.location.reload to prevent actual page reloads in tests
    // JSDOM's location is non-configurable, so we delete and recreate with a minimal mock
    reloadMock = jest.fn();
    delete (window as unknown as { location: unknown }).location;
    (window as unknown as Record<string, unknown>).location = {
      reload: reloadMock,
      href: 'http://localhost/',
      origin: 'http://localhost',
      protocol: 'http:',
      host: 'localhost',
      hostname: 'localhost',
      port: '',
      pathname: '/',
      search: '',
      hash: '',
      assign: jest.fn(),
      replace: jest.fn(),
      ancestorOrigins: {} as DOMStringList,
    };
  });

  afterEach(() => {
    Date.now = originalDateNow;

    // Restore original document.hidden
    if (originalHiddenDescriptor) {
      Object.defineProperty(document, 'hidden', originalHiddenDescriptor);
    }

    queryClient.clear();
  });

  afterAll(() => {
    // Restore original location after all tests
    delete (window as unknown as { location: unknown }).location;
    (window as unknown as Record<string, unknown>).location = originalLocation;
  });

  /**
   * Tests critical workflow: app backgrounding → resume → state refresh
   * @critical
   */
  it('should trigger onResume after minBackgroundTime threshold', async () => {
    const onResume = jest.fn();
    const invalidateQueriesSpy = jest.spyOn(queryClient, 'invalidateQueries');

    renderHook(() => useAppResume({ onResume, minBackgroundTime: 30000 }), {
      wrapper,
    });

    // Simulate going to background
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Advance time past threshold (31 seconds)
    mockNow += 31000;

    // Simulate returning to foreground
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(onResume).toHaveBeenCalledTimes(1);
    expect(invalidateQueriesSpy).toHaveBeenCalled();
  });

  /**
   * Tests edge case: rapid background/foreground switches
   * @edge-case
   */
  it('should NOT trigger onResume for quick background switches', async () => {
    const onResume = jest.fn();

    renderHook(() => useAppResume({ onResume, minBackgroundTime: 30000 }), {
      wrapper,
    });

    // Simulate going to background
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Advance time only 5 seconds (below threshold)
    mockNow += 5000;

    // Simulate returning to foreground
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(onResume).not.toHaveBeenCalled();
  });

  /**
   * Tests bfcache restoration (Android TWA specific)
   * @critical
   */
  it('should trigger onResume on pageshow with persisted=true', async () => {
    const onResume = jest.fn();
    const invalidateQueriesSpy = jest.spyOn(queryClient, 'invalidateQueries');

    renderHook(() => useAppResume({ onResume }), { wrapper });

    // First, go to background via pagehide to set backgroundStartRef
    const pageHideEvent = new PageTransitionEvent('pagehide', {
      persisted: true,
    });
    act(() => {
      window.dispatchEvent(pageHideEvent);
    });

    // Simulate bfcache restoration (pageshow with persisted=true)
    const pageShowEvent = new PageTransitionEvent('pageshow', {
      persisted: true,
    });
    act(() => {
      window.dispatchEvent(pageShowEvent);
    });

    expect(onResume).toHaveBeenCalledTimes(1);
    expect(invalidateQueriesSpy).toHaveBeenCalled();
  });

  /**
   * Tests that non-bfcache pageshow doesn't trigger refresh
   * @edge-case
   */
  it('should NOT trigger onResume on pageshow with persisted=false', async () => {
    const onResume = jest.fn();

    renderHook(() => useAppResume({ onResume }), { wrapper });

    // Simulate normal page load (not from bfcache)
    const pageShowEvent = new PageTransitionEvent('pageshow', {
      persisted: false,
    });
    act(() => {
      window.dispatchEvent(pageShowEvent);
    });

    expect(onResume).not.toHaveBeenCalled();
  });

  /**
   * Tests debouncing of rapid pageshow events (iOS Safari gesture navigation)
   * @edge-case
   */
  it('should debounce multiple rapid pageshow events', async () => {
    const onResume = jest.fn();

    renderHook(() => useAppResume({ onResume }), { wrapper });

    // First, go to background via pagehide to set backgroundStartRef
    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent('pagehide', { persisted: true })
      );
    });

    // Simulate 3 rapid pageshow events (iOS Safari edge case)
    act(() => {
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true })
      );
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true })
      );
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true })
      );
    });

    // Should only trigger once due to debounce
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  /**
   * Tests React Query cache invalidation on resume
   * @critical
   */
  it('should invalidate React Query cache on resume', async () => {
    const invalidateQueriesSpy = jest.spyOn(queryClient, 'invalidateQueries');

    renderHook(() => useAppResume({ minBackgroundTime: 30000 }), { wrapper });

    // Simulate background → foreground after threshold
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    mockNow += 31000;

    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(invalidateQueriesSpy).toHaveBeenCalled();
  });

  /**
   * Tests event listener cleanup on unmount
   * @critical - Prevents memory leaks
   */
  it('should cleanup event listeners on unmount', async () => {
    const removeEventListenerSpy = jest.spyOn(document, 'removeEventListener');
    const windowRemoveEventListenerSpy = jest.spyOn(
      window,
      'removeEventListener'
    );

    const { unmount } = renderHook(() => useAppResume({}), { wrapper });

    unmount();

    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function)
    );
    expect(windowRemoveEventListenerSpy).toHaveBeenCalledWith(
      'pageshow',
      expect.any(Function)
    );
    expect(windowRemoveEventListenerSpy).toHaveBeenCalledWith(
      'pagehide',
      expect.any(Function)
    );

    removeEventListenerSpy.mockRestore();
    windowRemoveEventListenerSpy.mockRestore();
  });

  /**
   * Tests custom minBackgroundTime configuration
   * @integration
   */
  it('should respect custom minBackgroundTime', async () => {
    const onResume = jest.fn();

    // Use very short threshold (1 second)
    renderHook(() => useAppResume({ onResume, minBackgroundTime: 1000 }), {
      wrapper,
    });

    // Go to background
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Advance 2 seconds (above custom threshold)
    mockNow += 2000;

    // Return to foreground
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(onResume).toHaveBeenCalledTimes(1);
  });

  /**
   * Tests that onResume is optional
   * @edge-case
   */
  it('should work without onResume callback', async () => {
    const invalidateQueriesSpy = jest.spyOn(queryClient, 'invalidateQueries');

    // No onResume provided
    renderHook(() => useAppResume({ minBackgroundTime: 30000 }), { wrapper });

    // Simulate background → foreground after threshold
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    mockNow += 31000;

    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Should still invalidate queries even without callback
    expect(invalidateQueriesSpy).toHaveBeenCalled();
  });

  /**
   * Tests default minBackgroundTime (30 seconds)
   * @integration
   */
  it('should use default 30 second threshold when not specified', async () => {
    const onResume = jest.fn();

    renderHook(() => useAppResume({ onResume }), { wrapper });

    // Go to background
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // 29 seconds - just under default threshold
    mockNow += 29000;

    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(onResume).not.toHaveBeenCalled();

    // Go to background again
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // 31 seconds - just over default threshold
    mockNow += 31000;

    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(onResume).toHaveBeenCalledTimes(1);
  });

  /**
   * Tests force reload after forceReloadTime threshold
   * @critical - Recovery mechanism for corrupted state after very long background periods
   *
   * Note: In JSDOM, window.location.reload cannot be reliably mocked, so we test the
   * behavior via logger.debug calls that indicate the force reload path was executed.
   */
  it('should attempt force page reload after forceReloadTime threshold', async () => {
    const logger = require('@/utils/logger').default;

    renderHook(() => useAppResume({ forceReloadTime: 300000 }), { wrapper });

    // Go to background
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // 6 minutes - past forceReloadTime threshold (5 min default)
    mockNow += 360000;

    // Return to foreground
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Flush async queue for IIFE completion
    await act(async () => {});

    // Verify the force reload code path was executed via logger
    expect(logger.debug).toHaveBeenCalledWith(
      '[useAppResume] App was in background for',
      360, // 360 seconds = 6 minutes
      'seconds - forcing page reload'
    );
  });

  /**
   * Tests force reload during bfcache pageshow restoration
   * @critical - Recovery for very long background periods with bfcache
   *
   * Note: In JSDOM, window.location.reload cannot be reliably mocked, so we test the
   * behavior via logger.debug calls that indicate the force reload path was executed.
   */
  it('should attempt force page reload on pageshow after forceReloadTime', async () => {
    const logger = require('@/utils/logger').default;

    renderHook(() => useAppResume({ forceReloadTime: 300000 }), { wrapper });

    // First, go to background via pagehide
    const pageHideEvent = new PageTransitionEvent('pagehide', {
      persisted: true,
    });
    act(() => {
      window.dispatchEvent(pageHideEvent);
    });

    // 6 minutes in background
    mockNow += 360000;

    // Restore from bfcache
    const pageShowEvent = new PageTransitionEvent('pageshow', {
      persisted: true,
    });
    act(() => {
      window.dispatchEvent(pageShowEvent);
    });

    // Flush async queue for IIFE completion
    await act(async () => {});

    // Verify the force reload code path was executed via logger
    expect(logger.debug).toHaveBeenCalledWith(
      '[useAppResume] bfcache restore for',
      360, // 360 seconds = 6 minutes
      'seconds - forcing page reload'
    );
  });

  /**
   * @critical - During a live match the force-reload must be suppressed so the
   * user isn't dropped to the start screen with a paused clock; the timer's own
   * reanchor keeps it running. We instead soft-resume.
   */
  it('does NOT force reload after forceReloadTime when a match clock is running (visibilitychange)', async () => {
    const logger = require('@/utils/logger').default;
    setMatchTimerRunning(true);
    const onResume = jest.fn();

    renderHook(() => useAppResume({ forceReloadTime: 300000, onResume }), { wrapper });

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });

    mockNow += 360000; // 6 minutes — past the threshold

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => {});

    // No force reload...
    expect(logger.debug).not.toHaveBeenCalledWith(
      '[useAppResume] App was in background for',
      360,
      'seconds - forcing page reload'
    );
    expect(reloadMock).not.toHaveBeenCalled();
    // ...soft resume instead (so data refetches and the reanchor path runs)
    await act(async () => {});
    expect(onResume).toHaveBeenCalled();
  });

  it('does NOT force reload on pageshow after forceReloadTime when a match clock is running', async () => {
    const logger = require('@/utils/logger').default;
    setMatchTimerRunning(true);

    renderHook(() => useAppResume({ forceReloadTime: 300000 }), { wrapper });

    act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
    mockNow += 360000;
    act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await act(async () => {});

    expect(logger.debug).not.toHaveBeenCalledWith(
      '[useAppResume] bfcache restore for',
      360,
      'seconds - forcing page reload'
    );
    expect(reloadMock).not.toHaveBeenCalled();
  });

  /**
   * Review 4.24: half-time or a paused match is a live match too. Away for 6 minutes,
   * it is refreshed in place - never given a full page reload.
   * @critical
   */
  it('does NOT force reload a paused or half-time match (clock not running)', async () => {
    const logger = require('@/utils/logger').default;
    setMatchLive(true); // live, clock stopped
    const onResume = jest.fn();
    renderHook(() => useAppResume({ forceReloadTime: 300000, onResume }), { wrapper });

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    mockNow += 360000;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => {});

    expect(logger.debug).not.toHaveBeenCalledWith(
      '[useAppResume] App was in background for', 360, 'seconds - forcing page reload'
    );
    expect(onResume).toHaveBeenCalled();
  });

  /**
   * Review 7.1: a coach typing the squad into the setup wizard (or a New Game /
   * player form) switches to another app to read names. The forced reload after
   * 5 minutes used to throw all of it away. While a form holds the signal, the
   * soft refresh runs instead; once released, the reload is back.
   * @critical
   */
  it.each(['visibilitychange', 'pageshow'] as const)('does NOT force reload while a form holds unsaved input (%s)', async (path) => {
    const logger = require('@/utils/logger').default;
    const release = holdUnsavedInput();
    const onResume = jest.fn();
    renderHook(() => useAppResume({ forceReloadTime: 300000, onResume }), { wrapper });

    if (path === 'visibilitychange') {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      mockNow += 360000;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    } else {
      act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
      mockNow += 360000;
      act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    }
    await act(async () => {});
    await act(async () => {});

    expect(logger.debug).not.toHaveBeenCalledWith(expect.any(String), 360, 'seconds - forcing page reload');
    expect(reloadMock).not.toHaveBeenCalled();
    expect(onResume).toHaveBeenCalled();
    release();
  });

  it('cancels the reload when a form is opened during the notice', async () => {
    const logger = require('@/utils/logger').default;
    const onResume = jest.fn();
    let release: () => void = () => {};
    const onBeforeForceReload = jest.fn(async () => { release = holdUnsavedInput(); });
    renderHook(() => useAppResume({ forceReloadTime: 300000, onResume, onBeforeForceReload }), { wrapper });

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    mockNow += 360000;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => {});
    await act(async () => {});

    expect(onBeforeForceReload).toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith('[useAppResume] Reload cancelled: a form was opened during the notice');
    expect(onResume).toHaveBeenCalled();
    release();
  });

  /**
   * Review 4.24: a match that goes live during the reload's notice (the coach taps
   * Start on returning) cancels the reload - refreshed in place instead.
   * @critical
   */
  it('cancels the reload when a match goes live during the notice', async () => {
    const logger = require('@/utils/logger').default;
    const onResume = jest.fn();
    let pendingDuringNotice = false;
    const onBeforeForceReload = jest.fn(async () => { pendingDuringNotice = isReloadPending(); setMatchLive(true); });
    renderHook(() => useAppResume({ forceReloadTime: 300000, onResume, onBeforeForceReload }), { wrapper });

    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    mockNow += 360000;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => {});
    await act(async () => {});

    expect(onBeforeForceReload).toHaveBeenCalled(); // the reload path started...
    expect(logger.info).toHaveBeenCalledWith('[useAppResume] Reload cancelled: a match went live during the notice');
    // Cards stay away during the notice, and may come up again once it is called off.
    expect(pendingDuringNotice).toBe(true);
    expect(isReloadPending()).toBe(false);
    expect(reloadMock).not.toHaveBeenCalled();
    expect(onResume).toHaveBeenCalled(); // ...and fell back to the in-place refresh
  });

  describe('offline (review 1.10)', () => {
    // window.location.reload can't be observed in JSDOM; the force-reload path is
    // detected through its log line, as in the tests above.
    const FORCED_VIS = ['[useAppResume] App was in background for', 360, 'seconds - forcing page reload'];
    const FORCED_BF = ['[useAppResume] bfcache restore for', 360, 'seconds - forcing page reload'];
    const setOnLine = (value: boolean) =>
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value });
    const backgroundSixMinutes = async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      mockNow += 360000;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      await act(async () => {});
      await act(async () => {});
    };
    afterEach(() => {
      delete (navigator as unknown as { onLine?: boolean }).onLine;
    });

    /**
     * @critical - Offline, a reload can't fetch anything and restarts a cloud sign-in
     * that can't finish (20 s loading at half-time). Soft-resume instead.
     */
    it('does NOT force reload after forceReloadTime while offline (visibilitychange)', async () => {
      const logger = require('@/utils/logger').default;
      setOnLine(false);
      const onResume = jest.fn();
      renderHook(() => useAppResume({ forceReloadTime: 300000, onResume }), { wrapper });
      await backgroundSixMinutes();

      expect(logger.debug).not.toHaveBeenCalledWith(...FORCED_VIS);
      expect(onResume).toHaveBeenCalled();
    });

    it('does NOT force reload on pageshow after forceReloadTime while offline', async () => {
      const logger = require('@/utils/logger').default;
      setOnLine(false);
      renderHook(() => useAppResume({ forceReloadTime: 300000 }), { wrapper });

      act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
      mockNow += 360000;
      act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
      await act(async () => {});

      expect(logger.debug).not.toHaveBeenCalledWith(...FORCED_BF);
    });

    it('still force reloads after forceReloadTime when online', async () => {
      const logger = require('@/utils/logger').default;
      setOnLine(true);
      renderHook(() => useAppResume({ forceReloadTime: 300000 }), { wrapper });
      await backgroundSixMinutes();

      expect(logger.debug).toHaveBeenCalledWith(...FORCED_VIS);
    });
  });

  /**
   * Tests custom app-resume event dispatch
   * @integration - Allows components to perform their own recovery
   */
  it('should dispatch custom app-resume event with backgroundDuration', async () => {
    const eventListener = jest.fn();
    window.addEventListener('app-resume', eventListener);

    renderHook(() => useAppResume({ minBackgroundTime: 30000 }), { wrapper });

    // Go to background
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // 31 seconds in background
    mockNow += 31000;

    // Return to foreground
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(eventListener).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({
          backgroundDuration: 31000,
          timestamp: expect.any(Number),
        }),
      })
    );

    window.removeEventListener('app-resume', eventListener);
  });

  /**
   * Tests that app-resume event is dispatched on pageshow restoration
   * @integration
   */
  it('should dispatch app-resume event on pageshow bfcache restore', async () => {
    const eventListener = jest.fn();
    window.addEventListener('app-resume', eventListener);

    renderHook(() => useAppResume({ minBackgroundTime: 30000 }), { wrapper });

    // Go to background via pagehide
    const pageHideEvent = new PageTransitionEvent('pagehide', {
      persisted: true,
    });
    act(() => {
      window.dispatchEvent(pageHideEvent);
    });

    // 31 seconds in background
    mockNow += 31000;

    // Restore from bfcache
    const pageShowEvent = new PageTransitionEvent('pageshow', {
      persisted: true,
    });
    act(() => {
      window.dispatchEvent(pageShowEvent);
    });

    expect(eventListener).toHaveBeenCalled();

    window.removeEventListener('app-resume', eventListener);
  });

  /**
   * Tests that short backgrounds don't trigger force reload
   * @edge-case
   *
   * Note: We verify by checking that the force reload log message was NOT called
   */
  it('should NOT force reload for background under forceReloadTime', async () => {
    const logger = require('@/utils/logger').default;
    logger.debug.mockClear();

    renderHook(() => useAppResume({ forceReloadTime: 300000 }), { wrapper });

    // Go to background
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // 4 minutes - below forceReloadTime threshold
    mockNow += 240000;

    // Return to foreground
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Flush async queue for any potential async operations
    await act(async () => {});

    // Verify the force reload code path was NOT executed
    expect(logger.debug).not.toHaveBeenCalledWith(
      expect.stringContaining('forcing page reload'),
      expect.anything(),
      expect.anything()
    );
  });

  /**
   * Tests custom forceReloadTime configuration
   * @integration
   *
   * Note: In JSDOM, window.location.reload cannot be reliably mocked, so we test the
   * behavior via logger.debug calls that indicate the force reload path was executed.
   */
  it('should respect custom forceReloadTime', async () => {
    const logger = require('@/utils/logger').default;

    // Use short forceReloadTime (1 minute)
    renderHook(() => useAppResume({ forceReloadTime: 60000 }), { wrapper });

    // Go to background
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // 2 minutes - past custom forceReloadTime
    mockNow += 120000;

    // Return to foreground
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => false,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Flush async queue for IIFE completion
    await act(async () => {});

    // Verify the force reload code path was executed via logger
    expect(logger.debug).toHaveBeenCalledWith(
      '[useAppResume] App was in background for',
      120, // 120 seconds = 2 minutes
      'seconds - forcing page reload'
    );
  });
  /**
   * Loading-speed stage 1: the forced reload moved from 5 to 60 minutes away; shorter
   * stays take the soft path (onResume with the duration - page.tsx re-checks in the
   * background and pulls cloud changes after CLOUD_PULL_AFTER_BACKGROUND_MS).
   * @critical
   */
  describe('reload threshold (60 minutes)', () => {
    const MIN = 60_000;
    const stayAway = (ms: number) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
      mockNow += ms;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    };
    const reloadLogged = () => {
      const logger = require('@/utils/logger').default;
      return (logger.debug as jest.Mock).mock.calls.some((call) => call[2] === 'seconds - forcing page reload');
    };

    beforeEach(() => {
      (require('@/utils/logger').default.debug as jest.Mock).mockClear();
    });

    it('is 60 minutes, and is the default', () => {
      expect(FORCE_RELOAD_AFTER_BACKGROUND_MS).toBe(60 * MIN);
      expect(CLOUD_PULL_AFTER_BACKGROUND_MS).toBe(5 * MIN);
    });

    it.each([
      ['4 minutes', 4 * MIN],
      ['30 minutes', 30 * MIN],
    ])('after %s away: no reload, a soft refresh that knows how long the app was away', async (_label, ms) => {
      const onResume = jest.fn();
      const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
      renderHook(() => useAppResume({ onResume, forceReloadTime: FORCE_RELOAD_AFTER_BACKGROUND_MS }), { wrapper });

      stayAway(ms);
      await act(async () => {});

      expect(reloadLogged()).toBe(false);
      expect(reloadMock).not.toHaveBeenCalled();
      expect(onResume).toHaveBeenCalledTimes(1);
      expect(onResume).toHaveBeenCalledWith(ms);
      expect(invalidate).toHaveBeenCalled();
    });

    it('after 61 minutes away: reloads', async () => {
      const onResume = jest.fn();
      renderHook(() => useAppResume({ onResume }), { wrapper }); // the default threshold

      stayAway(61 * MIN);
      await act(async () => {});

      expect(reloadLogged()).toBe(true);
      expect(onResume).not.toHaveBeenCalled();
    });

    it('after 61 minutes away with a live match: no reload, soft refresh', async () => {
      setMatchLive(true);
      const onResume = jest.fn();
      renderHook(() => useAppResume({ onResume }), { wrapper });

      stayAway(61 * MIN);
      await act(async () => {});

      expect(reloadLogged()).toBe(false);
      expect(onResume).toHaveBeenCalledWith(61 * MIN);
    });
  });

  /** What replaces the reload's launch pull for a 5-60 minute stay. @critical */
  describe('shouldPullCloudOnResume', () => {
    const MIN = 60_000;
    const ready: ResumeCloudPullState = {
      mode: 'cloud',
      isAuthenticated: true,
      userId: 'user-1',
      postLoginCheckComplete: true,
      matchOpen: false,
      migrationDone: true,
      pullRunning: false,
    };

    afterEach(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    });

    it('pulls after more than 5 minutes away on the start screen', () => {
      expect(shouldPullCloudOnResume(30 * MIN, ready)).toBe(true);
      expect(shouldPullCloudOnResume(5 * MIN + 1, ready)).toBe(true);
    });

    it('does not pull after 4 minutes (or exactly 5)', () => {
      expect(shouldPullCloudOnResume(4 * MIN, ready)).toBe(false);
      expect(shouldPullCloudOnResume(5 * MIN, ready)).toBe(false);
    });

    it.each<[string, Partial<ResumeCloudPullState>]>([
      ['in local mode', { mode: 'local' }],
      ['signed out', { isAuthenticated: false }],
      ['without a user id', { userId: undefined }],
      ['before the launch check completed', { postLoginCheckComplete: false }],
      ['with a match open', { matchOpen: true }],
      ['before this account was first pulled (usePendingCloudPull owns that)', { migrationDone: false }],
      ['while a pull is already running', { pullRunning: true }],
    ])('does not pull %s', (_label, change) => {
      expect(shouldPullCloudOnResume(30 * MIN, { ...ready, ...change })).toBe(false);
    });

    it('does not pull during a live match, with typed input, or offline', () => {
      setMatchLive(true);
      expect(shouldPullCloudOnResume(30 * MIN, ready)).toBe(false);
      setMatchLive(false);

      const release = holdUnsavedInput();
      expect(shouldPullCloudOnResume(30 * MIN, ready)).toBe(false);
      release();

      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      expect(shouldPullCloudOnResume(30 * MIN, ready)).toBe(false);
    });
  });
});
