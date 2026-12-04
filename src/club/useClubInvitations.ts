import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { useClubAccess } from '@/club/useClubAccess';
import {
  cancelInvitation,
  decideRequest,
  inviteCoach,
  loadClubEvents,
  loadClubPending,
  loadJoinClubTeams,
  loadMyInvitations,
  loadMyRequests,
  removeCoach,
  requestTeamAccess,
  respondInvitation,
  searchJoinClubs,
  withdrawRequest,
  MIN_CLUB_QUERY,
  type ClubActionResult,
} from '@/club/clubActions';
import type { ClubEvent, ClubPendingItem, JoinClub, JoinClubTeam, MyClubInvitation, MyTeamAccessRequest } from '@/types/club';

/**
 * React access to the club layer's write flows (migration 074). Every hook is
 * off (no fetch, empty answer) without the `club_layer` flag, in local mode
 * and signed out - useClubAccess decides that.
 *
 * After a successful action the affected reads are invalidated, so the lists,
 * the club's coaches and the account's own access refresh together.
 */

export type ListStatus = 'idle' | 'loading' | 'ready' | 'error';

function listOf<T>(enabled: boolean, data: T[] | undefined, isError: boolean): { items: T[]; status: ListStatus } {
  return {
    items: enabled ? data ?? [] : [],
    status: !enabled ? 'idle' : data ? 'ready' : isError ? 'error' : 'loading',
  };
}

/** The club's open invitations and requests, for its club user. */
export function useClubPending(clubId: string | null) {
  const { userId } = useClubAccess();
  const enabled = userId !== null && clubId !== null;
  const q = useQuery({
    queryKey: [...queryKeys.clubPending, userId, clubId],
    queryFn: () => loadClubPending(clubId as string),
    enabled,
  });
  const { refetch } = q;
  return useMemo(
    () => ({ ...listOf<ClubPendingItem>(enabled, q.data, q.isError), refetch: () => void refetch() }),
    [enabled, q.data, q.isError, refetch],
  );
}

/** The club event log (076), newest first, for its club user. */
export function useClubEvents(clubId: string | null) {
  const { userId } = useClubAccess();
  const enabled = userId !== null && clubId !== null;
  const q = useQuery({
    queryKey: [...queryKeys.clubEvents, userId, clubId],
    queryFn: () => loadClubEvents(clubId as string),
    enabled,
  });
  const { refetch } = q;
  return useMemo(
    () => ({ ...listOf<ClubEvent>(enabled, q.data, q.isError), refetch: () => void refetch() }),
    [enabled, q.data, q.isError, refetch],
  );
}

/** Invitations addressed to the signed-in account (its verified email). */
export function useMyClubInvitations() {
  const { userId } = useClubAccess();
  const enabled = userId !== null;
  const q = useQuery({
    queryKey: [...queryKeys.myClubInvitations, userId],
    queryFn: loadMyInvitations,
    enabled,
  });
  return useMemo(() => listOf<MyClubInvitation>(enabled, q.data, q.isError), [enabled, q.data, q.isError]);
}

/** The signed-in coach's own pending access requests. */
export function useMyTeamAccessRequests(active = true) {
  const { userId } = useClubAccess();
  const enabled = userId !== null && active;
  const q = useQuery({
    queryKey: [...queryKeys.myTeamAccessRequests, userId],
    queryFn: loadMyRequests,
    enabled,
  });
  return useMemo(() => listOf<MyTeamAccessRequest>(enabled, q.data, q.isError), [enabled, q.data, q.isError]);
}

/** Clubs whose name contains `query` (at least MIN_CLUB_QUERY characters). */
export function useJoinClubSearch(query: string) {
  const { userId } = useClubAccess();
  const q = query.trim();
  const enabled = userId !== null && q.length >= MIN_CLUB_QUERY;
  const r = useQuery({
    queryKey: [...queryKeys.joinClubSearch, userId, q.toLowerCase()],
    queryFn: () => searchJoinClubs(q),
    enabled,
    staleTime: 30_000,
  });
  return useMemo(() => listOf<JoinClub>(enabled, r.data, r.isError), [enabled, r.data, r.isError]);
}

/** One club's teams in use, for a coach choosing what to ask for. */
export function useJoinClubTeams(clubId: string | null) {
  const { userId } = useClubAccess();
  const enabled = userId !== null && clubId !== null;
  const q = useQuery({
    queryKey: [...queryKeys.joinClubTeams, userId, clubId],
    queryFn: () => loadJoinClubTeams(clubId as string),
    enabled,
  });
  return useMemo(() => listOf<JoinClubTeam>(enabled, q.data, q.isError), [enabled, q.data, q.isError]);
}

export interface ClubActions {
  invite: (clubTeamId: string, email: string, name: string | null) => Promise<ClubActionResult>;
  cancelInvitation: (id: string) => Promise<ClubActionResult>;
  decideRequest: (id: string, approve: boolean) => Promise<ClubActionResult>;
  removeCoach: (clubTeamId: string, userId: string) => Promise<ClubActionResult>;
  respondInvitation: (id: string, accept: boolean) => Promise<ClubActionResult>;
  requestAccess: (clubTeamId: string) => Promise<ClubActionResult>;
  withdrawRequest: (id: string) => Promise<ClubActionResult>;
}

/** The write actions; each refreshes the club reads it can change. */
export function useClubActions(): ClubActions {
  const queryClient = useQueryClient();
  const refreshAfter = useCallback(
    async (result: ClubActionResult, keys: ReadonlyArray<readonly string[]>) => {
      // A refused action (e.g. 'not_pending', 'already_coach') also means the
      // list on screen is out of date, so refresh either way.
      await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      return result;
    },
    [queryClient],
  );

  return useMemo(
    () => ({
      invite: async (team, email, name) =>
        refreshAfter(await inviteCoach(team, email, name), [queryKeys.clubPending, queryKeys.clubEvents]),
      cancelInvitation: async (id) => refreshAfter(await cancelInvitation(id), [queryKeys.clubPending, queryKeys.clubEvents]),
      decideRequest: async (id, approve) =>
        refreshAfter(await decideRequest(id, approve), [queryKeys.clubPending, queryKeys.clubAccess, queryKeys.clubCoaches, queryKeys.clubEvents]),
      removeCoach: async (team, user) =>
        refreshAfter(await removeCoach(team, user), [queryKeys.clubAccess, queryKeys.clubCoaches, queryKeys.clubEvents]),
      respondInvitation: async (id, accept) =>
        refreshAfter(await respondInvitation(id, accept), [
          queryKeys.myClubInvitations,
          queryKeys.myTeamAccessRequests,
          queryKeys.clubAccess,
        ]),
      requestAccess: async (team) =>
        refreshAfter(await requestTeamAccess(team), [queryKeys.myTeamAccessRequests, queryKeys.joinClubTeams]),
      withdrawRequest: async (id) =>
        refreshAfter(await withdrawRequest(id), [queryKeys.myTeamAccessRequests, queryKeys.joinClubTeams]),
    }),
    [refreshAfter],
  );
}
