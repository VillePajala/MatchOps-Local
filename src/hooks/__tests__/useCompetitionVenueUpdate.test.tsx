/**
 * #30: carrying a competition's changed venue over to its upcoming games.
 * Each game is re-checked on a fresh read before it is written, and the games
 * already written reach the open match and the cache even when a later write
 * fails.
 * @critical
 */
import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useCompetitionVenueUpdate } from '../useCompetitionVenueUpdate';
import type { GameVenue } from '@/utils/competitionVenue';

let mockGames: Record<string, Record<string, unknown>> = {};
const mockSaveGame = jest.fn(async (_id: string, game: unknown) => game);
jest.mock('@/utils/savedGames', () => ({
  getSavedGames: jest.fn(async () => mockGames),
  getGame: jest.fn(async (id: string) => mockGames[id] ?? null),
  saveGame: (id: string, game: unknown) => mockSaveGame(id, game),
}));
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1' }) }));
const mockLive = { onFlushLiveGame: jest.fn(async () => undefined), onLinkedGamesUpdated: jest.fn() };
jest.mock('@/contexts/ModalProvider', () => ({
  useModalContextOptional: () => ({ plannerLiveGameHooks: mockLive }),
}));

const oldVenue: GameVenue = { gameLocation: 'Areena', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88 };
const next: GameVenue = { gameLocation: 'Uusi Areena', locationAddress: 'Katu 1', locationLat: 60.1, locationLng: 24.9 };
const upcoming = { tournamentId: 't1', gameDate: '2999-01-01', gameStatus: 'notStarted', gameEvents: [], ...oldVenue };

const setup = () => {
  const queryClient = new QueryClient();
  const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useCompetitionVenueUpdate(), { wrapper });
  return { result, invalidate };
};

describe('useCompetitionVenueUpdate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGames = {};
  });

  it('finds the upcoming games at the old venue', async () => {
    mockGames = { a: upcoming, b: { ...upcoming, gameDate: '2000-01-01' } };
    const { result } = setup();
    await expect(result.current.findGames('tournament', 't1', oldVenue)).resolves.toEqual(['a']);
  });

  it('skips a game that changed while the question was open, writes the rest', async () => {
    mockGames = {
      a: upcoming,
      started: { ...upcoming, gameStatus: 'inProgress' },
      byHand: { ...upcoming, gameLocation: 'Oma kenttä' },
    };
    const { result } = setup();
    let count = 0;
    await act(async () => {
      count = await result.current.applyVenue({ kind: 'tournament', competitionId: 't1', gameIds: ['a', 'started', 'byHand'] }, oldVenue, next);
    });
    expect(count).toBe(1);
    expect(mockLive.onFlushLiveGame).toHaveBeenCalled();
    expect(mockSaveGame).toHaveBeenCalledTimes(1);
    expect(mockSaveGame).toHaveBeenCalledWith('a', expect.objectContaining({ gameLocation: 'Uusi Areena', locationLat: 60.1 }));
    expect(mockLive.onLinkedGamesUpdated).toHaveBeenCalledWith(['a']);
  });

  it('a failure part-way still refreshes the games already written', async () => {
    mockGames = { a: upcoming, b: upcoming };
    mockSaveGame.mockImplementationOnce(async (_id, game) => game).mockRejectedValueOnce(new Error('quota'));
    const { result, invalidate } = setup();
    await act(async () => {
      await expect(
        result.current.applyVenue({ kind: 'tournament', competitionId: 't1', gameIds: ['a', 'b'] }, oldVenue, next),
      ).rejects.toThrow('quota');
    });
    expect(mockLive.onLinkedGamesUpdated).toHaveBeenCalledWith(['a']);
    expect(invalidate).toHaveBeenCalled();
  });
});
