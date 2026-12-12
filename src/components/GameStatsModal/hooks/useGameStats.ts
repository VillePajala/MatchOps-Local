/**
 * Hook for calculating player statistics based on game events
 * Handles current game, season, tournament, and overall stats
 */

import { matchesSearch, playerSearchFields } from '@/utils/listSearch';
import { useMemo } from 'react';
import { GameEvent, PlayerStatRow, PlayerStatAdjustment } from '@/types';
import { GameStatsParams, SavedGame } from '../types';
import { filterGameIds } from '../utils/gameFilters';
import { DEFAULT_CLUB_SEASON_START_DATE, DEFAULT_CLUB_SEASON_END_DATE } from '@/config/clubSeasonDefaults';
import { adjustmentInScope } from '@/utils/adjustmentScope';
import { statsPlayerName } from '@/utils/playerDisplayName';

interface UseGameStatsResult {
  stats: PlayerStatRow[];
  gameIds: string[];
  totals: {
    gamesPlayed: number;
    goals: number;
    assists: number;
    totalScore: number;
  };
}

export function useGameStats(params: GameStatsParams): UseGameStatsResult {
  const {
    activeTab,
    includeFriendlies = false,
    savedGames,
    availablePlayers,
    selectedPlayerIds,
    localGameEvents,
    currentGameId,
    selectedSeasonIdFilter,
    selectedTournamentIdFilter,
    selectedTeamIdFilter,
    selectedSeriesIdFilter,
    selectedGameTypeFilter,
    selectedGenderFilter,
    selectedClubSeason = 'all',
    clubSeasonStartDate = DEFAULT_CLUB_SEASON_START_DATE,
    clubSeasonEndDate = DEFAULT_CLUB_SEASON_END_DATE,
    sortColumn,
    sortDirection,
    filterText,
    adjustments = [],
    playerPool = [],
    nameStyle = 'full',
  } = params;

  // Calculate player stats
  const { stats: playerStats, gameIds: processedGameIds } = useMemo(() => {
    // Initialize stats map
    const statsMap: { [key: string]: PlayerStatRow } = {};
    let relevantGameEvents: GameEvent[] = [];
    let processedGameIds: string[] = [];

    if (activeTab === 'currentGame') {
      // Current game: Only include players that were selected
      const playersInGame = availablePlayers.filter(p => selectedPlayerIds?.includes(p.id));
      playersInGame.forEach(player => {
        statsMap[player.id] = {
          ...player,
          goals: 0,
          assists: 0,
          totalScore: 0,
          gamesPlayed: 1,
          avgPoints: 0,
          // The card is per-game state on this game's player list (review 5.3).
          fpAwards: player.receivedFairPlayCard ? 1 : 0,
        };
      });

      relevantGameEvents = localGameEvents || [];
      if (currentGameId) {
        processedGameIds = [currentGameId];
      }
    } else {
      // Handle 'season', 'tournament', 'overall' tabs
      // Use shared filtering utility
      processedGameIds = filterGameIds(savedGames, {
        playedOnly: true,
        teamFilter: selectedTeamIdFilter,
        seasonFilter: activeTab === 'season' ? selectedSeasonIdFilter : undefined,
        tournamentFilter: activeTab === 'tournament' ? selectedTournamentIdFilter : undefined,
        seriesFilter: activeTab === 'tournament' ? selectedSeriesIdFilter : undefined,
        gameTypeFilter: selectedGameTypeFilter,
        genderFilter: selectedGenderFilter,
        clubSeasonFilter: selectedClubSeason,
        clubSeasonStartDate,
        clubSeasonEndDate,
        activeTab,
        includeFriendlies,
      });

      /**
       * Filter adjustments to the SAME scope the games above were filtered to.
       *
       * These are games played outside the app, recorded by hand. They used to
       * bypass every filter on the Overall tab, so picking one team showed that
       * team's games plus every external game the player had anywhere - a
       * coach reported 19 games for a team that had played 7.
       *
       * An adjustment is only counted when we can show it belongs in the scope
       * on screen. Where it carries no data to judge by, it is left out rather
       * than assumed to match: a number that silently includes games from
       * another team is worse than one that omits an unclassifiable game.
       */
      const matchingAdjustments = adjustments.filter((adj: PlayerStatAdjustment) => {
        // Scope filters, shared with the per-player drill-down so the two
        // cannot disagree about the same external game.
        if (!adjustmentInScope(adj, {
          teamFilter: selectedTeamIdFilter,
          clubSeason: selectedClubSeason,
          clubSeasonStartDate,
          clubSeasonEndDate,
          gameTypeFilter: selectedGameTypeFilter,
          genderFilter: selectedGenderFilter,
        })) return false;

        if (activeTab === 'season') {
          if (!adj.includeInSeasonTournament) return false;
          if (selectedSeasonIdFilter === 'all') return !!adj.seasonId;
          return adj.seasonId === selectedSeasonIdFilter;
        }
        if (activeTab === 'tournament') {
          if (!adj.includeInSeasonTournament) return false;
          if (selectedTournamentIdFilter === 'all') return !!adj.tournamentId;
          return adj.tournamentId === selectedTournamentIdFilter;
        }
        // Overall: every external game the player has, once the scope filters
        // above have had their say.
        return true;
      });

      // Early return if no games AND no adjustments to process
      if (processedGameIds.length === 0 && matchingAdjustments.length === 0) {
        return { stats: [], gameIds: [] };
      }

      // Aggregate views: Build statsMap from players that actually played.
      // Display fields come from the CURRENT roster when the player is on it (review
      // 5.9): the first game's snapshot kept a corrected name, nickname or number out
      // of the table, its name search and the Excel, while the Player tab showed the
      // new one. A removed player keeps the name the game recorded.
      const currentById = new Map(playerPool.map(p => [p.id, p]));
      processedGameIds.forEach(gameId => {
        const game: SavedGame | undefined = savedGames?.[gameId];
        game?.selectedPlayerIds?.forEach(playerId => {
          const playerInGame = game.availablePlayers?.find(p => p.id === playerId);
          if (playerInGame && !statsMap[playerId]) {
            const current = currentById.get(playerId);
            statsMap[playerId] = {
              ...playerInGame,
              ...(current ? { name: current.name, nickname: current.nickname, jerseyNumber: current.jerseyNumber } : {}),
              goals: 0,
              assists: 0,
              totalScore: 0,
              gamesPlayed: 0,
              avgPoints: 0,
              fpAwards: 0,
            };
          }
        });
      });

      // Collect events from the filtered games
      relevantGameEvents = processedGameIds.flatMap(id => (savedGames?.[id] as SavedGame)?.gameEvents || []);

      // Calculate Games Played
      processedGameIds.forEach(gameId => {
        const game: SavedGame | undefined = savedGames?.[gameId];
        if (game) {
          game.selectedPlayerIds?.forEach(playerId => {
            if (statsMap[playerId]) {
              statsMap[playerId].gamesPlayed = (statsMap[playerId].gamesPlayed || 0) + 1;
              // Fair play awards (review 5.3): counted per game from that game's own
              // player lists, exactly as the player view (calculatePlayerStats) does.
              // The rows never had it, so the Excel column and its sort were always 0.
              const inGame = [...(game.playersOnField || []), ...(game.availablePlayers || [])].find(p => p.id === playerId);
              if (inGame?.receivedFairPlayCard) {
                statsMap[playerId].fpAwards = (statsMap[playerId].fpAwards || 0) + 1;
              }
            }
          });
        }
      });

      // Apply per-player external game adjustments
      for (const adj of matchingAdjustments) {
        if (!statsMap[adj.playerId]) {
          // Player only appears in adjustments — look up from playerPool
          const playerInfo = playerPool.find(p => p.id === adj.playerId);
          if (!playerInfo) continue;
          statsMap[adj.playerId] = {
            ...playerInfo,
            goals: 0,
            assists: 0,
            totalScore: 0,
            gamesPlayed: 0,
            avgPoints: 0,
            fpAwards: 0,
          };
        }
        const row = statsMap[adj.playerId];
        row.gamesPlayed += adj.gamesPlayedDelta;
        row.fpAwards = (row.fpAwards || 0) + (adj.fairPlayCardsDelta || 0);
        row.goals += adj.goalsDelta;
        row.assists += adj.assistsDelta;
        row.totalScore += adj.goalsDelta + adj.assistsDelta;
      }
    }

    // Process relevant events
    relevantGameEvents.forEach(event => {
      if (event.type === 'goal') {
        if (event.scorerId && statsMap[event.scorerId]) {
          statsMap[event.scorerId].goals = (statsMap[event.scorerId].goals || 0) + 1;
          statsMap[event.scorerId].totalScore = (statsMap[event.scorerId].totalScore || 0) + 1;
        }
        if (event.assisterId && statsMap[event.assisterId]) {
          statsMap[event.assisterId].assists = (statsMap[event.assisterId].assists || 0) + 1;
          statsMap[event.assisterId].totalScore = (statsMap[event.assisterId].totalScore || 0) + 1;
        }
      }
    });

    // Calculate average points
    Object.values(statsMap).forEach(player => {
      player.avgPoints = player.gamesPlayed > 0 ? player.totalScore / player.gamesPlayed : 0;
    });

    // Filter and sort
    const filteredAndSortedStats = Object.values(statsMap)
      // The app's one search (review 7.L6): name, nickname and shirt number - this
      // matched the name only.
      .filter(player => player.gamesPlayed > 0 && matchesSearch(filterText, playerSearchFields(player)));

    // Apply sorting
    if (sortColumn) {
      filteredAndSortedStats.sort((a, b) => {
        // Primary sort: by gamesPlayed
        if (a.gamesPlayed > 0 && b.gamesPlayed === 0) return -1;
        if (a.gamesPlayed === 0 && b.gamesPlayed > 0) return 1;

        // Secondary sort: by the selected sortColumn
        let aValue: string | number = '';
        let bValue: string | number = '';

        switch (sortColumn) {
          case 'name':
            // By the name the table shows (Settings: full name or nickname).
            aValue = statsPlayerName(a, nameStyle).toLowerCase();
            bValue = statsPlayerName(b, nameStyle).toLowerCase();
            break;
          case 'goals':
            aValue = a.goals;
            bValue = b.goals;
            break;
          case 'assists':
            aValue = a.assists;
            bValue = b.assists;
            break;
          case 'totalScore':
            aValue = a.totalScore;
            bValue = b.totalScore;
            break;
          case 'fpAwards':
            aValue = a.fpAwards ?? 0;
            bValue = b.fpAwards ?? 0;
            break;
          case 'gamesPlayed':
            aValue = a.gamesPlayed;
            bValue = b.gamesPlayed;
            break;
          case 'avgPoints':
            aValue = a.avgPoints;
            bValue = b.avgPoints;
            break;
        }

        // Apply direction
        if (typeof aValue === 'string' && typeof bValue === 'string') {
          return sortDirection === 'asc' ? aValue.localeCompare(bValue) : bValue.localeCompare(aValue);
        } else if (typeof aValue === 'number' && typeof bValue === 'number') {
          return sortDirection === 'asc' ? aValue - bValue : bValue - aValue;
        }
        return 0;
      });
    }

    return { stats: filteredAndSortedStats, gameIds: processedGameIds };
  }, [
    activeTab,
    includeFriendlies,
    localGameEvents,
    savedGames,
    availablePlayers,
    sortColumn,
    sortDirection,
    filterText,
    selectedSeasonIdFilter,
    selectedTournamentIdFilter,
    selectedTeamIdFilter,
    selectedSeriesIdFilter,
    selectedGameTypeFilter,
    selectedGenderFilter,
    selectedClubSeason,
    clubSeasonStartDate,
    clubSeasonEndDate,
    currentGameId,
    selectedPlayerIds,
    adjustments,
    playerPool,
    nameStyle,
  ]);

  // Calculate totals
  const totals = useMemo(() => {
    return playerStats.reduce(
      (acc, p) => {
        acc.gamesPlayed += p.gamesPlayed;
        acc.goals += p.goals;
        acc.assists += p.assists;
        acc.totalScore += p.totalScore;
        return acc;
      },
      { gamesPlayed: 0, goals: 0, assists: 0, totalScore: 0 }
    );
  }, [playerStats]);

  return {
    stats: playerStats,
    gameIds: processedGameIds,
    totals,
  };
}
