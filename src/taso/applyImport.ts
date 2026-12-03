import { getDataStore } from '@/datastore/factory';
import { withRosterLock } from '@/utils/lockManager';
import { AGE_GROUPS } from '@/config/gameOptions';
import logger from '@/utils/logger';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import type { Player, Team, Tournament } from '@/types';
import type { AppState, SavedGamesCollection } from '@/types/game';
import type { DataStore } from '@/interfaces/DataStore';
import {
  fixtureFields,
  nameKey,
  planFixtures,
  planTasoImport,
  toTeamPlayer,
  type PlannedFixture,
  type TasoImportPlan,
} from './importPlan';
import type { TasoFixture, TasoPreviewPayload, TasoTournamentPayload, TasoTournamentSummary } from './types';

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
 *
 * A tournament import (applyTasoTournamentImport) creates the team's upcoming
 * games in one Taso tournament, linked to a MatchOps tournament of the same
 * name (found, or created with the tournament's dates). Players are not
 * touched there: the team's roster is used as it is.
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
  const fixtures = planFixtures(payload.fixtures, games, today);
  const counts = await writeFixtures(store, team, fixtures, games, teamPlayers, {});
  result.gamesCreated = counts.created;
  result.gamesUpdated = counts.updated;
  result.failed += counts.failed;
  return result;
}

/** Create the planned new games and refresh the planned updates; count, never throw per row. */
async function writeFixtures(
  store: DataStore,
  team: Team,
  fixtures: PlannedFixture[],
  games: SavedGamesCollection,
  teamPlayers: Player[],
  extra: Partial<AppState>,
): Promise<{ created: number; updated: number; failed: number }> {
  const counts = { created: 0, updated: 0, failed: 0 };
  const ageGroup = team.ageGroup && AGE_GROUPS.includes(team.ageGroup) ? team.ageGroup : '';
  const available = teamPlayers.map(({ relX: _x, relY: _y, ...p }) => p);
  for (const planned of fixtures) {
    try {
      if (planned.action === 'create') {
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
          ...extra,
        } satisfies Partial<AppState>);
        counts.created += 1;
      } else if (planned.action === 'update' && planned.gameId) {
        const game = games[planned.gameId];
        if (!game) continue;
        await store.saveGame(planned.gameId, { ...game, ...fixtureFields(planned.fixture), ...extra });
        counts.updated += 1;
      }
    } catch (error) {
      counts.failed += 1;
      logger.warn('[taso] importing a fixture failed', { error });
    }
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Tournament import
// ---------------------------------------------------------------------------

export interface TasoTournamentImportResult {
  /** The MatchOps tournament the games are linked to. */
  tournamentId: string;
  tournamentCreated: boolean;
  gamesCreated: number;
  gamesUpdated: number;
  failed: number;
}

/** The plan for one tournament's games (the same rules as the league fixtures). */
export async function previewTasoTournamentImport(
  userId: string | undefined,
  fixtures: TasoFixture[],
  today: string,
): Promise<PlannedFixture[]> {
  const store = await getDataStore(userId);
  return planFixtures(fixtures, await store.getGames(), today);
}

/** A MatchOps tournament for the Taso one: same name (and start date when both have one). */
export function findMatchingTournament(tournaments: Tournament[], taso: TasoTournamentSummary): Tournament | undefined {
  const key = nameKey(taso.name);
  return tournaments.find(
    (t) =>
      !t.archived &&
      nameKey(t.name) === key &&
      (!t.startDate || !taso.start_date || t.startDate === taso.start_date),
  );
}

export async function applyTasoTournamentImport(
  userId: string | undefined,
  team: Team,
  payload: TasoTournamentPayload,
  today: string,
): Promise<TasoTournamentImportResult> {
  const store = await getDataStore(userId);
  const taso = payload.tournament;

  let tournament = findMatchingTournament(await store.getTournaments(), taso);
  let tournamentCreated = false;
  if (!tournament) {
    tournament = await store.createTournament(taso.name.slice(0, VALIDATION_LIMITS.TOURNAMENT_NAME_MAX), {
      startDate: taso.start_date ?? undefined,
      endDate: taso.end_date ?? undefined,
      gameType: team.gameType ?? 'soccer',
      location: payload.fixtures.find((f) => f.venue)?.venue ?? undefined,
    });
    tournamentCreated = true;
  }

  const [players, teamRoster, games] = await Promise.all([
    store.getPlayers(),
    store.getTeamRoster(team.id),
    store.getGames(),
  ]);
  const byId = new Map(players.map((p) => [p.id, p]));
  const teamPlayers = teamRoster.flatMap((tp) => {
    const p = byId.get(tp.id);
    return p && !p.archived ? [p] : [];
  });
  // A game already imported with the league fixtures (getMatches by team lists the
  // team's tournament games too) and still untouched gets linked to the tournament.
  const tournamentId = tournament.id;
  const plan = planFixtures(payload.fixtures, games, today).map((f) =>
    f.action === 'unchanged' && f.gameId && games[f.gameId]?.tournamentId !== tournamentId
      ? { ...f, action: 'update' as const }
      : f,
  );
  const counts = await writeFixtures(store, team, plan, games, teamPlayers, { tournamentId });
  return {
    tournamentId: tournament.id,
    tournamentCreated,
    gamesCreated: counts.created,
    gamesUpdated: counts.updated,
    failed: counts.failed,
  };
}
