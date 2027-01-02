/**
 * L.3a: the LoadGame level crossing. Picking a game persists it as current
 * and hands over to the page's enterMatch (fresh match mount); deleting the
 * persisted current game falls back to the latest remaining one and asks the
 * page to remount any live match. Ported from useGamePersistence's Load/
 * Delete behavior suites alongside the code move.
 */
import React from 'react';
import { renderHook, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLoadGameController } from './useLoadGameController';
import { queryKeys } from '@/config/queryKeys';
import { DEFAULT_GAME_ID } from '@/config/constants';

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));
jest.mock('@/hooks/useDataStore', () => ({
  useDataStore: () => ({ userId: 'user-1' }),
}));
jest.mock('@/utils/savedGames', () => ({
  getSavedGames: jest.fn(),
  deleteGame: jest.fn(),
  getLatestGameId: jest.fn(),
}));
jest.mock('@/utils/appSettings', () => ({
  getCurrentGameIdSetting: jest.fn(),
  saveCurrentGameIdSetting: jest.fn().mockResolvedValue(true), // real contract: boolean
}));
jest.mock('@/utils/timerStateManager', () => ({
  clearTimerState: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/utils/timerAnchor', () => ({
  clearTimerAnchor: jest.fn(),
  readTimerAnchor: jest.fn(() => null),
}));
jest.mock('@/utils/audioClipStore', () => ({
  deleteClipsForGame: jest.fn().mockResolvedValue(0),
}));
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({
  deleteGameSubs: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/utils/playtimePlanner/planLinks', () => ({
  deletePlanLink: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/services/deleteGame', () => ({
  ...jest.requireActual('@/services/deleteGame'),
  readGameForUndo: jest.fn(),
}));
jest.mock('@/utils/masterRosterManager', () => ({
  getMasterRoster: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/utils/seasons', () => ({ getSeasons: jest.fn().mockResolvedValue([]) }));
jest.mock('@/utils/tournaments', () => ({ getTournaments: jest.fn().mockResolvedValue([]) }));
jest.mock('@/utils/logger', () => {
  const makeLogger = () => ({
    debug: jest.fn(), log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(),
  });
  return { __esModule: true, default: makeLogger(), createLogger: makeLogger };
});

import { getSavedGames, deleteGame as utilDeleteGame, getLatestGameId } from '@/utils/savedGames';
import { getCurrentGameIdSetting, saveCurrentGameIdSetting } from '@/utils/appSettings';
import { clearTimerState } from '@/utils/timerStateManager';
import { clearTimerAnchor, readTimerAnchor } from '@/utils/timerAnchor';
import { deleteClipsForGame } from '@/utils/audioClipStore';
import { deleteGameSubs } from '@/utils/playtimePlanner/gameSubs';
import { deletePlanLink } from '@/utils/playtimePlanner/planLinks';
import { readGameForUndo } from '@/services/deleteGame';

const mockedGetSavedGames = getSavedGames as jest.MockedFunction<typeof getSavedGames>;
const mockedGetCurrentId = getCurrentGameIdSetting as jest.MockedFunction<typeof getCurrentGameIdSetting>;
const mockedDeleteGame = utilDeleteGame as jest.MockedFunction<typeof utilDeleteGame>;
const mockedGetLatestGameId = getLatestGameId as jest.MockedFunction<typeof getLatestGameId>;

const games = {
  g1: { teamName: 'A', opponentName: 'B' },
  g2: { teamName: 'C', opponentName: 'D' },
} as unknown as Awaited<ReturnType<typeof getSavedGames>>;

describe('useLoadGameController (L.3a level crossing)', () => {
  let queryClient: QueryClient;
  const onEnterMatch = jest.fn();
  const onActiveGameDeleted = jest.fn();

  const createWrapper = () => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
    });
    const Wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    Wrapper.displayName = 'TestQueryClientWrapper';
    return Wrapper;
  };

  const renderController = async () => {
    const utils = renderHook(
      () => useLoadGameController({ onEnterMatch, onActiveGameDeleted }),
      { wrapper: createWrapper() },
    );
    await waitFor(() => expect(Object.keys(utils.result.current.savedGames)).toHaveLength(2));
    return utils;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetSavedGames.mockResolvedValue(games);
    mockedGetCurrentId.mockResolvedValue('g1');
  });

  it('a failed list read gives a sentence for the coach, never the technical error', async () => {
    mockedGetSavedGames.mockRejectedValue(new Error('IndexedDB transaction failed'));
    const { result } = renderHook(() => useLoadGameController({ onEnterMatch, onActiveGameDeleted }), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.loadGamesListError).toBeTruthy());
    expect(result.current.loadGamesListError).not.toMatch(/IndexedDB/);
  });

  /** @edge-case */
  it('a failed refresh keeps the games already read and reports no error', async () => {
    const { result, rerender } = await renderController();
    mockedGetSavedGames.mockRejectedValue(new Error('IndexedDB transaction failed'));
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: queryKeys.savedGames });
    });
    const [query] = queryClient.getQueryCache().findAll({ queryKey: queryKeys.savedGames });
    expect(query.state.status).toBe('error');
    rerender(); // read the query's new state now
    expect(Object.keys(result.current.savedGames)).toHaveLength(2);
    expect(result.current.loadGamesListError).toBeNull();
  });

  it('picking a game: clears stale timer state, persists the id, enters the match', async () => {
    const { result } = await renderController();
    await act(async () => {
      await result.current.handleLoadGame('g2');
    });
    // Pre-switch hygiene: the single-slot IndexedDB record. Anchors are per game
    // (review 4.22) and are not cleared by opening another game.
    expect(clearTimerState).toHaveBeenCalledWith('user-1');
    expect(clearTimerAnchor).not.toHaveBeenCalled();
    expect(saveCurrentGameIdSetting).toHaveBeenCalledWith('g2', 'user-1');
    expect(onEnterMatch).toHaveBeenCalledTimes(1);
  });

  /**
   * Review 4.11: re-opening the match whose clock is running (from Saved games
   * instead of Continue) must keep its live-clock recovery records.
   * @critical
   */
  it('re-opening the game whose clock is running keeps its timer records', async () => {
    (readTimerAnchor as jest.Mock).mockImplementationOnce((id: string) =>
      (id === 'g2' ? { gameId: 'g2', elapsedSeconds: 900, wallClockMs: Date.now() } : null));
    const { result } = await renderController();
    await act(async () => {
      await result.current.handleLoadGame('g2');
    });
    expect(clearTimerState).not.toHaveBeenCalled();
    expect(clearTimerAnchor).not.toHaveBeenCalled();
    expect(onEnterMatch).toHaveBeenCalledTimes(1);
  });

  /**
   * Review 4.22: opening another game while g1's clock runs keeps g1's anchor - it is
   * g1's running clock, needed when the coach comes back - and only the single-slot
   * IndexedDB record is cleared.
   * @critical
   */
  it('opening a different game keeps the running game\'s anchor', async () => {
    (readTimerAnchor as jest.Mock).mockImplementationOnce((id: string) =>
      (id === 'g1' ? { gameId: 'g1', elapsedSeconds: 900, wallClockMs: Date.now() } : null));
    const { result } = await renderController();
    await act(async () => {
      await result.current.handleLoadGame('g2');
    });
    expect(readTimerAnchor).toHaveBeenCalledWith('g2');
    expect(clearTimerState).toHaveBeenCalledWith('user-1');
    expect(clearTimerAnchor).not.toHaveBeenCalled();
  });

  it('deleting a NON-current game cleans planner bookkeeping and updates the cache only', async () => {
    mockedDeleteGame.mockResolvedValue('g2');
    const { result } = await renderController();
    await act(async () => {
      await result.current.handleDeleteGame('g2');
    });
    expect(deleteGameSubs).toHaveBeenCalledWith('g2');
    expect(deletePlanLink).toHaveBeenCalledWith('g2');
    expect(clearTimerAnchor).toHaveBeenCalledWith('g2'); // only the deleted game's clock (4.22)
    // Its voice recordings go with it (review 6.5).
    expect(deleteClipsForGame).toHaveBeenCalledWith('g2', 'user-1');
    expect(clearTimerAnchor).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData([...queryKeys.savedGames, 'user-1'])).toEqual({ g1: games.g1 });
    expect(saveCurrentGameIdSetting).not.toHaveBeenCalled();
    expect(onActiveGameDeleted).not.toHaveBeenCalled();
  });

  it('deleting the PERSISTED current game falls back to the latest and remounts a live match', async () => {
    mockedDeleteGame.mockResolvedValue('g1');
    mockedGetLatestGameId.mockReturnValue('g2');
    const { result } = await renderController();
    await waitFor(() => expect(result.current.currentGameId).toBe('g1'));
    await act(async () => {
      await result.current.handleDeleteGame('g1');
    });
    expect(saveCurrentGameIdSetting).toHaveBeenCalledWith('g2', 'user-1');
    expect(onActiveGameDeleted).toHaveBeenCalledTimes(1);
  });

  /** @critical an undo must never bring back an older version of the live match. */
  it.each([
    ['saved', jest.fn(() => Promise.resolve()), true],
    ['not saved', jest.fn(() => Promise.reject(new Error('quota'))), false],
  ])('deleting the live match with its last edits %s: undo offered only when they are in it', async (_name, flushLiveMatch, offered) => {
    (readGameForUndo as jest.Mock).mockResolvedValue({ gameId: 'g1' });
    mockedDeleteGame.mockResolvedValue('g1');
    mockedGetLatestGameId.mockReturnValue('g2');
    const { result } = renderHook(
      () => useLoadGameController({ onEnterMatch, onActiveGameDeleted, flushLiveMatch }),
      { wrapper: createWrapper() },
    );
    await waitFor(() => expect(Object.keys(result.current.savedGames)).toHaveLength(2));
    await waitFor(() => expect(result.current.currentGameId).toBe('g1'));
    await act(async () => { await result.current.handleDeleteGame('g1'); });
    expect(flushLiveMatch).toHaveBeenCalledTimes(1);
    expect(mockedDeleteGame).toHaveBeenCalledWith('g1', 'user-1');
    const removed = mockShowToast.mock.calls.filter(([text]) => text === 'Game deleted');
    expect(removed).toHaveLength(1);
    expect(!!removed[0][2]?.action).toBe(offered);
  });

  it('deleting the LAST game falls back to the default workspace', async () => {
    mockedGetSavedGames.mockResolvedValue({ g1: games.g1 } as typeof games);
    mockedDeleteGame.mockResolvedValue('g1');
    mockedGetLatestGameId.mockReturnValue(null);
    const { result } = renderHook(
      () => useLoadGameController({ onEnterMatch, onActiveGameDeleted }),
      { wrapper: createWrapper() },
    );
    await waitFor(() => expect(result.current.currentGameId).toBe('g1'));
    await act(async () => {
      await result.current.handleDeleteGame('g1');
    });
    expect(saveCurrentGameIdSetting).toHaveBeenCalledWith(DEFAULT_GAME_ID, 'user-1');
  });

  it('refuses to delete the default workspace', async () => {
    const { result } = await renderController();
    await act(async () => {
      await result.current.handleDeleteGame(DEFAULT_GAME_ID);
    });
    expect(mockedDeleteGame).not.toHaveBeenCalled();
    expect(result.current.gameDeleteError).toBeTruthy();
  });

  it('refuses to persist an unknown game id (stale row) and surfaces the error inline', async () => {
    const { result } = await renderController();
    await act(async () => {
      await result.current.handleLoadGame('ghost');
    });
    expect(saveCurrentGameIdSetting).not.toHaveBeenCalled();
    expect(onEnterMatch).not.toHaveBeenCalled();
    expect(result.current.gameLoadError).toBeTruthy();
    // Also toasted: callers without the LoadGame modal's inline banner
    // (the club-stats game log, L.4) must still surface the failure.
    expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('load failure surfaces a toast and does not enter the match', async () => {
    (saveCurrentGameIdSetting as jest.Mock).mockRejectedValueOnce(new Error('io'));
    const { result } = await renderController();
    await act(async () => {
      await result.current.handleLoadGame('g2');
    });
    expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(onEnterMatch).not.toHaveBeenCalled();
  });

  /**
   * Review 4.19: the real save reports failure as `false` (it never throws). Opening
   * must not enter the match then - the view would boot the previous game.
   * @critical
   */
  it('a persist that reports false does not enter the match', async () => {
    (saveCurrentGameIdSetting as jest.Mock).mockResolvedValueOnce(false);
    const { result } = await renderController();
    await act(async () => {
      await result.current.handleLoadGame('g2');
    });
    expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(onEnterMatch).not.toHaveBeenCalled();
  });
});
