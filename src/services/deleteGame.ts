/**
 * Delete one match and everything that only exists because of it.
 *
 * Shared by the saved-games list (useLoadGameController) and basic Home's
 * "Poista" on a game that never kicked off (review R2), so both leave the same
 * nothing behind: the game, its clock anchor, its planned-sub schedule and plan
 * link, its Playbook themes, and its voice clips. The cleanup after the game itself is best effort -
 * a failure there is logged, never reported as a failed delete.
 *
 * Returns the deleted id, or null when the game was not found. Throws when the
 * delete itself fails (the caller shows the message).
 */

import { deleteGame as utilDeleteGame, getGame, saveGame } from '@/utils/savedGames';
import { validateGame } from '@/datastore/validation';
import { clearTimerAnchor } from '@/utils/timerAnchor';
import { deleteGameSubs, getGameSubs, setGameSubs, type PlannedGameSub } from '@/utils/playtimePlanner/gameSubs';
import { deletePlanLink, getPlanLink, setPlanLink, type PlanLink } from '@/utils/playtimePlanner/planLinks';
import { savePlan } from '@/utils/playtimePlanner/storage';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';
import { deleteGameThemes, getGameThemes, setGameThemes } from '@/playbook/gameThemes';
import type { GameTheme } from '@/playbook/gameThemeTypes';
import { deleteClipsForGame, readClipsForGame, saveClip, type AudioClipRecord } from '@/utils/audioClipStore';
import type { AppState } from '@/types';
import logger from '@/utils/logger';

export async function deleteGameWithCleanup(gameId: string, userId: string | undefined): Promise<string | null> {
  const deletedGameId = await utilDeleteGame(gameId, userId);
  if (!deletedGameId) return null;
  clearTimerAnchor(gameId); // a deleted game's clock can never resume
  // Planner bookkeeping: drop the game's planned-sub schedule and plan link so
  // they don't accumulate as orphans (best-effort).
  try {
    await Promise.all([deleteGameSubs(gameId), deletePlanLink(gameId)]);
  } catch (cleanupError) {
    logger.warn('[deleteGame] Planner cleanup after game delete failed (non-fatal):', cleanupError);
  }
  // Playbook themes picked for the game (best effort, like the planner's).
  await deleteGameThemes(gameId).catch((themeError) =>
    logger.warn('[deleteGame] Theme cleanup after game delete failed (non-fatal):', themeError));
  // The match's voice recordings go with it (review 6.5): personal audio about
  // named children, unreachable from any screen once the game is gone. Best
  // effort; the 30-day rotation at app start is the backstop.
  await deleteClipsForGame(gameId, userId).catch((clipError) =>
    logger.warn('[deleteGame] Voice clip cleanup after game delete failed (non-fatal):', clipError));
  return deletedGameId;
}

/** A match and everything deleteGameWithCleanup removes with it, held in memory for "Kumoa". */
export interface DeletedGame {
  gameId: string;
  game: AppState;
  link: PlanLink | null;
  subs: PlannedGameSub[];
  themes: GameTheme[];
  clips: AudioClipRecord[];
  /** The one-game plan deleted with the match, when there was one (basic Home). */
  plan?: PlaytimePlan;
}

/**
 * Read a match before it is deleted, so it can be brought back. Null when it
 * could not be brought back whole (something could not be read, or the stored
 * match would no longer pass validation): then no undo is offered. Never throws.
 */
export async function readGameForUndo(gameId: string, userId: string | undefined): Promise<DeletedGame | null> {
  try {
    const game = await getGame(gameId, userId);
    if (!game) return null;
    validateGame(game);
    const [link, subs, themes, clips] = await Promise.all([
      getPlanLink(gameId),
      getGameSubs(gameId),
      getGameThemes(gameId),
      readClipsForGame(gameId, userId),
    ]);
    return { gameId, game, link, subs, themes, clips };
  } catch (error) {
    logger.warn('[deleteGame] The match could not be read for an undo:', error);
    return null;
  }
}

/**
 * Bring a deleted match back under its own id. Throws when the match itself
 * could not be saved. Resolves false when the match is back but something that
 * belonged to it (its plan, themes or voice clips) is not.
 *
 * Cloud sync: the save waits for a delete that is being sent and replaces one
 * that is still queued, so the match ends up in the cloud either way.
 */
export async function restoreDeletedGame(deleted: DeletedGame, userId: string | undefined): Promise<boolean> {
  const { gameId, game, link, subs, themes, clips, plan } = deleted;
  await saveGame(gameId, game, userId);
  const ok = async (what: string, write: () => Promise<unknown>): Promise<boolean> => {
    try {
      const result = await write();
      if (result === false || result === null) throw new Error('not saved');
      return true;
    } catch (error) {
      logger.warn(`[deleteGame] The match is back without its ${what}:`, error);
      return false;
    }
  };
  // The plan first: a link must never point at a plan that is not there.
  const planBack = plan ? await ok('plan', () => savePlan(plan)) : true;
  const rest = await Promise.all([
    link && planBack ? ok('plan link', () => setPlanLink(gameId, link)) : true,
    subs.length > 0 ? ok('planned changes', () => setGameSubs(gameId, subs)) : true,
    themes.length > 0 ? ok('themes', () => setGameThemes(gameId, themes)) : true,
    clips.length > 0 ? ok('voice clips', async () => { for (const clip of clips) await saveClip(clip, userId); }) : true,
  ]);
  return planBack && rest.every(Boolean);
}
