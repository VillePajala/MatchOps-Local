/**
 * Basic Home's own writes: "Päätä ottelu" on a match left unfinished (C6) and
 * "Suunnittele kokoonpano" for a next match without a plan.
 * @critical
 */
import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useBasicHomeActions } from '../useBasicHomeActions';
import { deleteGameWithCleanup } from '@/services/deleteGame';
import { getAllPlanLinks, getPlanLink } from '@/utils/playtimePlanner/planLinks';
import { deletePlan, getPlan } from '@/utils/playtimePlanner/storage';

let mockGames: Record<string, Record<string, unknown>> = {};
const mockSaveGame = jest.fn(async (_id: string, game: unknown, _userId?: string) => game);
jest.mock('@/utils/savedGames', () => ({
  getSavedGames: jest.fn(async () => mockGames),
  getGame: jest.fn(async (id: string) => mockGames[id] ?? null),
  getLatestGameId: jest.fn(() => ''),
  saveGame: (id: string, game: unknown, userId?: string) => mockSaveGame(id, game, userId),
}));
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1' }) }));
const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, fallback?: string) => fallback ?? _key }),
}));
const mockLoadTimerStateForGame = jest.fn(async (): Promise<unknown> => null);
const mockClearTimerState = jest.fn(async () => undefined);
jest.mock('@/utils/timerStateManager', () => ({
  loadTimerStateForGame: () => mockLoadTimerStateForGame(),
  clearTimerState: () => mockClearTimerState(),
}));
const mockCreatePlanForGame = jest.fn();
jest.mock('@/services/nextGamePair', () => ({
  createPlanForGame: (...args: unknown[]) => mockCreatePlanForGame(...args),
}));
jest.mock('@/services/nextGameContext', () => ({
  resolveNextGameContext: () => ({
    team: { id: 't1', name: 'Kotkat' },
    players: [{ id: 'p1', name: 'Onni' }],
    fieldSize: '5v5',
    gameType: 'soccer',
    ageGroup: '',
    numberOfPeriods: 2,
    periodMinutes: 15,
  }),
}));
jest.mock('@/utils/teams', () => ({
  getTeams: jest.fn(async () => []),
  getAllTeamRosters: jest.fn(async () => ({})),
  getTeamRoster: jest.fn(async () => []),
  setTeamRoster: jest.fn(async () => true),
}));
jest.mock('@/utils/masterRosterManager', () => ({
  getMasterRoster: jest.fn(async () => [{ id: 'p1', name: 'Onni' }]),
  addPlayer: jest.fn(),
}));
jest.mock('@/utils/playtimePlanner/storage', () => ({
  getPlans: jest.fn(async () => ({})),
  getPlan: jest.fn(),
  savePlan: jest.fn(),
  deletePlan: jest.fn(),
}));
jest.mock('@/utils/playtimePlanner/planLinks', () => ({
  getPlanLink: jest.fn(async () => null),
  setPlanLink: jest.fn(async () => true),
  deletePlanLink: jest.fn(async () => true),
  getAllPlanLinks: jest.fn(async () => ({})),
}));
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({ setGameSubs: jest.fn(async () => true) }));
const mockRestoreDeletedGame = jest.fn(async (..._args: unknown[]) => true);
jest.mock('@/services/deleteGame', () => ({
  deleteGameWithCleanup: jest.fn(),
  readGameForUndo: jest.fn(async (gameId: string) => ({ gameId })),
  restoreDeletedGame: (...args: unknown[]) => mockRestoreDeletedGame(...args),
}));
jest.mock('@/utils/appSettings', () => ({
  getCurrentGameIdSetting: jest.fn(),
  saveCurrentGameIdSetting: jest.fn(),
}));
jest.mock('@/components/setupWizardActive', () => ({
  getStoredSetupFormat: () => null,
  getStoredSetupAgeGroup: () => null,
}));
jest.mock('@/utils/logger', () => {
  const log = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});

const setup = (onChanged = jest.fn()) => {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useBasicHomeActions(onChanged), { wrapper });
  return { result, onChanged };
};

describe('useBasicHomeActions - endMatch ("Päätä ottelu")', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGames = {};
  });

  it('ends the match with a full save, says so, and refreshes Home', async () => {
    mockGames = {
      g1: { opponentName: 'Pallo-Veikot', gameStatus: 'inProgress', isPlayed: false, timeElapsedInSeconds: 1280, awayScore: 1 },
    };
    const { result, onChanged } = setup();
    let ok = false;
    await act(async () => {
      ok = await result.current.endMatch('g1');
    });
    expect(ok).toBe(true);
    expect(mockSaveGame).toHaveBeenCalledWith(
      'g1',
      expect.objectContaining({ gameStatus: 'gameEnd', isPlayed: true, timeElapsedInSeconds: 1280, awayScore: 1 }),
      'u1',
    );
    expect(mockShowToast).toHaveBeenCalledWith('Match saved', 'success');
    expect(onChanged).toHaveBeenCalled();
  });

  it('drops the stored clock of that match, so it cannot resume running', async () => {
    mockGames = { g1: { gameStatus: 'periodEnd', timeElapsedInSeconds: 900 } };
    mockLoadTimerStateForGame.mockResolvedValueOnce({ gameId: 'g1', timeElapsedInSeconds: 900, timestamp: 1 });
    const { result } = setup();
    await act(async () => {
      await result.current.endMatch('g1');
    });
    expect(mockClearTimerState).toHaveBeenCalled();
  });

  it('reports a failed save and changes nothing on Home', async () => {
    mockGames = { g1: { gameStatus: 'inProgress', timeElapsedInSeconds: 60 } };
    mockSaveGame.mockRejectedValueOnce(new Error('disk full'));
    const { result, onChanged } = setup();
    let ok = true;
    await act(async () => {
      ok = await result.current.endMatch('g1');
    });
    expect(ok).toBe(false);
    expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe('useBasicHomeActions - planGame ("Suunnittele kokoonpano")', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGames = {};
  });

  it("plans the game's own squad, date, opponent and length", async () => {
    mockGames = {
      g1: {
        teamId: 't1',
        teamName: 'Kotkat',
        opponentName: 'Harjun Haukat',
        gameDate: '2027-01-16',
        numberOfPeriods: 2,
        periodDurationMinutes: 20,
        gameStatus: 'notStarted',
        availablePlayers: [{ id: 'p1', name: 'Onni' }, { id: 'p2', name: 'Eetu' }, { id: 'p3', name: 'Aino' }],
        selectedPlayerIds: ['p1', 'p3'],
      },
    };
    mockCreatePlanForGame.mockResolvedValueOnce({ gameId: 'g1', planId: 'plan1', planGameId: 'pg1' });
    const { result } = setup();
    let pair: unknown = null;
    await act(async () => {
      pair = await result.current.planGame('g1');
    });
    expect(pair).toEqual({ gameId: 'g1', planId: 'plan1', planGameId: 'pg1' });
    const input = mockCreatePlanForGame.mock.calls[0][1];
    expect(input).toMatchObject({
      team: { id: 't1', name: 'Kotkat' },
      opponentName: 'Harjun Haukat',
      gameDate: '2027-01-16',
      numberOfPeriods: 2,
      periodMinutes: 20,
      fieldSize: '5v5',
    });
    expect(input.players.map((p: { id: string }) => p.id)).toEqual(['p1', 'p3']);
    expect(mockCreatePlanForGame.mock.calls[0][2]).toBe('g1');
  });

  it('says so and returns nothing when the plan could not be made', async () => {
    mockGames = { g1: { opponentName: 'X', gameDate: '2027-01-16', availablePlayers: [{ id: 'p1', name: 'Onni' }], selectedPlayerIds: [] } };
    mockCreatePlanForGame.mockRejectedValueOnce(new Error('nope'));
    const { result } = setup();
    let pair: unknown = 'unset';
    await act(async () => {
      pair = await result.current.planGame('g1');
    });
    expect(pair).toBeNull();
    expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'error');
  });
});

describe('useBasicHomeActions - deleteGame', () => {
  const link = { planId: 'plan1', planGameId: 'pg1' };
  beforeEach(() => {
    jest.clearAllMocks();
    mockGames = {};
    (deleteGameWithCleanup as jest.Mock).mockResolvedValue(true);
    (getAllPlanLinks as jest.Mock).mockResolvedValueOnce({ g1: link });
    (getPlan as jest.Mock).mockResolvedValueOnce({ id: 'plan1', games: [{ id: 'pg1' }] });
  });
  const deleteG1 = async () => {
    const { result } = setup();
    await act(async () => {
      expect(await result.current.deleteGame('g1')).toBe(true);
    });
  };

  it('takes the one-game plan of the deleted match with it', async () => {
    await deleteG1();
    expect(deletePlan).toHaveBeenCalledWith('plan1');
  });

  /** @critical */
  it('undo brings the match back together with its one-game plan', async () => {
    (deletePlan as jest.Mock).mockResolvedValueOnce(true);
    await deleteG1();
    const [message, , options] = mockShowToast.mock.calls[mockShowToast.mock.calls.length - 1];
    expect(message).toBe('Game deleted');
    await act(async () => options.action.onClick());
    expect(mockRestoreDeletedGame).toHaveBeenCalledWith(
      { gameId: 'g1', plan: { id: 'plan1', games: [{ id: 'pg1' }] } }, 'u1');
    expect(mockShowToast).toHaveBeenLastCalledWith('Game restored', 'success');
    // A second tap on the leaving toast restores nothing again.
    await act(async () => options.action.onClick());
    expect(mockRestoreDeletedGame).toHaveBeenCalledTimes(1);
  });

  it('says so when the match could not be restored', async () => {
    await deleteG1();
    mockRestoreDeletedGame.mockRejectedValueOnce(new Error('quota'));
    const [, , options] = mockShowToast.mock.calls[mockShowToast.mock.calls.length - 1];
    await act(async () => options.action.onClick());
    expect(mockShowToast).toHaveBeenLastCalledWith('The game could not be restored.', 'error');
  });

  /** @critical */
  it('keeps the plan when another match is linked to it', async () => {
    (getAllPlanLinks as jest.Mock).mockReset().mockResolvedValueOnce({ g1: link, g2: link }).mockResolvedValue({ g2: link });
    await deleteG1();
    expect(deletePlan).not.toHaveBeenCalled();
  });

  /** A failed read comes back as no links at all. @critical */
  it('deletes no plan when the links cannot be read', async () => {
    (getPlanLink as jest.Mock).mockResolvedValueOnce(link);
    (getAllPlanLinks as jest.Mock).mockReset().mockResolvedValue({});
    await deleteG1();
    expect(deletePlan).not.toHaveBeenCalled();
  });
});
