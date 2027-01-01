'use client';

/**
 * The data behind "Suunnitellut peliajat": the matches that count, the teams to
 * choose from and who is who. Read fresh every time something that shows it
 * mounts: plans and links are written outside React Query, so a cached answer
 * could be older than the plan the coach just left.
 */

import { useEffect, useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { getDataStore } from '@/datastore/factory';
import type { Season, Team, Tournament } from '@/types';
import { getClubSeasonForDate } from '@/utils/clubSeason';
import { resolveStatsNameStyle, statsPlayerName } from '@/utils/playerDisplayName';
import {
  isMatchBehind,
  NO_TEAM,
  plannedMatches,
  plannedMinutes,
  seasonToShow,
  type PlannedMatch,
  type PlannedMinutes,
  type SeasonShown,
} from '@/utils/playtimePlanner/plannedMinutes';
import { todayIso } from '@/utils/todayIso';

export interface PlannedMinutesData {
  matches: PlannedMatch[];
  /** Dates of every match behind us, planned or not, per team: what decides the season. */
  datesByTeam: Record<string, string[]>;
  /** The teams in use, and archived ones that have a match in `matches`. */
  teams: Team[];
  /** Every team that exists, archived ones too: any other id is a deleted team. */
  teamIds: string[];
  seasons: Season[];
  tournaments: Tournament[];
  /** Existing players: the name for the list and the short one for the headline. */
  players: Record<string, { name: string; shortName: string }>;
  /** Player ids on each team's list. */
  members: Record<string, string[]>;
  today: string;
  seasonStart?: string;
}

/** Reads straight from the DataStore: a failed read must show as failed, not as "no matches". */
export async function loadPlannedMinutes(userId: string | undefined): Promise<PlannedMinutesData> {
  const store = await getDataStore(userId);
  const [games, links, plans, gameSubs, allTeams, rosters, seasons, tournaments, players, settings] = await Promise.all([
    store.getGames(),
    store.getPlaytimePlanLinks(),
    store.getPlaytimePlans(),
    store.getAllPlaytimeGameSubs(),
    store.getTeams(true),
    store.getAllTeamRosters(),
    store.getSeasons(true),
    store.getTournaments(true),
    store.getPlayers(),
    store.getSettings(),
  ]);
  const today = todayIso();
  const teamIds = new Set(allTeams.map((team) => team.id));
  // A deleted team's matches read like those that name no team.
  const teamOf = (teamId: string | undefined) => (teamId && teamIds.has(teamId) ? teamId : NO_TEAM);

  const matches = plannedMatches({ games, links, plans, gameSubs, today }).map((m) => ({ ...m, teamId: teamOf(m.teamId) }));
  const datesByTeam: Record<string, string[]> = {};
  for (const [id, game] of Object.entries(games)) {
    if (id === DEFAULT_GAME_ID || !game?.gameDate || !isMatchBehind(game, today)) continue;
    (datesByTeam[teamOf(game.teamId)] ??= []).push(game.gameDate);
  }
  const withMatches = new Set(matches.map((m) => m.teamId));
  const style = resolveStatsNameStyle(settings);
  return {
    matches,
    datesByTeam,
    teams: allTeams.filter((team) => !team.archived || withMatches.has(team.id)),
    teamIds: [...teamIds],
    seasons,
    tournaments,
    players: Object.fromEntries(
      players.map((p) => [
        p.id,
        { name: statsPlayerName(p, style), shortName: p.nickname?.trim() || p.name.trim().split(/\s+/)[0] || p.name },
      ]),
    ),
    members: Object.fromEntries(Object.entries(rosters).map(([id, list]) => [id, list.map((p) => p.id)])),
    today,
    seasonStart: settings.clubSeasonStartDate,
  };
}

/** The asked team as the matches are filed: a deleted team's read like those that name none. */
const askedTeam = (data: PlannedMinutesData, asked: string | undefined): string | undefined =>
  asked && !data.teamIds.includes(asked) ? NO_TEAM : asked;

/** The team to open on: the asked one if it can be chosen, else that of the newest match that counts. */
export function startingTeam(data: PlannedMinutesData, askedId: string | undefined): string {
  const asked = askedTeam(data, askedId);
  const canChoose = (id: string) => data.teams.some((team) => team.id === id) || data.matches.some((m) => m.teamId === id);
  if (asked && canChoose(asked)) return asked;
  return data.matches.at(-1)?.teamId ?? data.teams[0]?.id ?? NO_TEAM;
}

export interface TeamPlannedMinutes extends PlannedMinutes {
  season: SeasonShown;
}

/** One team's list for the season shown. */
export function teamPlannedMinutes(data: PlannedMinutesData, teamId: string): TeamPlannedMinutes {
  const dates = data.datesByTeam[teamId] ?? [];
  const season = seasonToShow(dates, data.today, data.seasonStart);
  const list = plannedMinutes(
    data.matches.filter((m) => m.teamId === teamId && getClubSeasonForDate(m.gameDate, data.seasonStart) === season.label),
    new Set(Object.keys(data.players)),
    data.members[teamId] ? new Set(data.members[teamId]) : null,
  );
  return { ...list, season };
}

/**
 * @param refreshKey re-reads when it changes (Home's summary is rebuilt whenever
 *   Home re-reads its data - the planner closed, a match was left).
 */
export function usePlannedMinutes(userId: string | undefined, refreshKey?: unknown) {
  const query = useQuery({
    queryKey: [...queryKeys.plannedMinutes, userId],
    queryFn: () => loadPlannedMinutes(userId),
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const { refetch } = query;
  const readFor = useRef(refreshKey);
  useEffect(() => {
    if (readFor.current === refreshKey) return;
    readFor.current = refreshKey;
    void refetch();
  }, [refreshKey, refetch]);
  return query;
}

/** How many matches the list would show, and for which team, for the rows that open it; null until read. */
export function usePlannedMinutesCount(userId: string | undefined, asked: string | undefined, refreshKey?: unknown) {
  const { data } = usePlannedMinutes(userId, refreshKey);
  return useMemo(() => {
    if (!data) return null;
    const teamId = startingTeam(data, asked);
    const { matchCount, season } = teamPlannedMinutes(data, teamId);
    return { teamId, isAsked: teamId === askedTeam(data, asked), matchCount, season };
  }, [data, asked]);
}
