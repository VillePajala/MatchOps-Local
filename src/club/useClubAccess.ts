import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthProvider';
import { useAccountFeatures } from '@/hooks/useAccountFeatures';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import { CLUB_LAYER_FEATURE } from '@/club/feature';
import { loadClubAccess } from '@/club/clubAccess';
import { adminClubsOf } from '@/club/clubAdmin';
import type { Club, ClubAccess, ClubCoach } from '@/types/club';

/**
 * React access to the club layer (club-layer-plan.md 7.1), behind the
 * `club_layer` account flag. Without the flag, in local mode or signed out
 * nothing is fetched and every answer is empty.
 *
 * Server-owned and read-only data, so it is a plain React Query read (no
 * IndexedDB copy yet): it is fetched when the Seura tab needs it and again on
 * the app's usual refetch triggers.
 */

/** 'off': no flag / not a cloud account. 'error': the read failed and nothing is known. */
export type ClubAccessStatus = 'off' | 'loading' | 'ready' | 'error';

export interface UseClubAccessResult {
  /** The signed-in cloud account, or null when the club layer is off. */
  userId: string | null;
  access: ClubAccess | null;
  status: ClubAccessStatus;
  refetch: () => void;
}

export function useClubAccess(): UseClubAccessResult {
  const { user, mode } = useAuth();
  const { hasFeature } = useAccountFeatures();
  const { getStore } = useDataStore();
  const accountId = mode === 'cloud' && user && !user.isAnonymous ? user.id : null;
  const userId = accountId && hasFeature(CLUB_LAYER_FEATURE) ? accountId : null;

  const query = useQuery({
    queryKey: [...queryKeys.clubAccess, userId],
    queryFn: async () => loadClubAccess(await getStore(), userId),
    enabled: userId !== null,
  });

  const status: ClubAccessStatus =
    userId === null ? 'off' : query.data ? 'ready' : query.isError ? 'error' : 'loading';
  const { refetch } = query;
  return useMemo(
    () => ({ userId, access: userId ? query.data ?? null : null, status, refetch: () => void refetch() }),
    [userId, query.data, status, refetch],
  );
}

/** The clubs this account is a club user of (empty when off, loading or failed). */
export function useAdminClubs(): Club[] {
  const { userId, access } = useClubAccess();
  return useMemo(() => (userId && access ? adminClubsOf(access, userId) : []), [userId, access]);
}

/**
 * The coaches' emails of one club, for its club user (migration 072). Only
 * fetched when `clubId` is given; the RPC itself answers nothing to anyone
 * else, so a wrong caller gets an empty list, not an error.
 */
export function useClubCoaches(clubId: string | null): { coaches: ClubCoach[]; status: 'idle' | 'loading' | 'ready' | 'error' } {
  const { userId } = useClubAccess();
  const { getStore } = useDataStore();
  const enabled = userId !== null && clubId !== null;
  const query = useQuery({
    queryKey: [...queryKeys.clubCoaches, userId, clubId],
    queryFn: async () => (await getStore()).getClubCoaches(clubId as string),
    enabled,
  });
  const coaches = query.data;
  return useMemo(
    () => ({
      coaches: enabled ? coaches ?? [] : [],
      status: !enabled ? 'idle' : coaches ? 'ready' : query.isError ? 'error' : 'loading',
    }),
    [enabled, coaches, query.isError],
  );
}
