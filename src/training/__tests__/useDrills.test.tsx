import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { drill } from '../../../tests/fixtures/training';
import { useDrills } from '../useDrills';
import type { Drill } from '../types';

const mockStore = {
  getDrills: jest.fn<Promise<Drill[]>, []>(),
  saveDrill: jest.fn<Promise<Drill>, [Drill]>(),
  deleteDrill: jest.fn<Promise<boolean>, [string]>(),
};
const mockGetStore = async () => mockStore;
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1', getStore: mockGetStore }) }));
// useCoachSports reads the teams (owner r18); the teams query is not what these tests are about.
jest.mock('@/hooks/useTeamQueries', () => ({ useTeamsQuery: () => ({ data: [] }) }));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useDrills(), { wrapper });
};

describe('useDrills', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStore.getDrills.mockResolvedValue([drill()]);
    mockStore.saveDrill.mockImplementation(async (d) => ({ ...d, updatedAt: '2026-12-04T00:00:00.000Z' }));
    mockStore.deleteDrill.mockResolvedValue(true);
  });

  it('reads the drills from the store', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.drills).toHaveLength(1));
    expect(result.current.isError).toBe(false);
  });

  /** @critical */
  it('save: the stamped drill replaces the list entry (new drills on top)', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.drills).toHaveLength(1));
    let saved: Drill | null = null;
    await act(async () => {
      saved = await result.current.save(drill({ id: 'drill_2', name: 'Uusi' }));
    });
    expect(saved).toMatchObject({ id: 'drill_2', updatedAt: '2026-12-04T00:00:00.000Z' });
    // React Query tells its observers on the next tick.
    await waitFor(() => expect(result.current.drills.map((d) => d.id)).toEqual(['drill_2', 'drill_1']));

    await act(async () => {
      await result.current.save(drill({ name: 'Renamed' }));
    });
    await waitFor(() => expect(result.current.drills.map((d) => d.name)).toEqual(['Renamed', 'Uusi']));
  });

  /** @edge-case */
  it('a failed save rolls the list back and resolves null', async () => {
    mockStore.saveDrill.mockRejectedValue(new Error('quota'));
    const { result } = setup();
    await waitFor(() => expect(result.current.drills).toHaveLength(1));
    let saved: Drill | null = drill();
    await act(async () => {
      saved = await result.current.save(drill({ id: 'drill_2' }));
    });
    expect(saved).toBeNull();
    await waitFor(() => expect(result.current.drills.map((d) => d.id)).toEqual(['drill_1']));
    expect(mockStore.saveDrill).toHaveBeenCalledTimes(1);
  });

  /** @edge-case T16: two saves overlap and the first fails - the second keeps its entry. */
  it('a failed save rolls back only its own drill, not one saved meanwhile', async () => {
    mockStore.getDrills.mockResolvedValue([drill({ id: 'a', name: 'A' }), drill({ id: 'b', name: 'B' })]);
    const { result } = setup();
    await waitFor(() => expect(result.current.drills).toHaveLength(2));
    let failFirst: (error: Error) => void = () => undefined;
    mockStore.saveDrill
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { failFirst = reject; }))
      .mockImplementationOnce(async (d) => d);
    let first: Promise<Drill | null> = Promise.resolve(null);
    await act(async () => {
      first = result.current.save(drill({ id: 'b', name: 'B renamed' }));
      await result.current.save(drill({ id: 'c', name: 'C' }));
    });
    await act(async () => {
      failFirst(new Error('quota'));
      await first;
    });
    await waitFor(() => expect(result.current.drills.map((d) => `${d.id}:${d.name}`)).toEqual(['c:C', 'b:B', 'a:A']));
  });

  /** @edge-case owner r11: a read in flight when a drill is saved must not put the list back without it. */
  it('a read still in flight when a drill is saved does not wipe the new drill', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useDrills(), { wrapper });
    await waitFor(() => expect(result.current.drills).toHaveLength(1));
    // A refetch starts (it read the list before the save) and is slow.
    let finishRead: (list: Drill[]) => void = () => undefined;
    mockStore.getDrills.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
    await act(async () => {
      void client.refetchQueries();
    });
    await act(async () => {
      await result.current.save(drill({ id: 'drill_new', name: 'Uusi' }));
    });
    await act(async () => {
      finishRead([drill()]);
    });
    await waitFor(() => expect(result.current.drills.map((d) => d.id)).toEqual(['drill_new', 'drill_1']));
  });

  it('remove takes the drill out; a failure puts it back', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.drills).toHaveLength(1));
    mockStore.deleteDrill.mockRejectedValueOnce(new Error('io'));
    let ok = true;
    await act(async () => {
      ok = await result.current.remove('drill_1');
    });
    expect(ok).toBe(false);
    expect(result.current.drills).toHaveLength(1);

    await act(async () => {
      ok = await result.current.remove('drill_1');
    });
    expect(ok).toBe(true);
    expect(mockStore.deleteDrill).toHaveBeenLastCalledWith('drill_1');
    await waitFor(() => expect(result.current.drills).toHaveLength(0));
  });

  it('a read failure is reported, not thrown', async () => {
    mockStore.getDrills.mockRejectedValue(new Error('idb'));
    const { result } = setup();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.drills).toEqual([]);
  });
});
