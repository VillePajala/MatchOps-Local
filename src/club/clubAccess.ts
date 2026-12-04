import type { DataStore } from '@/interfaces/DataStore';
import { hasCachedAccountFeature } from '@/hooks/useAccountFeatures';
import { CLUB_LAYER_FEATURE } from '@/club/feature';
import { emptyClubAccess, type Club, type ClubAccess } from '@/types/club';

/**
 * The one entry point to the club layer's data (migration 070), behind the
 * `club_layer` account flag. Without the flag (every account by default) it
 * answers "no club data" WITHOUT a network call, so nothing changes for users.
 *
 * The flag is the account's last known server answer on this device
 * (useAccountFeatures); a signed-out or local-mode caller passes userId null.
 * Read failures are thrown to the caller (NetworkError / AuthError from the
 * store), so a later screen can tell "no clubs" from "could not load".
 */
export async function loadClubAccess(
  dataStore: Pick<DataStore, 'getClubAccess'>,
  userId: string | null,
): Promise<ClubAccess> {
  if (!userId || !hasCachedAccountFeature(userId, CLUB_LAYER_FEATURE)) {
    return emptyClubAccess();
  }
  return dataStore.getClubAccess();
}

/** Is the account a club user (club_admin) of this club? */
export function isClubAdminOf(access: ClubAccess, userId: string, clubId: string): boolean {
  return access.clubMembers.some((m) => m.clubId === clubId && m.userId === userId && m.role === 'club_admin');
}

/** The club teams this account coaches (its own team_access rows). */
export function coachedClubTeamIds(access: ClubAccess, userId: string): string[] {
  return access.teamAccess.filter((a) => a.userId === userId).map((a) => a.clubTeamId);
}

/**
 * A suspended club is still returned to its club users and its coaches
 * (migration 070), READ-ONLY: the app shows a "club paused" notice and offers
 * no adding or changing of club or club-team data until it is active again;
 * personal teams work normally (owner decisions 2026-12-04, plan 3.8 / Q12).
 */
export function isClubPaused(club: Pick<Club, 'status'>): boolean {
  return club.status === 'suspended';
}
