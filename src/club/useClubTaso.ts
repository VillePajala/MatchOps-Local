import { useCallback, useMemo } from 'react';
import { useQuery, useQueries, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { useClubAccess } from '@/club/useClubAccess';
import { useDataStore } from '@/hooks/useDataStore';
import {
  coachFixtureWindow,
  loadClubFixtures,
  loadClubTasoStatus,
  loadOfficialSuggestions,
  removeClubTasoKey,
  setClubTasoKey,
  syncClubNow,
  type ClubSyncSummary,
  type ClubTasoResult,
} from '@/club/clubTaso';
import { createTournamentGames, openFixtureAsGame, type CreateAllResult } from '@/club/fixtureGame';
import { isClubPaused } from '@/club/clubAccess';
import type { Club, ClubFixture, ClubTasoStatus, ClubTeam, TasoOfficialSuggestion } from '@/types/club';

/**
 * React access to the club layer part 4 (migration 075). Every hook is off
 * (no fetch, empty answer) without the `club_layer` flag, in local mode and
 * signed out - useClubAccess decides that.
 */

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

/** The club's Taso connection state (club user: full; coach: state only). */
export function useClubTasoStatus(clubId: string | null): { status: ClubTasoStatus | null; load: LoadStatus; refetch: () => void } {
  const { userId } = useClubAccess();
  const enabled = userId !== null && clubId !== null;
  const q = useQuery({
    queryKey: [...queryKeys.clubTasoStatus, userId, clubId],
    queryFn: () => loadClubTasoStatus(clubId as string),
    enabled,
  });
  const { refetch } = q;
  return useMemo(
    () => ({
      status: enabled ? q.data ?? null : null,
      load: !enabled ? 'idle' : q.data !== undefined ? 'ready' : q.isError ? 'error' : 'loading',
      refetch: () => void refetch(),
    }),
    [enabled, q.data, q.isError, refetch],
  );
}

export interface ClubTasoActions {
  setKey: (key: string) => Promise<ClubTasoResult<{ mock: boolean }>>;
  removeKey: () => Promise<ClubTasoResult>;
  syncNow: () => Promise<ClubTasoResult<{ summary: ClubSyncSummary }>>;
}

/** The club user's key and sync actions; each refreshes what it can change. */
export function useClubTasoActions(clubId: string): ClubTasoActions {
  const queryClient = useQueryClient();
  const refresh = useCallback(
    async <T,>(result: T): Promise<T> => {
      await Promise.all(
        [queryKeys.clubTasoStatus, queryKeys.clubAccess, queryKeys.clubFixtures, queryKeys.clubEvents].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
      return result;
    },
    [queryClient],
  );
  return useMemo(
    () => ({
      setKey: async (key) => refresh(await setClubTasoKey(clubId, key)),
      removeKey: async () => refresh(await removeClubTasoKey(clubId)),
      syncNow: async () => refresh(await syncClubNow(clubId)),
    }),
    [clubId, refresh],
  );
}

/** Taso's officials of a team as invite suggestions (names + roles; memory only). */
export function useClubOfficials(clubTeamId: string | null): TasoOfficialSuggestion[] {
  const { userId } = useClubAccess();
  const enabled = userId !== null && clubTeamId !== null;
  const q = useQuery({
    queryKey: [...queryKeys.clubOfficials, userId, clubTeamId],
    queryFn: () => loadOfficialSuggestions(clubTeamId as string),
    enabled,
    // Read for the open invite sheet only (plan 3.2 / Q8): not kept around.
    gcTime: 0,
    staleTime: 0,
  });
  return enabled ? q.data ?? [] : [];
}

/** One of the coach's club teams with its live fixtures. */
export interface CoachFixtureGroup {
  team: ClubTeam;
  club: Club;
  /** Read-only: a paused club's games are not created (plan 3.8). */
  paused: boolean;
  fixtures: ClubFixture[];
  /** The club's Taso state ('ok' or null = fine; otherwise "not updating"). */
  tasoState: ClubTasoStatus['state'];
  tasoConnected: boolean;
}

/**
 * The signed-in coach's club teams (its own team_access rows - not every team
 * a club user administers) and their fixtures inside the window (plan 7.3,
 * Q4: 14 days back, 60 ahead). Empty for an account that coaches no club team.
 */
export function useCoachFixtures(): { groups: CoachFixtureGroup[]; load: LoadStatus; refetch: () => void } {
  const { userId, access } = useClubAccess();
  const coached = useMemo(() => {
    if (!userId || !access) return [] as { team: ClubTeam; club: Club }[];
    const ids = new Set(access.teamAccess.filter((a) => a.userId === userId).map((a) => a.clubTeamId));
    return access.clubTeams.flatMap((team) => {
      const club = access.clubs.find((c) => c.id === team.clubId);
      return ids.has(team.id) && club ? [{ team, club }] : [];
    });
  }, [userId, access]);
  const teamIds = useMemo(() => coached.map((c) => c.team.id).sort(), [coached]);
  const clubIds = useMemo(() => [...new Set(coached.map((c) => c.club.id))].sort(), [coached]);
  // The window is fixed per day, so the query key does not change every render.
  const range = useMemo(() => coachFixtureWindow(Date.parse(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`)), []);
  const enabled = userId !== null && teamIds.length > 0;

  const fixturesQ = useQuery({
    queryKey: [...queryKeys.clubFixtures, userId, teamIds.join(','), range.from, range.to],
    queryFn: () => loadClubFixtures(teamIds, range),
    enabled,
  });
  const statusData = useQueries({
    queries: clubIds.map((clubId) => ({
      queryKey: [...queryKeys.clubTasoStatus, userId, clubId],
      queryFn: () => loadClubTasoStatus(clubId),
      enabled,
    })),
    // combine keeps the array stable while the answers are unchanged.
    combine: (results) => results.map((r) => r.data ?? null),
  });
  const { refetch } = fixturesQ;

  return useMemo(() => {
    const byClub = new Map(clubIds.map((id, i) => [id, statusData[i] ?? null]));
    const fixtures = fixturesQ.data ?? [];
    const groups: CoachFixtureGroup[] = coached.map(({ team, club }) => {
      const s = byClub.get(club.id) ?? null;
      return {
        team,
        club,
        paused: isClubPaused(club),
        fixtures: fixtures.filter((f) => f.clubTeamId === team.id),
        tasoState: s?.state ?? null,
        tasoConnected: s?.connected ?? false,
      };
    });
    const load: LoadStatus = !enabled ? 'idle' : fixturesQ.data ? 'ready' : fixturesQ.isError ? 'error' : 'loading';
    return { groups, load, refetch: () => void refetch() };
  }, [coached, clubIds, statusData, fixturesQ.data, fixturesQ.isError, enabled, refetch]);
}

/** Open a fixture as a game (found or created), and create a tournament's games at once. */
export function useFixtureGames() {
  const { getStore } = useDataStore();
  const queryClient = useQueryClient();
  const refresh = useCallback(async () => {
    await Promise.all(
      [queryKeys.savedGames, queryKeys.teams, queryKeys.tournaments].map((queryKey) =>
        queryClient.invalidateQueries({ queryKey }),
      ),
    );
  }, [queryClient]);
  return useMemo(
    () => ({
      open: async (fixture: ClubFixture, team: ClubTeam, clubName: string) => {
        const r = await openFixtureAsGame(await getStore(), fixture, team, clubName);
        await refresh();
        return r;
      },
      createAll: async (fixtures: ClubFixture[], team: ClubTeam, clubName: string): Promise<CreateAllResult> => {
        const r = await createTournamentGames(await getStore(), fixtures, team, clubName);
        await refresh();
        return r;
      },
    }),
    [getStore, refresh],
  );
}
