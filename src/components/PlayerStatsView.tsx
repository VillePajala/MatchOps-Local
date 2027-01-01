'use client';

import { playersForRedaction } from '@/utils/gamePacket';
import React, { useMemo, useState, useEffect, useCallback } from 'react';
import { statsPlayerName } from '@/utils/playerDisplayName';
import type { StatsNameStyle } from '@/types/settings';
import { useTranslation } from 'react-i18next';
import { EmptyCard } from '@/components/StateCards';
import { HiOutlineUserCircle } from 'react-icons/hi2';
import { selectStyle, secondaryButtonStyle, neutralBadgeStyle, cardHeadingStyle, infoBoxStyle } from '@/styles/modalStyles';
import { useToast } from '@/contexts/ToastProvider';
import { useDataStore } from '@/hooks/useDataStore';
import type { TranslationKey } from '@/i18n-types';
import { Player, Season, Tournament, Team } from '@/types';
import { AppState } from '@/types';
import type { GameType, Gender } from '@/types/game';
import { calculatePlayerStats, PlayerStats as PlayerStatsData, isGameInPlayerScope } from '@/utils/playerStats';
import HomeAwayMark from '@/components/HomeAwayMark';
import { formatScore, gameSide, RESULT_CLASSES } from '@/utils/gameResult';
import { adjustmentInScope } from '@/utils/adjustmentScope';
import { knownOpponentPool } from '@/utils/opponentNames';
import type { PlayerStatAdjustment } from '@/types';
import { calculatePlayerDevelopment, getPlayerAssessmentTrends, getPlayerAssessmentNotes, type TrendDirection, type AssessmentScope } from '@/utils/assessmentStats';
import { getAppSettings, updateAppSettings } from '@/utils/appSettings';
import { useAssessmentRatingStyle } from '@/hooks/useAssessmentRatingStyle';
import { useAssessmentTemplate } from '@/hooks/useAssessmentTemplate';
import { format } from 'date-fns';
import { fi, enUS } from 'date-fns/locale';
import SparklineChart from './SparklineChart';
import RatingBar from './RatingBar';
import { ASSESSMENT_MAX, RATING_STYLE_MAX, ratingBandLevel, ratingDisplayNumber, templateMetricIds } from '@/config/assessmentMetrics';
import MetricTrendChart from './MetricTrendChart';
import PlayerDevelopmentRadar, { type RadarAxis } from './PlayerDevelopmentRadar';
import { exportPlayerDevelopmentCard, isCardExportSupported } from '@/utils/export/exportPlayerDevelopmentCard';
import { buildPlayerEvidence, DEFAULT_EVIDENCE_SECTIONS, type EvidenceSections } from '@/utils/playerEvidence';
import { PlayerHero } from '@/components/ReportHero';
import GameRecapModal from '@/components/GameRecapModal';
import MetricAreaChart from './MetricAreaChart';
import { computePositionDiversity } from '@/utils/positionDiversity';
import { POSITION_IDS, positionAbbrevKey, positionSportOf } from '@/config/positions';
import ExternalGamesSection from './ExternalGamesSection';
import logger from '@/utils/logger';
import { getClubSeasonForDate, currentClubSeasonForPlayer } from '@/utils/clubSeason';
import PlayerNotesSummaryCard from './PlayerNotesSummaryCard';
import { formatAppDecimal } from '@/utils/localeFormat';

/** The league / tournament summary: one 14px box, its competitions split by hairlines. */
const COMPETITION_BOX = 'rounded-[14px] bg-white/[0.03] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)] overflow-hidden';
const COMPETITION_ROW =
  'relative px-3 py-2.5 before:absolute before:top-0 before:left-3 before:right-0 before:h-px before:bg-hairline first:before:hidden';
/** Four equal number columns and a last one sized to "Fair play", so it never wraps; with large text a row as wide as its words. */
const COMPETITION_GRID = 'grid grid-cols-[repeat(4,minmax(0,1fr))_auto] gap-x-2 text-center text-sm tight:flex tight:flex-wrap tight:justify-between tight:gap-x-3 tight:gap-y-1';
const COMPETITION_LABEL = 'text-xs text-ink-3 whitespace-nowrap';

/** Round result disc, as in the home screen's results list (V / T / H); tones from the shared RESULT_CLASSES. */
const ResultDisc: React.FC<{ result: 'W' | 'L' | 'D' | 'N/A' }> = ({ result }) => {
  const { t } = useTranslation();
  const letter =
    result === 'W'
      ? t('export.winShort', 'W')
      : result === 'L'
        ? t('export.lossShort', 'L')
        : result === 'D'
          ? t('export.tieShort', 'D')
          : '–';
  return (
    <span
      className={`grid h-8 w-8 flex-none place-items-center rounded-full font-display text-[17px] font-bold leading-none ${RESULT_CLASSES[result].disc}`}
      data-testid="player-game-result"
    >
      {letter}
    </span>
  );
};

// Line badge colours mirror the position-category colours used in the positions editor.
interface PlayerStatsViewProps {
  player: Player | null;
  savedGames: { [key: string]: AppState };
  onGameClick: (gameId: string) => void;
  seasons: Season[];
  tournaments: Tournament[];
  teamId?: string; // Optional team filtering
  selectedClubSeason: string;
  /** Club season start date (ISO format YYYY-MM-DD). Year is template (e.g., "2000-10-01" for Oct 1). */
  clubSeasonStartDate: string;
  /** Club season end date (ISO format YYYY-MM-DD). Year is template (e.g., "2000-05-01" for May 1). */
  clubSeasonEndDate: string;
  /** Optional game type filter - 'soccer', 'futsal', or 'all' */
  selectedGameTypeFilter?: GameType | 'all';
  /** Optional gender filter - 'boys', 'girls', or 'all' */
  selectedGenderFilter?: Gender | 'all';
  includeFriendlies?: boolean;
  /** Full roster: only needed so other children named in a note are redacted too. */
  masterRoster?: Player[];
  /**
   * The coach's own teams. An external game can name one of them - the match
   * your team played that you could not sit and track - and that is the only
   * way the app can tell it apart from a game played for somebody else.
   */
  teams?: Team[];
  /** Off hides the development report even where ratings exist (default true for callers that predate the setting). */
  assessmentsEnabled?: boolean;
  /**
   * Settings -> Player names in statistics (default 'full'). On screen only: the
   * player summary and the development card are shared documents and keep the
   * full name, like the Excel export.
   */
  nameStyle?: StatsNameStyle;
}

const PlayerStatsView: React.FC<PlayerStatsViewProps> = ({ player, savedGames, onGameClick, seasons, tournaments, teamId, selectedClubSeason, clubSeasonStartDate, clubSeasonEndDate, selectedGameTypeFilter = 'all', selectedGenderFilter = 'all', includeFriendlies = false, masterRoster, teams = [] , assessmentsEnabled = true, nameStyle = 'full' }) => {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const { userId } = useDataStore();

  const [showRatings, setShowRatings] = useState(true);
  const [selectedMetric, setSelectedMetric] = useState('goalsAssists');
  const [useDemandCorrection, setUseDemandCorrection] = useState(false);
  const [recencyWeighted, setRecencyWeighted] = useState(true);
  const [scope, setScope] = useState<AssessmentScope>('all');
  const [showEvidence, setShowEvidence] = useState(false);
  // What goes into the summary. The game list is off to begin with: a season of
  // matches makes it longer than anyone reads, and it is the block a coach
  // wants least often.
  const [sections, setSections] = useState<EvidenceSections>(DEFAULT_EVIDENCE_SECTIONS);
  const [assessmentSeason, setAssessmentSeason] = useState<'all' | 'season'>('all');
  // Read live from the shared settings query (same source SettingsModal invalidates)
  // so a change to the rating style / metric template shows without an app reload.
  const ratingStyle = useAssessmentRatingStyle();
  const assessmentTemplate = useAssessmentTemplate();
  const [adjustments, setAdjustments] = useState<PlayerStatAdjustment[]>([]);

  useEffect(() => {
    // Pass userId to avoid DataStore initialization conflicts (MATCHOPS-LOCAL-2N)
    getAppSettings(userId).then(s => {
      setUseDemandCorrection(s.useDemandCorrection ?? false);
    });
  }, [userId]);

  // The active template's metric ids - the report mirrors the coach's current
  // compass, so a metric no longer in the template is not drawn even if older
  // games still hold its data (e.g. a legacy 'creativity' value under 'balanced').
  const reportMetricIds = useMemo(() => templateMetricIds(assessmentTemplate), [assessmentTemplate]);

  // Long-term/development view: summarise a (possibly fractional) canonical
  // rating as a word band, with the number appended for numeric styles.
  const formatRatingBand = useCallback((canonical: number): string => {
    const word = t(`assessmentScale.level${ratingBandLevel(canonical)}` as TranslationKey);
    if (ratingStyle === 'words') return word;
    const num = formatAppDecimal(ratingDisplayNumber(canonical, RATING_STYLE_MAX[ratingStyle]));
    return `${word} · ${num}`;
  }, [ratingStyle, t]);

  // Trend direction → arrow glyph, colour, and accessible label.
  const trendMeta = useCallback((direction: TrendDirection) => {
    switch (direction) {
      case 'rising': return { arrow: '↑', className: 'text-win', title: t('assessmentTrend.rising', 'Rising') };
      case 'slipping': return { arrow: '↓', className: 'text-loss', title: t('assessmentTrend.slipping', 'Slipping') };
      case 'steady': return { arrow: '→', className: 'text-ink-3', title: t('assessmentTrend.steady', 'Steady') };
      default: return { arrow: '·', className: 'text-ink-3/60', title: t('assessmentTrend.insufficient', 'Too early to tell') };
    }
  }, [t]);

  // Helper function to format dates consistently
  const formatDisplayDate = (dateStr: string) => {
    if (!dateStr) return '';
    try {
      return format(new Date(dateStr), i18n.language === 'fi' ? 'd.M.yyyy' : 'PP', {
        locale: i18n.language === 'fi' ? fi : enUS
      });
    } catch (error) {
      logger.warn('Failed to format date in PlayerStatsView', { dateStr, error });
      return dateStr;
    }
  };

  // Everyone named in this player's notes across games, including players since
  // removed from the roster and this player themself (review 6.3).
  const notesRoster = useMemo(
    () => playersForRedaction(masterRoster ?? [], player ? [player] : [], ...Object.values(savedGames).map((g) => g.availablePlayers)),
    [masterRoster, player, savedGames],
  );

  // Separate season scope for the assessment section only (does not affect the
  // goals/assists/games stats). "Current season" = the club season of this player's
  // most recent RATED game, else the most recent played game (review 5.11): the
  // newest game of all could be next season's unplayed fixture, which left the
  // end-of-season report empty. Shown only when the data spans more than one season.
  const currentClubSeason = useMemo(
    () => currentClubSeasonForPlayer(Object.values(savedGames), player?.id, clubSeasonStartDate, clubSeasonEndDate),
    [savedGames, player, clubSeasonStartDate, clubSeasonEndDate],
  );

  const hasMultipleSeasons = useMemo(() => {
    const seen = new Set<string>();
    for (const g of Object.values(savedGames)) {
      if (g.gameDate) seen.add(getClubSeasonForDate(g.gameDate, clubSeasonStartDate, clubSeasonEndDate));
      if (seen.size > 1) return true;
    }
    return false;
  }, [savedGames, clubSeasonStartDate, clubSeasonEndDate]);

  const assessmentGames = useMemo(() => {
    if (assessmentSeason !== 'season' || !currentClubSeason) return savedGames;
    return Object.fromEntries(
      Object.entries(savedGames).filter(([, g]) =>
        g.gameDate && getClubSeasonForDate(g.gameDate, clubSeasonStartDate, clubSeasonEndDate) === currentClubSeason,
      ),
    );
  }, [savedGames, assessmentSeason, currentClubSeason, clubSeasonStartDate, clubSeasonEndDate]);

  const playerDevelopment = useMemo(() => {
    if (!player) return null;
    return calculatePlayerDevelopment(player.id, assessmentGames, { recencyWeighted, useDemandCorrection, scope, metricIds: reportMetricIds });
  }, [player, assessmentGames, recencyWeighted, useDemandCorrection, scope, reportMetricIds]);

  // Radar axes (qualities with data). Shown only once there are enough games
  // for a meaningful "now vs then" comparison.
  const radarAxes = useMemo<RadarAxis[]>(() => {
    if (!playerDevelopment) return [];
    return Object.entries(playerDevelopment.metrics)
      .filter(([, d]) => d.level > 0)
      .map(([key, d]) => ({
        key,
        label: t(`assessmentMetrics.${key}` as TranslationKey, key),
        current: d.level,
        baseline: d.baseline,
      }));
  }, [playerDevelopment, t]);
  const showRadar = !!playerDevelopment && playerDevelopment.count >= 3 && radarAxes.length >= 3;

  // Whether the player has any assessment at all (any season) - keeps the whole
  // ratings section (and its season/scope controls) visible even when the
  // current filter has no data, so the user isn't trapped on an empty filter.
  const hasAnyAssessment = useMemo(
    () => !!player && Object.values(savedGames).some(g => g.assessments?.[player.id]),
    [player, savedGames],
  );

  const handleExportReport = useCallback(async () => {
    if (!player || !playerDevelopment) return;
    const hexFor: Record<TrendDirection, string> = {
      rising: '#34d399', slipping: '#f87171', steady: '#94a3b8', insufficient: '#64748b',
    };
    const toItem = (m: string) => {
      const dir = playerDevelopment.metrics[m].direction;
      return { label: t(`assessmentMetrics.${m}` as TranslationKey, m), arrow: trendMeta(dir).arrow, color: hexFor[dir] };
    };
    try {
      await exportPlayerDevelopmentCard({
        playerName: player.name,
        countLabel: `${playerDevelopment.count} ${t('playerStats.ratedGames', 'rated games')}`,
        max: ASSESSMENT_MAX,
        axes: radarAxes.map(a => ({ label: a.label, current: a.current, baseline: a.baseline })),
        strengths: playerDevelopment.strengths.map(toItem),
        focus: playerDevelopment.focusAreas.map(toItem),
        labels: {
          title: t('playerStats.developmentReport', 'Development report'),
          now: t('playerStats.radarNow', 'Now'),
          baseline: t('playerStats.radarBaseline', 'Season start'),
          strengths: t('playerStats.strengths', 'Strengths'),
          focus: t('playerStats.focusAreas', 'Focus areas'),
        },
      });
    } catch (error) {
      logger.error('[PlayerStatsView] Failed to export development report', error);
      showToast(t('playerStats.exportReportFailed', 'Failed to export report'), 'error');
    }
  }, [player, playerDevelopment, radarAxes, t, trendMeta, showToast]);

  const assessmentTrends = useMemo(() => {
    if (!player) return null;
    return getPlayerAssessmentTrends(player.id, assessmentGames, reportMetricIds);
  }, [player, assessmentGames, reportMetricIds]);

  const assessmentNotes = useMemo(() => {
    if (!player) return [];
    return getPlayerAssessmentNotes(player.id, assessmentGames);
  }, [player, assessmentGames]);

  // Kirjuri notes about this player across ALL games, newest game first -
  // independent of assessments (which may be hidden or absent).
  const playerNotes = useMemo(() => {
    if (!player) return [];
    return Object.entries(savedGames)
      .flatMap(([gameId, g]) =>
        (g.gameEvents ?? [])
          .filter((e) => e.type === 'note' && e.entityId === player.id)
          .map((e) => ({
            id: `${gameId}-${e.id}`,
            gameId,
            gameDate: g.gameDate ?? '',
            opponentName: g.opponentName ?? '',
            time: e.time,
            period: e.period,
            text: e.text ?? '',
          })),
      )
      .sort((a, b) => b.gameDate.localeCompare(a.gameDate) || a.time - b.time);
  }, [player, savedGames]);

  // Filter games by selected club season and game type
  const filteredGamesByClubSeason = useMemo(() => {
    // Inline filtering to avoid redundant object transformations
    return Object.fromEntries(
       
      Object.entries(savedGames).filter(([_id, game]) => {
        // Filter by club season
        if (selectedClubSeason !== 'all') {
          if (!game.gameDate) return false;
          const gameSeason = getClubSeasonForDate(
            game.gameDate,
            clubSeasonStartDate,
            clubSeasonEndDate
          );
          if (gameSeason !== selectedClubSeason) return false;
        }

        // Filter by game type
        if (selectedGameTypeFilter !== 'all') {
          const gameType = game.gameType || 'soccer'; // Default to soccer for legacy games
          if (gameType !== selectedGameTypeFilter) return false;
        }

        // Filter by gender
        if (selectedGenderFilter !== 'all') {
          if (game.gender !== selectedGenderFilter) return false;
        }

        return true;
      })
    );
  }, [savedGames, selectedClubSeason, selectedGameTypeFilter, selectedGenderFilter, clubSeasonStartDate, clubSeasonEndDate]);

  /**
   * External games narrowed to the same scope the games above were narrowed
   * to, by the same rule the stats table uses. Without this the table could
   * show a coach one total and this view another for the same filter, which is
   * the contradiction that started all of this.
   */
  const adjustmentsInScope = useMemo(
    () =>
      adjustments.filter(a =>
        adjustmentInScope(a, {
          teamFilter: teamId ?? 'all',
          clubSeason: selectedClubSeason,
          clubSeasonStartDate,
          clubSeasonEndDate,
          gameTypeFilter: selectedGameTypeFilter,
          genderFilter: selectedGenderFilter,
        }),
      ),
    [adjustments, teamId, selectedClubSeason, clubSeasonStartDate, clubSeasonEndDate, selectedGameTypeFilter, selectedGenderFilter],
  );

  // The same opponent pool the game form draws from, built from what this
  // view already holds; the added-game boxes then adopt the same spellings.
  const opponentPool = useMemo(
    () => knownOpponentPool(seasons, Object.values(savedGames), tournaments),
    [seasons, savedGames, tournaments],
  );

  /** Ids that actually reach the totals, so the list can say which do. */
  const countedAdjustmentIds = useMemo(
    () => new Set(adjustmentsInScope.map(a => a.id)),
    [adjustmentsInScope],
  );

  const playerStats: PlayerStatsData | null = useMemo(() => {
    if (!player) return null;
    return calculatePlayerStats(player, filteredGamesByClubSeason, seasons, tournaments, adjustmentsInScope, teamId, includeFriendlies);
  }, [player, filteredGamesByClubSeason, seasons, tournaments, adjustmentsInScope, teamId, includeFriendlies]);

  // This player's position spread over the current scope, for the compact
  // "Positions played" card (games where they were recorded at a position).
  // External games with recorded positions (053) count here too, as one game
  // each, so a season played partly for another team still shows the whole
  // position trail. Rows without positions add nothing, like an own match
  // whose positions were never filled in.
  const externalPositionGames = useMemo(
    () => (player ? adjustmentsInScope.filter(a => a.playerId === player.id && (a.positions?.length ?? 0) > 0) : []),
    [player, adjustmentsInScope],
  );
  // Futsal texts only when every game this player has positions in is futsal (T35).
  const positionSummarySport = useMemo(
    () =>
      positionSportOf([
        ...Object.values(filteredGamesByClubSeason).filter(g => (player ? (g.playerPositions?.[player.id]?.length ?? 0) > 0 : false)),
        ...externalPositionGames,
      ]),
    [player, filteredGamesByClubSeason, externalPositionGames],
  );
  const positionSummary = useMemo(() => {
    if (!player) return null;
    const external = externalPositionGames.map(a => ({ playerPositions: { [player.id]: a.positions ?? [] } }));
    return (
      computePositionDiversity([...Object.values(filteredGamesByClubSeason), ...external]).players.find(
        p => p.playerId === player.id,
      ) ?? null
    );
  }, [player, filteredGamesByClubSeason, externalPositionGames]);

  /** What the player summary covers, in its text and on its card: the team and the period. */
  const periodLabel = [
    teamId && teamId !== 'legacy' ? teams.find((x) => x.id === teamId)?.name : undefined,
    selectedClubSeason !== 'all'
      ? `${t('playerStats.periodLabel', 'Period')} ${selectedClubSeason}`
      : t('evidence.allTime', 'All time'),
  ].filter(Boolean).join(' · ');

  /**
   * The match evidence text: this player, this scope, all fact. Built from the
   * same stats and the same filtered games the view shows, so the page a coach
   * hands over cannot disagree with the screen it came from.
   */
  const evidenceText = useMemo(() => {
    if (!player || !playerStats) return '';
    // The same rule calculatePlayerStats applies, imported rather than copied,
    // so the "of the team's games" denominator is the stats table's own scope.
    const scopedIds = new Set(
      Object.entries(filteredGamesByClubSeason)
        .filter(([, g]) => isGameInPlayerScope(g, teamId, includeFriendlies))
        .map(([id]) => id),
    );
    const games = playerStats.gameByGameStats
      .filter((s) => !s.isExternal && filteredGamesByClubSeason[s.gameId])
      .map((s) => {
        const g = filteredGamesByClubSeason[s.gameId];
        return {
          gameId: s.gameId,
          gameDate: g.gameDate ?? '',
          teamName: g.teamName,
          opponentName: g.opponentName ?? '',
          homeOrAway: g.homeOrAway ?? 'home',
          homeScore: g.homeScore ?? 0,
          awayScore: g.awayScore ?? 0,
          positions: g.playerPositions?.[player.id] ?? [],
          gameType: g.gameType,
        };
      });
    // Which leagues and tournaments this was, and what he did in each: the
    // question a head coach asks straight after "how many games".
    const competitions = [
      ...Object.values(playerStats.performanceBySeason),
      ...Object.values(playerStats.performanceByTournament),
    ]
      .filter((c) => c.gamesPlayed > 0)
      .sort((a, b) => b.gamesPlayed - a.gamesPlayed || a.name.localeCompare(b.name))
      .map((c) => ({ name: c.name, games: c.gamesPlayed, goals: c.goals, assists: c.assists }));
    return buildPlayerEvidence(
      {
        playerName: player.name,
        periodLabel,
        games,
        // The same number the card above shows: one external entry can stand
        // for several games, so the row count is not the game count.
        gamesPlayed: playerStats.totalGames,
        captaincies: playerStats.totalCaptaincies,
        stats: playerStats.gameByGameStats,
        competitions,
        notes: playerNotes.filter((n) => scopedIds.has(n.gameId)),
        sections,
      },
      (key, fallback, options) => t(key as TranslationKey, fallback, options ?? {}) as string,
    );
  }, [player, playerStats, filteredGamesByClubSeason, includeFriendlies, teamId, periodLabel, playerNotes, sections, t]);

  // Calculate unfiltered stats to detect if empty state is due to filtering
  const unfilteredPlayerStats: PlayerStatsData | null = useMemo(() => {
    if (!player) return null;
    return calculatePlayerStats(player, savedGames, seasons, tournaments, adjustments, teamId, includeFriendlies);
  }, [player, savedGames, seasons, tournaments, adjustments, teamId, includeFriendlies]);

  if (!player || !playerStats) {
    return (
      <EmptyCard
        icon={HiOutlineUserCircle}
        title={t('playerStats.selectPlayerLabel', 'Select Player')}
        body={t('playerStats.selectPlayer', "The player's games, goals and assists appear here.")}
        testId="player-stats-choose"
      />
    );
  }

  const metricOptions = [
    { key: 'goalsAssists', label: t('playerStats.goalsAssists', 'Goals & Assists') },
    { key: 'goals', label: t('playerStats.goals', 'Goals') },
    { key: 'assists', label: t('playerStats.assists', 'Assists') },
    { key: 'points', label: t('playerStats.points', 'Points') },
    ...(assessmentTrends ? Object.keys(assessmentTrends).map(m => ({ key: m, label: t(`assessmentMetrics.${m}` as TranslationKey, m) })) : [])
  ];

  return (
    <div className="s1-list p-4 sm:p-6 font-ui">
        {/* The name heading is visually hidden: the player picker right above
            already shows the name (review round 2, 11b), but screen readers still
            get a heading that says whose statistics follow. */}
        <h2 className="sr-only">{statsPlayerName(player, nameStyle)}</h2>

        {/* Filter Status Indicator */}
        {selectedClubSeason !== 'all' && unfilteredPlayerStats && unfilteredPlayerStats.totalGames > playerStats.totalGames && (
          <div className={`${infoBoxStyle} p-3! mb-3`}>
            <div className="flex items-center gap-2">
              <svg className="w-4 h-4 text-ink-3 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
              </svg>
              <p className="text-sm text-ink-2">
                {t('playerStats.viewingFilteredStats', 'Showing the selected club season only ({{filtered}} of {{total}} games)', { filtered: playerStats.totalGames, total: unfilteredPlayerStats.totalGames })}
              </p>
            </div>
          </div>
        )}

        {/* Summary Stats */}
        <div className="mb-3">
          {/* Primary Stats Row with Averages - straight on the card, no inner box */}
          {/* min-w-0 cells and a wrap point after the slash: on a 360px phone
              the per-game figures ran into each other. */}
          <div className="grid grid-cols-4 gap-2 sm:gap-4 text-center [&>div]:min-w-0">
            <div>
              <p className="font-display text-4xl font-extrabold italic text-ink tabular-nums">{playerStats.totalGames}</p>
              <p className="text-sm text-ink-2 font-medium">{t('playerStats.gamesPlayed', 'Games Played')}</p>
            </div>
            <div>
              <p className="font-display text-4xl font-extrabold italic text-ink tabular-nums">{playerStats.totalGoals}</p>
              <p className="text-sm text-ink-2 font-medium">{t('playerStats.goals', 'Goals')}</p>
            </div>
            <div>
              <p className="font-display text-4xl font-extrabold italic text-ink tabular-nums">{playerStats.totalAssists}</p>
              <p className="text-sm text-ink-2 font-medium">{t('playerStats.assists', 'Assists')}</p>
            </div>
            <div>
              <p className="font-display text-4xl font-extrabold italic text-ink tabular-nums">{playerStats.totalGoals + playerStats.totalAssists}</p>
              <p className="text-sm text-ink-2 font-medium">{t('playerStats.points', 'Points')}</p>
            </div>
          </div>
          {/* Wearing the armband, only when it happened. A zero here would
              read as a mark against the player rather than as a fact. */}
          {playerStats.totalCaptaincies > 0 && (
            <p className="mt-3 text-sm text-ink-2 text-center" data-testid="player-captaincies">
              {t('playerStats.captainGames', 'Captain in {{count}} games', {
                count: playerStats.totalCaptaincies,
              })}
            </p>
          )}
          {/* The case file: what this player did, dated, for a coach who was
              not there. Fact only, so it lives next to the numbers, not the
              ratings. */}
          <button
            type="button"
            onClick={() => setShowEvidence(true)}
            data-testid="player-evidence"
            className={`${secondaryButtonStyle} mt-4 w-full`}
          >
            {t('evidence.button', 'Share player summary')}
          </button>
        </div>
        <GameRecapModal
          isOpen={showEvidence}
          onClose={() => setShowEvidence(false)}
          recap={evidenceText}
          title={t('evidence.title', 'Player summary')}
          hero={
            <PlayerHero
              name={player.name}
              period={periodLabel}
              games={playerStats.totalGames}
              goals={playerStats.totalGoals}
              assists={playerStats.totalAssists}
            />
          }
          sections={[
            { key: 'totals', label: t('evidence.sectionTotals', 'Totals'), checked: sections.totals },
            { key: 'competitions', label: t('evidence.competitions', 'Leagues and tournaments'), checked: sections.competitions },
            { key: 'notes', label: t('evidence.sectionNotes', 'Notes'), checked: sections.notes },
            { key: 'games', label: t('evidence.sectionGames', 'Every game'), checked: sections.games },
          ]}
          onToggleSection={(key) =>
            setSections((prev) => ({ ...prev, [key]: !prev[key as keyof EvidenceSections] }))
          }
        />

        {/* Positions played - this player's spread over the current scope */}
        {positionSummary && (
          <div className={`border-t border-hairline pt-4 mt-4 mb-3 ${positionSummary.totalGames / (playerStats.totalGames || 1) < 0.5 ? 'opacity-60' : ''}`}>
            <div className="flex items-center justify-between gap-2 mb-1">
              <h3 className={cardHeadingStyle}>
                {t('playerStats.positionsPlayed.title', 'Positions played')}
              </h3>
              {positionSummary.narrow && (
                <span className="shrink-0 text-xs font-medium text-ink-2">
                  {t('gameStatsModal.positionBalance.narrow', 'Narrow')}
                </span>
              )}
            </div>
            <p className="text-sm text-ink-3 mb-3">
              {t('gameStatsModal.positionBalance.gamesCovered', 'Positions recorded in {{recorded}}/{{scanned}} games', {
                recorded: positionSummary.totalGames,
                scanned: playerStats.totalGames,
              })}
            </p>
            {/* Positions played, back-to-front, in the app's muted-label + white-count stat style. */}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {POSITION_IDS.filter(id => (positionSummary.byPosition[id] ?? 0) > 0).map(id => (
                <span key={id} className="text-ink-2">
                  {t(positionAbbrevKey(id, positionSummarySport).key as TranslationKey, positionAbbrevKey(id, positionSummarySport).fallback)}{' '}
                  <span className="text-ink font-semibold">{positionSummary.byPosition[id]}</span>
                </span>
              ))}
            </div>
            {positionSummary.narrow && (
              <p className="text-sm text-ink-3 mt-3">
                {t('playerStats.positionsPlayed.narrowHint', 'Played only one line this season - a chance to broaden.')}
              </p>
            )}
            {externalPositionGames.length > 0 && (
              <p className="text-xs text-ink-3 mt-2">
                <span className={`${neutralBadgeStyle} mr-1.5`}>{t('playerStats.external', 'ADDED')}</span>
                {t('playerStats.positionsPlayed.includesExternal', { count: externalPositionGames.length, defaultValue: 'Includes {{count}} added games with recorded positions.' })}
              </p>
            )}
          </div>
        )}

        <ExternalGamesSection
          player={player}
          seasons={seasons}
          tournaments={tournaments}
          teams={teams}
          selectedGameTypeFilter={selectedGameTypeFilter}
          countedIds={countedAdjustmentIds}
          onAdjustmentsChange={setAdjustments}
          opponentPool={opponentPool}
          clubSeasonStartDate={clubSeasonStartDate}
        />

        {/* Game by Game Stats - Title and Chart */}
        <div className="mt-6">
          <h3 className={`${cardHeadingStyle} mb-2`}>{t('playerStats.gameLog', 'Game Log')}</h3>
          <div className="mb-2">
            <label htmlFor="metric-select" className="block text-sm font-medium text-ink-2 mb-1">{t('playerStats.metricSelect', 'Select Metric')}</label>
            <select
              id="metric-select"
              value={selectedMetric}
              onChange={(e) => setSelectedMetric(e.target.value)}
              className={selectStyle}
            >
              {metricOptions.map(opt => (
                <option key={opt.key} value={opt.key}>{opt.label}</option>
              ))}
            </select>
          </div>
        <div className="mb-4">
          {selectedMetric === 'goalsAssists' ? (
            <SparklineChart
              data={playerStats.gameByGameStats}
              goalsLabel={t('playerStats.goals', 'Goals')}
              assistsLabel={t('playerStats.assists', 'Assists')}
            />
          ) : (
            <MetricAreaChart
              data={
                selectedMetric === 'goals' || selectedMetric === 'assists' || selectedMetric === 'points'
                  ? playerStats.gameByGameStats.map(g => ({ date: g.date, value: g[selectedMetric] }))
                  : (assessmentTrends?.[selectedMetric] || [])
              }
              label={metricOptions.find(o => o.key === selectedMetric)?.label || selectedMetric}
            />
          )}
        </div>
      </div>

      {assessmentsEnabled && hasAnyAssessment && (
        <div className="mt-6">
          <button
            type="button"
            onClick={() => setShowRatings(v => !v)}
            className="text-left w-full bg-white/[0.03] p-3 rounded-2xl flex justify-between items-center hover:bg-white/[0.06] min-h-12 transition-colors"
            aria-expanded={showRatings}
          >
            <span className="font-semibold text-ink">{t('playerStats.performanceRatings', 'Performance Ratings')}</span>
            <span className="text-sm text-ink-3">{showRatings ? '-' : '+'}</span>
          </button>
          {showRatings && (
            <div className="mt-2 space-y-4 text-sm">
              <div className="space-y-2 px-2">
                {/* Season scope (assessments only) - shown when data spans >1 club season */}
                {hasMultipleSeasons && (
                  <div className="flex gap-2">
                    {([
                      ['all', t('playerStats.seasonAll', 'All seasons')],
                      ['season', t('playerStats.seasonCurrent', 'Current season')],
                    ] as ['all' | 'season', string][]).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setAssessmentSeason(value)}
                        aria-pressed={assessmentSeason === value}
                        className={`flex-1 whitespace-nowrap px-3 py-2 rounded-full text-sm font-medium transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-carbon ${
                          assessmentSeason === value ? 's1-seg-on text-ink shadow-[inset_0_0_0_1.5px_var(--color-action)]' : 's1-ghost text-ink-2'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                {/* Scope: which recent assessments to consider (full-width segmented) */}
                <div className="flex gap-2">
                  {([
                    ['all', t('playerStats.scopeAll', 'All games')],
                    ['last10', t('playerStats.scopeLast10', 'Last 10')],
                    ['last5', t('playerStats.scopeLast5', 'Last 5')],
                  ] as [AssessmentScope, string][]).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setScope(value)}
                      aria-pressed={scope === value}
                      className={`flex-1 whitespace-nowrap px-3 py-2 rounded-full text-sm font-medium transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-carbon ${
                        scope === value ? 's1-seg-on text-ink shadow-[inset_0_0_0_1.5px_var(--color-action)]' : 's1-ghost text-ink-2'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {/* Weighting toggles */}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setRecencyWeighted(v => !v)}
                    aria-pressed={recencyWeighted}
                    title={t('playerStats.recencyWeightedTooltip', 'Weight recent games more, to show current form rather than the lifetime average')}
                    className={`flex-1 whitespace-nowrap px-3 py-2 rounded-full text-sm font-medium transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-carbon ${
                      recencyWeighted ? 's1-seg-on text-ink shadow-[inset_0_0_0_1.5px_var(--color-action)]' : 's1-ghost text-ink-2'
                    }`}
                  >
                    {t('playerStats.recencyWeighted', 'Current form')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const val = !useDemandCorrection;
                      setUseDemandCorrection(val);
                      // Pass userId to avoid DataStore initialization conflicts (MATCHOPS-LOCAL-2N)
                      updateAppSettings({ useDemandCorrection: val }, userId).catch((error) => {
                        logger.warn('[PlayerStatsView] Failed to save demand correction preference (non-critical)', { val, error });
                      });
                    }}
                    aria-pressed={useDemandCorrection}
                    title={t('playerStats.useDemandCorrectionTooltip', 'When enabled, ratings from harder games count more')}
                    className={`flex-1 whitespace-nowrap px-3 py-2 rounded-full text-sm font-medium transition-colors shadow-sm focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-carbon ${
                      useDemandCorrection ? 's1-seg-on text-ink shadow-[inset_0_0_0_1.5px_var(--color-action)]' : 's1-ghost text-ink-2'
                    }`}
                  >
                    {t('playerStats.useDemandCorrection', 'By difficulty')}
                  </button>
                </div>
              </div>
              {playerDevelopment ? (
              <>
              {showRadar && (
                <div className="px-2">
                  <PlayerDevelopmentRadar
                    axes={radarAxes}
                    max={ASSESSMENT_MAX}
                    currentLabel={t('playerStats.radarNow', 'Now')}
                    baselineLabel={t('playerStats.radarBaseline', 'Season start')}
                  />
                </div>
              )}
              {(playerDevelopment.focusAreas.length > 0 || playerDevelopment.strengths.length > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 px-2">
                  {playerDevelopment.strengths.length > 0 && (
                    <div className="bg-white/[0.03] rounded-2xl shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)] p-3">
                      <div className="flex items-center gap-2 mb-2">
                        <span className="w-1.5 h-3.5 rounded-full bg-win" />
                        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-2">{t('playerStats.strengths', 'Strengths')}</p>
                      </div>
                      <ul className="space-y-1">
                        {playerDevelopment.strengths.map(m => (
                          <li key={m} className="flex items-center justify-between gap-2 text-sm text-ink">
                            <span>{t(`assessmentMetrics.${m}` as TranslationKey, m)}</span>
                            <span className={trendMeta(playerDevelopment.metrics[m].direction).className} title={trendMeta(playerDevelopment.metrics[m].direction).title}>{trendMeta(playerDevelopment.metrics[m].direction).arrow}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {playerDevelopment.focusAreas.length > 0 && (
                    <div className="bg-white/[0.03] rounded-2xl shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)] p-3">
                      <div className="flex items-center gap-2 mb-2">
                        <span className="w-1.5 h-3.5 rounded-full bg-action" />
                        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-2">{t('playerStats.focusAreas', 'Focus areas')}</p>
                      </div>
                      <ul className="space-y-1">
                        {playerDevelopment.focusAreas.map(m => (
                          <li key={m} className="flex items-center justify-between gap-2 text-sm text-ink">
                            <span>{t(`assessmentMetrics.${m}` as TranslationKey, m)}</span>
                            <span className={trendMeta(playerDevelopment.metrics[m].direction).className} title={trendMeta(playerDevelopment.metrics[m].direction).title}>{trendMeta(playerDevelopment.metrics[m].direction).arrow}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
              {showRadar && isCardExportSupported() && (
                <div className="px-2">
                  <button
                    type="button"
                    onClick={handleExportReport}
                    className={`${secondaryButtonStyle} w-full`}
                  >
                    {t('playerStats.exportReport', 'Export development report')}
                  </button>
                </div>
              )}
              <div className="space-y-2">
                {Object.entries(playerDevelopment.metrics)
                  .filter(([, d]) => d.level > 0)
                  .map(([metric, d]) => {
                    const trend = trendMeta(d.direction);
                    return (
                      <div key={metric} className="flex items-center gap-x-2 px-2 tight:flex-wrap">
                        <span className="w-28 shrink-0 tight:w-full text-ink">{t(`assessmentMetrics.${metric}` as TranslationKey, metric)}</span>
                        <RatingBar value={d.level} max={ASSESSMENT_MAX} valueLabel={formatRatingBand(d.level)} />
                        <span className={`w-4 text-center ${trend.className}`} title={trend.title} aria-label={trend.title}>{trend.arrow}</span>
                      </div>
                    );
                  })}
                <div className="flex items-center gap-x-2 px-2 mt-2 tight:flex-wrap">
                  <span className="w-28 shrink-0 tight:w-full text-ink">{t('playerAssessmentModal.overallLabel', 'Overall')}</span>
                  <RatingBar value={playerDevelopment.overall.level} valueLabel={formatRatingBand(playerDevelopment.overall.level)} />
                  <span className={`w-4 text-center ${trendMeta(playerDevelopment.overall.direction).className}`} title={trendMeta(playerDevelopment.overall.direction).title} aria-label={trendMeta(playerDevelopment.overall.direction).title}>{trendMeta(playerDevelopment.overall.direction).arrow}</span>
                </div>
                <div className="flex items-center gap-x-2 px-2 tight:flex-wrap">
                  <span className="w-28 shrink-0 tight:w-full text-ink">{t('playerStats.avgRating', 'Avg Rating')}</span>
                  <RatingBar value={playerDevelopment.finalScore} max={ASSESSMENT_MAX} valueLabel={formatRatingBand(playerDevelopment.finalScore)} />
                  <span className="w-4" />
                </div>
                <div className="text-xs text-ink-3 text-right">
                  {playerDevelopment.count} {t('playerStats.ratedGames', 'rated games')}
                </div>
              </div>
              {assessmentTrends && (
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(assessmentTrends).map(([metric, data]) => (
                    <div key={metric} className="bg-white/[0.03] p-2 rounded-2xl">
                      <p className="text-sm text-ink-2 mb-1">{t(`assessmentMetrics.${metric}` as TranslationKey, metric)}</p>
                      <MetricTrendChart data={data} />
                    </div>
                  ))}
                </div>
              )}
              {assessmentNotes.length > 0 && (
                <div>
                  <h4 className={`${cardHeadingStyle} mb-1`}>{t('playerStats.notes', 'Assessment Notes')}</h4>
                  <ul className="list-disc list-inside space-y-1">
                    {assessmentNotes.map(n => (
                      <li key={n.date} className="text-xs text-ink-2">
                        {formatDisplayDate(n.date)} - {n.notes}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              </>
              ) : (
                <p className="px-2 text-sm text-ink-3">{t('playerStats.noAssessmentsForPeriod', 'No assessments for this period.')}</p>
              )}
            </div>
          )}
        </div>
      )}

        {playerNotes.length > 0 && (
          <div data-testid="player-notes" className="s1-list p-4 font-ui mt-2">
            <h3 className="text-base font-semibold text-ink mb-2">{t('playerStats.notesTitle', 'Notes')}</h3>
            <ul className="space-y-2">
              {playerNotes.map((n) => (
                <li key={n.id} className="text-sm text-ink">
                  <span className="text-xs text-ink-3">
                    {n.gameDate ? formatDisplayDate(n.gameDate) : ''}{n.opponentName ? ` - ${n.opponentName}` : ''}
                    {' - '}
                    {n.period ? `P${n.period} ` : ''}
                    {`${String(Math.floor(n.time / 60)).padStart(2, '0')}:${String(Math.floor(n.time % 60)).padStart(2, '0')}`}
                  </span>
                  <p className="whitespace-pre-wrap break-words">{n.text}</p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {player && playerNotes.length > 0 && (
          <div className="mt-2">
            {/* Read-only, like the translation panel: it reads the record back
                and cannot become part of it. */}
            <PlayerNotesSummaryCard
              player={player}
              notes={playerNotes}
              roster={notesRoster}
              language={i18n.language}
            />
          </div>
        )}

        {/* Performance by Season/Tournament */}
        <div className="space-y-4 mt-2">
          {Object.keys(playerStats.performanceBySeason).length > 0 && (
            <div className={COMPETITION_BOX}>
              <h4 className="px-3 pt-3 pb-1 text-base font-semibold text-ink">{t('playerStats.seasonPerformance', 'League stats')}</h4>
              <div>
                {Object.entries(playerStats.performanceBySeason).map(([id, stats]) => (
                  <div key={id} className={COMPETITION_ROW}>
                    <p className="font-semibold text-ink mb-1 break-words">{stats.name}</p>
                    <div className={COMPETITION_GRID}>
                      <div><p className="font-bold text-ink tabular-nums">{stats.gamesPlayed}</p><p className={COMPETITION_LABEL}>{t('playerStats.gamesPlayed_short', 'GP')}</p></div>
                      <div><p className="font-bold text-ink tabular-nums">{stats.goals}</p><p className={COMPETITION_LABEL}>{t('playerStats.goals', 'Goals')}</p></div>
                      <div><p className="font-bold text-ink tabular-nums">{stats.assists}</p><p className={COMPETITION_LABEL}>{t('playerStats.assists', 'Assists')}</p></div>
                      <div><p className="font-bold text-ink tabular-nums">{stats.points}</p><p className={COMPETITION_LABEL}>{t('playerStats.points', 'Points')}</p></div>
                      <div><p className="font-bold text-ink tabular-nums">{stats.fairPlayCards || 0}</p><p className={COMPETITION_LABEL}>{t('playerStats.fairPlayLabel', 'Fair play')}</p></div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {Object.keys(playerStats.performanceByTournament).length > 0 && (
            <div className={COMPETITION_BOX}>
              <h4 className="px-3 pt-3 pb-1 text-base font-semibold text-ink">{t('playerStats.tournamentPerformance', 'Tournament stats')}</h4>
              <div>
                {Object.entries(playerStats.performanceByTournament).map(([id, stats]) => (
                  <div key={id} className={COMPETITION_ROW}>
                    <p className="font-semibold text-ink mb-1 flex flex-wrap items-center gap-x-2">
                      {stats.name}
                      {stats.isTournamentWinner && (
                        <span className="text-ink-2 flex items-center gap-1 text-sm">
                          🏆 {t('playerStats.fairPlayTrophy', 'Fair Play Trophy')}
                        </span>
                      )}
                    </p>
                    <div className={COMPETITION_GRID}>
                      <div><p className="font-bold text-ink tabular-nums">{stats.gamesPlayed}</p><p className={COMPETITION_LABEL}>{t('playerStats.gamesPlayed_short', 'GP')}</p></div>
                      <div><p className="font-bold text-ink tabular-nums">{stats.goals}</p><p className={COMPETITION_LABEL}>{t('playerStats.goals', 'Goals')}</p></div>
                      <div><p className="font-bold text-ink tabular-nums">{stats.assists}</p><p className={COMPETITION_LABEL}>{t('playerStats.assists', 'Assists')}</p></div>
                      <div><p className="font-bold text-ink tabular-nums">{stats.points}</p><p className={COMPETITION_LABEL}>{t('playerStats.points', 'Points')}</p></div>
                      <div><p className="font-bold text-ink tabular-nums">{stats.fairPlayCards || 0}</p><p className={COMPETITION_LABEL}>{t('playerStats.fairPlayLabel', 'Fair play')}</p></div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Individual Game Log List: one hairline grouped list, each row led by
            the same V/T/H disc as the home screen's results. */}
        <div className="flex-grow mt-4">
          <div>
            {playerStats.gameByGameStats.length > 0 ? (
              playerStats.gameByGameStats.map(game => {
                // External games use a div instead of button (not clickable)
                const GameWrapper = game.isExternal ? 'div' : 'button';
                return (
                  <GameWrapper
                    key={game.gameId}
                    {...(game.isExternal ? {} : { type: 'button' as const })}
                    className={`relative w-full min-h-14 flex items-center gap-3 py-2.5 pr-1 text-left rounded-[14px] transition-colors before:absolute before:top-0 before:left-11 before:right-0 before:h-px before:bg-hairline first:before:hidden ${!game.isExternal ? 'hover:bg-white/[0.03] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action' : ''}`}
                    onClick={game.isExternal ? undefined : () => onGameClick(game.gameId)}
                    data-testid={`player-game-row-${game.gameId}`}
                  >
                    <ResultDisc result={game.result} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate tight:whitespace-normal tight:overflow-visible tight:break-words font-semibold leading-[1.25] text-ink">
                        {/* Both teams of an added game, home team first like the score. */}
                        {game.isExternal && game.externalTeamName && gameSide(game.homeOrAway) === 'away' ? (
                          <>{game.opponentName} {t('playerStats.vs', 'vs')} <span className="text-ink-3">{game.externalTeamName}</span></>
                        ) : (
                          <>
                            {game.isExternal && game.externalTeamName && (
                              <span className="text-ink-3">{game.externalTeamName} </span>
                            )}
                            {t('playerStats.vs', 'vs')} {game.opponentName}
                          </>
                        )}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[13px] leading-5 text-ink-3">
                        <span>{formatDisplayDate(game.date)}</span>
                        {game.isExternal && (
                          <span className={neutralBadgeStyle} title={t('playerStats.externalGame', 'Added game')}>{t('playerStats.external', 'ADDED')}</span>
                        )}
                        {game.receivedFairPlayCard && (
                          <span className={neutralBadgeStyle} title={t('playerStats.fairPlayCard', 'Fair Play Card')}>FP</span>
                        )}
                        {game.gameType === 'futsal' && (
                          <span className={neutralBadgeStyle} title={t('common.gameTypeFutsal', 'Futsal')}>{t('common.gameTypeFutsal', 'Futsal')}</span>
                        )}
                        {!game.isExternal && Boolean(savedGames[game.gameId]?.assessments?.[player.id]) && (
                          <span className={neutralBadgeStyle} title={t('playerStats.assessed', 'Assessed')}>{t('playerStats.assessed', 'Assessed')}</span>
                        )}
                      </span>
                    </span>
                    {/* The team's score, coloured by result like the disc
                        (shared RESULT_CLASSES); none for an external game
                        logged without one. */}
                    {typeof game.ourScore === 'number' && typeof game.theirScore === 'number' && (
                      <span className="flex-none">
                        <span
                          className={`block whitespace-nowrap pr-[3px] text-right font-display text-[26px] font-extrabold italic leading-none tabular-nums ${RESULT_CLASSES[game.result].numeral}`}
                          data-testid="player-game-score"
                        >
                          {formatScore(game.ourScore, game.theirScore, game.homeOrAway)}
                        </span>
                        <HomeAwayMark homeOrAway={game.homeOrAway} />
                      </span>
                    )}
                    {/* The player's own goals + assists: white, 0+0 dimmed. */}
                    <span
                      className="w-12 flex-none text-right"
                      title={`${t('playerStats.goals', 'Goals')} + ${t('playerStats.assists', 'Assists')}`}
                    >
                      <span
                        className={`block font-bold text-[15px] leading-5 tabular-nums ${game.goals + game.assists > 0 ? 'text-ink' : 'text-ink-3 font-medium'}`}
                        data-testid="player-game-ga"
                      >
                        {game.goals}+{game.assists}
                      </span>
                      <span className="block text-xs font-medium uppercase tracking-[0.08em] text-ink-3">{t('playerStats.goalsAssistsShort', 'G+A')}</span>
                    </span>
                  </GameWrapper>
                );
              })
            ) : (
              <div className="text-center py-6">
                {unfilteredPlayerStats && unfilteredPlayerStats.totalGames > 0 ? (
                  // Player has games, but the filters hide them (club season, sport,
                  // gender - review 7.L4: the message used to blame the season only)
                  <div className={infoBoxStyle}>
                    <p className="text-ink-2 mb-2">
                      {t('playerStats.noGamesForSeason', 'No games match the selected filters.')}
                    </p>
                    <p className="text-sm text-ink-3">
                      {t('playerStats.changeSeasonFilter', 'This player has {{count}} game(s) outside these filters. Widen the filters above to see them.', { count: unfilteredPlayerStats.totalGames })}
                    </p>
                  </div>
                ) : (
                  // Player genuinely has no games
                  <p className="text-ink-3">{t('playerStats.noGames', 'No game data available.')}</p>
                )}
              </div>
            )}
          </div>
        </div>
    </div>
  );
};

export default PlayerStatsView; 
