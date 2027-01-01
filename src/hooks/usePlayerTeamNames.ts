import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { useDataStore } from '@/hooks/useDataStore';
import { getAllTeamRosters, getTeams } from '@/utils/teams';

/**
 * The teams each player is in, by player id ("Veto P15, Veto T16"). Archived
 * teams are left out. A player in no team has no entry; while loading, or if the
 * read fails, the whole map is undefined - unknown is not "in no team".
 */
export function usePlayerTeamNames(enabled = true): ReadonlyMap<string, string> | undefined {
  const { userId } = useDataStore();
  const { data } = useQuery({
    // Under the teams prefix: saving a team or its players refreshes this too.
    queryKey: [...queryKeys.teams, userId, 'namesByPlayer'],
    queryFn: async () => {
      const [teams, rosters] = await Promise.all([getTeams(userId), getAllTeamRosters(userId)]);
      const names = new Map<string, string[]>();
      for (const team of teams) {
        for (const member of rosters[team.id] ?? []) {
          names.set(member.id, [...(names.get(member.id) ?? []), team.name]);
        }
      }
      return new Map([...names].map(([id, list]) => [id, list.join(', ')]));
    },
    enabled,
  });
  return data;
}
