/**
 * @jest-environment jsdom
 */
import React from 'react';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { usePracticeTeams } from '../usePracticeTeams';

const mockTeams = [
  { id: 't1', name: 'Testi 1', ageGroup: 'U12', boundSeasonId: 's1' },
  { id: 't2', name: 'Testi 2', ageGroup: 'U12', boundTournamentId: 'c1' },
  { id: 't3', name: 'Testi 3', ageGroup: 'U12' },
];
jest.mock('@/hooks/useTeamQueries', () => ({ useTeamsQuery: () => ({ data: mockTeams }) }));
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1' }) }));

const run = (client: QueryClient) =>
  renderHook(() => usePracticeTeams(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  }).result.current.map((t) => t.gender);

describe('usePracticeTeams', () => {
  it("gives each team its league's or tournament's gender from the cache", () => {
    const client = new QueryClient();
    client.setQueryData([...queryKeys.seasons, 'u1'], [{ id: 's1', name: 'Sarja', gender: 'boys' }]);
    client.setQueryData([...queryKeys.tournaments, 'u1'], [{ id: 'c1', name: 'Turnaus', gender: 'girls' }]);
    expect(run(client)).toEqual(['boys', 'girls', undefined]);
    client.clear();
  });

  it('loads nothing when the cache is empty: the gender is just not known', () => {
    const client = new QueryClient();
    expect(run(client)).toEqual([undefined, undefined, undefined]);
    expect(client.isFetching()).toBe(0);
    client.clear();
  });
});
