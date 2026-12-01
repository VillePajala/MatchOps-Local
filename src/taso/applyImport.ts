import { getDataStore } from '@/datastore/factory';
import { withRosterLock } from '@/utils/lockManager';
import { AGE_GROUPS } from '@/config/gameOptions';
import logger from '@/utils/logger';
import type { Player, Team } from '@/types';
import type { AppState } from '@/types/game';
import { fixtureFields, planTasoImport, toTeamPlayer, type TasoImportPlan } from './importPlan';
import type { TasoPreviewPayload } from './types';

/**
 * Taso read trial: perform an import through the DataStore (local-first, then
 * synced like any edit). The plan is recomputed here from fresh storage reads,
 * so what is written matches the data at the moment of the import, not at the
 * moment the preview was drawn.
 *
 * Additive only: players are created or added to the team, never removed or
 * renamed; games are created, or an untouched imported game gets its fixture
 * details refreshed. Failures of single rows are counted, not thrown, so one
 * bad row does not lose the rest.
 */

export interface TasoImportResult {
  playersCreated: number;
  playersAddedToTeam: number;
  gamesCreated: number;
  gamesUpdated: number;
  failed: number;
}

/** Read what the plan needs for this team (also used by the preview). */
export async function loadPlanInputs(userId: string | undefined, teamId: string) {
  const store = await getDataStore(userId);
  const [roster, teamRoster, games] = await Promise.all([
    store.getPlayers(),
    store.getTeamRoster(teamId),
    store.getGames(),
  ]);
  return { roster, teamRoster, games };
}

export async function previewTasoImport(
  userId: string | undefined,
  team: Team,
  payload: TasoPreviewPayload,
  today: string,
): Promise<TasoImportPlan> {
  const inputs = await loadPlanInputs(userId, team.id);
  return planTasoImport({ payload, today, ...inputs });
}

export async function applyTasoImport(
  userId: string | undefined,
  team: Team,
  payload: TasoPreviewPayload,
  today: string,
): Promise<TasoImportResult> {
  const store = await getDataStore(userId);
  const result: TasoImportResult = { playersCreated: 0, playersAddedToTeam: 0, gamesCreated: 0, gamesUpdated: 0, failed: 0 };

  // Players + the team roster, under the roster lock (read-modify-write).
  const teamPlayers: Player[] = await withRosterLock(async () => {
    const [roster, teamRoster, games] = await Promise.all([
      store.getPlayers(),
      store.getTeamRoster(team.id),
      store.getGames(),
    ]);
    const plan = planTasoImport({ payload, roster, teamRoster, games, today });
    const byId = new Map(roster.map((p) => [p.id, p]));
    const toAdd: Player[] = [];
    for (const planned of plan.players) {
      if (planned.action === 'archived') continue;
      if (planned.action === 'link') {
        const p = planned.playerId ? byId.get(planned.playerId) : undefined;
        if (p && !planned.inTeam) toAdd.push(p);
        continue;
      }
      try {
        const created = await store.createPlayer({
          name: planned.name,
          nickname: planned.taso.first_name || undefined,
          jerseyNumber: planned.jerseyNumber,
          isGoalie: false,
          receivedFairPlayCard: false,
        });
        result.playersCreated += 1;
        byId.set(created.id, created);
        toAdd.push(created);
      } catch (error) {
        result.failed += 1;
        // No player name in the log: errors reach Sentry.
        logger.warn('[taso] creating a player failed', { error });
      }
    }
    const merged = [...teamRoster];
    const present = new Set(teamRoster.map((p) => p.id));
    for (const p of toAdd) {
      if (present.has(p.id)) continue;
      present.add(p.id);
      merged.push(toTeamPlayer(p));
    }
    if (merged.length !== teamRoster.length) {
      await store.setTeamRoster(team.id, merged);
      result.playersAddedToTeam = merged.length - teamRoster.length;
    }
    return merged.flatMap((tp) => {
      const p = byId.get(tp.id);
      return p && !p.archived ? [p] : [];
    });
  });

  // Games: plan again against the games as they are now.
  const games = await store.getGames();
  const plan = planTasoImport({ payload, roster: [], teamRoster: [], games, today });
  const ageGroup = team.ageGroup && AGE_GROUPS.includes(team.ageGroup) ? team.ageGroup : '';
  for (const planned of plan.fixtures) {
    try {
      if (planned.action === 'create') {
        const available = teamPlayers.map(({ relX: _x, relY: _y, ...p }) => p);
        await store.createGame({
          ...fixtureFields(planned.fixture),
          teamName: team.name,
          teamId: team.id,
          gameType: team.gameType ?? 'soccer',
          ageGroup,
          // A fixture still to be played: never "played" (a 0-0 would count as a draw).
          isPlayed: false,
          isFriendly: false,
          availablePlayers: available,
          selectedPlayerIds: available.map((p) => p.id),
          tasoMatchId: planned.fixture.taso_match_id,
        } satisfies Partial<AppState>);
        result.gamesCreated += 1;
      } else if (planned.action === 'update' && planned.gameId) {
        const game = games[planned.gameId];
        if (!game) continue;
        await store.saveGame(planned.gameId, { ...game, ...fixtureFields(planned.fixture) });
        result.gamesUpdated += 1;
      }
    } catch (error) {
      result.failed += 1;
      logger.warn('[taso] importing a fixture failed', { error });
    }
  }
  return result;
}
