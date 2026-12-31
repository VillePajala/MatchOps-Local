/**
 * useTrainingSettings: the starred starter drills (fix C) are kept in the
 * training settings record (an additive JSONB key, no migration), toggled
 * against the stored record read fresh, so nothing else in it is lost.
 */
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTrainingSettings } from '../useTrainingSettings';

type Stored = { training?: unknown };
let mockStored: Stored = {};
const mockUpdate = jest.fn();
jest.mock('@/utils/appSettings', () => ({
  getAppSettings: jest.fn(async () => mockStored),
  updateAppSettings: jest.fn(async (patch: Stored) => {
    mockUpdate(patch);
    mockStored = { ...mockStored, ...patch };
    return mockStored;
  }),
}));
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1' }) }));
jest.mock('@/utils/masterRosterManager', () => ({ getMasterRoster: jest.fn(async () => []) }));

const wrapper = ({ children }: { children: React.ReactNode }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};

beforeEach(() => {
  mockStored = {};
  mockUpdate.mockReset();
});

describe('useTrainingSettings: starred starter drills (fix C)', () => {
  /** @critical the other settings (slots, attendance) survive a star. */
  it('stars and unstars a starter drill, keeping the rest of the record', async () => {
    mockStored = { training: { attendanceEnabled: true, slots: [{ id: 's1', weekday: 2, start: '17:00', end: '18:15' }] } };
    const { result } = renderHook(() => useTrainingSettings(), { wrapper });
    await waitFor(() => expect(result.current.attendanceEnabled).toBe(true));
    expect(result.current.favoriteStarters).toEqual([]);

    let ok = false;
    await act(async () => {
      ok = await result.current.toggleFavoriteStarter('starter_rondo_4v1');
    });
    expect(ok).toBe(true);
    expect(mockUpdate).toHaveBeenLastCalledWith({
      training: expect.objectContaining({ attendanceEnabled: true, slots: [expect.objectContaining({ id: 's1' })], favoriteStarters: ['starter_rondo_4v1'] }),
    });
    await waitFor(() => expect(result.current.favoriteStarters).toEqual(['starter_rondo_4v1']));

    await act(async () => {
      ok = await result.current.toggleFavoriteStarter('starter_rondo_4v1');
    });
    expect(ok).toBe(true);
    // The last star gone: the key is dropped, the rest stays.
    const last = mockUpdate.mock.calls[mockUpdate.mock.calls.length - 1][0] as { training: Record<string, unknown> };
    expect(last.training.favoriteStarters).toBeUndefined();
    expect(last.training.attendanceEnabled).toBe(true);
    await waitFor(() => expect(result.current.favoriteStarters).toEqual([]));
  });

  it('a failed save resolves false', async () => {
    const { updateAppSettings } = jest.requireMock<{ updateAppSettings: jest.Mock }>('@/utils/appSettings');
    updateAppSettings.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useTrainingSettings(), { wrapper });
    let ok = true;
    await act(async () => {
      ok = await result.current.toggleFavoriteStarter('starter_gate_tag');
    });
    expect(ok).toBe(false);
  });
});

describe('useTrainingSettings: saving a practice result', () => {
  /** @critical Final review S4 (second verifier pass): each save is stamped, so a re-rating wins the merge. */
  it('stamps the save time on the run', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_766_000_000_000);
    const { result } = renderHook(() => useTrainingSettings(), { wrapper });
    await act(async () => {
      await result.current.saveRun('s1', { startedAt: 1_765_000_000_000, endedAt: 1_765_003_600_000, done: [0], rating: 'good' });
    });
    const last = mockUpdate.mock.calls[mockUpdate.mock.calls.length - 1][0] as { training: { runs: Record<string, { savedAt?: number }> } };
    expect(last.training.runs.s1.savedAt).toBe(1_766_000_000_000);
    jest.restoreAllMocks();
  });
});
