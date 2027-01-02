'use client';

/**
 * Basic Home's own writes (Onboarding v3 review R2, R12; critical batch):
 * remove a past game that never kicked off, end a match left unfinished,
 * make a plan for a booked match, and create the first players. Every write
 * goes through the existing utils - no new data paths - and ends with
 * `onChanged` so page.tsx re-reads what Home shows.
 */

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { queryKeys } from '@/config/queryKeys';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { useDataStore } from '@/hooks/useDataStore';
import { useToast } from '@/contexts/ToastProvider';
import { deleteGameWithCleanup, readGameForUndo } from '@/services/deleteGame';
import { useDeletedGameUndo } from '@/hooks/useDeletedGameUndo';
import { getGame, getLatestGameId, getSavedGames, saveGame } from '@/utils/savedGames';
import { getCurrentGameIdSetting, saveCurrentGameIdSetting } from '@/utils/appSettings';
import { deletePlanLink, getAllPlanLinks, getPlanLink, setPlanLink, type PlanLinksCollection } from '@/utils/playtimePlanner/planLinks';
import { deletePlan, getPlan, getPlans, savePlan } from '@/utils/playtimePlanner/storage';
import { setGameSubs } from '@/utils/playtimePlanner/gameSubs';
import { reapplyPlanToGame } from '@/utils/playtimePlanner/reapply';
import { addPlayer, getMasterRoster } from '@/utils/masterRosterManager';
import { getAllTeamRosters, getTeamRoster, getTeams, setTeamRoster } from '@/utils/teams';
import { clearTimerState, loadTimerStateForGame } from '@/utils/timerStateManager';
import { createPlanForGame, type NextGamePair } from '@/services/nextGamePair';
import { resolveNextGameContext } from '@/services/nextGameContext';
import { getStoredSetupAgeGroup, getStoredSetupFormat } from '@/components/setupWizardActive';
import { defaultNickname } from '@/utils/splitPastedNames';
import type { AppState, Player, TeamPlayer } from '@/types';
import logger from '@/utils/logger';

export interface BasicHomeActions {
  /**
   * "Päätä ottelu": ends a match left unfinished, so it counts as played.
   * Resolves false when it could not be saved (a toast said so).
   */
  endMatch: (gameId: string) => Promise<boolean>;
  /**
   * "Suunnittele kokoonpano": a one-game plan for a booked match that has
   * none, linked and applied. Resolves the pair to open, or null on failure
   * (a toast said so).
   */
  planGame: (gameId: string) => Promise<NextGamePair | null>;
  /** Resolves false when the game could not be removed (a toast said so). */
  deleteGame: (gameId: string) => Promise<boolean>;
  /** Creates the players in order; resolves how many were created. */
  addPlayers: (names: string[]) => Promise<number>;
}

const toTeamPlayer = (p: Player): TeamPlayer => ({
  id: p.id,
  name: p.name,
  nickname: p.nickname,
  jerseyNumber: p.jerseyNumber,
  isGoalie: p.isGoalie,
  receivedFairPlayCard: p.receivedFairPlayCard,
});

export function useBasicHomeActions(onChanged?: () => void): BasicHomeActions {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const { userId } = useDataStore();

  const refreshGames = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
    onChanged?.();
  }, [queryClient, userId, onChanged]);

  const endMatch = useCallback(
    async (gameId: string): Promise<boolean> => {
      try {
        const game = await getGame(gameId, userId);
        if (!game) throw new Error('game not found');
        // The same end state the match view's "Päätä ottelu" leaves: ended and
        // played. Score, clock and events stay as the coach left them.
        await saveGame(gameId, { ...game, gameStatus: 'gameEnd', isPlayed: true }, userId);
        // A stored running clock of this match must not resume it.
        if (await loadTimerStateForGame(gameId, userId)) await clearTimerState(userId);
        showToast(t('basicHome.matchSaved', 'Match saved'), 'success');
        await refreshGames();
        return true;
      } catch (error) {
        logger.error('[useBasicHomeActions] end match failed:', error);
        showToast(t('basicHome.endMatchError', 'Could not end the match. Please try again.'), 'error');
        return false;
      }
    },
    [userId, refreshGames, showToast, t],
  );

  const planGame = useCallback(
    async (gameId: string): Promise<NextGamePair | null> => {
      try {
        const [game, teams, roster, games, plans, teamRosters] = await Promise.all([
          getGame(gameId, userId),
          getTeams(userId),
          getMasterRoster(userId),
          getSavedGames(userId),
          getPlans(),
          getAllTeamRosters(userId),
        ]);
        if (!game) throw new Error('game not found');
        // Format, type and age group as the next-match step would choose them...
        const context = resolveNextGameContext({
          teams,
          roster,
          teamRosters,
          games,
          plans: Object.values(plans),
          storedFormat: getStoredSetupFormat(userId ?? null),
          storedAgeGroup: getStoredSetupAgeGroup(userId ?? null),
          fallbackTeamName: t('nextGameStep.ownTeam', 'My team'),
        });
        // ...but this match's own team, squad, date, opponent and length.
        const selected = new Set(game.selectedPlayerIds ?? []);
        const squad = (game.availablePlayers ?? []).filter((p) => selected.size === 0 || selected.has(p.id));
        const players = squad.length > 0 ? squad : context?.players ?? [];
        if (!context || players.length === 0) throw new Error('nobody to plan for');
        const pair = await createPlanForGame(
          {
            savePlan,
            deletePlan,
            setPlanLink,
            deletePlanLink,
            applyPlan: (id: string, current: AppState) =>
              reapplyPlanToGame(
                {
                  getPlan,
                  getPlanLink,
                  getMasterRoster: () => getMasterRoster(userId),
                  saveGame: (sid, g) => saveGame(sid, g, userId),
                  setGameSubs,
                },
                id,
                current,
              ),
          },
          {
            ...context,
            team: { id: game.teamId || context.team.id, name: game.teamName || context.team.name },
            players,
            gameType: game.gameType ?? context.gameType,
            ageGroup: game.ageGroup || context.ageGroup,
            numberOfPeriods: game.numberOfPeriods === 1 || game.numberOfPeriods === 2 ? game.numberOfPeriods : context.numberOfPeriods,
            periodMinutes: game.periodDurationMinutes > 0 ? game.periodDurationMinutes : context.periodMinutes,
            gameDate: game.gameDate,
            opponentName: game.opponentName,
          },
          gameId,
          game,
        );
        await refreshGames();
        return pair;
      } catch (error) {
        logger.error('[useBasicHomeActions] plan for game failed:', error);
        showToast(t('basicHome.planError', 'Could not make the plan. Please try again.'), 'error');
        return null;
      }
    },
    [userId, refreshGames, showToast, t],
  );

  const offerDeletedGameUndo = useDeletedGameUndo(userId, refreshGames);

  const deleteGame = useCallback(
    async (gameId: string): Promise<boolean> => {
      try {
        // One read, before the game goes (its plan link is removed with it). A
        // failed read gives no links at all, and then no plan is deleted.
        const links: PlanLinksCollection = await getAllPlanLinks().catch(() => ({}));
        const link = links[gameId];
        const forUndo = await readGameForUndo(gameId, userId);
        const deleted = await deleteGameWithCleanup(gameId, userId);
        if (!deleted) throw new Error('game not found');
        // The one-game plan made for this game has nothing else to plan for,
        // unless another match is linked to it too.
        if (link) {
          try {
            const plan = await getPlan(link.planId);
            const usedElsewhere = Object.entries(links).some(
              ([id, other]) => id !== gameId && other.planId === link.planId,
            );
            if (plan && plan.games.length === 1 && !usedElsewhere && (await deletePlan(plan.id)) && forUndo) forUndo.plan = plan;
          } catch (planError) {
            logger.warn('[useBasicHomeActions] plan cleanup after delete failed (non-fatal):', planError);
          }
        }
        // The persisted current game must not point at a game that is gone.
        if ((await getCurrentGameIdSetting(userId)) === gameId) {
          const remaining = await getSavedGames(userId);
          await saveCurrentGameIdSetting(getLatestGameId(remaining) || DEFAULT_GAME_ID, userId);
          await queryClient.invalidateQueries({ queryKey: [...queryKeys.appSettingsCurrentGameId, userId] });
        }
        await refreshGames();
        offerDeletedGameUndo(forUndo);
        return true;
      } catch (error) {
        logger.error('[useBasicHomeActions] delete failed:', error);
        showToast(t('loadGameModal.errors.deleteFailedCatch', 'Failed to delete game. Please try again.'), 'error');
        return false;
      }
    },
    [userId, queryClient, refreshGames, offerDeletedGameUndo, showToast, t],
  );

  const addPlayers = useCallback(
    async (names: string[]): Promise<number> => {
      const created: Player[] = [];
      for (const name of names) {
        const player = await addPlayer({ name, nickname: defaultNickname(name), jerseyNumber: '', notes: '' }, userId);
        if (!player) break;
        created.push(player);
      }
      if (created.length > 0) {
        // The team's own roster too, when there is exactly one team: it is
        // what the full New Game form selects from.
        try {
          const teams = await getTeams(userId);
          if (teams.length === 1) {
            const roster = await getTeamRoster(teams[0].id, userId);
            await setTeamRoster(teams[0].id, [...roster, ...created.map(toTeamPlayer)], userId);
            await queryClient.invalidateQueries({ queryKey: [...queryKeys.teamRoster(teams[0].id), userId] });
          }
        } catch (error) {
          logger.warn('[useBasicHomeActions] team roster update failed (non-fatal):', error);
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: [...queryKeys.masterRoster, userId] }),
          queryClient.invalidateQueries({ queryKey: [...queryKeys.teams, userId] }),
        ]);
        onChanged?.();
      }
      if (created.length < names.length) {
        showToast(t('setupWizard.error', 'Saving failed - please try again.'), 'error');
      }
      return created.length;
    },
    [userId, queryClient, onChanged, showToast, t],
  );

  return { endMatch, planGame, deleteGame, addPlayers };
}
