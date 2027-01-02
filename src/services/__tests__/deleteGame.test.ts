/**
 * deleteGameWithCleanup: what goes with a deleted match.
 * @integration
 */

import { deleteGameWithCleanup, readGameForUndo, restoreDeletedGame } from '../deleteGame';
import { deleteGame, getGame, saveGame } from '@/utils/savedGames';
import { deleteGameSubs, getGameSubs, setGameSubs } from '@/utils/playtimePlanner/gameSubs';
import { deletePlanLink, getPlanLink, setPlanLink } from '@/utils/playtimePlanner/planLinks';
import { deleteGameThemes, getGameThemes, setGameThemes } from '@/playbook/gameThemes';
import { deleteClipsForGame, readClipsForGame, saveClip } from '@/utils/audioClipStore';
import { savePlan } from '@/utils/playtimePlanner/storage';
import { clearTimerAnchor } from '@/utils/timerAnchor';

jest.mock('@/utils/savedGames', () => ({ deleteGame: jest.fn(), getGame: jest.fn(), saveGame: jest.fn() }));
jest.mock('@/utils/timerAnchor', () => ({ clearTimerAnchor: jest.fn() }));
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({
  deleteGameSubs: jest.fn().mockResolvedValue(true),
  getGameSubs: jest.fn(),
  setGameSubs: jest.fn(),
}));
jest.mock('@/utils/playtimePlanner/planLinks', () => ({
  deletePlanLink: jest.fn().mockResolvedValue(true),
  getPlanLink: jest.fn(),
  setPlanLink: jest.fn(),
}));
jest.mock('@/playbook/gameThemes', () => ({
  deleteGameThemes: jest.fn().mockResolvedValue(true),
  getGameThemes: jest.fn(),
  setGameThemes: jest.fn(),
}));
jest.mock('@/utils/audioClipStore', () => ({
  deleteClipsForGame: jest.fn().mockResolvedValue(undefined),
  readClipsForGame: jest.fn(),
  saveClip: jest.fn(),
}));
jest.mock('@/utils/playtimePlanner/storage', () => ({ savePlan: jest.fn() }));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn(), log: jest.fn() },
}));

beforeEach(() => {
  jest.clearAllMocks();
});

describe('deleteGameWithCleanup', () => {
  it('removes the game\'s planner data, Playbook themes and clips with it', async () => {
    (deleteGame as jest.Mock).mockResolvedValue('game_1');
    await expect(deleteGameWithCleanup('game_1', 'user_1')).resolves.toBe('game_1');
    expect(clearTimerAnchor).toHaveBeenCalledWith('game_1');
    expect(deleteGameSubs).toHaveBeenCalledWith('game_1');
    expect(deletePlanLink).toHaveBeenCalledWith('game_1');
    expect(deleteGameThemes).toHaveBeenCalledWith('game_1');
    expect(deleteClipsForGame).toHaveBeenCalledWith('game_1', 'user_1');
  });

  /** @edge-case */
  it('a failed theme clean-up does not fail the delete', async () => {
    (deleteGame as jest.Mock).mockResolvedValue('game_1');
    (deleteGameThemes as jest.Mock).mockRejectedValueOnce(new Error('storage'));
    await expect(deleteGameWithCleanup('game_1', undefined)).resolves.toBe('game_1');
  });

  it('cleans up nothing when the game was not found', async () => {
    (deleteGame as jest.Mock).mockResolvedValue(null);
    await expect(deleteGameWithCleanup('missing', undefined)).resolves.toBeNull();
    expect(deleteGameThemes).not.toHaveBeenCalled();
  });
});

/** @critical a deleted match comes back with everything that went with it */
describe('undo of a deleted match', () => {
  const game = { teamName: 'Kotkat', opponentName: 'Haukat', gameDate: '2027-01-02', periodDurationMinutes: 20 };
  const link = { planId: 'plan_1', planGameId: 'g1' };
  const subs = [{ id: 's1', timeSeconds: 600, slotId: 'st', inPlayerId: 'p1', outPlayerId: null }];
  const themes = [{ conceptId: 'c1' }];
  const clips = [{ id: 'clip_1' }, { id: 'clip_2' }];

  beforeEach(() => {
    (getGame as jest.Mock).mockResolvedValue(game);
    (getPlanLink as jest.Mock).mockResolvedValue(link);
    (getGameSubs as jest.Mock).mockResolvedValue(subs);
    (getGameThemes as jest.Mock).mockResolvedValue(themes);
    (readClipsForGame as jest.Mock).mockResolvedValue(clips);
    (saveGame as jest.Mock).mockResolvedValue(game);
    for (const write of [setPlanLink, setGameSubs, setGameThemes, savePlan]) (write as jest.Mock).mockResolvedValue(true);
    (saveClip as jest.Mock).mockResolvedValue(undefined);
  });

  it('puts the match, its plan link, planned changes, themes and voice clips back', async () => {
    const deleted = await readGameForUndo('game_1', 'u1');
    await expect(restoreDeletedGame(deleted!, 'u1')).resolves.toBe(true);
    expect(saveGame).toHaveBeenCalledWith('game_1', game, 'u1');
    expect(setPlanLink).toHaveBeenCalledWith('game_1', link);
    expect(setGameSubs).toHaveBeenCalledWith('game_1', subs);
    expect(setGameThemes).toHaveBeenCalledWith('game_1', themes);
    expect((saveClip as jest.Mock).mock.calls.map(([clip]) => clip.id)).toEqual(['clip_1', 'clip_2']);
    expect(savePlan).not.toHaveBeenCalled();
  });

  it('offers nothing when a part cannot be read, or the match would be refused', async () => {
    (getGameSubs as jest.Mock).mockRejectedValueOnce(new Error('storage'));
    await expect(readGameForUndo('game_1', 'u1')).resolves.toBeNull();
    (getGame as jest.Mock).mockResolvedValueOnce({ ...game, teamName: '' });
    await expect(readGameForUndo('game_1', 'u1')).resolves.toBeNull();
  });

  it('never links the match to a plan that did not come back, and says it is not whole', async () => {
    (savePlan as jest.Mock).mockResolvedValueOnce(null);
    const deleted = (await readGameForUndo('game_1', 'u1'))!;
    await expect(restoreDeletedGame({ ...deleted, plan: { id: 'plan_1' } as never }, 'u1')).resolves.toBe(false);
    expect(saveGame).toHaveBeenCalled();
    expect(setPlanLink).not.toHaveBeenCalled();
  });

  it('throws when the match itself cannot be saved', async () => {
    (saveGame as jest.Mock).mockRejectedValueOnce(new Error('quota'));
    const deleted = (await readGameForUndo('game_1', 'u1'))!;
    await expect(restoreDeletedGame(deleted, 'u1')).rejects.toThrow('quota');
    expect(setPlanLink).not.toHaveBeenCalled();
  });
});
