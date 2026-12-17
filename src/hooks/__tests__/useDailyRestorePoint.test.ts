/**
 * The day's automatic restore point is taken at app level (r32): it used to run
 * only in the match view, so a Treenit-only coach never got one.
 * @critical
 */
import { renderHook, waitFor } from '@testing-library/react';

const mockMaybeCreate = jest.fn();
const mockPersist = jest.fn();
jest.mock('@/utils/backupSnapshots', () => ({
  maybeCreateAutoSnapshot: (...args: unknown[]) => mockMaybeCreate(...args),
  requestPersistentStorage: (...args: unknown[]) => mockPersist(...args),
}));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { useDailyRestorePoint } from '../useDailyRestorePoint';

describe('useDailyRestorePoint', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMaybeCreate.mockResolvedValue(null);
    mockPersist.mockResolvedValue(true);
  });

  it('waits until the app has started, then runs once for the account', async () => {
    const { rerender } = renderHook(({ ready, userId }) => useDailyRestorePoint(ready, userId), {
      initialProps: { ready: false, userId: 'u1' as string | undefined },
    });
    expect(mockMaybeCreate).not.toHaveBeenCalled();

    rerender({ ready: true, userId: 'u1' });
    await waitFor(() => expect(mockMaybeCreate).toHaveBeenCalledWith('u1'));
    expect(mockPersist).toHaveBeenCalled();

    // Later re-renders and a ready flag that drops and returns do not repeat it.
    rerender({ ready: false, userId: 'u1' });
    rerender({ ready: true, userId: 'u1' });
    await waitFor(() => expect(mockMaybeCreate).toHaveBeenCalledTimes(1));
  });

  it('runs again for another account', async () => {
    const { rerender } = renderHook(({ userId }) => useDailyRestorePoint(true, userId), {
      initialProps: { userId: 'u1' as string | undefined },
    });
    await waitFor(() => expect(mockMaybeCreate).toHaveBeenCalledWith('u1'));
    rerender({ userId: 'u2' });
    await waitFor(() => expect(mockMaybeCreate).toHaveBeenCalledWith('u2'));
    expect(mockMaybeCreate).toHaveBeenCalledTimes(2);
  });

  it('runs in local mode (no account)', async () => {
    renderHook(() => useDailyRestorePoint(true, undefined));
    await waitFor(() => expect(mockMaybeCreate).toHaveBeenCalledWith(undefined));
  });

  it('never throws when the snapshot fails', async () => {
    mockMaybeCreate.mockRejectedValue(new Error('idb gone'));
    renderHook(() => useDailyRestorePoint(true, 'u1'));
    await waitFor(() => expect(mockMaybeCreate).toHaveBeenCalled());
  });
});
