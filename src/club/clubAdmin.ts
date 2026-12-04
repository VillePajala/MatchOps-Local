import { isClubAdminOf, isClubPaused } from '@/club/clubAccess';
import type { Club, ClubAccess, ClubCoach, ClubTeam } from '@/types/club';

/**
 * What the club user's "Seuran hallinta" view shows (club-layer-plan.md 7.1),
 * built from the rows RLS returned. Pure: the hooks and the view only render it.
 */

export interface ClubAdminCoach {
  userId: string;
  /** The coach's sign-in email (get_club_coaches); null while unknown or not loadable. */
  email: string | null;
  /** The coach's profile name; null when not set (the email is shown alone) or unknown. */
  name: string | null;
  /** The signed-in club user is also a coach of this team. */
  isSelf: boolean;
}

export interface ClubAdminTeam {
  team: ClubTeam;
  coaches: ClubAdminCoach[];
}

export interface ClubAdminOverview {
  club: Club;
  /** Suspended: everything stays visible, nothing can be changed (plan 3.8). */
  paused: boolean;
  teams: ClubAdminTeam[];
}

/** What a coach is listed by: the name, else the email. */
const labelOf = (c: ClubAdminCoach) => c.name ?? c.email;

const byName = (a: string, b: string) => a.localeCompare(b, 'fi', { sensitivity: 'base', numeric: true });

/**
 * The clubs this account is a club user of, by name. 'left' clubs never reach
 * the app (RLS), so every club here is pilot, active or suspended.
 */
export function adminClubsOf(access: ClubAccess, userId: string): Club[] {
  return access.clubs.filter((c) => isClubAdminOf(access, userId, c.id)).sort((a, b) => byName(a.name, b.name));
}

/**
 * One club's teams with their coaches. Teams in use (enabled) first, then by
 * name; coaches by name (the email when there is none), the account itself
 * first, coaches whose details are unknown last.
 * Null when the account is not a club user of the club.
 */
export function buildClubAdminOverview(
  access: ClubAccess,
  clubId: string,
  userId: string,
  coaches: readonly ClubCoach[],
): ClubAdminOverview | null {
  const club = access.clubs.find((c) => c.id === clubId);
  if (!club || !isClubAdminOf(access, userId, clubId)) return null;

  const byUser = new Map(coaches.map((c) => [c.userId, c]));
  const teams = access.clubTeams
    .filter((t) => t.clubId === clubId)
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || byName(a.name, b.name))
    .map((team): ClubAdminTeam => ({
      team,
      coaches: access.teamAccess
        .filter((a) => a.clubTeamId === team.id)
        .map((a): ClubAdminCoach => {
          const known = byUser.get(a.userId);
          return { userId: a.userId, email: known?.email ?? null, name: known?.name ?? null, isSelf: a.userId === userId };
        })
        .sort(
          (a, b) =>
            Number(b.isSelf) - Number(a.isSelf) ||
            Number(labelOf(a) === null) - Number(labelOf(b) === null) ||
            byName(labelOf(a) ?? '', labelOf(b) ?? ''),
        ),
    }));

  return { club, paused: isClubPaused(club), teams };
}
