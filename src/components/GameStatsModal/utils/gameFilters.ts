/**
 * Shared game filtering utilities for GameStatsModal
 * Consolidates duplicated filtering logic across multiple files
 */

import { SavedGamesCollection } from '@/types';
import type { GameType, Gender } from '@/types/game';
import { StatsTab } from '../types';
import { getClubSeasonForDate } from '@/utils/clubSeason';
import { DEFAULT_CLUB_SEASON_START_DATE, DEFAULT_CLUB_SEASON_END_DATE } from '@/config/clubSeasonDefaults';
import { countsAsPlayed } from '@/utils/matchPlayedDefault';

/**
 * Filter options for game collection
 */
export interface GameFilterOptions {
  /**
   * Only include games that count as played (`countsAsPlayed`: full time, or
   * a clock that ran and stopped - never the isPlayed flag)
   * @default true
   */
  playedOnly?: boolean;

  /**
   * Team filter - 'all', 'legacy', or specific team ID
   */
  teamFilter?: string | 'all' | 'legacy';

  /**
   * Season filter - 'all' or specific season ID
   */
  seasonFilter?: string | 'all';

  /**
   * Tournament filter - 'all' or specific tournament ID
   */
  tournamentFilter?: string | 'all';

  /**
   * Series filter - 'all' or specific series ID (within tournament)
   */
  seriesFilter?: string | 'all';

  /**
   * Game type filter - 'all', 'soccer', or 'futsal'
   */
  gameTypeFilter?: GameType | 'all';

  /**
   * Gender filter - 'all', 'boys', or 'girls'
   */
  genderFilter?: Gender | 'all';

  /**
   * Active tab context - affects season/tournament filtering logic
   */
  activeTab?: StatsTab;

  /**
   * Include friendly (harjoitusottelut) games in the Overall / Player scopes.
   * Friendlies are excluded from competitive totals by default; this re-includes
   * them ONLY for overall/player (never for a specific season/tournament).
   * @default false
   */
  includeFriendlies?: boolean;

  /**
   * Club season filter - 'all' or specific season label (e.g., '24/25')
   */
  clubSeasonFilter?: string | 'all';

  /**
   * Club season start date template (ISO format, e.g., '2000-10-01')
   */
  clubSeasonStartDate?: string;

  /**
   * Club season end date template (ISO format, e.g., '2000-05-01')
   */
  clubSeasonEndDate?: string;
}

/**
 * Filters game IDs from a SavedGamesCollection based on provided criteria
 *
 * @param games - Collection of saved games
 * @param options - Filter options
 * @returns Array of filtered game IDs
 *
 * @example
 * // Get all played games for a specific team
 * const gameIds = filterGameIds(savedGames, {
 *   playedOnly: true,
 *   teamFilter: 'team_123'
 * });
 *
 * @example
 * // Get all season games (no tournaments)
 * const seasonGameIds = filterGameIds(savedGames, {
 *   playedOnly: true,
 *   activeTab: 'season',
 *   seasonFilter: 'all'
 * });
 */
export function filterGameIds(
  games: SavedGamesCollection | null,
  options: GameFilterOptions = {}
): string[] {
  const {
    playedOnly = true,
    teamFilter = 'all',
    seasonFilter,
    tournamentFilter,
    seriesFilter,
    gameTypeFilter = 'all',
    genderFilter = 'all',
    activeTab,
    includeFriendlies = false,
    clubSeasonFilter = 'all',
    clubSeasonStartDate = DEFAULT_CLUB_SEASON_START_DATE,
    clubSeasonEndDate = DEFAULT_CLUB_SEASON_END_DATE,
  } = options;

  if (!games) return [];

  // Get all game IDs
  let gameIds = Object.keys(games);

  // Filter by played status
  if (playedOnly) {
    gameIds = gameIds.filter(id => {
      const game = games[id];
      return !!game && countsAsPlayed(game);
    });
  }

  // Apply filters
  gameIds = gameIds.filter(gameId => {
    const game = games[gameId];
    if (!game) return false;

    // Team filter
    if (teamFilter !== 'all') {
      if (teamFilter === 'legacy') {
        // Legacy games have no teamId or empty teamId
        if ((game.teamId ?? '') !== '') return false;
      } else {
        // Specific team
        if (game.teamId !== teamFilter) return false;
      }
    }

    // Game type filter
    if (gameTypeFilter !== 'all') {
      const gameType = game.gameType || 'soccer'; // Default to soccer for legacy games
      if (gameType !== gameTypeFilter) return false;
    }

    // Gender filter
    if (genderFilter !== 'all') {
      // Games without gender set don't match specific gender filters
      if (game.gender !== genderFilter) return false;
    }

    // Club season filter (Vuosi - e.g., '24/25')
    if (clubSeasonFilter !== 'all') {
      if (!game.gameDate) return false;
      const gameSeason = getClubSeasonForDate(game.gameDate, clubSeasonStartDate, clubSeasonEndDate);
      if (gameSeason !== clubSeasonFilter) return false;
    }

    // Friendly-match handling (harjoitusottelut). Runs after the shared filters
    // (team/type/gender/club-season) so those still apply.
    const isFriendly = game.isFriendly === true;
    if (isFriendly) {
      // Season & Tournament are strictly competitive - a friendly never counts
      // there, even if it carries a season/tournament tag.
      if (activeTab === 'season' || activeTab === 'tournament') return false;
      // Overall & Player exclude friendlies unless the coach opts them in.
      if ((activeTab === 'overall' || activeTab === 'player') && !includeFriendlies) return false;
    }

    // Season filter (based on activeTab context)
    if (activeTab === 'season') {
      if (seasonFilter === 'all') {
        // Show all season games (must have seasonId, no tournament)
        const hasSeason = (game.seasonId ?? '') !== '';
        const hasTournament = (game.tournamentId ?? '') !== '';
        return hasSeason && !hasTournament;
      } else if (seasonFilter !== undefined) {
        // Show specific season only (exclude tournament games for consistency with stats)
        const hasTournament = (game.tournamentId ?? '') !== '';
        return game.seasonId === seasonFilter && !hasTournament;
      }
      // If on season tab but no seasonFilter or game has no season, exclude
      return false;
    }

    // Tournament filter (based on activeTab context)
    if (activeTab === 'tournament') {
      if (tournamentFilter === 'all') {
        // Show all tournament games (must have tournamentId, no season)
        const hasTournament = (game.tournamentId ?? '') !== '';
        const hasSeason = (game.seasonId ?? '') !== '';
        return hasTournament && !hasSeason;
      } else if (tournamentFilter !== undefined) {
        // Show specific tournament only (exclude season games for consistency with stats)
        const hasSeason = (game.seasonId ?? '') !== '';
        if (game.tournamentId !== tournamentFilter || hasSeason) return false;

        // Apply series filter if set (only when specific tournament selected)
        if (seriesFilter && seriesFilter !== 'all') {
          // Filter by specific series within this tournament
          return game.tournamentSeriesId === seriesFilter;
        }
        return true;
      }
      // If on tournament tab but no tournamentFilter or game has no tournament, exclude
      return false;
    }

    return true;
  });

  return gameIds;
}
