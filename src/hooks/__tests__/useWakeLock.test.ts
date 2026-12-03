import { renderHook, act } from '@testing-library/react';
import { useWakeLock } from '../useWakeLock';
import logger from '@/utils/logger';

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

describe('useWakeLock', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does nothing when not supported', async () => {
    Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true });
    const { result } = renderHook(() => useWakeLock());

    // Suppress expected error for unsupported wake lock API
    const errorSpy = jest.spyOn(console, 'error').mockImplementation();
    await act(async () => {
      await result.current.syncWakeLock(true);
    });
    errorSpy.mockRestore();

    expect(result.current.isWakeLockActive).toBe(false);
  });

  it('requests and releases wake lock when supported', async () => {
    const release = jest.fn().mockResolvedValue(undefined);
    const request = jest.fn().mockResolvedValue({ release, addEventListener: jest.fn() });
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    const { result } = renderHook(() => useWakeLock());

    await act(async () => {
      await result.current.syncWakeLock(true);
    });
    expect(request).toHaveBeenCalledWith('screen');

    await act(async () => {
      await result.current.syncWakeLock(false);
    });
    expect(release).toHaveBeenCalled();
  });

  /**
   * The browser refusing the lock (page hidden, battery saver, iOS) is
   * expected; logging it as an error sent it to Sentry as noise.
   * @edge-case
   */
  it('logs an expected denial (NotAllowedError) as a warning, not an error', async () => {
    const denied = Object.assign(new Error('not visible'), { name: 'NotAllowedError' });
    const request = jest.fn().mockRejectedValue(denied);
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    const { result } = renderHook(() => useWakeLock());

    await act(async () => {
      await result.current.syncWakeLock(true);
    });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('denied'));
    expect(logger.error).not.toHaveBeenCalled();
    expect(result.current.isWakeLockActive).toBe(false);
  });

  it('still logs an unexpected failure as an error', async () => {
    const broken = Object.assign(new Error('boom'), { name: 'TypeError' });
    const request = jest.fn().mockRejectedValue(broken);
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    const { result } = renderHook(() => useWakeLock());

    await act(async () => {
      await result.current.syncWakeLock(true);
    });

    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('TypeError'));
  });
});
