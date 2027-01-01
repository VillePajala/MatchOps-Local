import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { useDataStore } from '@/hooks/useDataStore';
import { useTeamsQuery } from '@/hooks/useTeamQueries';
import type { Gender, Team } from '@/types';
import { knownGender } from '@/utils/ageGroupLabel';
import { getSeasons } from '@/utils/seasons';
import { getTournaments } from '@/utils/tournaments';

const NO_TEAMS: Team[] = [];

/**
 * The teams with the gender of the league / tournament each is bound to (a team
 * has none of its own), for showing the age group as P12 / T12. The
 * competitions are only read from the cache (ClubModalsHost keeps them there):
 * `enabled: false` never loads anything.
 */
export function usePracticeTeams(): Array<Team & { gender?: Gender }> {
  const { userId } = useDataStore();
  const { data: teams = NO_TEAMS } = useTeamsQuery();
  const { data: seasons } = useQuery({ queryKey: [...queryKeys.seasons, userId], queryFn: () => getSeasons(userId), enabled: false });
  const { data: tournaments } = useQuery({ queryKey: [...queryKeys.tournaments, userId], queryFn: () => getTournaments(userId), enabled: false });
  return useMemo(
    () =>
      teams.map((team) => ({
        ...team,
        gender: knownGender(
          seasons?.find((s) => s.id === team.boundSeasonId),
          tournaments?.find((x) => x.id === team.boundTournamentId),
        ),
      })),
    [teams, seasons, tournaments],
  );
}
