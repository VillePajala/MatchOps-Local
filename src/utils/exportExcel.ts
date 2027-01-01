import * as XLSX from 'xlsx';
import { downloadBlob } from '@/utils/downloadBlob';
// Number and date formats here are deliberate (review 8.4): exported cells keep a
// '.' decimal point and the device's date format, which spreadsheet apps parse as
// values - unlike the in-app text, which follows the app language (localeFormat).
import {
  AppState,
  Player,
  PlayerStatRow,
  Season,
  Tournament,
  SavedGamesCollection,
  PlayerStatAdjustment,
} from '@/types';
import { formatTime } from './time';
import { isUntimedEvent, orderEventsByTime } from './goalTiming';
import { resolveGameResult } from '@/utils/gameResult';
import { countsAsPlayed } from '@/utils/matchPlayedDefault';
import { gameSquadForExport } from '@/utils/playerStats';
import { getSeasonDisplayName, getTournamentDisplayName } from '@/utils/entityDisplayNames';
import { adjustmentInScope, type AdjustmentScope } from '@/utils/adjustmentScope';
import { computeHeadToHead } from '@/utils/headToHead';
import { ASSESSMENT_METRICS } from '@/config/assessmentMetrics';
import { positionAbbrevKey } from '@/config/positions';
import { extraTimeGoals } from './matchStructure';
import { ageGroupLabel, knownGender } from '@/utils/ageGroupLabel';

/** The age group as the coach reads it (P12 / T12 in Finnish when the game or its competition has a gender). */
const gameAgeLabel = (game: AppState, seasons: Season[], tournaments: Tournament[]): string =>
  ageGroupLabel(
    game.ageGroup,
    knownGender(
      game,
      seasons.find((s) => s.id === game.seasonId),
      tournaments.find((t) => t.id === game.tournamentId),
    ),
  );

// Only export columns for metrics that actually have data, so a coach using a
// smaller template doesn't get empty columns for unused library metrics.
const presentMetricDefs = (
  assessments: Array<{ sliders: Record<string, number> }>,
): typeof ASSESSMENT_METRICS[number][] =>
  ASSESSMENT_METRICS.filter(({ id }) =>
    assessments.some((a) => typeof a.sliders[id] === 'number' && Number.isFinite(a.sliders[id])),
  );

/**
 * Translation function type for Excel exports
 * Compatible with i18next's t() function
 */
export type TranslationFn = (key: string, defaultValue?: string) => string;

/**
 * Create a TranslationFn wrapper from i18next's t function
 * Adapts the i18next signature to the simpler TranslationFn signature
 */
export const createTranslateFn = (
  t: (key: string, defaultValue?: string) => string
): TranslationFn => (key: string, defaultValue?: string) => t(key, defaultValue ?? key);

/**
 * Default translation function that returns the default value or key
 */
const defaultTranslate: TranslationFn = (key: string, defaultValue?: string) =>
  defaultValue || key;

/**
 * Sanitize filename to remove invalid characters and prevent issues
 *
 * @param filename - Raw filename string
 * @returns Sanitized filename safe for downloads
 */
const sanitizeFilename = (filename: string): string => {
  return filename
    // Normalize unicode characters (important for Finnish/international names)
    .normalize('NFD')
    // Remove combining diacritical marks
    .replace(/[\u0300-\u036f]/g, '')
    // Replace invalid filesystem characters with underscore
    .replace(/[^a-zA-Z0-9_\-. ]/g, '_')
    // Replace multiple underscores with single
    .replace(/_+/g, '_')
    // Trim underscores and spaces from edges
    .replace(/^[_\s]+|[_\s]+$/g, '')
    // Limit length to prevent filesystem issues (keep extension)
    .substring(0, 200);
};

/**
 * Utility to trigger a download of an Excel file
 */
const triggerDownload = (workbook: XLSX.WorkBook, filename: string): void => {
  try {
    const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([excelBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    downloadBlob(blob, sanitizeFilename(filename));
  } catch (error) {
    throw new Error('Failed to generate Excel file. Please try again.', { cause: error });
  }
};

/**
 * Generate timestamp for filenames
 */
const getTimestamp = (): string => {
  const now = new Date();
  return `${now.getFullYear()}${(now.getMonth() + 1).toString().padStart(2, '0')}${now
    .getDate()
    .toString()
    .padStart(2, '0')}_${now.getHours().toString().padStart(2, '0')}${now
    .getMinutes()
    .toString()
    .padStart(2, '0')}${now.getSeconds().toString().padStart(2, '0')}`;
};

/**
 * Force text formatting on a column to prevent Excel auto-formatting
 * (e.g., converting "2017" to a number/date)
 *
 * @param sheet - The worksheet to modify
 * @param columnName - The header name of the column to format as text
 */
const setColumnAsText = (sheet: XLSX.WorkSheet, columnName: string): void => {
  const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');

  // Find the column index for the given header name
  let colIndex = -1;
  for (let col = range.s.c; col <= range.e.c; col++) {
    const cellAddress = XLSX.utils.encode_cell({ r: 0, c: col });
    const cell = sheet[cellAddress];
    if (cell && cell.v === columnName) {
      colIndex = col;
      break;
    }
  }

  if (colIndex === -1) return; // Column not found

  // Set all cells in that column (except header) to text format
  for (let row = range.s.r + 1; row <= range.e.r; row++) {
    const cellAddress = XLSX.utils.encode_cell({ r: row, c: colIndex });
    const cell = sheet[cellAddress];
    if (cell) {
      cell.t = 's'; // Force string type
      cell.z = '@'; // Text format
    }
  }
};

/**
 * Calculate Win/Loss/Tie record from games
 */
const calculateRecord = (
  games: SavedGamesCollection
): { wins: number; losses: number; ties: number } => {
  let wins = 0;
  let losses = 0;
  let ties = 0;

  Object.values(games).forEach((game) => {
    // Only games that count as played (full time, or a clock that ran).
    if (!countsAsPlayed(game)) return;

    const wld = resolveGameResult(game);
    if (wld === 'W') wins++;
    else if (wld === 'L') losses++;
    else ties++;
  });

  return { wins, losses, ties };
};

/**
 * Export a single game to Excel with multiple sheets
 *
 * Generates an Excel workbook with the following sheets:
 * - Player Stats: Goals, assists, points for all players in the game
 * - Events: Timeline of goals and opponent goals
 * - Game Info: Metadata (date, location, scores, settings)
 * - Assessments: Player performance ratings (if available)
 * - Substitution Intervals: Period timing data (if available)
 *
 * @param gameId - Unique identifier for the game
 * @param game - Complete game state containing all game data
 * @param players - All players in the roster for name lookups
 * @param seasons - All seasons for season name resolution (optional)
 * @param tournaments - All tournaments for tournament name resolution (optional)
 * @throws {Error} If Excel generation or download fails
 */
/** Excel-only switches. `includeAssessments` false means no ratings sheet, even for old data. The app passes true (ratings already recorded stay in exports while the feature is hidden, 2026-11); the sheet still appears only when rating data exists. */
export interface ExcelExportOptions {
  includeAssessments?: boolean;
  /** Player export: the filters on screen (team, club season, game type, gender), so
   *  the external games counted are the ones the player view counts (review 5.6). */
  adjustmentScope?: AdjustmentScope;
}

export const exportCurrentGameExcel = (
  gameId: string,
  game: AppState,
  players: Player[],
  seasons: Season[] = [],
  tournaments: Tournament[] = [],
  translate: TranslationFn = defaultTranslate,
  options: ExcelExportOptions = {}
): void => {
  try {
    const workbook = XLSX.utils.book_new();

  // Translation keys for common values
  const yes = translate('export.yes', 'Yes');
  const no = translate('export.no', 'No');

  const seasonName = game.seasonId ? seasons.find((s) => s.id === game.seasonId)?.name : '';
  const tournamentName = game.tournamentId
    ? tournaments.find((t) => t.id === game.tournamentId)?.name
    : '';

  // Sheet 1: Player Stats
  const selectedPlayers = gameSquadForExport(game, players);

  // Store translated keys as constants for type-safe sorting
  const pointsKey = translate('export.points', 'Points');
  const goalsKey = translate('export.goals', 'Goals');

  const playerStats = selectedPlayers
    .map((p) => {
      const goals = game.gameEvents.filter((e) => e.type === 'goal' && e.scorerId === p.id).length;
      const assists = game.gameEvents.filter((e) => e.type === 'goal' && e.assisterId === p.id).length;
      const totalScore = goals + assists;
      return {
        [translate('export.player', 'Player')]: p.name,
        [translate('export.jerseyNumber', 'Jersey #')]: p.jerseyNumber || '',
        [translate('export.nickname', 'Nickname')]: p.nickname || '',
        [goalsKey]: goals,
        [translate('export.assists', 'Assists')]: assists,
        [pointsKey]: totalScore,
        [translate('export.fairPlay', 'Fair Play')]: p.receivedFairPlayCard ? yes : no,
        [translate('export.goalie', 'Goalie')]: p.isGoalie ? yes : no,
        [translate('export.notes', 'Notes')]: p.notes || '',
      };
    })
    .sort((a, b) => {
      const pointDiff = (b[pointsKey] as number) - (a[pointsKey] as number);
      const goalDiff = (b[goalsKey] as number) - (a[goalsKey] as number);
      return pointDiff || goalDiff;
    });

  const notesHeader = translate('export.notes', 'Notes');
  const playerStatsSheet = XLSX.utils.json_to_sheet(playerStats);
  setColumnAsText(playerStatsSheet, notesHeader);
  XLSX.utils.book_append_sheet(workbook, playerStatsSheet, translate('export.sheetPlayerStats', 'Player Stats'));

  // Sheet 2: Events
  const sortedEvents = orderEventsByTime(game.gameEvents.filter((e) => e.type === 'goal' || e.type === 'opponentGoal'));
  const eventData = sortedEvents.map((event) => ({
    // A goal recorded afterwards has no minute: an empty cell, never "00:00".
    [translate('export.time', 'Time')]: isUntimedEvent(event) ? '' : formatTime(event.time),
    [translate('export.type', 'Type')]: event.type === 'goal' ? translate('export.goal', 'Goal') : translate('export.opponentGoal', 'Opponent Goal'),
    [translate('export.scorer', 'Scorer')]:
      event.type === 'goal'
        ? selectedPlayers.find((p) => p.id === event.scorerId)?.name || event.scorerId || translate('export.unknownScorer', 'Unknown')
        : game.opponentName || translate('export.opponent', 'Opponent'),
    [translate('export.assister', 'Assister')]:
      event.type === 'goal' && event.assisterId
        ? selectedPlayers.find((p) => p.id === event.assisterId)?.name || event.assisterId || ''
        : '',
  }));

  const eventsSheet = eventData.length > 0
    ? XLSX.utils.json_to_sheet(eventData)
    : XLSX.utils.json_to_sheet([{ [translate('export.message', 'Message')]: translate('export.noGoalsLogged', 'No goals logged') }]);
  XLSX.utils.book_append_sheet(workbook, eventsSheet, translate('export.sheetEvents', 'Events'));

  // Sheet 3: Game Info
  const isHome = game.homeOrAway === 'home';
  const ourScore = isHome ? game.homeScore : game.awayScore;
  const theirScore = isHome ? game.awayScore : game.homeScore;
  let result = translate('export.notStarted', 'Not Started');
  if (countsAsPlayed(game)) {
    const wld = resolveGameResult(game);
    if (wld === 'W') result = translate('export.win', 'Win');
    else if (wld === 'L') result = translate('export.loss', 'Loss');
    else result = translate('export.tie', 'Tie');
  }

  // The match clock, not the sum of the sub intervals (review 4.34): those only cover
  // up to the last confirmed substitution, so a game with no confirmed subs read 00:00.
  // An older saved game without a clock value falls back to the interval sum it used
  // to report.
  const clockSeconds = Math.max(0, Math.floor(game.timeElapsedInSeconds ?? 0));
  const totalDuration = clockSeconds > 0
    ? clockSeconds
    : (game.completedIntervalDurations || []).reduce((sum, log) => sum + log.duration, 0);

  const fieldLabel = translate('export.field', 'Field');
  const valueLabel = translate('export.value', 'Value');
  const extraScore = extraTimeGoals(game, game.gameEvents ?? [], { us: ourScore, them: theirScore });
  const gameInfo = [
    { [fieldLabel]: translate('export.gameId', 'Game ID'), [valueLabel]: gameId },
    { [fieldLabel]: translate('export.gameDate', 'Game Date'), [valueLabel]: game.gameDate },
    { [fieldLabel]: translate('export.gameTime', 'Game Time'), [valueLabel]: game.gameTime || '' },
    { [fieldLabel]: translate('export.location', 'Location'), [valueLabel]: game.gameLocation || '' },
    { [fieldLabel]: translate('export.homeTeam', 'Home Team'), [valueLabel]: game.teamName },
    { [fieldLabel]: translate('export.awayTeam', 'Away Team'), [valueLabel]: game.opponentName },
    { [fieldLabel]: translate('export.homeScore', 'Home Score'), [valueLabel]: game.homeScore },
    { [fieldLabel]: translate('export.awayScore', 'Away Score'), [valueLabel]: game.awayScore },
    { [fieldLabel]: translate('export.wePlayedAs', 'We Played As'), [valueLabel]: game.homeOrAway },
    { [fieldLabel]: translate('export.result', 'Result'), [valueLabel]: result },
    { [fieldLabel]: translate('export.goalDifference', 'Goal Difference'), [valueLabel]: ourScore - theirScore },
    { [fieldLabel]: translate('export.season', 'Season'), [valueLabel]: seasonName || game.seasonId || translate('export.none', 'None') },
    { [fieldLabel]: translate('export.tournament', 'Tournament'), [valueLabel]: tournamentName || game.tournamentId || translate('export.none', 'None') },
    { [fieldLabel]: translate('export.tournamentLevel', 'Tournament Level'), [valueLabel]: game.tournamentLevel || '' },
    { [fieldLabel]: translate('export.ageGroup', 'Age Group'), [valueLabel]: gameAgeLabel(game, seasons, tournaments) },
    { [fieldLabel]: translate('export.demandFactor', 'Demand Factor'), [valueLabel]: game.demandFactor || '' },
    { [fieldLabel]: translate('export.teamId', 'Team ID'), [valueLabel]: game.teamId || '' },
    { [fieldLabel]: translate('export.gameStatus', 'Game Status'), [valueLabel]: game.gameStatus },
    { [fieldLabel]: translate('export.isPlayed', 'Is Played'), [valueLabel]: game.isPlayed ? yes : no },
    { [fieldLabel]: '', [valueLabel]: '' },
    { [fieldLabel]: translate('export.gameSettings', 'Match details'), [valueLabel]: '' },
    { [fieldLabel]: translate('export.numberOfPeriods', 'Number of Periods'), [valueLabel]: game.numberOfPeriods },
    { [fieldLabel]: translate('export.periodDuration', 'Period Duration (min)'), [valueLabel]: game.periodDurationMinutes },
    // Extra time (review 11.1): only for a game that had it, with its own score.
    ...(extraScore ? [
      { [fieldLabel]: translate('export.extraTime', 'Extra Time'), [valueLabel]: `${game.extraTimePeriods} x ${game.extraTimeMinutes} min` },
      { [fieldLabel]: translate('export.extraTimeScore', 'Extra Time Score'), [valueLabel]: game.homeOrAway === 'home' ? `${extraScore.us}-${extraScore.them}` : `${extraScore.them}-${extraScore.us}` },
    ] : []),
    { [fieldLabel]: translate('export.substitutionInterval', 'Substitution Interval (min)'), [valueLabel]: game.subIntervalMinutes ?? '' },
    { [fieldLabel]: translate('export.currentPeriod', 'Current Period'), [valueLabel]: game.currentPeriod },
    { [fieldLabel]: translate('export.totalGameDuration', 'Total Game Duration'), [valueLabel]: formatTime(totalDuration) },
    { [fieldLabel]: '', [valueLabel]: '' },
    { [fieldLabel]: translate('export.notes', 'Notes'), [valueLabel]: game.gameNotes || '' },
  ];

  const gameInfoSheet = XLSX.utils.json_to_sheet(gameInfo);
  XLSX.utils.book_append_sheet(workbook, gameInfoSheet, translate('export.sheetGameInfo', 'Game Info'));

  // Sheet 4: Assessments (if available and the feature is on)
  const includeAssessments = options.includeAssessments ?? true;
  if (includeAssessments && game.assessments && Object.keys(game.assessments).length > 0) {
    const assessedPlayers = selectedPlayers.filter((p) => game.assessments && game.assessments[p.id]);
    const presentDefs = presentMetricDefs(assessedPlayers.map((p) => game.assessments![p.id]));
    const assessmentData = assessedPlayers
      .map((p) => {
        const assessment = game.assessments![p.id];
        return {
          [translate('export.player', 'Player')]: p.name,
          [translate('export.overall', 'Overall')]: assessment.overall,
          ...Object.fromEntries(
            presentDefs.map(({ id }) => [
              translate(`assessmentMetrics.${id}`, id),
              assessment.sliders[id] ?? '',
            ]),
          ),
          [translate('export.notes', 'Notes')]: assessment.notes || '',
          [translate('export.assessmentDate', 'Assessment Date')]: new Date(assessment.createdAt).toLocaleString(),
          [translate('export.assessedBy', 'Assessed By')]: assessment.createdBy || '',
        };
      });

    if (assessmentData.length > 0) {
      const assessmentSheet = XLSX.utils.json_to_sheet(assessmentData);
      setColumnAsText(assessmentSheet, notesHeader);
      XLSX.utils.book_append_sheet(workbook, assessmentSheet, translate('export.sheetAssessments', 'Assessments'));
    }
  }

  // Sheet 5: Substitution Intervals
  const intervals = game.completedIntervalDurations || [];
  if (intervals.length > 0) {
    const intervalData = intervals
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((log) => ({
        [translate('export.period', 'Period')]: log.period,
        [translate('export.duration', 'Duration (mm:ss)')]: formatTime(log.duration),
        // The match-clock time of the substitution (elapsed seconds), not a date:
        // `new Date(seconds)` printed 1970 (review 4.34).
        [translate('export.timestamp', 'Timestamp')]: formatTime(log.timestamp),
      }));

    const intervalsSheet = XLSX.utils.json_to_sheet(intervalData);
    XLSX.utils.book_append_sheet(workbook, intervalsSheet, translate('export.sheetSubstitutionIntervals', 'Substitution Intervals'));
  }

    const filename = `MatchOps_Game_${gameId}_${getTimestamp()}.xlsx`;
    triggerDownload(workbook, filename);
  } catch (error) {
    throw new Error('Failed to export game to Excel. Please try again.', { cause: error });
  }
};

/**
 * Export aggregate stats to Excel with multiple sheets
 *
 * Generates an Excel workbook with the following sheets:
 * - Player Stats Summary: Aggregated goals, assists, points per player
 * - Team Performance: Win/loss record, goals for/against
 * - Game Details: List of all games with scores and metadata
 * - Season Breakdown: Stats grouped by season (if multiple seasons)
 * - Tournament Breakdown: Stats grouped by tournament (if multiple tournaments)
 * - Assessments Summary: Average player ratings across all games (if available)
 * - External Games: Non-MatchOps games added manually (if any)
 *
 * @param games - Collection of all games to aggregate
 * @param aggregateStats - Pre-calculated player statistics
 * @param seasons - All seasons for season name resolution (optional)
 * @param tournaments - All tournaments for tournament name resolution (optional)
 * @param externalAdjustments - External game adjustments to include (optional)
 * @param contextType - Type of export context: 'season', 'tournament', or 'overall' (optional)
 * @param contextId - ID of season/tournament if contextType is specified (optional)
 * @throws {Error} If Excel generation or download fails
 */
export const exportAggregateExcel = (
  games: SavedGamesCollection,
  aggregateStats: PlayerStatRow[],
  seasons: Season[] = [],
  tournaments: Tournament[] = [],
  externalAdjustments: PlayerStatAdjustment[] = [],
  contextType?: 'season' | 'tournament' | 'overall',
  contextId?: string,
  translate: TranslationFn = defaultTranslate,
  options: ExcelExportOptions = {}
): void => {
  try {
    const workbook = XLSX.utils.book_new();
  const yes = translate('export.yes', 'Yes');
  const no = translate('export.no', 'No');
  const notesHeader = translate('export.notes', 'Notes');

  // Sheet 1: Player Stats Summary
  // Include zero rows when there are no games in the dataset (e.g., team filter with no games)
  const includeZeroRows = Object.keys(games || {}).length === 0 || (aggregateStats.length > 0 && aggregateStats.every(p => (p.gamesPlayed || 0) === 0));
  const playerSummary = aggregateStats
    .filter((player) => includeZeroRows ? true : player.gamesPlayed > 0)
    .map((player) => ({
      [translate('export.player', 'Player')]: player.name,
      [translate('export.jerseyNumber', 'Jersey #')]: player.jerseyNumber || '',
      [translate('export.nickname', 'Nickname')]: player.nickname || '',
      [translate('export.gamesPlayed', 'Games Played')]: player.gamesPlayed,
      [translate('export.goals', 'Goals')]: player.goals,
      [translate('export.assists', 'Assists')]: player.assists,
      [translate('export.points', 'Points')]: player.totalScore,
      [translate('export.avgPointsPerGame', 'Avg Points/Game')]: player.avgPoints.toFixed(2),
      [translate('export.fairPlayAwards', 'Fair Play Awards')]: player.fpAwards ?? 0,
      [translate('export.goalie', 'Goalie')]: player.isGoalie ? yes : no,
      [notesHeader]: player.notes || '',
    }));

  const summarySheet = XLSX.utils.json_to_sheet(playerSummary);
  setColumnAsText(summarySheet, notesHeader);
  XLSX.utils.book_append_sheet(workbook, summarySheet, translate('export.sheetPlayerStatsSummary', 'Player Stats Summary'));

  // Sheet 2: Team Performance
  const gameArray = Object.values(games);
  const record = calculateRecord(games);
  const totalGames = record.wins + record.losses + record.ties;
  const winPct = totalGames > 0 ? ((record.wins / totalGames) * 100).toFixed(1) : '0.0';

  let goalsFor = 0;
  let goalsAgainst = 0;

  gameArray.forEach((game) => {
    const isHome = game.homeOrAway === 'home';
    goalsFor += isHome ? game.homeScore : game.awayScore;
    goalsAgainst += isHome ? game.awayScore : game.homeScore;
  });

  const goalDiff = goalsFor - goalsAgainst;
  const avgGoalsFor = totalGames > 0 ? (goalsFor / totalGames).toFixed(2) : '0.00';
  const avgGoalsAgainst = totalGames > 0 ? (goalsAgainst / totalGames).toFixed(2) : '0.00';

  const metricLabel = translate('export.metric', 'Metric');
  const valueLabel = translate('export.value', 'Value');
  const performanceData = [
    { [metricLabel]: translate('export.gamesPlayed', 'Games Played'), [valueLabel]: totalGames },
    { [metricLabel]: translate('export.wins', 'Wins'), [valueLabel]: record.wins },
    { [metricLabel]: translate('export.losses', 'Losses'), [valueLabel]: record.losses },
    { [metricLabel]: translate('export.ties', 'Ties'), [valueLabel]: record.ties },
    { [metricLabel]: translate('export.winPercentage', 'Win Percentage'), [valueLabel]: `${winPct}%` },
    { [metricLabel]: translate('export.goalsFor', 'Goals For'), [valueLabel]: goalsFor },
    { [metricLabel]: translate('export.goalsAgainst', 'Goals Against'), [valueLabel]: goalsAgainst },
    { [metricLabel]: translate('export.goalDifference', 'Goal Difference'), [valueLabel]: goalDiff > 0 ? `+${goalDiff}` : goalDiff },
    { [metricLabel]: translate('export.avgGoalsForPerGame', 'Avg Goals For/Game'), [valueLabel]: avgGoalsFor },
    { [metricLabel]: translate('export.avgGoalsAgainstPerGame', 'Avg Goals Against/Game'), [valueLabel]: avgGoalsAgainst },
  ];

  const performanceSheet = XLSX.utils.json_to_sheet(performanceData);
  XLSX.utils.book_append_sheet(workbook, performanceSheet, translate('export.sheetTeamPerformance', 'Team Performance'));

  // Sheet 3: Game Details
  const gameDetails = Object.entries(games).map(([id, game]) => {
    const isHome = game.homeOrAway === 'home';
    const ourScore = isHome ? game.homeScore : game.awayScore;
    const theirScore = isHome ? game.awayScore : game.homeScore;
    let result = '';
    const wld = resolveGameResult(game);
    if (wld === 'W') result = translate('export.winShort', 'W');
    else if (wld === 'L') result = translate('export.lossShort', 'L');
    else result = translate('export.tieShort', 'D');

    const seasonName = game.seasonId ? seasons.find((s) => s.id === game.seasonId)?.name : '';
    const tournamentName = game.tournamentId
      ? tournaments.find((tr) => tr.id === game.tournamentId)?.name
      : '';

    return {
      [translate('export.gameId', 'Game ID')]: id,
      [translate('export.date', 'Date')]: game.gameDate,
      [translate('export.time', 'Time')]: game.gameTime || '',
      [translate('export.location', 'Location')]: game.gameLocation || '',
      [translate('export.homeTeam', 'Home Team')]: game.teamName,
      [translate('export.awayTeam', 'Away Team')]: game.opponentName,
      [translate('export.homeScore', 'Home Score')]: game.homeScore,
      [translate('export.awayScore', 'Away Score')]: game.awayScore,
      [translate('export.wePlayed', 'We Played')]: game.homeOrAway,
      [translate('export.result', 'Result')]: result,
      [translate('export.goalDiff', 'Goal Diff')]: ourScore - theirScore,
      [translate('export.season', 'Season')]: seasonName || game.seasonId || '',
      [translate('export.tournament', 'Tournament')]: tournamentName || game.tournamentId || '',
      [translate('export.tournamentLevel', 'Tournament Level')]: game.tournamentLevel || '',
      [translate('export.ageGroup', 'Age Group')]: gameAgeLabel(game, seasons, tournaments),
      [translate('export.demandFactor', 'Demand Factor')]: game.demandFactor || '',
      [translate('export.teamId', 'Team ID')]: game.teamId || '',
      [notesHeader]: game.gameNotes || '',
    };
  });

  const gamesSheet = XLSX.utils.json_to_sheet(gameDetails);
  setColumnAsText(gamesSheet, notesHeader);
  XLSX.utils.book_append_sheet(workbook, gamesSheet, translate('export.sheetGameDetails', 'Game Details'));

  // Sheet 4: Season Breakdown (if we have multiple seasons in dataset)
  // Include both player stats (goals/assists) and team stats (wins/losses/ties, goals for/against)
  const seasonLabels = new Map<string, string>();
  const seasonMap = new Map<string, {
    games: number; goals: number; assists: number; points: number;
    wins: number; losses: number; ties: number; goalsFor: number; goalsAgainst: number;
  }>();

  gameArray.forEach((game) => {
    if (!game.seasonId) return;
    const season = seasons.find((s) => s.id === game.seasonId);
    if (!season) return;

    // Keyed by id, labelled with the display name (review 5.5): two seasons sharing a
    // name (Aluesarja 24/25 and 25/26) were added together into one row.
    const key = season.id;
    seasonLabels.set(key, getSeasonDisplayName(season));
    if (!seasonMap.has(key)) {
      seasonMap.set(key, { games: 0, goals: 0, assists: 0, points: 0, wins: 0, losses: 0, ties: 0, goalsFor: 0, goalsAgainst: 0 });
    }

    const stats = seasonMap.get(key)!;
    stats.games++;

    // Calculate team stats (wins/losses/ties, goals for/against)
    const isHome = game.homeOrAway === 'home';
    const ourScore = isHome ? game.homeScore : game.awayScore;
    const theirScore = isHome ? game.awayScore : game.homeScore;
    stats.goalsFor += ourScore;
    stats.goalsAgainst += theirScore;
    const wld = resolveGameResult(game);
    if (wld === 'W') stats.wins++;
    else if (wld === 'L') stats.losses++;
    else stats.ties++;

    // Calculate player stats (goals/assists from events)
    game.gameEvents
      .filter((e) => e.type === 'goal')
      .forEach((e) => {
        if (e.scorerId) stats.goals++;
        if (e.assisterId) stats.assists++;
      });
    stats.points = stats.goals + stats.assists;
  });

  if (seasonMap.size > 0) {
    const seasonBreakdown = Array.from(seasonMap.entries()).map(([id, stats]) => {
      const name = seasonLabels.get(id) ?? id;
      const winPct = stats.games > 0 ? ((stats.wins / stats.games) * 100).toFixed(1) : '0.0';
      const goalDiff = stats.goalsFor - stats.goalsAgainst;
      return {
        [translate('export.season', 'Season')]: name,
        [translate('export.gamesPlayed', 'Games Played')]: stats.games,
        [translate('export.record', 'Record (W-D-L)')]: `${stats.wins}-${stats.ties}-${stats.losses}`,
        [translate('export.winPercentage', 'Win %')]: `${winPct}%`,
        [translate('export.goalsFor', 'Goals For')]: stats.goalsFor,
        [translate('export.goalsAgainst', 'Goals Against')]: stats.goalsAgainst,
        [translate('export.goalDifference', 'Goal Diff')]: goalDiff > 0 ? `+${goalDiff}` : goalDiff,
        [translate('export.goals', 'Scored Goals')]: stats.goals,
        [translate('export.assists', 'Assists')]: stats.assists,
        [translate('export.points', 'Points')]: stats.points,
      };
    });

    const seasonSheet = XLSX.utils.json_to_sheet(seasonBreakdown);
    XLSX.utils.book_append_sheet(workbook, seasonSheet, translate('export.sheetSeasonBreakdown', 'Season Breakdown'));
  }

  /*
   * Opponent Breakdown.
   *
   * GROUPED, which is the whole point. A column of raw opponentName strings
   * would put "LAUTP/Sininen" and "Lautp / Sininen" on separate rows and hand
   * the coach a spreadsheet that quietly lies - the same split the app now
   * prevents. computeHeadToHead groups by the same normalised key used
   * everywhere else, so one team is one row here too.
   *
   * Below two opponents it is omitted: a one-row breakdown restates the Team
   * Performance sheet.
   */
  const opponentRows = computeHeadToHead(gameArray);
  if (opponentRows.length > 1) {
    const opponentBreakdown = opponentRows.map((row) => {
      const winPct =
        row.gamesPlayed > 0 ? ((row.wins / row.gamesPlayed) * 100).toFixed(1) : '0.0';
      return {
        [translate('export.opponent', 'Opponent')]: row.opponent,
        [translate('export.gamesPlayed', 'Games Played')]: row.gamesPlayed,
        [translate('export.record', 'Record (W-D-L)')]: `${row.wins}-${row.ties}-${row.losses}`,
        [translate('export.winPercentage', 'Win %')]: `${winPct}%`,
        [translate('export.goalsFor', 'Goals For')]: row.goalsFor,
        [translate('export.goalsAgainst', 'Goals Against')]: row.goalsAgainst,
        [translate('export.goalDifference', 'Goal Diff')]:
          row.goalDifference > 0 ? `+${row.goalDifference}` : row.goalDifference,
      };
    });
    const opponentSheet = XLSX.utils.json_to_sheet(opponentBreakdown);
    XLSX.utils.book_append_sheet(
      workbook,
      opponentSheet,
      translate('export.sheetOpponentBreakdown', 'Opponent Breakdown'),
    );
  }

  // Sheet 5: Tournament Breakdown (if we have multiple tournaments in dataset)
  // Include both player stats (goals/assists) and team stats (wins/losses/ties, goals for/against)
  const tournamentLabels = new Map<string, string>();
  const tournamentMap = new Map<string, {
    games: number; goals: number; assists: number; points: number;
    wins: number; losses: number; ties: number; goalsFor: number; goalsAgainst: number;
  }>();

  gameArray.forEach((game) => {
    if (!game.tournamentId) return;
    const tournament = tournaments.find((t) => t.id === game.tournamentId);
    if (!tournament) return;

    const key = tournament.id; // by id, labelled with the display name (review 5.5)
    tournamentLabels.set(key, getTournamentDisplayName(tournament));
    if (!tournamentMap.has(key)) {
      tournamentMap.set(key, { games: 0, goals: 0, assists: 0, points: 0, wins: 0, losses: 0, ties: 0, goalsFor: 0, goalsAgainst: 0 });
    }

    const stats = tournamentMap.get(key)!;
    stats.games++;

    // Calculate team stats (wins/losses/ties, goals for/against)
    const isHome = game.homeOrAway === 'home';
    const ourScore = isHome ? game.homeScore : game.awayScore;
    const theirScore = isHome ? game.awayScore : game.homeScore;
    stats.goalsFor += ourScore;
    stats.goalsAgainst += theirScore;
    const wld = resolveGameResult(game);
    if (wld === 'W') stats.wins++;
    else if (wld === 'L') stats.losses++;
    else stats.ties++;

    // Calculate player stats (goals/assists from events)
    game.gameEvents
      .filter((e) => e.type === 'goal')
      .forEach((e) => {
        if (e.scorerId) stats.goals++;
        if (e.assisterId) stats.assists++;
      });
    stats.points = stats.goals + stats.assists;
  });

  if (tournamentMap.size > 0) {
    const tournamentBreakdown = Array.from(tournamentMap.entries()).map(([id, stats]) => {
      const name = tournamentLabels.get(id) ?? id;
      const winPct = stats.games > 0 ? ((stats.wins / stats.games) * 100).toFixed(1) : '0.0';
      const goalDiff = stats.goalsFor - stats.goalsAgainst;
      return {
        [translate('export.tournament', 'Tournament')]: name,
        [translate('export.gamesPlayed', 'Games Played')]: stats.games,
        [translate('export.record', 'Record (W-D-L)')]: `${stats.wins}-${stats.ties}-${stats.losses}`,
        [translate('export.winPercentage', 'Win %')]: `${winPct}%`,
        [translate('export.goalsFor', 'Goals For')]: stats.goalsFor,
        [translate('export.goalsAgainst', 'Goals Against')]: stats.goalsAgainst,
        [translate('export.goalDifference', 'Goal Diff')]: goalDiff > 0 ? `+${goalDiff}` : goalDiff,
        [translate('export.goals', 'Scored Goals')]: stats.goals,
        [translate('export.assists', 'Assists')]: stats.assists,
        [translate('export.points', 'Points')]: stats.points,
      };
    });

    const tournamentSheet = XLSX.utils.json_to_sheet(tournamentBreakdown);
    XLSX.utils.book_append_sheet(workbook, tournamentSheet, translate('export.sheetTournamentBreakdown', 'Tournament Breakdown'));
  }

  // Sheet 6: Assessments Summary (average ratings per player across all games)
  const assessmentMap = new Map<string, {
    name: string;
    count: number;
    overall: number;
    metricTotals: Record<string, number>;
    metricCounts: Record<string, number>;
  }>();

  gameArray.forEach((game) => {
    if (!game.assessments) return;
    Object.entries(game.assessments).forEach(([playerId, assessment]) => {
      const player = aggregateStats.find((p) => p.id === playerId);
      if (!player) return;

      if (!assessmentMap.has(playerId)) {
        assessmentMap.set(playerId, {
          name: player.name,
          count: 0,
          overall: 0,
          metricTotals: {},
          metricCounts: {},
        });
      }

      const stats = assessmentMap.get(playerId)!;
      stats.count++;
      stats.overall += assessment.overall;
      // Sum per metric, skipping values absent on a given assessment (older
      // rows, or a metric the coach did not observe).
      ASSESSMENT_METRICS.forEach(({ id }) => {
        const v = assessment.sliders[id];
        if (typeof v === 'number' && Number.isFinite(v)) {
          stats.metricTotals[id] = (stats.metricTotals[id] ?? 0) + v;
          stats.metricCounts[id] = (stats.metricCounts[id] ?? 0) + 1;
        }
      });
    });
  });

  if ((options.includeAssessments ?? true) && assessmentMap.size > 0) {
    const summaryPresentDefs = ASSESSMENT_METRICS.filter(({ id }) =>
      Array.from(assessmentMap.values()).some((s) => (s.metricCounts[id] ?? 0) > 0),
    );
    const assessmentSummary = Array.from(assessmentMap.values()).map((stats) => ({
      [translate('export.player', 'Player')]: stats.name,
      [translate('export.gamesAssessed', 'Games Assessed')]: stats.count,
      [translate('export.avgOverall', 'Avg Overall')]: (stats.overall / stats.count).toFixed(1),
      ...Object.fromEntries(
        summaryPresentDefs.map(({ id }) => [
          translate(`assessmentMetrics.${id}`, id),
          stats.metricCounts[id]
            ? (stats.metricTotals[id] / stats.metricCounts[id]).toFixed(1)
            : '',
        ]),
      ),
    }));

    const assessmentSheet = XLSX.utils.json_to_sheet(assessmentSummary);
    XLSX.utils.book_append_sheet(workbook, assessmentSheet, translate('export.sheetAssessmentsSummary', 'Assessments Summary'));
  }

  // Sheet 7: External Games (if any adjustments exist)
  if (externalAdjustments.length > 0) {
    const externalData = externalAdjustments.map((adj) => {
      const player = aggregateStats.find((p) => p.id === adj.playerId);
      const season = adj.seasonId ? seasons.find((s) => s.id === adj.seasonId)?.name : '';
      const tournament = adj.tournamentId ? tournaments.find((tr) => tr.id === adj.tournamentId)?.name : '';

      return {
        [translate('export.player', 'Player')]: player?.name || adj.playerId,
        [translate('export.date', 'Date')]: adj.gameDate || '',
        [translate('export.externalTeam', 'Team')]: adj.externalTeamName || '',
        [translate('export.opponent', 'Opponent')]: adj.opponentName || '',
        [translate('export.scoreFor', 'Score For')]: adj.scoreFor ?? '',
        [translate('export.scoreAgainst', 'Score Against')]: adj.scoreAgainst ?? '',
        [translate('export.homeAway', 'Home/Away')]: adj.homeOrAway || '',
        [translate('export.gamesPlayed', 'Games Played')]: adj.gamesPlayedDelta,
        [translate('export.goals', 'Goals')]: adj.goalsDelta,
        [translate('export.assists', 'Assists')]: adj.assistsDelta,
        [translate('export.fairPlayCards', 'Fair Play Cards')]: adj.fairPlayCardsDelta ?? 0,
        [translate('export.positions', 'Positions')]: (adj.positions ?? []).map((p) => { const { key, fallback } = positionAbbrevKey(p, adj.gameType); return translate(key, fallback); }).join(', '),
        [translate('export.gameType', 'Sport')]: adj.gameType ? translate(adj.gameType === 'futsal' ? 'common.gameTypeFutsal' : 'common.gameTypeSoccer', adj.gameType === 'futsal' ? 'Futsal' : 'Soccer') : '',
        [translate('export.gender', 'Gender')]: adj.gender ? translate(adj.gender === 'girls' ? 'common.genderGirls' : 'common.genderBoys', adj.gender === 'girls' ? 'Girls' : 'Boys') : '',
        [translate('export.ageGroup', 'Age Group')]: ageGroupLabel(adj.ageGroup, adj.gender),
        [translate('export.season', 'Season')]: season,
        [translate('export.tournament', 'Tournament')]: tournament,
        [translate('export.includeInStats', 'Include in Stats')]: adj.includeInSeasonTournament ? yes : no,
        [notesHeader]: adj.note || '',
        [translate('export.appliedAt', 'Applied At')]: new Date(adj.appliedAt).toLocaleString(),
      };
    });

    const externalSheet = XLSX.utils.json_to_sheet(externalData);
    setColumnAsText(externalSheet, notesHeader);
    XLSX.utils.book_append_sheet(workbook, externalSheet, translate('export.sheetExternalGames', 'Added Stats'));
  }

  // Generate filename based on context
  let filename = 'MatchOps_';
  if (contextType === 'season' && contextId) {
    const season = seasons.find((s) => s.id === contextId);
    filename += `Season_${season?.name || contextId}_`;
  } else if (contextType === 'tournament' && contextId) {
    const tournament = tournaments.find((t) => t.id === contextId);
    filename += `Tournament_${tournament?.name || contextId}_`;
  } else {
    filename += 'AllStats_';
  }
    filename += `${getTimestamp()}.xlsx`;

    triggerDownload(workbook, filename);
  } catch (error) {
    throw new Error('Failed to export stats to Excel. Please try again.', { cause: error });
  }
};

/**
 * Export individual player stats to Excel with multiple sheets
 *
 * Generates an Excel workbook focused on a single player with the following sheets:
 * - Player Summary: Overall stats (games, goals, assists, points, averages)
 * - Game History: Per-game breakdown with scores and individual performance
 * - Assessments: Performance ratings for each game (if available)
 * - Season Performance: Stats aggregated by season (if available)
 * - Tournament Performance: Stats aggregated by tournament (if available)
 * - External Games: Non-MatchOps games for this player (if any)
 *
 * @param playerId - Unique identifier for the player
 * @param playerData - Aggregated player statistics
 * @param games - Collection of games the player participated in
 * @param seasons - All seasons for season name resolution (optional)
 * @param tournaments - All tournaments for tournament name resolution (optional)
 * @param externalAdjustments - External game adjustments for this player (optional)
 * @throws {Error} If Excel generation or download fails
 */
export const exportPlayerExcel = (
  playerId: string,
  playerData: PlayerStatRow,
  games: SavedGamesCollection,
  seasons: Season[] = [],
  tournaments: Tournament[] = [],
  externalAdjustments: PlayerStatAdjustment[] = [],
  translate: TranslationFn = defaultTranslate,
  options: ExcelExportOptions = {}
): void => {
  try {
    const workbook = XLSX.utils.book_new();
  const yes = translate('export.yes', 'Yes');
  const no = translate('export.no', 'No');
  const notesHeader = translate('export.notes', 'Notes');

  // Sheet 1: Player Summary
  // playerData (a PlayerStatRow from useGameStats) ALREADY includes external-game
  // adjustment deltas — useGameStats merges them into gamesPlayed/goals/assists. Use
  // those totals directly; re-adding externalAdjustments here would double-count them
  // (the raw adjustments are still listed separately in the "External Games" sheet).
  const totalGames = playerData.gamesPlayed || 0;
  const totalGoals = playerData.goals || 0;
  const totalAssists = playerData.assists || 0;
  const totalPoints = totalGoals + totalAssists;
  const avgPoints = totalGames > 0 ? (totalPoints / totalGames) : 0;

  const summary = [{
    [translate('export.playerName', 'Player Name')]: playerData.name,
    [translate('export.jerseyNumber', 'Jersey #')]: playerData.jerseyNumber || '',
    [translate('export.nickname', 'Nickname')]: playerData.nickname || '',
    [translate('export.totalGames', 'Total Games')]: totalGames,
    [translate('export.totalGoals', 'Total Goals')]: totalGoals,
    [translate('export.totalAssists', 'Total Assists')]: totalAssists,
    [translate('export.totalPoints', 'Total Points')]: totalPoints,
    [translate('export.avgPointsPerGame', 'Avg Points/Game')]: avgPoints.toFixed(2),
    [translate('export.fairPlayAwards', 'Fair Play Awards')]: playerData.fpAwards ?? 0,
    [translate('export.goalie', 'Goalie')]: playerData.isGoalie ? yes : no,
    [notesHeader]: playerData.notes || '',
  }];

  const summarySheet = XLSX.utils.json_to_sheet(summary);
  setColumnAsText(summarySheet, notesHeader);
  XLSX.utils.book_append_sheet(workbook, summarySheet, translate('export.sheetPlayerSummary', 'Player Summary'));

  // Sheet 2: Game History
  const playerGames = Object.entries(games)
    .filter(([, game]) => game.selectedPlayerIds?.includes(playerId))
    .map(([id, game]) => {
      const goals = game.gameEvents.filter((e) => e.type === 'goal' && e.scorerId === playerId).length;
      const assists = game.gameEvents.filter((e) => e.type === 'goal' && e.assisterId === playerId).length;
      const assessment = game.assessments?.[playerId];

      const isHome = game.homeOrAway === 'home';
      const ourScore = isHome ? game.homeScore : game.awayScore;
      const theirScore = isHome ? game.awayScore : game.homeScore;
      let result = '';
      const wld = resolveGameResult(game);
      if (wld === 'W') result = translate('export.winShort', 'W');
      else if (wld === 'L') result = translate('export.lossShort', 'L');
      else result = translate('export.tieShort', 'D');

      const seasonName = game.seasonId ? seasons.find((s) => s.id === game.seasonId)?.name : '';
      const tournamentName = game.tournamentId ? tournaments.find((tr) => tr.id === game.tournamentId)?.name : '';

      // Get player from this game's roster snapshot for accurate per-game data
      const playerInGame = game.availablePlayers?.find(p => p.id === playerId);

      return {
        [translate('export.gameId', 'Game ID')]: id,
        [translate('export.date', 'Date')]: game.gameDate,
        [translate('export.opponent', 'Opponent')]: game.opponentName,
        [translate('export.homeAway', 'Home/Away')]: game.homeOrAway,
        [translate('export.result', 'Result')]: result,
        [translate('export.ourScore', 'Our Score')]: ourScore,
        [translate('export.theirScore', 'Their Score')]: theirScore,
        [translate('export.goals', 'Goals')]: goals,
        [translate('export.assists', 'Assists')]: assists,
        [translate('export.points', 'Points')]: goals + assists,
        [translate('export.fairPlay', 'Fair Play')]: playerInGame?.receivedFairPlayCard ? yes : no,
        [translate('export.overallRating', 'Overall Rating')]: assessment?.overall || '',
        [translate('export.season', 'Season')]: seasonName,
        [translate('export.tournament', 'Tournament')]: tournamentName,
      };
    });

  if (playerGames.length > 0) {
    const historySheet = XLSX.utils.json_to_sheet(playerGames);
    XLSX.utils.book_append_sheet(workbook, historySheet, translate('export.sheetGameHistory', 'Game History'));
  }

  // Sheet 3: Assessments
  const playerAssessments = Object.entries(games)
    .filter(([, game]) => game.assessments && game.assessments[playerId]);
  const historyPresentDefs = presentMetricDefs(playerAssessments.map(([, game]) => game.assessments![playerId]));
  const assessments = playerAssessments
    .map(([id, game]) => {
      const assessment = game.assessments![playerId];
      return {
        [translate('export.gameId', 'Game ID')]: id,
        [translate('export.date', 'Date')]: game.gameDate,
        [translate('export.opponent', 'Opponent')]: game.opponentName,
        [translate('export.overall', 'Overall')]: assessment.overall,
        ...Object.fromEntries(
          historyPresentDefs.map(({ id }) => [
            translate(`assessmentMetrics.${id}`, id),
            assessment.sliders[id] ?? '',
          ]),
        ),
        [notesHeader]: assessment.notes || '',
        [translate('export.assessmentDate', 'Assessment Date')]: new Date(assessment.createdAt).toLocaleString(),
      };
    });

  if ((options.includeAssessments ?? true) && assessments.length > 0) {
    const assessmentSheet = XLSX.utils.json_to_sheet(assessments);
    setColumnAsText(assessmentSheet, notesHeader);
    XLSX.utils.book_append_sheet(workbook, assessmentSheet, translate('export.sheetAssessments', 'Assessments'));
  }

  // Sheet 4: Season Performance
  const seasonStats = new Map<string, { name: string; games: number; goals: number; assists: number; fairPlay: number }>();

  Object.values(games)
    .filter((game) => game.selectedPlayerIds?.includes(playerId) && game.seasonId)
    .forEach((game) => {
      const season = seasons.find((s) => s.id === game.seasonId);
      if (!season) return;

      // By id, labelled with the display name (review 5.5).
      if (!seasonStats.has(season.id)) {
        seasonStats.set(season.id, { name: getSeasonDisplayName(season), games: 0, goals: 0, assists: 0, fairPlay: 0 });
      }

      const stats = seasonStats.get(season.id)!;
      stats.games++;
      stats.goals += game.gameEvents.filter((e) => e.type === 'goal' && e.scorerId === playerId).length;
      stats.assists += game.gameEvents.filter((e) => e.type === 'goal' && e.assisterId === playerId).length;
      // Use the per-game fair-play snapshot, not the roster-wide playerData flag
      // (which would count fair-play for EVERY game, or none). Matches playerStats.ts.
      const seasonPlayerInGame = [...(game.playersOnField || []), ...(game.availablePlayers || [])].find((p) => p.id === playerId);
      if (seasonPlayerInGame?.receivedFairPlayCard) stats.fairPlay++;
    });

  // External games in scope (the player view's rule, review 5.6): the filters on
  // screen, and only those marked to count toward their season/tournament.
  const countedAdjustments = externalAdjustments.filter(
    (adj) => adj.playerId === playerId && adjustmentInScope(adj, options.adjustmentScope ?? {}),
  );
  for (const adj of countedAdjustments) {
    if (!adj.includeInSeasonTournament || !adj.seasonId) continue;
    const season = seasons.find((s) => s.id === adj.seasonId);
    if (!seasonStats.has(adj.seasonId)) {
      seasonStats.set(adj.seasonId, { name: season ? getSeasonDisplayName(season) : adj.seasonId, games: 0, goals: 0, assists: 0, fairPlay: 0 });
    }
    const stats = seasonStats.get(adj.seasonId)!;
    stats.games += adj.gamesPlayedDelta || 0;
    stats.goals += adj.goalsDelta || 0;
    stats.assists += adj.assistsDelta || 0;
    stats.fairPlay += adj.fairPlayCardsDelta || 0;
  }

  if (seasonStats.size > 0) {
    const seasonPerformance = Array.from(seasonStats.values()).map((stats) => ({
      [translate('export.season', 'Season')]: stats.name,
      [translate('export.gamesPlayed', 'Games Played')]: stats.games,
      [translate('export.goals', 'Goals')]: stats.goals,
      [translate('export.assists', 'Assists')]: stats.assists,
      [translate('export.points', 'Points')]: stats.goals + stats.assists,
      [translate('export.fairPlayAwards', 'Fair Play Awards')]: stats.fairPlay,
    }));

    const seasonSheet = XLSX.utils.json_to_sheet(seasonPerformance);
    XLSX.utils.book_append_sheet(workbook, seasonSheet, translate('export.sheetSeasonPerformance', 'Season Performance'));
  }

  // Sheet 5: Tournament Performance
  const tournamentStats = new Map<string, { name: string; games: number; goals: number; assists: number; fairPlay: number }>();

  Object.values(games)
    .filter((game) => game.selectedPlayerIds?.includes(playerId) && game.tournamentId)
    .forEach((game) => {
      const tournament = tournaments.find((t) => t.id === game.tournamentId);
      if (!tournament) return;

      if (!tournamentStats.has(tournament.id)) {
        tournamentStats.set(tournament.id, { name: getTournamentDisplayName(tournament), games: 0, goals: 0, assists: 0, fairPlay: 0 });
      }

      const stats = tournamentStats.get(tournament.id)!;
      stats.games++;
      stats.goals += game.gameEvents.filter((e) => e.type === 'goal' && e.scorerId === playerId).length;
      stats.assists += game.gameEvents.filter((e) => e.type === 'goal' && e.assisterId === playerId).length;
      // Per-game fair-play snapshot (see Season Performance above for rationale).
      const tournamentPlayerInGame = [...(game.playersOnField || []), ...(game.availablePlayers || [])].find((p) => p.id === playerId);
      if (tournamentPlayerInGame?.receivedFairPlayCard) stats.fairPlay++;
    });

  for (const adj of countedAdjustments) {
    if (!adj.includeInSeasonTournament || !adj.tournamentId) continue;
    const tournament = tournaments.find((tr) => tr.id === adj.tournamentId);
    if (!tournamentStats.has(adj.tournamentId)) {
      tournamentStats.set(adj.tournamentId, { name: tournament ? getTournamentDisplayName(tournament) : adj.tournamentId, games: 0, goals: 0, assists: 0, fairPlay: 0 });
    }
    const stats = tournamentStats.get(adj.tournamentId)!;
    stats.games += adj.gamesPlayedDelta || 0;
    stats.goals += adj.goalsDelta || 0;
    stats.assists += adj.assistsDelta || 0;
    stats.fairPlay += adj.fairPlayCardsDelta || 0;
  }

  if (tournamentStats.size > 0) {
    const tournamentPerformance = Array.from(tournamentStats.values()).map((stats) => ({
      [translate('export.tournament', 'Tournament')]: stats.name,
      [translate('export.gamesPlayed', 'Games Played')]: stats.games,
      [translate('export.goals', 'Goals')]: stats.goals,
      [translate('export.assists', 'Assists')]: stats.assists,
      [translate('export.points', 'Points')]: stats.goals + stats.assists,
      [translate('export.fairPlayAwards', 'Fair Play Awards')]: stats.fairPlay,
    }));

    const tournamentSheet = XLSX.utils.json_to_sheet(tournamentPerformance);
    XLSX.utils.book_append_sheet(workbook, tournamentSheet, translate('export.sheetTournamentPerformance', 'Tournament Performance'));
  }

  // Sheet 6: External Games for this player
  const playerAdjustments = externalAdjustments.filter((adj) => adj.playerId === playerId);
  if (playerAdjustments.length > 0) {
    const externalData = playerAdjustments.map((adj) => {
      const season = adj.seasonId ? seasons.find((s) => s.id === adj.seasonId)?.name : '';
      const tournament = adj.tournamentId ? tournaments.find((tr) => tr.id === adj.tournamentId)?.name : '';

      return {
        [translate('export.date', 'Date')]: adj.gameDate || '',
        [translate('export.externalTeam', 'Team')]: adj.externalTeamName || '',
        [translate('export.opponent', 'Opponent')]: adj.opponentName || '',
        [translate('export.scoreFor', 'Score For')]: adj.scoreFor ?? '',
        [translate('export.scoreAgainst', 'Score Against')]: adj.scoreAgainst ?? '',
        [translate('export.homeAway', 'Home/Away')]: adj.homeOrAway || '',
        [translate('export.gamesPlayed', 'Games Played')]: adj.gamesPlayedDelta,
        [translate('export.goals', 'Goals')]: adj.goalsDelta,
        [translate('export.assists', 'Assists')]: adj.assistsDelta,
        [translate('export.fairPlayCards', 'Fair Play Cards')]: adj.fairPlayCardsDelta ?? 0,
        [translate('export.season', 'Season')]: season,
        [translate('export.tournament', 'Tournament')]: tournament,
        [translate('export.includeInStats', 'Include in Stats')]: adj.includeInSeasonTournament ? yes : no,
        // Whether this external game is in the totals above (the screen's team scope).
        [translate('export.countedInTotals', 'Counted in totals')]: countedAdjustments.includes(adj) ? yes : no,
        [notesHeader]: adj.note || '',
        [translate('export.appliedAt', 'Applied At')]: new Date(adj.appliedAt).toLocaleString(),
      };
    });

    const externalSheet = XLSX.utils.json_to_sheet(externalData);
    setColumnAsText(externalSheet, notesHeader);
    XLSX.utils.book_append_sheet(workbook, externalSheet, translate('export.sheetExternalGames', 'Added Stats'));
  }

    const filename = `MatchOps_Player_${playerData.name}_${getTimestamp()}.xlsx`;
    triggerDownload(workbook, filename);
  } catch (error) {
    throw new Error('Failed to export player stats to Excel. Please try again.', { cause: error });
  }
};
