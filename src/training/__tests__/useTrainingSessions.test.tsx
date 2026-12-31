import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { session } from '../../../tests/fixtures/training';
import { useTrainingSessions } from '../useTrainingSessions';
import type { TrainingSession } from '../types';
import type { ActiveTimeRecord } from '../activeTime';

const mockStore = {
  getTrainingSessions: jest.fn<Promise<TrainingSession[]>, []>(),
  saveTrainingSession: jest.fn<Promise<TrainingSession>, [TrainingSession]>(),
  deleteTrainingSession: jest.fn<Promise<boolean>, [string]>(),
  getActiveTimeRecords: jest.fn<Promise<ActiveTimeRecord[]>, []>(),
  saveActiveTimeRecord: jest.fn<Promise<ActiveTimeRecord>, [ActiveTimeRecord]>(),
};
const mockGetStore = async () => mockStore;
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1', getStore: mockGetStore }) }));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useTrainingSessions(), { wrapper });
};

describe('useTrainingSessions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.getTrainingSessions.mockResolvedValue([session()]);
    mockStore.saveTrainingSession.mockImplementation(async (s) => ({ ...s, updatedAt: '2026-12-04T00:00:00.000Z' }));
    mockStore.deleteTrainingSession.mockResolvedValue(true);
    mockStore.getActiveTimeRecords.mockResolvedValue([]);
    mockStore.saveActiveTimeRecord.mockImplementation(async (r) => r);
  });

  it('reads the sessions from the store', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    expect(result.current.isError).toBe(false);
  });

  /** @critical saved local-first, kept in calendar order */
  it('save: the stamped session joins the list in calendar order', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    let saved: TrainingSession | null = null;
    await act(async () => {
      saved = await result.current.save(session({ id: 'ts_0', date: '2026-12-01' }));
    });
    expect(saved).toMatchObject({ id: 'ts_0', updatedAt: '2026-12-04T00:00:00.000Z' });
    await waitFor(() => expect(result.current.sessions.map((s) => s.id)).toEqual(['ts_0', 'ts_1']));
  });

  it('save failure: resolves null and rolls the list back', async () => {
    mockStore.saveTrainingSession.mockRejectedValue(new Error('quota'));
    const { result } = setup();
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    let saved: TrainingSession | null = session();
    await act(async () => {
      saved = await result.current.save(session({ id: 'ts_2' }));
    });
    expect(saved).toBeNull();
    await waitFor(() => expect(result.current.sessions.map((s) => s.id)).toEqual(['ts_1']));
  });

  /** @edge-case T16: two saves overlap and the first fails - the second keeps its entry. */
  it('a failed save rolls back only its own session, not one saved meanwhile', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    let failFirst: (error: Error) => void = () => undefined;
    mockStore.saveTrainingSession
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { failFirst = reject; }))
      .mockImplementationOnce(async (s) => s);
    let first: Promise<TrainingSession | null> = Promise.resolve(null);
    await act(async () => {
      first = result.current.save(session({ id: 'ts_1', theme: 'Changed' }));
      await result.current.save(session({ id: 'ts_9', date: '2026-12-20' }));
    });
    await act(async () => {
      failFirst(new Error('quota'));
      await first;
    });
    await waitFor(() => expect(result.current.sessions.map((s) => s.id)).toEqual(['ts_1', 'ts_9']));
    // The failed one is back as it was before the edit.
    expect(result.current.sessions[0].theme).toBe(session().theme);
  });

  it('remove: gone from the list; a failed delete puts it back', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    mockStore.deleteTrainingSession.mockRejectedValueOnce(new Error('io'));
    let ok = true;
    await act(async () => {
      ok = await result.current.remove('ts_1');
    });
    expect(ok).toBe(false);
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    await act(async () => {
      ok = await result.current.remove('ts_1');
    });
    expect(ok).toBe(true);
    expect(mockStore.deleteTrainingSession).toHaveBeenLastCalledWith('ts_1');
    await waitFor(() => expect(result.current.sessions).toHaveLength(0));
  });

  /** Owner T4 (2026-12-18): deleting a practice keeps its Aktiivinen aika measurement, unattached. */
  it('remove: the practice\'s measurements stay, detached from it', async () => {
    const measured = (id: string, sessionId?: string): ActiveTimeRecord => ({
      id,
      source: 'run',
      startedAt: Date.UTC(2026, 11, 8, 16),
      endedAt: Date.UTC(2026, 11, 8, 17),
      pauses: [],
      ...(sessionId ? { sessionId } : {}),
      createdAt: '2026-12-08T17:00:00.000Z',
      updatedAt: '2026-12-08T17:00:00.000Z',
    });
    mockStore.getActiveTimeRecords.mockResolvedValue([measured('a1', 'ts_1'), measured('a2', 'ts_other'), measured('a3')]);
    const { result } = setup();
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    await act(async () => {
      await result.current.remove('ts_1');
    });
    expect(mockStore.saveActiveTimeRecord).toHaveBeenCalledTimes(1);
    const saved = mockStore.saveActiveTimeRecord.mock.calls[0][0];
    expect(saved.id).toBe('a1');
    expect(saved.sessionId).toBeUndefined();
  });
});
