/**
 * Club Season Utilities
 *
 * Provides helper functions for calculating and managing club season periods.
 * Club seasons typically span calendar years (e.g., October 2024 - May 2025).
 */

import logger from '@/utils/logger';
import { DEFAULT_CLUB_SEASON_START_DATE, DEFAULT_CLUB_SEASON_END_DATE } from '@/config/clubSeasonDefaults';
import { countsAsPlayed, type PlayedFacts } from '@/utils/matchPlayedDefault';

/**
 * Parses a 2-digit year string to a full 4-digit year
 *
 * Assumes 00-99 maps to 2000-2099 (current century).
 * For 4-digit years (100+), returns as-is.
 *
 * @param shortYear - 2-digit year string (e.g., "24" for 2024)
 * @returns Full 4-digit year
 *
 * @remarks
 * TODO: After 2099, implement smart century detection based on current year
 * or make century configurable. Current implementation is sufficient through 2099.
 *
 * @example
 * parseSeasonYear("24") // Returns 2024
 * parseSeasonYear("99") // Returns 2099
 * parseSeasonYear("2024") // Returns 2024 (already 4-digit)
 */
function parseSeasonYear(shortYear: string): number {
  const year = parseInt(shortYear, 10);
  // Handle 2-digit years: 00-99 → 2000-2099
  // For years 100+, return as-is (already 4-digit)
  return year < 100 ? 2000 + year : year;
}


/**
 * The day before the club season starts - which is when the previous one ends.
 *
 * DERIVED, NEVER STORED. A club season is a cycle: it starts, it runs, and the
 * next one starting is what ends it. Keeping a separate end date created a gap
 * between the two that could not mean anything useful - and the shipped default
 * had exactly that, a 26-day hole (21 Oct to 14 Nov) where every match returned
 * 'off-season' and fell out of the season record entirely. Opening the settings
 * silently repaired it, because the UI derived the end even though the default
 * did not. A setting that fixes a data gap just by being looked at is a bug
 * wearing a form.
 *
 * Month and day only; the year in these strings is a template.
 */
export function clubSeasonEndFromStart(startDate: string): string {
  const [, monthStr, dayStr] = startDate.split('-');
  const month = parseInt(monthStr, 10);
  const day = parseInt(dayStr, 10);

  if (day > 1) return `2000-${String(month).padStart(2, '0')}-${String(day - 1).padStart(2, '0')}`;

  const prevMonth = month === 1 ? 12 : month - 1;
  // 28 for February: the template year is 2000, and a season boundary on 29
  // February would be a boundary that does not exist in three years out of four.
  const lastDay = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][prevMonth - 1];
  return `2000-${String(prevMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

/**
 * Determines the club season label for a given date.
 *
 * Examples (with startDate="2000-10-01", endDate="2000-05-01"):
 * - Nov 15, 2024 → "24/25" (in first half of season)
 * - Feb 20, 2025 → "24/25" (in second half of season)
 * - Jul 10, 2024 → "off-season" (outside season period)
 *
 * @param dateStr - ISO date string (YYYY-MM-DD format required) of the game date
 * @param startDate - Season start date (ISO format YYYY-MM-DD, year is template)
 * @param endDate - Season end date (ISO format YYYY-MM-DD, year is template)
 * @returns Season label (e.g., "24/25") or "off-season"
 *
 * @remarks
 * Returns "off-season" for invalid date formats to gracefully handle corrupted data.
 */
export function getClubSeasonForDate(
  dateStr: string,
  startDate: string = DEFAULT_CLUB_SEASON_START_DATE,
  // Accepted for callers that still pass one, and ignored: the end is the day
  // before the start, always. Nothing should compute it independently.
  _legacyEndDate?: string,
): string {
  const endDate = clubSeasonEndFromStart(startDate);
  // Validate ISO format (YYYY-MM-DD) to protect against corrupted data
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    // Log warning but don't throw - gracefully degrade to off-season
    logger.warn('[getClubSeasonForDate] Invalid date format (expected YYYY-MM-DD):', dateStr);
    return 'off-season';
  }

  // Force UTC interpretation to avoid timezone issues
  const date = new Date(dateStr + 'T00:00:00Z');
  // '2024-13-45' passes the format check above and is still not a date. This
  // used to reach 'off-season' by accident, through NaN failing every
  // comparison; now that the comparisons always resolve, corrupt input has to
  // be rejected on purpose or it would be handed a label built from NaN.
  if (Number.isNaN(date.getTime())) {
    logger.warn('[getClubSeasonForDate] Not a real date:', dateStr);
    return 'off-season';
  }
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1; // Convert 0-based to 1-based
  const day = date.getUTCDate();

  // Extract month and day from season dates (year is template, so we ignore it)
  const startMonth = parseInt(startDate.split('-')[1], 10);
  const startDay = parseInt(startDate.split('-')[2], 10);
  const endMonth = parseInt(endDate.split('-')[1], 10);
  const endDay = parseInt(endDate.split('-')[2], 10);

  // Helper to compare dates within a year (ignoring year)
  const isAfterOrEqual = (m1: number, d1: number, m2: number, d2: number): boolean => {
    return m1 > m2 || (m1 === m2 && d1 >= d2);
  };
  const isBeforeOrEqual = (m1: number, d1: number, m2: number, d2: number): boolean => {
    return m1 < m2 || (m1 === m2 && d1 <= d2);
  };

  if (startMonth < endMonth || (startMonth === endMonth && startDay <= endDay)) {
    // Season within same calendar year (e.g., Jan-Dec or Mar 15 - Nov 20)
    if (isAfterOrEqual(month, day, startMonth, startDay) && isBeforeOrEqual(month, day, endMonth, endDay)) {
      // Within season
      return `${year}`;
    }
    // Outside season
    return 'off-season';
  } else {
    // Season spans calendar years. ONE COMPARISON, against the boundary alone:
    // on or after it opens the new season, before it belongs to the outgoing
    // one, and there is no third case. Testing the end as well left a gap of
    // exactly one day every four years - 29 February, which the end cannot be
    // because a boundary on a date that exists three years in four is no
    // boundary at all. The end is the day before the start by definition, so
    // asking about it separately could only ever reintroduce the hole this
    // change removed.
    if (isAfterOrEqual(month, day, startMonth, startDay)) {
      // In first half of season (Oct-Dec 2024 → "24/25")
      const nextYear = year + 1;
      return `${year.toString().slice(2)}/${nextYear.toString().slice(2)}`;
    }
    // In second half of season (Jan-May 2025 → "24/25")
    const prevYear = year - 1;
    return `${prevYear.toString().slice(2)}/${year.toString().slice(2)}`;
  }
}

/**
 * Gets the full display label for a club season
 *
 * @param seasonLabel - Season label (e.g., "24/25" or "2024")
 * @param startDate - Season start date (ISO format, year is template)
 * @param endDate - Season end date (ISO format, year is template)
 * @returns Display label with date range (English month names)
 *
 * @remarks
 * **i18n Limitation**: This function returns English month names and "Off-Season".
 * For internationalized display in production UI, handle i18n at the component level:
 * - Display seasonLabel directly (e.g., "24/25") without translation
 * - For off-season, use the playerStats.offSeason translation key in the UI
 * - For month names in UI, use `t('months.january')`, `t('months.february')`, etc.
 *
 * This utility is primarily for testing, logging, or English-only contexts.
 * It is currently not used in production code.
 *
 * @example
 * getClubSeasonDisplayLabel("24/25", "2000-10-01", "2000-05-01") // "Oct 1, 2024 - May 1, 2025"
 * getClubSeasonDisplayLabel("2024", "2000-01-01", "2000-12-31") // "Jan 1 - Dec 31, 2024"
 * getClubSeasonDisplayLabel("off-season") // "Off-Season"
 */
export function getClubSeasonDisplayLabel(
  seasonLabel: string,
  startDate: string = DEFAULT_CLUB_SEASON_START_DATE,
  endDate: string = DEFAULT_CLUB_SEASON_END_DATE
): string {
  if (seasonLabel === 'off-season') {
    return 'Off-Season';
  }

  // Convert month numbers to short names
  const monthNames = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ];

  // Extract month and day from dates
  const startMonth = parseInt(startDate.split('-')[1], 10);
  const startDay = parseInt(startDate.split('-')[2], 10);
  const endMonth = parseInt(endDate.split('-')[1], 10);
  const endDay = parseInt(endDate.split('-')[2], 10);

  const startMonthName = monthNames[startMonth - 1];
  const endMonthName = monthNames[endMonth - 1];

  if (seasonLabel.includes('/')) {
    // Cross-year season (e.g., "24/25")
    const [startYear, endYear] = seasonLabel.split('/');
    return `${startMonthName} ${startDay}, ${parseSeasonYear(startYear)} - ${endMonthName} ${endDay}, ${parseSeasonYear(endYear)}`;
  } else {
    // Same-year season (e.g., "2024")
    return `${startMonthName} ${startDay} - ${endMonthName} ${endDay}, ${seasonLabel}`;
  }
}

/**
 * Extracts unique club seasons from a collection of games
 *
 * @param games - Collection of games with gameDate property
 * @param startDate - Season start date (ISO format, year is template)
 * @param endDate - Season end date (ISO format, year is template)
 * @returns Array of unique season labels, sorted newest first (excludes off-season)
 */
export function extractClubSeasonsFromGames(
  games: { gameDate?: string }[],
  startDate: string = DEFAULT_CLUB_SEASON_START_DATE,
  endDate: string = DEFAULT_CLUB_SEASON_END_DATE
): string[] {
  const seasons = new Set<string>();

  games.forEach(game => {
    if (game.gameDate) {
      const season = getClubSeasonForDate(game.gameDate, startDate, endDate);
      // Exclude off-season games from filter options
      // Users can still see off-season games by selecting "All Seasons"
      if (season !== 'off-season') {
        seasons.add(season);
      }
    }
  });

  // Sort seasons newest first
  return Array.from(seasons).sort((a, b) => {
    return b.localeCompare(a); // Reverse alphabetical for year labels
  });
}

/**
 * Filters games by club season
 *
 * @param games - Array of games to filter
 * @param seasonLabel - Season label to filter by, or 'all' for no filtering
 * @param startDate - Season start date (ISO format, year is template)
 * @param endDate - Season end date (ISO format, year is template)
 * @returns Filtered array of games
 *
 * @remarks
 * This is a utility function that provides reusable filtering logic for arrays of games.
 * Currently not used in production code (PlayerStatsView uses inline filtering for performance),
 * but available for future features or external consumption.
 *
 * Well-tested with 7 comprehensive test cases covering various scenarios.
 *
 * @example
 * const games = [
 *   { id: '1', gameDate: '2024-11-15' }, // 24/25 season
 *   { id: '2', gameDate: '2024-07-01' }, // off-season
 * ];
 * const filtered = filterGamesByClubSeason(games, '24/25', '2000-10-01', '2000-05-01');
 * // Returns: [{ id: '1', gameDate: '2024-11-15' }]
 */
export function filterGamesByClubSeason<T extends { gameDate?: string }>(
  games: T[],
  seasonLabel: string,
  startDate: string = DEFAULT_CLUB_SEASON_START_DATE,
  endDate: string = DEFAULT_CLUB_SEASON_END_DATE
): T[] {
  if (seasonLabel === 'all') {
    return games;
  }

  return games.filter(game => {
    if (!game.gameDate) return false;
    const gameSeason = getClubSeasonForDate(game.gameDate, startDate, endDate);
    return gameSeason === seasonLabel;
  });
}

/**
 * Gets the date range for a given club season label
 *
 * @param seasonLabel - Season label (e.g., "24/25")
 * @param startDate - Season start date template (ISO format, year is template)
 * @param endDate - Season end date template (ISO format, year is template)
 * @returns Object with startDate and endDate ISO strings, or null for invalid/off-season
 */
export function getClubSeasonDateRange(
  seasonLabel: string,
  startDate: string = DEFAULT_CLUB_SEASON_START_DATE,
  endDate: string = DEFAULT_CLUB_SEASON_END_DATE
): { startDate: string; endDate: string } | null {
  if (seasonLabel === 'off-season' || seasonLabel === 'all') {
    return null;
  }

  // Extract month and day from template dates
  const startMonth = parseInt(startDate.split('-')[1], 10);
  const startDay = parseInt(startDate.split('-')[2], 10);
  const endMonth = parseInt(endDate.split('-')[1], 10);
  const endDay = parseInt(endDate.split('-')[2], 10);

  if (seasonLabel.includes('/')) {
    // Cross-year season (e.g., "24/25")
    const [startYear, endYear] = seasonLabel.split('/');
    const fullStartYear = parseSeasonYear(startYear);
    const fullEndYear = parseSeasonYear(endYear);

    // Use UTC to avoid timezone issues
    const seasonStart = new Date(Date.UTC(fullStartYear, startMonth - 1, startDay));
    const seasonEnd = new Date(Date.UTC(fullEndYear, endMonth - 1, endDay));

    return {
      startDate: seasonStart.toISOString().split('T')[0],
      endDate: seasonEnd.toISOString().split('T')[0]
    };
  } else {
    // Same-year season (e.g., "2024")
    const year = parseInt(seasonLabel, 10);
    // Use UTC to avoid timezone issues
    const seasonStart = new Date(Date.UTC(year, startMonth - 1, startDay));
    const seasonEnd = new Date(Date.UTC(year, endMonth - 1, endDay));

    return {
      startDate: seasonStart.toISOString().split('T')[0],
      endDate: seasonEnd.toISOString().split('T')[0]
    };
  }
}

/**
 * Validates that season date strings are valid ISO dates and represent a valid season period
 *
 * @param startDate - Season start date (ISO format YYYY-MM-DD)
 * @param endDate - Season end date (ISO format YYYY-MM-DD)
 * @returns true if both dates are valid ISO dates and form a valid season, false otherwise
 *
 * @remarks
 * Use this validation before saving season settings to prevent invalid configurations.
 * Protects against user input errors or data corruption.
 *
 * Validation checks:
 * - ISO format (YYYY-MM-DD)
 * - Valid calendar dates (no Feb 30, etc.)
 * - Non-zero season length (start and end must differ in month or day)
 *
 * @example
 * validateSeasonDates('2000-10-01', '2000-05-01') // true (Oct 1 - May 1, valid cross-year)
 * validateSeasonDates('2000-01-01', '2000-12-31') // true (Jan 1 - Dec 31, valid same-year)
 * validateSeasonDates('2000-10-01', '2000-10-01') // false (zero-length season)
 * validateSeasonDates('2000-13-01', '2000-05-01') // false (invalid month)
 * validateSeasonDates('invalid', '2000-05-01') // false (invalid format)
 * validateSeasonDates('2000-02-30', '2000-05-01') // false (invalid day)
 */
export function validateSeasonDates(
  startDate: string,
  endDate: string
): boolean {
  // Check ISO format (YYYY-MM-DD)
  const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoDateRegex.test(startDate) || !isoDateRegex.test(endDate)) {
    return false;
  }

  // Check if dates are valid by parsing them
  const startParsed = new Date(startDate + 'T00:00:00Z');
  const endParsed = new Date(endDate + 'T00:00:00Z');

  // Check for invalid dates (NaN timestamp)
  if (isNaN(startParsed.getTime()) || isNaN(endParsed.getTime())) {
    return false;
  }

  // Check that parsed dates match input (catches invalid dates like Feb 30)
  if (
    startParsed.toISOString().split('T')[0] !== startDate ||
    endParsed.toISOString().split('T')[0] !== endDate
  ) {
    return false;
  }

  // Extract month and day (year is template, so we ignore it for season logic)
  const startMonth = parseInt(startDate.split('-')[1], 10);
  const startDay = parseInt(startDate.split('-')[2], 10);
  const endMonth = parseInt(endDate.split('-')[1], 10);
  const endDay = parseInt(endDate.split('-')[2], 10);

  // Prevent zero-length seasons: start and end must differ in month or day
  if (startMonth === endMonth && startDay === endDay) {
    return false;
  }

  return true;
}

/**
 * The club season a player's development view means by "Current season" (review
 * 5.11): that of the player's most recent RATED game, else the most recent played
 * game, else the most recent game. The newest game of all can be next season's
 * unplayed fixture, which left the end-of-season report empty.
 */
export function currentClubSeasonForPlayer(
  games: Array<PlayedFacts & { gameDate?: string; assessments?: Record<string, unknown> }>,
  playerId: string | null | undefined,
  clubSeasonStartDate?: string,
  clubSeasonEndDate?: string,
): string | null {
  const dated = games.filter((g) => g.gameDate);
  const latestOf = (list: typeof dated) =>
    list.length === 0 ? null : list.reduce((a, b) => ((a.gameDate as string) > (b.gameDate as string) ? a : b));
  const played = dated.filter(countsAsPlayed);
  // Played only: the report leaves out games marked not played, so a rating on one
  // must not pick the season either. (An assessment entry exists only once saved.)
  const rated = playerId ? played.filter((g) => g.assessments?.[playerId]) : [];
  const latest = latestOf(rated) ?? latestOf(played) ?? latestOf(dated);
  return latest ? getClubSeasonForDate(latest.gameDate as string, clubSeasonStartDate, clubSeasonEndDate) : null;
}

