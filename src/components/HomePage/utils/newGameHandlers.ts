import type { QueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';

import { queryKeys } from '@/config/queryKeys';
import { CUSTOM_LEAGUE_ID } from '@/config/leagues';
import logger from '@/utils/logger';
import * as Sentry from '@sentry/nextjs';
import type { AppState, Player, SavedGamesCollection, GameType, Gender, Point } from '@/types';
import { setGameSubs, type PlannedGameSub } from '@/utils/playtimePlanner/gameSubs';
import { setGameThemes } from '@/playbook/gameThemes';
import type { GameTheme } from '@/playbook/gameThemeTypes';
import { setPlanLink, type PlanLink } from '@/utils/playtimePlanner/planLinks';
import { copyPlanForMatch, deletePlan, getPlan, savePlan } from '@/utils/playtimePlanner/storage';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';
import { planWithAbsences } from '@/services/attendance';
import { changePlanGameLength } from '@/services/nextGamePair';
import { buildAutoPlacement } from '@/utils/formations';
import { withoutFairPlayCard } from '@/utils/playerStats';
import { getDefaultPresetIdForSize, getPresetById, getRecommendedFieldSize } from '@/config/formationPresets';
import type { ResourceType } from '@/config/premiumLimits';

type ToastFn = (message: string, type?: 'success' | 'error' | 'info') => void;
type SaveGameFn = typeof import('@/utils/savedGames').saveGame;
type SaveCurrentGameIdSettingFn = typeof import('@/utils/appSettings').saveCurrentGameIdSetting;

/**
 * Dependencies for the page-safe persist half of game creation (L.3b).
 * Deliberately NO live-session plumbing (reducer dispatch, field setters,
 * modal closers): the caller enters the match with a FRESH mount whose boot
 * path loads the just-persisted game, exactly like picking a saved game
 * (see useLoadGameController / the page's enterMatch contract).
 */
export interface CreateNewGameDependencies {
  /** Full club roster - the fallback selection when the modal passes none. */
  availablePlayers: Player[];
  /** All saved games - premium per-competition game count. */
  savedGames: SavedGamesCollection;
  queryClient: QueryClient;
  showToast: ToastFn;
  t: TFunction;
  utilSaveGame: SaveGameFn;
  utilSaveCurrentGameIdSetting: SaveCurrentGameIdSettingFn;
  defaultSubIntervalMinutes: number;
  // Premium limit checking
  canCreate: (resource: ResourceType, currentCount: number) => boolean;
  showUpgradePrompt: (resource?: ResourceType, currentCount?: number) => void;
  // User-scoped storage
  userId?: string;
}

export interface StartNewGameRequest {
  initialSelectedPlayerIds: string[];
  homeTeamName: string;
  opponentName: string;
  gameDate: string;
  gameLocation: string;
  /** Which pitch at the venue; kept apart from the venue so a map can find it. */
  fieldNumber: string;
  /** Present only when the venue was picked from the lookup. */
  locationLat?: number;
  locationLng?: number;
  /** The address that pin came from, so a renamed venue can still show it. */
  locationAddress?: string;
  gameTime: string;
  seasonId: string | null;
  tournamentId: string | null;
  numPeriods: 1 | 2;
  periodDuration: number;
  homeOrAway: 'home' | 'away';
  demandFactor: number;
  ageGroup: string;
  tournamentLevel: string;
  tournamentSeriesId: string | null;
  isPlayed: boolean;
  isFriendly?: boolean;
  teamId: string | null;
  availablePlayersForGame: Player[];
  selectedPersonnelIds: string[];
  leagueId: string;
  customLeagueName: string;
  gameType: GameType;
  gender: Gender | undefined;
  /** Owner round 2: formation preset chosen at creation (null/undefined = auto). */
  formationPresetId?: string | null;
  /**
   * Optional Playing-Time Planner prefill (Phase 2). When present, the planned XI
   * is placed on the field at creation and the planned subs are stored locally,
   * keyed by the new game id. Absent for a normal game (playersOnField stays []).
   * Phase 3: sourcePlanId/sourcePlanGameId link the game back to its plan so an
   * edited plan can be re-applied to games already created from it.
   * copyPlan: the source is another match's plan ("Repeat last game"), so the
   * game gets its own copy of it and is linked to that.
   */
  prefill?: { playersOnField: Player[]; plannedSubs: PlannedGameSub[]; formationSnapPoints: Point[]; sourcePlanId?: string; sourcePlanGameId?: string; copyPlan?: boolean };
  /** Playbook themes picked in the form (flagged accounts); stored by the new game's id. */
  gameThemes?: GameTheme[];
}

/**
 * Build the new game's AppState and persist it as the CURRENT game (L.3b -
 * the create-side level crossing). Returns the new id + state on success;
 * null when blocked by the premium limit or when the save failed (the
 * upgrade prompt / error toast is already shown). The caller then enters
 * the match fresh - no in-place session apply.
 */
export async function buildAndPersistNewGame(
  deps: CreateNewGameDependencies,
  request: StartNewGameRequest
): Promise<{ gameId: string; gameState: AppState } | null> {
  const { seasonId, tournamentId, teamId, prefill, gameThemes } = request;
  const {
    availablePlayers,
    savedGames,
    queryClient,
    showToast,
    t,
    utilSaveGame,
    utilSaveCurrentGameIdSetting,
    defaultSubIntervalMinutes,
    canCreate,
    showUpgradePrompt,
    userId,
  } = deps;

  // Premium limit check: count games in the selected season or tournament
  // Limit applies per-competition (10 games per season OR 10 games per tournament)
  if (seasonId || tournamentId) {
    const competitionId = seasonId || tournamentId;
    const isSeasonGame = !!seasonId;

    // Count existing games in this competition
    const gamesInCompetition = Object.values(savedGames).filter(game => {
      if (isSeasonGame) {
        return game.seasonId === competitionId;
      } else {
        return game.tournamentId === competitionId;
      }
    }).length;

    if (!canCreate('game', gamesInCompetition)) {
      showUpgradePrompt('game', gamesInCompetition);
      return null;
    }
  }

  const { gameState: newGameState, finalSelectedPlayerIds, playersOnFieldCount, availablePlayersCount } =
    buildNewGameState(request, { availablePlayers, defaultSubIntervalMinutes });

  // Sentry breadcrumb: Game creation started
  const newGameId = `game_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  Sentry.addBreadcrumb({
    category: 'game',
    message: 'New game creation started',
    level: 'info',
    data: {
      gameId: newGameId,
      seasonId: seasonId || undefined,
      tournamentId: tournamentId || undefined,
      teamId: teamId || undefined,
      userId: userId || '(anonymous)',
      playersCount: finalSelectedPlayerIds.length,
    },
  });

  // Log new game state for debugging field population issues
  logger.info('[NEW GAME] Creating game state', {
    gameId: newGameId.slice(0, 20),
    teamId: teamId || '(none)',
    selectedPlayersCount: finalSelectedPlayerIds.length,
    availablePlayersCount,
    playersOnFieldCount, // prefill XI, or the auto-placed squad
  });

  try {
    await utilSaveGame(newGameId, newGameState, userId);
    await utilSaveCurrentGameIdSetting(newGameId, userId);
    // Seed the shared caches SYNCHRONOUSLY before entering the match. The fresh
    // match mount boots its current-game id from these queries exactly once; if
    // it races the async invalidate-refetch below and the new game isn't in the
    // savedGames snapshot yet, the boot falls back to the demo DEFAULT_GAME_ID
    // and the field wrongly shows the "set up roster" first-game overlay. A
    // direct setQueryData guarantees the game + id are present at boot.
    queryClient.setQueryData(
      [...queryKeys.savedGames, userId],
      (prev: Record<string, AppState> | undefined) => ({ ...(prev ?? {}), [newGameId]: newGameState }),
    );
    queryClient.setQueryData([...queryKeys.appSettingsCurrentGameId, userId], newGameId);
    await queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
    // The fresh match mount boots from the persisted current-game id via this
    // shared query - it must not serve the previous game's id from cache.
    await queryClient.invalidateQueries({ queryKey: [...queryKeys.appSettingsCurrentGameId, userId] });

    logger.log(`Saved new game ${newGameId} and settings via utility functions.`);

    // Store the planner's sub schedule for this game (local-only, keyed by game id).
    // Best-effort: a failure here must never fail an already-saved game.
    if (prefill?.plannedSubs?.length) {
      try {
        await setGameSubs(newGameId, prefill.plannedSubs);
      } catch (subsError) {
        logger.error('[NEW GAME] Failed to store planned subs (non-fatal):', subsError);
      }
    }

    // Remember which plan/planned game this game came from (local-only store, NOT
    // the game blob - autosave/cloud rebuilds of the blob would drop it). Enables
    // re-applying an edited plan later. Best-effort like the subs above.
    if (prefill?.sourcePlanId && prefill.sourcePlanGameId) {
      try {
        const link = { planId: prefill.sourcePlanId, planGameId: prefill.sourcePlanGameId };
        if (prefill.copyPlan) await linkToPlanCopy(newGameId, link, request, newGameState);
        else await setPlanLink(newGameId, link);
      } catch (linkError) {
        logger.error('[NEW GAME] Failed to store plan link (non-fatal):', linkError);
      }
    }

    // Playbook themes picked in the form: their own store keyed by the game id
    // (never the game blob). Best-effort like the planner data above.
    if (gameThemes?.length) {
      try {
        await setGameThemes(newGameId, gameThemes);
      } catch (themeError) {
        logger.error('[NEW GAME] Failed to store game themes (non-fatal):', themeError);
      }
    }
  } catch (error) {
    logger.error('Error explicitly saving new game state:', error);
    // Deep-review I5: if the game blob was already written before a later
    // step failed, roll it back - otherwise an invisible orphan lingers in
    // storage (uncounted by the premium check, duplicated on retry).
    try {
      const { deleteGame } = await import('@/utils/savedGames');
      await deleteGame(newGameId, userId);
      await queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, userId] });
    } catch (rollbackError) {
      logger.warn('[NEW GAME] Orphan rollback failed (non-fatal):', rollbackError);
    }
    showToast(
      t('newGameSetupModal.saveGameFailed', 'Failed to save the new game. Please try again.'),
      'error'
    );
    return null;
  }

  // Sentry breadcrumb: Game creation completed
  Sentry.addBreadcrumb({
    category: 'game',
    message: 'New game creation completed',
    level: 'info',
    data: { gameId: newGameId },
  });

  return { gameId: newGameId, gameState: newGameState };
}

/**
 * Save the new game its own copy of the planned game it started from, and link
 * it to that. The copy has the match's squad and length, which the coach may
 * have changed in the form, so the first edit of the plan keeps them.
 */
async function linkToPlanCopy(
  gameId: string,
  source: PlanLink,
  { homeTeamName, opponentName, seasonId, tournamentId, tournamentSeriesId, numPeriods, periodDuration, prefill }: StartNewGameRequest,
  { availablePlayers, selectedPlayerIds }: AppState,
): Promise<void> {
  const plan = await getPlan(source.planId);
  const copy = plan && copyPlanForMatch(plan, source.planGameId, {
    teamName: homeTeamName,
    opponentName,
    competition: seasonId
      ? { kind: 'season', id: seasonId }
      : tournamentId
        ? { kind: 'tournament', id: tournamentId, seriesId: tournamentSeriesId }
        : { kind: 'none' },
  });
  if (!copy) throw new Error('planned game to copy not found');

  const [{ id: planGameId }] = copy.games;
  const squad = new Set(selectedPlayerIds);
  const inPlan = new Set(copy.players.map((p) => p.id));
  const withSquad: PlaytimePlan = {
    ...copy,
    players: [
      ...copy.players,
      ...availablePlayers.filter((p) => squad.has(p.id) && !inPlan.has(p.id)).map(({ id, name }) => ({ id, name })),
    ],
    // Empty first: a player who is back stays on the bench, as in the match.
    games: copy.games.map((g) => ({ ...g, absentIds: [] })),
  };
  const saved = await savePlan(
    planWithAbsences(
      changePlanGameLength(withSquad, planGameId, numPeriods, periodDuration),
      planGameId,
      copy.players.map((p) => p.id).filter((id) => !squad.has(id)),
    ),
  );
  if (!saved) throw new Error('plan copy failed');
  const linked = await setPlanLink(gameId, { planId: saved.id, planGameId: saved.games[0].id }).catch(() => false);
  if (!linked) {
    await deletePlan(saved.id);
    throw new Error('plan copy link failed');
  }
  // The match's own substitutions move with the length too.
  const timeOf = new Map(saved.games[0].subs.map((s) => [s.id, s.timeSeconds]));
  const plannedSubs = prefill?.plannedSubs ?? [];
  if (plannedSubs.some((s) => (timeOf.get(s.id) ?? s.timeSeconds) !== s.timeSeconds)) {
    await setGameSubs(gameId, plannedSubs.map((s) => ({ ...s, timeSeconds: timeOf.get(s.id) ?? s.timeSeconds })));
  }
}

/**
 * The new game's AppState from a creation request - the pure half of
 * buildAndPersistNewGame, shared with the planner's "create games from this
 * plan" path so both build exactly the same game (squad reconciliation,
 * auto-placement, goalie mirroring, defaults). No side effects.
 */
export function buildNewGameState(
  request: StartNewGameRequest,
  deps: { availablePlayers: Player[]; defaultSubIntervalMinutes: number },
): {
  gameState: AppState;
  finalSelectedPlayerIds: string[];
  playersOnFieldCount: number;
  availablePlayersCount: number;
} {
  const {
    initialSelectedPlayerIds,
    homeTeamName,
    opponentName,
    gameDate,
    gameLocation,
    fieldNumber,
    locationLat,
    locationLng,
    locationAddress,
    gameTime,
    seasonId,
    tournamentId,
    numPeriods,
    periodDuration,
    homeOrAway,
    demandFactor,
    ageGroup,
    tournamentLevel,
    tournamentSeriesId,
    isPlayed,
    isFriendly,
    teamId,
    availablePlayersForGame: availablePlayersFromRoster,
    selectedPersonnelIds,
    leagueId,
    customLeagueName,
    gameType,
    gender,
    formationPresetId,
    prefill,
  } = request;
  const { availablePlayers, defaultSubIntervalMinutes } = deps;

  // The squad is copied from the master/team roster, which can still carry a stale
  // fair-play flag; a new game always starts with nobody holding the card.
  const availablePlayersForGame = withoutFairPlayCard(availablePlayersFromRoster);

  const finalSelectedPlayerIds =
    initialSelectedPlayerIds && initialSelectedPlayerIds.length > 0
      ? initialSelectedPlayerIds
      : availablePlayers.map((player) => player.id);

  // Playing-Time Planner prefill: the planned XI + parked subs are built when the
  // plan is picked, but the coach can then change the selection or switch teams.
  // Reconcile so the app-wide invariant playersOnField ⊆ selectedPlayerIds ⊆
  // availablePlayers always holds: drop prefilled players no longer in the roster,
  // and make sure everyone left on the field stays selected.
  const availableIdSet = new Set(availablePlayersForGame.map((p) => p.id));
  // The prefilled field players were built from the roster before this function ran,
  // so they can carry the same stale fair-play flag; stats read playersOnField first.
  const reconciledOnField = withoutFairPlayCard(
    (prefill?.playersOnField ?? []).filter((p) => availableIdSet.has(p.id)),
  );
  // Deep-review M7: reconcile the NON-prefill selection too - the full-club
  // fallback (and any future caller) must not persist ids outside this
  // game's roster (selectedPlayerIds ⊆ availablePlayers, always).
  const reconciledSelectedPlayerIds = (prefill
    ? [...new Set([...finalSelectedPlayerIds, ...reconciledOnField.map((p) => p.id)])]
    : finalSelectedPlayerIds
  ).filter((id) => availableIdSet.has(id));

  // New-user experience: auto-place the selected squad on the field at creation
  // so a fresh game opens with players already on the pitch — no blank field for
  // a new coach to puzzle over. This is the persist-side twin of the match-side
  // "Place all players" Auto path (buildAutoPlacement). Skipped when the game is
  // prefilled from a Playing-Time Planner plan, which already places its XI.
  // Owner round 4: no explicit pick still lands on a REAL formation for the
  // squad size (1-2-1 / 2-1-2-1-1 / 4-3-3), never the generic grid.
  const chosenPreset = getPresetById(
    formationPresetId ??
      getDefaultPresetIdForSize(getRecommendedFieldSize(reconciledSelectedPlayerIds.length)),
  );
  const autoPlacement = prefill
    ? null
    : buildAutoPlacement(
        availablePlayersForGame.filter((p) => reconciledSelectedPlayerIds.includes(p.id)),
        chosenPreset?.positions,
      );
  const playersOnFieldForGame = prefill ? reconciledOnField : (autoPlacement?.playersOnField ?? []);
  const formationSnapPointsForGame = prefill
    ? (prefill.formationSnapPoints ?? [])
    : (autoPlacement?.formationSnapPoints ?? []);
  // The match side enforces the single-goalie invariant across BOTH arrays
  // (see applyGoalieStatus), so mirror the placed goalie onto the roster.
  // This intentionally clears isGoalie on every OTHER player - including ones
  // not selected for this game - so the game has exactly one goalie, matching
  // applyGoalieStatus's per-game override behaviour. The PREFILL branch needs
  // this too: the planner's XI carries an isGoalie flag on playersOnField, and
  // leaving availablePlayers unmirrored opened the game with the two arrays
  // already disagreeing (which inverted the goalie toggle button).
  const placedGoalieId =
    autoPlacement?.goalieId ?? (prefill ? reconciledOnField.find((p) => p.isGoalie)?.id ?? null : null);
  const availablePlayersWithGoalie = placedGoalieId
    ? availablePlayersForGame.map((p) => ({ ...p, isGoalie: p.id === placedGoalieId }))
    : availablePlayersForGame;

  const gameState: AppState = {
    opponentName,
    gameDate,
    gameLocation,
    fieldNumber,
    locationLat,
    locationLng,
    locationAddress,
    gameTime,
    seasonId: seasonId || '',
    tournamentId: tournamentId || '',
    ageGroup,
    tournamentLevel,
    tournamentSeriesId: tournamentSeriesId || undefined,
    numberOfPeriods: numPeriods,
    periodDurationMinutes: periodDuration,
    homeScore: 0,
    awayScore: 0,
    gameNotes: '',
    teamName: homeTeamName,
    homeOrAway,
    demandFactor,
    isPlayed,
    isFriendly: isFriendly ?? false,
    teamId: teamId || undefined,
    leagueId: leagueId || undefined,
    customLeagueName: leagueId === CUSTOM_LEAGUE_ID ? customLeagueName || undefined : undefined,
    // gameType flows from modal → handler → AppState storage
    // It's also tracked in game session reducer for undo/redo history
    gameType,
    // gender flows from modal → handler → AppState storage (optional)
    gender,
    availablePlayers: availablePlayersWithGoalie,
    selectedPlayerIds: reconciledSelectedPlayerIds,
    // Planner prefill places the planned XI; otherwise the squad is auto-placed
    // in a formation at creation so the field is never blank for a new coach.
    playersOnField: playersOnFieldForGame,
    // Snap points let the game rebuild the dotted sub-slot circles + position labels
    // (a manually-placed / auto-placed / plan-prefilled game all persist these).
    formationSnapPoints: formationSnapPointsForGame,
    opponents: [],
    showPlayerNames: true,
    drawings: [],
    gameEvents: [],
    currentPeriod: 1,
    gameStatus: 'notStarted',
    tacticalDiscs: [],
    tacticalDrawings: [],
    subIntervalMinutes: defaultSubIntervalMinutes,
    completedIntervalDurations: [],
    lastSubConfirmationTimeSeconds: 0,
    tacticalBallPosition: { relX: 0.5, relY: 0.5 },
    gamePersonnel: selectedPersonnelIds,
  };

  return {
    gameState,
    finalSelectedPlayerIds,
    playersOnFieldCount: playersOnFieldForGame.length,
    availablePlayersCount: availablePlayersForGame.length,
  };
}

/**
 * Persist a game created from a Playing-Time Planner plan WITHOUT making it the
 * current game or entering the match (the planner's "Luo kaikki pelit"). The
 * plan link is part of the contract here, not best-effort: an unlinked game
 * would show as "not created" in the planner and invite a duplicate, so a
 * failed link rolls the game back and the call reports failure.
 *
 * `createdAtMs` orders games created in one batch by the plan's game order
 * (Home lists untimed fixtures on the same day by creation order).
 * Returns the new game id, or null when anything failed (nothing is left behind).
 */
export async function persistGameFromPlan(
  deps: {
    utilSaveGame: SaveGameFn;
    deleteGame: (gameId: string, userId?: string) => Promise<unknown>;
    setGameSubs: (gameId: string, subs: PlannedGameSub[]) => Promise<boolean>;
    setPlanLink: (gameId: string, link: { planId: string; planGameId: string }) => Promise<boolean>;
    availablePlayers: Player[];
    defaultSubIntervalMinutes: number;
    userId?: string;
  },
  request: StartNewGameRequest,
  createdAtMs: number,
): Promise<string | null> {
  const prefill = request.prefill;
  if (!prefill?.sourcePlanId || !prefill.sourcePlanGameId) return null;
  const { gameState } = buildNewGameState(request, deps);
  const gameId = `game_${createdAtMs}_${Math.random().toString(36).slice(2, 9)}`;
  const toSave: AppState = { ...gameState, createdAt: new Date(createdAtMs).toISOString() };
  try {
    await deps.utilSaveGame(gameId, toSave, deps.userId);
  } catch (error) {
    logger.error('[PLAN GAMES] Failed to save game:', error);
    return null;
  }
  let linked = false;
  try {
    linked = await deps.setPlanLink(gameId, {
      planId: prefill.sourcePlanId,
      planGameId: prefill.sourcePlanGameId,
    });
  } catch (error) {
    logger.error('[PLAN GAMES] Failed to store plan link:', error);
  }
  if (!linked) {
    try {
      await deps.deleteGame(gameId, deps.userId);
    } catch (rollbackError) {
      logger.warn('[PLAN GAMES] Rollback of unlinked game failed:', rollbackError);
    }
    return null;
  }
  // Planned subs are best-effort, exactly as in buildAndPersistNewGame: the
  // game and its link exist, and re-applying the plan restores the schedule.
  if (prefill.plannedSubs.length > 0) {
    try {
      await deps.setGameSubs(gameId, prefill.plannedSubs);
    } catch (subsError) {
      logger.error('[PLAN GAMES] Failed to store planned subs (non-fatal):', subsError);
    }
  }
  return gameId;
}
