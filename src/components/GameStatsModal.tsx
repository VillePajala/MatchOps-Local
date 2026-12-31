'use client';

import { matchesSearch, playerSearchFields } from '@/utils/listSearch';
import { sortPlayersByLastName, playerListLabel } from '@/utils/gamePlayerList';
import { playersForRedaction } from '@/utils/gamePacket';
import type { AdjustmentScope } from '@/utils/adjustmentScope';
import { DEFAULT_GAME_ID } from '@/config/constants';
import { countsAsPlayed } from '@/utils/matchPlayedDefault';
import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { Combobox } from '@headlessui/react';
import { HiChevronDown, HiOutlineChartBar, HiOutlineMagnifyingGlass, HiOutlineClipboardDocument } from 'react-icons/hi2';
import { EmptyCard, FailedCard } from '@/components/StateCards';
import { HiOutlineShare } from 'react-icons/hi';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import logger from '@/utils/logger';
import { Player, PlayerStatRow, Season, Tournament, Team, Personnel, PlayerStatAdjustment } from '@/types';
import { GameEvent, SavedGamesCollection, AppState } from '@/types';
import type { GameType } from '@/types/game';
import type { ShootoutKick } from '@/types/game';
import { getShootoutTally } from '@/utils/shootout';
import { getSeasons as utilGetSeasons } from '@/utils/seasons';
import { getTournaments as utilGetTournaments } from '@/utils/tournaments';
import { computeTeamRecord } from '@/utils/teamRecord';
import { getTeams as utilGetTeams } from '@/utils/teams';
import PlayerStatsView from './PlayerStatsView';
import { calculateTeamAssessmentAverages } from '@/utils/assessmentStats';
import { extractClubSeasonsFromGames, getClubSeasonForDate } from '@/utils/clubSeason';
import { getAppSettings, DEFAULT_CLUB_SEASON_START_DATE, DEFAULT_CLUB_SEASON_END_DATE } from '@/utils/appSettings';
import { useDataStore } from '@/hooks/useDataStore';
import { useToast } from '@/contexts/ToastProvider';
import ConfirmationModal from './ConfirmationModal';
import DictationInbox from './GameStatsModal/components/DictationInbox';
import GameNotesList from './GameStatsModal/components/GameNotesList';
import ReportDraftPanel from './GameStatsModal/components/ReportDraftPanel';
import SpokenReportPanel from './GameStatsModal/components/SpokenReportPanel';
import PlayerPositionsEditor from './PlayerPositionsEditor';
import type { AiMeta, GameNoteInput } from '@/types/game';
import type { DictationControls } from '@/hooks/useDictationCapture';
import GameRecapModal from './GameRecapModal';
import PlanDayReportLauncher from './PlanDayReportLauncher';
import { useLastDayGamePlan } from '@/hooks/useDayReportPrompt';
import GameNoteComposer from './GameStatsModal/components/GameNoteComposer';
import { buildTasoReport, hasTasoNumber } from '@/utils/tasoReport';
import GameWrapUpCard from './GameWrapUpCard';
import { buildGameRecap } from '@/utils/gameRecap';
import { resolveStatsNameStyle, statsPlayerName } from '@/utils/playerDisplayName';
import { extraTimeGoals } from '@/utils/matchStructure';
import { orderEventsByTime } from '@/utils/goalTiming';
import { competitionRowRelevant, computeGameCompleteness } from '@/utils/gameCompleteness';
import { useAppLayout } from '@/hooks/useAppLayout';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import { dictationVocabularyFor } from '@/utils/transcription';
import {
  CollapsibleModalHeader,
  useCollapsingHeader,
  modalContainerStyle,
  cardStyle,
  sectionLabelStyle,
  subtextStyle,
  inputBaseStyle,
  selectStyle,
  secondaryButtonStyle,
  primaryButtonStandardStyle,
  primaryButtonStyle,
  chipStyle,
  infoBoxStyle,
  segmentTrackStyle,
  segmentFitStyle,
  segmentFitSelectedStyle,
  linkStyle,
} from '@/styles/modalStyles';
import { resolveGameResult } from '@/utils/gameResult';
import { curatedOpponentNames, groupOpponentVariants } from '@/utils/opponentNames';
import { computeHeadToHead } from '@/utils/headToHead';
import HeadToHeadCard from '@/components/GameStatsModal/components/HeadToHeadCard';
import OpponentNameSweepModal from '@/components/OpponentNameSweepModal';
import { queryKeys } from '@/config/queryKeys';

// Import extracted hooks
import { useGameStats } from './GameStatsModal/hooks/useGameStats';
import { useTournamentSeasonStats } from './GameStatsModal/hooks/useTournamentSeasonStats';
import { useGoalEditor } from './GameStatsModal/hooks/useGoalEditor';
import { useStatsFilters } from './GameStatsModal/hooks/useStatsFilters';

// Import shared utilities
import { filterGameIds } from './GameStatsModal/utils/gameFilters';

// Import extracted components
import {
  PlayerStatsTable,
  GameInfoCard,
  GoalEventList,
  GameNotesEditor,
  FilterControls,
  TeamPerformanceCard,
  PersonnelSummaryCard,
  PositionBalanceSection,
} from './GameStatsModal/components';
import { StatsFilterPanel } from './GameStatsModal/components/StatsFilterPanel';
import { useAiProviderState } from '@/utils/aiProvider';
import { useLabsEnabled } from '@/utils/labs';
import { ASSESSMENTS_FEATURE_AVAILABLE } from '@/hooks/useAssessmentsEnabled';
import CoverageNudgeCard from './GameStatsModal/components/CoverageNudgeCard';
import TranslateReportPanel from './GameStatsModal/components/TranslateReportPanel';
import type { ReportDraftHandle } from './GameStatsModal/components/ReportDraftPanel';
import { useDraftEstimate } from '@/hooks/useDraftEstimate';

// Import types
import type { SortableColumn, SortDirection, StatsTab } from './GameStatsModal/types';
import { MODAL_BACKDROP, Z_LAYER } from '@/styles/modalStyles';
import { appLocale } from '@/utils/localeFormat';

/** Stable no-op callback to avoid creating new function references on each render */
const NOOP = () => {};

/** Flatten Map<playerId, adjustments[]> into a single array */
function flattenAdjustmentsMap(map: Map<string, PlayerStatAdjustment[]>): PlayerStatAdjustment[] {
  const flat: PlayerStatAdjustment[] = [];
  for (const adjs of map.values()) {
    for (const adj of adjs) {
      flat.push(adj);
    }
  }
  return flat;
}

interface GameStatsModalProps {
  isOpen: boolean;
  onClose: () => void;
  teamName: string;
  opponentName: string;
  gameDate: string;
  homeScore: number;
  awayScore: number;
  homeOrAway: 'home' | 'away';
  gameLocation?: string;
  fieldNumber?: string;
  locationLat?: number;
  locationLng?: number;
  gameTime?: string;
  numPeriods?: number;
  /** Extra time played (review 11.1): its score is shown beside the final one. */
  extraTimePeriods?: number;
  extraTimeMinutes?: number;
  periodDurationMinutes?: number;
  wentToOvertime?: boolean;
  wentToPenalties?: boolean;
  shootoutKicks?: ShootoutKick[];
  availablePlayers: Player[];
  gameEvents: GameEvent[];
  gameNotes?: string;
  playerPositions?: Record<string, string[]>;
  onGameNotesChange?: (notes: string) => void;
  onUpdateGameEvent?: (updatedEvent: GameEvent) => void;
  /** Kirjuri (PR 3): the dictation inbox accepted a clip. */
  /** Returns true when the note was stored; the inbox deletes the clip's audio only then. */
  onAddGameNote?: (note: GameNoteInput) => boolean;
  /** Phase 4: shared mic controls, so the spoken report reuses the overlay's recorder. */
  dictation?: DictationControls;
  /** Phase 3: stores an approved AI report draft. False = nothing was stored. */
  onApplyReportDraft?: (payload: { gameNotes: string; aiMeta?: AiMeta; noteEvents: GameEvent[] }) => boolean;
  selectedPlayerIds: string[];
  savedGames: SavedGamesCollection;
  /** The saved games are still being read / could not be read: "no games yet" would be a guess then. */
  gamesLoading?: boolean;
  gamesLoadFailed?: boolean;
  currentGameId: string | null;
  gamePersonnel?: string[];
  personnelDirectory?: Personnel[];
  onExportOneExcel?: (gameId: string) => void;
  onDeleteGameEvent?: (goalId: string) => void | Promise<boolean>;
  onExportAggregateExcel?: (gameIds: string[], aggregateStats: PlayerStatRow[]) => void;
  onExportPlayerExcel?: (playerId: string, playerData: PlayerStatRow, gameIds: string[], adjustmentScope?: AdjustmentScope) => void;
  initialSelectedPlayerId?: string | null;
  /** Tab to land on when opening (menu match-vs-team stats entries). */
  initialTab?: StatsTab;
  /** Team filter to open with (Home's "Joukkueet" rows): a team id, or 'legacy'. */
  initialTeamId?: string;
  /**
   * League / tournament filter to open with (a competition summary's "Näytä
   * kaikki tilastot"): applied to the 'season' or 'tournament' initialTab.
   */
  initialCompetitionId?: string;
  onGameClick?: (gameId: string) => void;
  masterRoster?: Player[];
  onOpenSettings?: () => void;
  /** Opens the roster (where shirt numbers are edited) from the match-sheet hint. */
  onOpenRoster?: () => void;
  /** W6/W7: the wrap-up rows open GAME settings (Ottelun tiedot), NOT app
   *  settings - tapping a row lands where the item can be completed. */
  onOpenGameSettings?: (section: 'roster' | 'competition') => void;
  /** Positions played moved here from Ottelun tiedot (Phase 1b). Autosave persists like notes. */
  onPlayerPositionsChange?: (positions: Record<string, string[]>) => void;
  /** Live session game type for the positions editor (review #752): the saved-games
   *  cache can lag the session right after creation, so the host passes it directly. */
  gameType?: GameType;
  onOpenAssessments?: () => void;
  /** Phase 1b: the Goals step offers one way to add a goal - the existing goal log
   *  modal, reached by the same leave-and-land hand-off the wrap-up rows use. */
  onAddGoal?: () => void;
  /**
   * Club-level surface (L.4): hide the current-game tab entirely and land on
   * the aggregate side. The host renders this with NO live match behind it,
   * so the current-game props are neutral placeholders there.
   */
  aggregateOnly?: boolean;
  /**
   * Match-side surface (deep-review B2): current-game tab ONLY. The
   * aggregate tabs live on the club-stats surface ("Joukkueen tilastot ->"
   * in the menu / Home Tilastot); duplicating them here kept the RETIRED
   * in-place game switch reachable through the aggregate game log.
   */
  currentGameOnly?: boolean;
  /**
   * C7: the finish screen's sticky "Valmis". The host closes the screen, goes
   * to Home and confirms the save; the match status is not changed here.
   * Omit to show no button.
   */
  onFinishDone?: () => void;
}

const GameStatsModal: React.FC<GameStatsModalProps> = ({
  isOpen,
  onClose,
  teamName,
  opponentName,
  gameDate,
  homeScore,
  awayScore,
  homeOrAway,
  gameLocation,
  fieldNumber,
  locationLat,
  locationLng,
  gameTime,
  numPeriods,
  extraTimePeriods,
  extraTimeMinutes,
  periodDurationMinutes,
  wentToOvertime,
  wentToPenalties,
  shootoutKicks,
  availablePlayers,
  gameEvents,
  gameNotes = '',
  playerPositions,
  onGameNotesChange = NOOP,
  onUpdateGameEvent = NOOP,
  onAddGameNote,
  onApplyReportDraft,
  dictation,
  selectedPlayerIds,
  savedGames,
  gamesLoading = false,
  gamesLoadFailed = false,
  currentGameId,
  gamePersonnel = [],
  personnelDirectory = [],
  onExportOneExcel,
  onDeleteGameEvent,
  onExportAggregateExcel,
  onExportPlayerExcel,
  initialSelectedPlayerId = null,
  initialTab,
  initialTeamId,
  initialCompetitionId,
  onGameClick = NOOP,
  aggregateOnly = false,
  currentGameOnly = false,
  masterRoster = [],
  onOpenSettings,
  onOpenRoster,
  onOpenGameSettings,
  onPlayerPositionsChange,
  gameType,
  onOpenAssessments,
  onAddGoal,
  onFinishDone,
}) => {
  const { t, i18n } = useTranslation();
  const headerCollapse = useCollapsingHeader();
  const { showToast } = useToast();
  const { userId, getStore } = useDataStore();

  // Date formatting helper
  const formatDisplayDate = useCallback((isoDate: string): string => {
    if (!isoDate) return t('common.notSet', 'Not Set');
    try {
      const date = new Date(isoDate);
      if (isNaN(date.getTime())) {
        logger.warn('Invalid date value in formatDisplayDate', { isoDate });
        return isoDate;
      }

      // One source for the locale (review 8.4): Finnish writes the month as a number.
      const locale = appLocale(i18n.language);
      const formatter = new Intl.DateTimeFormat(
        locale,
        {
          day: 'numeric',
          month: locale === 'fi-FI' ? 'numeric' : 'short',
          year: 'numeric'
        }
      );

      return formatter.format(date);
    } catch (error) {
      logger.warn('Error formatting date in GameStatsModal', { error, isoDate });
      return 'Date Error';
    }
  }, [i18n.language, t]);

  // Resolve personnel IDs to full Personnel objects
  // DEFENSIVE: Filters out undefined (deleted personnel) to prevent crashes
  //
  // Multi-tab limitation: Per-tab lock manager cannot prevent cross-tab race conditions
  // where one tab deletes personnel while another tab assigns them to a game.
  // This filtering prevents UI crashes from orphaned references but doesn't fix
  // the underlying data integrity issue.
  //
  // Future improvement: Use IndexedDB transactions with read-modify-write isolation
  const resolvedGamePersonnel = useMemo(() => {
    if (!gamePersonnel || gamePersonnel.length === 0) {
      return [] as Personnel[];
    }
    const directoryMap = new Map(personnelDirectory.map(member => [member.id, member] as const));
    return gamePersonnel
      .map(id => directoryMap.get(id))
      .filter((person): person is Personnel => Boolean(person));
  }, [gamePersonnel, personnelDirectory]);

  // Handler for when disabled season filter is clicked or settings button is clicked
  const handleOpenSeasonSettings = useCallback(() => {
    if (onOpenSettings) {
      // If parent provides a callback, use it to open Settings modal
      onOpenSettings();
    } else {
      // Otherwise, show a toast message
      const message = t('playerStats.periodNotConfiguredMessage', 'To filter statistics by period, first configure your season period (e.g., October to May) in Settings.');
      showToast(message, 'info');
    }
  }, [onOpenSettings, showToast, t]);

  // --- State ---
  const [editGameNotes, setEditGameNotes] = useState(gameNotes);
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  // Read inside the notes-sync effect without making it re-run on every keystroke.
  const isEditingNotesRef = useRef(isEditingNotes);
  isEditingNotesRef.current = isEditingNotes;
  const [showRecap, setShowRecap] = useState(false);
  const [showTaso, setShowTaso] = useState(false);
  const notesTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [sortColumn, setSortColumn] = useState<SortableColumn>('totalScore');
  // Finish view: the player-stats table is folded away until asked for.
  const [finishStatsOpen, setFinishStatsOpen] = useState(false);
  // Basic layout (review R7): the extra records sit folded under "More records".
  const [moreRecordsOpen, setMoreRecordsOpen] = useState(false);
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [filterText, setFilterText] = useState<string>('');
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  // Landing tab: an explicit initialTab (the menu's "Team stats" entry) beats
  // the player deep-link, which beats the current-game default. The modal is
  // conditionally mounted, so the initializer runs fresh on every open.
  const [activeTab, setActiveTab] = useState<StatsTab>(
    initialTab ?? (initialSelectedPlayerId ? 'player' : aggregateOnly ? 'season' : 'currentGame'),
  );
  const [localGameEvents, setLocalGameEvents] = useState<GameEvent[]>(gameEvents);
  // Current-game tab plus the four aggregate tabs, each hidden by its own host.
  const visibleTabCount = (aggregateOnly ? 0 : 1) + (currentGameOnly ? 0 : 4);

  // Counted from the games and seasons this modal ALREADY holds, rather than
  // through useOpponentVariantGroups. That hook would re-fetch every saved game
  // to render a warning banner, and savedGames is right here as a prop. Same
  // groupOpponentVariants over the same records, so it agrees with the tool the
  // banner opens; only the way the records are obtained differs.
  const nameConflicts = useMemo(
    () =>
      groupOpponentVariants([
        ...Object.values(savedGames ?? {}).map((g) => g?.opponentName ?? ''),
        ...curatedOpponentNames(seasons, tournaments),
      ]).length,
    [savedGames, seasons, tournaments],
  );
  const [showNameSweep, setShowNameSweep] = useState(false);
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(
    initialSelectedPlayerId ? availablePlayers.find(p => p.id === initialSelectedPlayerId) || null : null
  );
  const [playerQuery, setPlayerQuery] = useState('');
  const [allAdjustments, setAllAdjustments] = useState<PlayerStatAdjustment[]>([]);
  const { filters, handlers } = useStatsFilters(initialTeamId, {
    seasonId: initialTab === 'season' ? initialCompetitionId : undefined,
    tournamentId: initialTab === 'tournament' ? initialCompetitionId : undefined,
  });
  const {
    selectedSeasonIdFilter,
    selectedTournamentIdFilter,
    selectedTeamIdFilter,
    selectedSeriesIdFilter,
    selectedGameTypeFilter,
    selectedGenderFilter,
    selectedClubSeason,
    includeFriendlies,
  } = filters;
  const {
    onSeasonFilterChange,
    onTournamentFilterChange,
    onTeamFilterChange,
    onSeriesFilterChange,
    onGameTypeFilterChange,
    // onClubSeasonChange is passed via handlers object to StatsFilterPanel
    resetAllFilters,
  } = handlers;

  // Use React Query for settings management (user-scoped)
  const { data: settings, isLoading: isLoadingSettings } = useQuery({
    queryKey: [...queryKeys.settings.detail(), userId],
    queryFn: () => getAppSettings(userId),
    staleTime: Infinity, // Settings rarely change during session
    refetchOnWindowFocus: true, // Refetch on focus for cross-tab sync
    gcTime: 5 * 60 * 1000, // 5 minutes garbage collection
    enabled: isOpen, // Only fetch when modal is open
  });

  // Derive settings values with defaults
  const clubSeasonStartDate = settings?.clubSeasonStartDate ?? DEFAULT_CLUB_SEASON_START_DATE;
  const clubSeasonEndDate = settings?.clubSeasonEndDate ?? DEFAULT_CLUB_SEASON_END_DATE;
  const hasConfiguredSeasonDates = settings?.hasConfiguredSeasonDates ?? false;
  // Settings -> Player names in statistics: full name (default) or nickname.
  const nameStyle = resolveStatsNameStyle(settings);
  // Off by default (owner decision 2026-09-09), and removed for everyone for
  // now (2026-11, see useAssessmentsEnabled). One value feeds the spine step,
  // the checklist, the team card and the player view, so they cannot disagree.
  const assessmentsEnabled = ASSESSMENTS_FEATURE_AVAILABLE && (settings?.assessmentsEnabled ?? false);

  // Player pool for Player tab search: prefer full master roster; fall back to current game's available players
  const playerPool: Player[] = useMemo(() => {
    // Merge and de-duplicate by id to be safe if both lists are provided
    const map = new Map<string, Player>();
    if (masterRoster && masterRoster.length > 0) {
      masterRoster.forEach(p => map.set(p.id, p));
    }
    (availablePlayers || []).forEach(p => {
      if (!map.has(p.id)) map.set(p.id, p);
    });
    // The app's one player order (review 7.L5) - this followed roster storage order.
    return sortPlayersByLastName(Array.from(map.values()));
  }, [masterRoster, availablePlayers]);

  // Defensive: warn if player pool is empty while modal is open (likely missing data)
  useEffect(() => {
    if (isOpen && playerPool.length === 0) {
      logger.warn('[GameStatsModal] playerPool is empty (no masterRoster or availablePlayers)');
    }
  }, [isOpen, playerPool.length]);

  // Filtered players for Player tab combobox (from the unified pool)
  const filteredPlayers = useMemo(() => {
    // The app's one search (review 7.L6): name, nickname and shirt number.
    return playerPool.filter(p => matchesSearch(playerQuery, playerSearchFields(p)));
  }, [playerPool, playerQuery]);

  // Extract available club seasons from games
  const availableClubSeasons = useMemo(() => {
    const gamesArray = Object.values(savedGames || {});
    return extractClubSeasonsFromGames(gamesArray, clubSeasonStartDate, clubSeasonEndDate);
  }, [savedGames, clubSeasonStartDate, clubSeasonEndDate]);

  // --- Effects ---
  // Load seasons/tournaments/teams/adjustments when modal opens
  useEffect(() => {
    const loadData = async () => {
      if (isOpen) {
        try {
          const store = await getStore();
          const [loadedSeasons, loadedTournaments, loadedTeams, adjustmentsMap] = await Promise.all([
            utilGetSeasons(userId),
            utilGetTournaments(userId),
            utilGetTeams(userId),
            store.getAllPlayerAdjustments(),
          ]);
          setSeasons(loadedSeasons);
          setTournaments(loadedTournaments);
          setTeams(loadedTeams);
          setAllAdjustments(flattenAdjustmentsMap(adjustmentsMap));
        } catch (error) {
          logger.error('[GameStatsModal] Failed to load data:', error);
          showToast(
            t('errors.failedToLoadData', 'Failed to load data. Some features may not be available.'),
            'error'
          );
        }
      }
    };
    loadData();
  }, [isOpen, showToast, t, userId, getStore]);

  // Reload adjustments when switching to aggregate tabs
  // (user may have added external games on the Player tab)
  useEffect(() => {
    if (!isOpen || (activeTab !== 'season' && activeTab !== 'tournament' && activeTab !== 'overall')) return;
    let cancelled = false;
    const reload = async () => {
      try {
        const store = await getStore();
        const adjustmentsMap = await store.getAllPlayerAdjustments();
        if (!cancelled) {
          setAllAdjustments(flattenAdjustmentsMap(adjustmentsMap));
        }
      } catch (error) {
        if (!cancelled) {
          logger.warn('[GameStatsModal] Failed to reload adjustments', { error });
        }
      }
    };
    reload();
    return () => { cancelled = true; };
  }, [isOpen, activeTab, getStore]);

  // Sync local game events with props
  useEffect(() => {
    setLocalGameEvents(gameEvents);
  }, [gameEvents]);

  // Sync notes with props
  useEffect(() => {
    // Never while the coach is typing. The spoken report and the AI draft both
    // change gameNotes from INSIDE this step, directly under an open editor;
    // resetting here threw away whatever they had not saved yet.
    if (isOpen && !isEditingNotesRef.current) {
      setEditGameNotes(gameNotes);
      setIsEditingNotes(false);
    }
  }, [isOpen, gameNotes]);

  // Focus notes textarea when editing
  useEffect(() => {
    if (isEditingNotes) notesTextareaRef.current?.focus();
  }, [isEditingNotes]);

  // Update selected player and active tab when initialSelectedPlayerId changes
  useEffect(() => {
    if (initialSelectedPlayerId) {
      const player = playerPool.find(p => p.id === initialSelectedPlayerId);
      if (player) {
        setSelectedPlayer(player);
        setActiveTab('player');
      }
    } else if (!isOpen) {
      // Only reset when modal is closed to avoid flashing
      setActiveTab(aggregateOnly ? 'season' : 'currentGame');
      setSelectedPlayer(null);
    }
  }, [initialSelectedPlayerId, playerPool, isOpen, aggregateOnly]);

  // --- Use extracted hooks ---
  const { stats: playerStats, gameIds: processedGameIds, totals } = useGameStats({
    activeTab,
    includeFriendlies,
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
    selectedClubSeason,
    clubSeasonStartDate,
    clubSeasonEndDate,
    sortColumn,
    sortDirection,
    // The name filter belongs to the table; the Player tab has no filter box and must
    // find the chosen player's row whatever was typed there (review 5.7).
    filterText: activeTab === 'player' ? '' : filterText,
    nameStyle,
    adjustments: allAdjustments,
    playerPool,
  });

  // Games in the current stats scope, resolved from the filtered ids - fed to
  // the position-balance table (each carries playerPositions).
  // Left as the full games rather than narrowed to DiversityGame: two cards
  // read this now, and each wants different fields off the same scope.
  const scopedGames = useMemo(
    () => processedGameIds.map(id => savedGames[id]).filter((g): g is NonNullable<typeof g> => Boolean(g)),
    [processedGameIds, savedGames],
  );

  // Empty state for season/tournament with specific team and zero matching games
  const noGamesInContext = useMemo(() => {
    const isSpecificSeason = activeTab === 'season' && selectedSeasonIdFilter !== 'all';
    const isSpecificTournament = activeTab === 'tournament' && selectedTournamentIdFilter !== 'all';
    const hasSpecificTeam = selectedTeamIdFilter !== 'all';
    return (isSpecificSeason || isSpecificTournament) && hasSpecificTeam && processedGameIds.length === 0;
  }, [activeTab, selectedSeasonIdFilter, selectedTournamentIdFilter, selectedTeamIdFilter, processedGameIds.length]);

  const tournamentSeasonStats = useTournamentSeasonStats({
    activeTab,
    savedGames,
    seasons,
    tournaments,
    selectedSeasonIdFilter,
    selectedTournamentIdFilter,
    selectedSeriesIdFilter,
    selectedTeamIdFilter,
    selectedGameTypeFilter,
    selectedGenderFilter,
    // Club season filter params
    selectedClubSeason,
    clubSeasonStartDate,
    clubSeasonEndDate,
  });

  // Nothing to aggregate on a league / tournament / overall tab: say so once,
  // instead of a card of zero tiles over an empty table. A specific league or
  // tournament that was picked keeps its own "no games found for this" message.
  const scopeIsEmpty =
    (activeTab === 'season' || activeTab === 'tournament' || activeTab === 'overall') &&
    processedGameIds.length === 0 &&
    !Array.isArray(tournamentSeasonStats);

  const goalEditorHook = useGoalEditor({
    gameEvents,
    onUpdateGameEvent,
    onDeleteGameEvent,
    setLocalGameEvents,
    setIsEditingNotes,
    showToast,
    t,
  });

  // Calculate overall team stats (Overall tab).
  // Friendly-aware: Overall excludes friendlies unless the coach opts them in
  // via the "include friendlies" toggle.
  const overallTeamStats = useMemo(() => {
    if (activeTab !== 'overall') return null;

    // Reuse the single filtering source of truth (team/type/gender/club-season +
    // the friendly rule for this scope) rather than re-implementing it here.
    const scopedGameIds = filterGameIds(savedGames, {
      playedOnly: true,
      teamFilter: selectedTeamIdFilter,
      gameTypeFilter: selectedGameTypeFilter,
      genderFilter: selectedGenderFilter,
      clubSeasonFilter: selectedClubSeason,
      clubSeasonStartDate,
      clubSeasonEndDate,
      activeTab,
      includeFriendlies,
    });

    // Shared tally (also used by the Home Vuosi bar) so the two never drift.
    const scopedGames = scopedGameIds
      .map(id => savedGames?.[id])
      .filter(Boolean) as AppState[];
    const rec = computeTeamRecord(scopedGames);

    return {
      ...rec,
      winPercentage: rec.gamesPlayed > 0 ? (rec.wins / rec.gamesPlayed) * 100 : 0,
      averageGoalsFor: rec.gamesPlayed > 0 ? rec.goalsFor / rec.gamesPlayed : 0,
      averageGoalsAgainst: rec.gamesPlayed > 0 ? rec.goalsAgainst / rec.gamesPlayed : 0,
    };
  }, [activeTab, includeFriendlies, savedGames, selectedTeamIdFilter, selectedClubSeason, selectedGameTypeFilter, selectedGenderFilter, clubSeasonStartDate, clubSeasonEndDate]);

  /**
   * Your record against each opponent, in whatever the tab is currently
   * showing. The first thing in the app that reads opponentName as DATA, which
   * is what the spelling work existed to make possible.
   *
   * Scoped through filterGameIds with the tab's own filters, so it can never
   * disagree with the record card above it - including the season, tournament
   * and series selections, which is what makes a row mean "against them in
   * THIS competition" rather than "ever".
   */
  const headToHead = useMemo(() => {
    if (activeTab !== 'overall' && activeTab !== 'season' && activeTab !== 'tournament') {
      return [];
    }
    const scopedGameIds = filterGameIds(savedGames, {
      playedOnly: true,
      teamFilter: selectedTeamIdFilter,
      seasonFilter: selectedSeasonIdFilter,
      tournamentFilter: selectedTournamentIdFilter,
      seriesFilter: selectedSeriesIdFilter,
      gameTypeFilter: selectedGameTypeFilter,
      genderFilter: selectedGenderFilter,
      clubSeasonFilter: selectedClubSeason,
      clubSeasonStartDate,
      clubSeasonEndDate,
      activeTab,
      includeFriendlies,
    });
    const scopedGames = scopedGameIds
      .map((id) => savedGames?.[id])
      .filter(Boolean) as AppState[];
    return computeHeadToHead(scopedGames);
  }, [
    activeTab,
    savedGames,
    selectedTeamIdFilter,
    selectedSeasonIdFilter,
    selectedTournamentIdFilter,
    selectedSeriesIdFilter,
    selectedGameTypeFilter,
    selectedGenderFilter,
    selectedClubSeason,
    clubSeasonStartDate,
    clubSeasonEndDate,
    includeFriendlies,
  ]);

  // Tab counter memoized for performance
  // Calculate team assessment averages (applying same filters as overallTeamStats)
  const teamAssessmentAverages = useMemo(() => {
    // Nothing reads these while the feature is off; skip the walk over every game.
    if (!assessmentsEnabled) return null;
    if (activeTab !== 'overall') return null;
    // Apply same filters as overallTeamStats for consistency
    const filteredGames: SavedGamesCollection = {};
    Object.entries(savedGames || {}).forEach(([id, game]) => {
      if (!countsAsPlayed(game)) return;
      // Friendlies are excluded from the competitive Overall read unless the
      // coach opts them in - mirror overallTeamStats so assessment averages
      // and performance stats agree.
      if (game.isFriendly === true && !includeFriendlies) return;
      if (selectedTeamIdFilter !== 'all' && selectedTeamIdFilter !== 'legacy' && game.teamId !== selectedTeamIdFilter) return;
      if (selectedTeamIdFilter === 'legacy' && game.teamId) return;
      if (selectedGameTypeFilter !== 'all') {
        const gameType = game.gameType || 'soccer';
        if (gameType !== selectedGameTypeFilter) return;
      }
      if (selectedGenderFilter !== 'all' && game.gender !== selectedGenderFilter) return;
      if (selectedClubSeason !== 'all' && game.gameDate) {
        const gameSeason = getClubSeasonForDate(game.gameDate, clubSeasonStartDate, clubSeasonEndDate);
        if (gameSeason !== selectedClubSeason) return;
      }
      filteredGames[id] = game;
    });
    return calculateTeamAssessmentAverages(filteredGames);
  }, [activeTab, savedGames, includeFriendlies, selectedTeamIdFilter, selectedGameTypeFilter, selectedGenderFilter, selectedClubSeason, clubSeasonStartDate, clubSeasonEndDate, assessmentsEnabled]);

  // Sorted goals for current game
  const sortedGoals = useMemo(() => {
    if (activeTab === 'currentGame') {
      // The one goal order: timed by time, then goals recorded with no minute.
      return orderEventsByTime(localGameEvents.filter(e => e.type === 'goal' || e.type === 'opponentGoal'));
    }
    return [];
  }, [activeTab, localGameEvents]);

  // Kirjuri notes on the current game, clock order (their own card - never in the goal list)
  const noteEvents = useMemo(() => {
    if (activeTab !== 'currentGame') return [];
    return localGameEvents.filter((e) => e.type === 'note').sort((a, b) => a.time - b.time);
  }, [activeTab, localGameEvents]);
  // Clips awaiting review, reported by the inbox; drives the wrap-up row.
  const [voiceClipCount, setVoiceClipCount] = useState(0);
  const scrollToId = useCallback((id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);
  // A target inside the folded "More records" group opens it first, then
  // scrolls once it has rendered.
  const revealAndScroll = useCallback((id: string) => {
    setMoreRecordsOpen(true);
    requestAnimationFrame(() => scrollToId(id));
  }, [scrollToId]);
  const scrollToInbox = useCallback(() => scrollToId('dictation-inbox'), [scrollToId]);
  const scrollToReport = useCallback(() => scrollToId('game-report-editor'), [scrollToId]);
  const scrollToPositions = useCallback(() => scrollToId('positions-editor'), [scrollToId]);
  const currentGameType = gameType ?? (currentGameId ? savedGames?.[currentGameId]?.gameType : undefined);
  // Phase 3: the draft panel needs the saved game as one object plus a clock
  // stamp for the notes it creates. The last event is where the match actually
  // ended, which beats the planned period length for a game cut short.
  const savedGame = currentGameId ? savedGames?.[currentGameId] : undefined;
  /**
   * The game as it is RIGHT NOW, not as it was last written to storage.
   *
   * The draft panel both reads the report text it appends to and builds the
   * packet from this. Using the saved snapshot would mean a note accepted or a
   * report line typed seconds ago is missing from the draft - and worse, that
   * applying the draft would write stale text back over the newer edit.
   */
  const currentGame = useMemo(
    () =>
      savedGame
        ? ({ ...savedGame, gameNotes, gameEvents: localGameEvents, playerPositions: playerPositions ?? savedGame.playerPositions } as AppState)
        : undefined,
    [savedGame, gameNotes, localGameEvents, playerPositions],
  );
  // "Suunnitelman viimeinen peli pelattu · <plan> · Raportti": this game was
  // made from a plan and was the last of that plan's games to be played.
  const lastPlanGame = useLastDayGamePlan(currentGameId, currentGame, isOpen && activeTab === 'currentGame');
  const [dayReportPlanId, setDayReportPlanId] = useState<string | null>(null);
  const lastEvent = useMemo(
    () => localGameEvents.reduce<GameEvent | undefined>((latest, e) => (!latest || e.time > latest.time ? e : latest), undefined),
    [localGameEvents],
  );
  /**
   * First names and nicknames, so the transcript keeps Finnish names intact.
   *
   * This match's players only. It used to fall back to the whole club roster,
   * which sent the first names of children who were not in this match and were
   * never spoken about - to a provider, as text, on every clip.
   */
  const dictationVocabulary = useMemo(() => {
    // `availablePlayers` is already this match's squad upstream
    // (useRoster's playersForCurrentGame filters by selectedPlayerIds), so the
    // scoping happens there, not here. The belt-and-braces filter stays because
    // this list is the one thing on this screen that gets uploaded, and a
    // future change to that upstream definition must not silently widen it
    // back to the club.
    const squad = selectedPlayerIds.length > 0
      ? availablePlayers.filter((p) => selectedPlayerIds.includes(p.id))
      : availablePlayers;
    return dictationVocabularyFor(squad);
  }, [availablePlayers, selectedPlayerIds]);

  // Players the AI requests know about: the roster plus this game's recorded players,
  // so a child since removed from the roster is still coded, not sent by name (6.3).
  const aiPlayers = useMemo(() => playersForRedaction(masterRoster, availablePlayers), [masterRoster, availablePlayers]);

  // Tidying is driven from the report editor, where the text is; the request
  // and everything that reviews it live in the drafting card further down.
  const reportDraftRef = useRef<ReportDraftHandle | null>(null);
  const tidyEstimate = useDraftEstimate({
    game: currentGame,
    players: aiPlayers,
    language: i18n.language,
    coachReport: isEditingNotes ? editGameNotes : gameNotes ?? '',
  });

  /**
   * Whether tidying and drafting are offered at all.
   *
   * One condition for the editor's Tidy button and for mounting the drafting
   * card, so the two cannot drift. It includes a connected provider on purpose
   * (owner decision 2026-09-08): a coach without a key should meet no AI in the
   * match flow at all, not a button that leads to "connect a provider". The
   * settings card is the one place the feature announces itself.
   */
  const ai = useAiProviderState();
  // Labs switch (privacy 2026-11): plain voice notes (record on this phone,
  // listen, type the note) are for everyone; the spoken report exists to be
  // transcribed and drafted by AI, so it belongs to the experimental set.
  const labsEnabled = useLabsEnabled();
  const canTidy = Boolean(onApplyReportDraft) && Boolean(currentGame) && ai.connected;
  const handleTidy = useCallback(() => {
    reportDraftRef.current?.tidy();
    // The review, the price and the undo all live in the card below, so take
    // the coach there rather than leaving them looking at a button that
    // appears to have done nothing.
    scrollToId('report-draft-panel');
  }, [scrollToId]);

  const draftStamp = useMemo(
    () => ({
      time: lastEvent?.time ?? (numPeriods ?? 2) * (periodDurationMinutes ?? 0) * 60,
      period: lastEvent?.period ?? numPeriods ?? 2,
    }),
    [lastEvent, numPeriods, periodDurationMinutes],
  );
  // Note deletion mirrors the goal editor: one in flight at a time, and a
  // storage failure (handleDeleteGameEvent returns false) is told, not swallowed.
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);
  const handleDeleteNote = useCallback(async (id: string) => {
    if (!onDeleteGameEvent || deletingNoteId) return;
    setDeletingNoteId(id);
    try {
      const result = await onDeleteGameEvent(id);
      if (result === false) {
        showToast(t('dictation.deleteFailed', 'Could not delete the note.'), 'error');
      }
    } finally {
      setDeletingNoteId(null);
    }
  }, [onDeleteGameEvent, deletingNoteId, showToast, t]);

  // Determine display names based on home/away
  const displayHomeTeamName = homeOrAway === 'home' ? teamName : opponentName;
  const displayAwayTeamName = homeOrAway === 'home' ? opponentName : teamName;
  // Goals in extra time (review 11.1), as home-away for the info card.
  const extraTimeScore = useMemo(() => {
    const us = homeOrAway === 'home' ? homeScore : awayScore;
    const them = homeOrAway === 'home' ? awayScore : homeScore;
    const extra = extraTimeGoals({ numberOfPeriods: numPeriods ?? 2, periodDurationMinutes: periodDurationMinutes ?? 0, extraTimePeriods, extraTimeMinutes }, gameEvents, { us, them });
    if (!extra) return undefined;
    return homeOrAway === 'home' ? { home: extra.us, away: extra.them } : { home: extra.them, away: extra.us };
  }, [numPeriods, periodDurationMinutes, extraTimePeriods, extraTimeMinutes, gameEvents, homeOrAway, homeScore, awayScore]);

  // The pitch as last saved: the fallback position for a player with none
  // recorded, in both the match sheet and the shared report.
  const savedPlayersOnField = currentGameId ? savedGames?.[currentGameId]?.playersOnField : undefined;

  // Ready-to-paste text recap of the current game (score, our scorers/assisters,
  // the coach's match report).
  const recapText = useMemo(() => buildGameRecap(
    {
      teamName,
      opponentName,
      gameDate,
      gameLocation,
      homeScore,
      awayScore,
      homeOrAway,
      gameEvents,
      gameNotes,
      shootoutKicks,
      playerPositions,
      gameType: currentGameType,
      playersOnField: savedPlayersOnField,
      selectedPlayerIds,
      numberOfPeriods: numPeriods ?? 2,
      periodDurationMinutes: periodDurationMinutes ?? 0,
      extraTimePeriods,
      extraTimeMinutes,
    },
    availablePlayers,
    // Options only for the plural line (unknown scorers); the rest stay plain.
    (key, fallback, options) => (options ? t(key, { defaultValue: fallback, ...options }) : t(key, fallback)) as string,
  ), [teamName, opponentName, gameDate, gameLocation, homeScore, awayScore, homeOrAway, gameEvents, gameNotes, shootoutKicks, playerPositions, currentGameType, savedPlayersOnField, selectedPlayerIds, numPeriods, periodDurationMinutes, extraTimePeriods, extraTimeMinutes, availablePlayers, t]);

  /**
   * Who wore the armband. Captaincy is game metadata rather than live session
   * state (it is set in Game Settings, like the friendly flag), so it is read
   * from the saved record instead of arriving as a prop.
   */
  const captainId = currentGameId ? savedGames?.[currentGameId]?.captainId : undefined;
  const captainPlayer = captainId ? availablePlayers.find(p => p.id === captainId) : undefined;
  const captainName = captainPlayer ? statsPlayerName(captainPlayer, nameStyle) : undefined;

  // Taso needs a shirt number for every player on the sheet; the sheet shows
  // "–" for a missing one, and the finish screen says how many are missing.
  const missingNumberCount = useMemo(() => {
    const byId = new Map(availablePlayers.map((p) => [p.id, p]));
    return selectedPlayerIds.filter((id) => {
      const p = byId.get(id);
      return p !== undefined && !hasTasoNumber(p);
    }).length;
  }, [availablePlayers, selectedPlayerIds]);

  const tasoText = useMemo(() => {
    const r = buildTasoReport(
      {
        teamName,
        opponentName,
        homeOrAway,
        homeScore,
        awayScore,
        gameEvents,
        selectedPlayerIds,
        captainId,
        numberOfPeriods: numPeriods ?? 2,
        periodDurationMinutes: periodDurationMinutes ?? 0,
        extraTimePeriods,
        extraTimeMinutes,
        shootoutKicks,
        playerPositions,
        gameType: currentGameType,
        playersOnField: savedPlayersOnField,
      },
      availablePlayers,
      (key, fallback) => t(key, fallback) as string,
    );
    return r.text;
  }, [teamName, opponentName, homeOrAway, homeScore, awayScore, gameEvents, selectedPlayerIds, captainId, numPeriods, periodDurationMinutes, extraTimePeriods, extraTimeMinutes, shootoutKicks, playerPositions, currentGameType, savedPlayersOnField, availablePlayers, t]);

  // Completeness for the current game: live-editable fields from props over the
  // saved snapshot (which carries competition/team/assessments).
  const currentGameCompleteness = useMemo(() => {
    const saved = currentGameId ? savedGames?.[currentGameId] : undefined;
    if (!saved) return null;
    return computeGameCompleteness({
      isPlayed: saved.isPlayed,
      // Started-ness (R2) from the saved game; live goals below count too.
      timeElapsedInSeconds: saved.timeElapsedInSeconds,
      gameStatus: saved.gameStatus,
      gameNotes,
      selectedPlayerIds,
      seasonId: saved.seasonId,
      tournamentId: saved.tournamentId,
      teamId: saved.teamId,
      playerPositions,
      assessments: saved.assessments,
      gameEvents,
      homeScore,
      awayScore,
    }, { assessmentsEnabled });
  }, [currentGameId, savedGames, gameNotes, selectedPlayerIds, playerPositions, assessmentsEnabled, gameEvents, homeScore, awayScore]);

  // "Competition & team" is a task only in the full layout and only once the
  // coach has an active season or tournament to link to (Onboarding v3).
  const appLayout = useAppLayout();
  const showCompetitionRow = competitionRowRelevant(
    appLayout,
    seasons.filter((s) => !s.archived).length + tournaments.filter((tr) => !tr.archived).length,
  );

  // --- Handlers ---
  const handleSaveNotes = useCallback(() => {
    if (gameNotes !== editGameNotes) {
      onGameNotesChange(editGameNotes);
    }
    setIsEditingNotes(false);
  }, [gameNotes, editGameNotes, onGameNotesChange]);

  const handleCancelEditNotes = useCallback(() => {
    setEditGameNotes(gameNotes);
    setIsEditingNotes(false);
  }, [gameNotes]);

  // A report being typed must survive the modal closing (review 1.12). Tallenna
  // sits under the text box, often behind the keyboard, so the coach presses back
  // (or the header close) and the paragraph was thrown away. Hardware back closes
  // by unmounting this component without calling onClose, so the save runs in an
  // effect cleanup: whenever the modal closes or unmounts while the report is being
  // edited with changes, it is saved exactly as Tallenna would.
  const notesDraftRef = useRef({ editing: isEditingNotes, draft: editGameNotes, saved: gameNotes, save: onGameNotesChange });
  notesDraftRef.current = { editing: isEditingNotes, draft: editGameNotes, saved: gameNotes, save: onGameNotesChange };
  useEffect(() => {
    if (!isOpen) return;
    return () => {
      const pending = notesDraftRef.current;
      if (pending.editing && pending.draft !== pending.saved) {
        pending.save(pending.draft);
      }
    };
  }, [isOpen]);

  const handleSort = (column: SortableColumn) => {
    if (sortColumn === column) {
      setSortDirection(prev => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortColumn(column);
      setSortDirection(column === 'name' ? 'asc' : 'desc');
    }
  };

  const handleFilterChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setFilterText(event.target.value);
  };

  const handlePlayerRowClick = (player: Player) => {
    setSelectedPlayer(player);
    setActiveTab('player');
  };

  // Tab styling helpers
  // The tabs are a segmented control: the chosen view is the lifted segment.
  // Sized to their labels: in equal quarters of a 360 px screen "Tournament" ran into "Overall".
  const getTabStyle = (tab: StatsTab) => (activeTab === tab ? segmentFitSelectedStyle : segmentFitStyle);

  // Tab title helper
  const getTabTitle = () => {
    switch (activeTab) {
      case 'season': return t('gameStatsModal.titleSeason', 'League Stats');
      case 'tournament': return t('gameStatsModal.titleTournament', 'Tournament Stats');
      case 'overall': return t('gameStatsModal.titleOverall', 'Overall Stats');
      // The title names the view and stays put; the chosen player is named in the view itself.
      case 'player': return t('startScreen.statsPlayer', 'Player stats');
      default: return t('gameStatsModal.titleCurrentGame', 'Finish this game');
    }
  };

  // Helper to check if any filters are active (for empty state messaging)
  const hasActiveFilters = selectedGameTypeFilter !== 'all' || selectedGenderFilter !== 'all' || selectedClubSeason !== 'all' || selectedTeamIdFilter !== 'all';

  // Generate filter hint for empty state
  const getFilterHint = () => {
    const hints: string[] = [];
    if (selectedGameTypeFilter !== 'all') {
      hints.push(selectedGameTypeFilter === 'soccer'
        ? t('common.gameTypeSoccer', 'Soccer')
        : t('common.gameTypeFutsal', 'Futsal'));
    }
    if (selectedGenderFilter === 'boys') {
      hints.push(t('common.genderBoys', 'Boys'));
    } else if (selectedGenderFilter === 'girls') {
      hints.push(t('common.genderGirls', 'Girls'));
    }
    if (selectedClubSeason !== 'all') {
      hints.push(`${t('playerStats.periodLabel', 'Period')}: ${selectedClubSeason}`);
    }
    if (selectedTeamIdFilter !== 'all' && selectedTeamIdFilter !== 'legacy') {
      const teamName = teams.find(team => team.id === selectedTeamIdFilter)?.name;
      if (teamName) hints.push(teamName);
    }
    return hints.length > 0 ? hints.join(', ') : null;
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't close if a child dialog (delete confirmation) is open or user is editing a goal
      // The day report above this screen handles its own Escape.
      if (e.key === 'Escape' && !isEditingNotes && !goalEditorHook.showDeleteConfirm && goalEditorHook.editingGoalId === null && dayReportPlanId === null) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, isEditingNotes, goalEditorHook.showDeleteConfirm, goalEditorHook.editingGoalId, dayReportPlanId]);

  if (!isOpen) return null;

  // Phase 1b (PR 7b-1): the current-game tab is the "Finish this game" spine -
  // a read-only header (score, player stats, personnel) followed by one numbered
  // step per post-game datum, each with its single editor inline. Order and
  // vocabulary follow kirjuri-ai-plan.md "Phase 1b". Every editor here is the
  // same component with the same handler it had before; only the frame moved.
  const playerStatsCard = (
    <div className="font-ui">
      <h3 className={`${sectionLabelStyle} px-1 mb-2.5`}>{t('gameStatsModal.playerStatsTitle', 'Player Stats')}</h3>
      <div className="s1-list overflow-hidden">
      {noGamesInContext ? (
        <EmptyCard
          plain
          icon={HiOutlineChartBar}
          title={t('gameStatsModal.noTeamGamesTitle', 'No games for the selected team in this context')}
          body={t('gameStatsModal.noTeamGamesSubtitle', 'Choose another team or adjust filters to view player statistics.')}
        >
          {hasActiveFilters && (
            <p className="text-[13px] text-ink-3">
              {t('gameStatsModal.activeFiltersHint', 'Active filters')}: {getFilterHint()}
            </p>
          )}
        </EmptyCard>
      ) : (
        <>
          {/* Search Input */}
          <div className="relative px-3 pt-3.5 pb-2">
            <input
              type="text"
              value={filterText}
              onChange={handleFilterChange}
              placeholder={t('common.filterByName', 'Filter By Name')}
              className={`${inputBaseStyle} min-h-11! py-2! pl-10! text-[15px]! [&:-webkit-autofill]:[-webkit-text-fill-color:white] [&:-webkit-autofill]:[-webkit-box-shadow:0_0_0_1000px_#0f172a_inset]`}
            />
            <HiOutlineMagnifyingGlass aria-hidden="true" className="pointer-events-none absolute left-[26px] top-[calc(50%+3px)] -translate-y-1/2 w-[18px] h-[18px] text-ink-3" />
          </div>
          <div>
            <PlayerStatsTable
              playerStats={playerStats}
              sortColumn={sortColumn}
              sortDirection={sortDirection}
              totals={totals}
              onSort={handleSort}
              onPlayerRowClick={handlePlayerRowClick}
              hasNameFilter={filterText.trim() !== ''}
              nameStyle={nameStyle}
            />
          </div>
        </>
      )}
      </div>
    </div>
  );
  // The finish screen (onboarding v3, D3a/C9) reads top to bottom: the result
  // with a quick squad and goals check, the amber Match sheet, the match report
  // with its quiet Share, then everything else. No step numbers: nothing here
  // is a mandatory sequence, and every editor stays on the page. In the basic
  // layout (review R7) "everything else" - the checklist, player notes, actual
  // positions, assessments and Excel - is folded under one "More records".
  const isBasicLayout = appLayout === 'basic';
  const spineSteps: Array<{ key: string; id?: string; content: React.ReactNode; more?: boolean }> = [];
  if (activeTab === 'currentGame') {
    spineSteps.push({
      key: 'goals',
      content: (
        <>
          <div className="flex min-h-11 items-center gap-2 px-1 font-ui text-[15px] text-ink-2" data-testid="spine-squad-line">
            <span>{t('gameStatsModal.quickSquad', 'Squad: {{count}} players', { count: selectedPlayerIds.length })}</span>
            {onOpenGameSettings && (
              <button
                type="button"
                onClick={() => onOpenGameSettings('roster')}
                data-testid="spine-squad-change"
                className={`${linkStyle} ml-auto min-h-11 px-3`}
              >
                {t('gameStatsModal.quickSquadChange', 'Change')}
              </button>
            )}
          </div>
          <GoalEventList
            goals={sortedGoals}
            availablePlayers={availablePlayers}
            opponentName={opponentName}
            editingGoalId={goalEditorHook.editingGoalId}
            editGoalTime={goalEditorHook.editGoalTime}
            editGoalScorerId={goalEditorHook.editGoalScorerId}
            editGoalAssisterId={goalEditorHook.editGoalAssisterId}
            goalTimeInputRef={goalEditorHook.goalTimeInputRef}
            onStartEditGoal={goalEditorHook.handleStartEditGoal}
            onCancelEditGoal={goalEditorHook.handleCancelEditGoal}
            onSaveEditGoal={goalEditorHook.handleSaveEditGoal}
            onGoalEditKeyDown={goalEditorHook.handleGoalEditKeyDown}
            onDeleteGoal={goalEditorHook.triggerDeleteEvent}
            onEditGoalTimeChange={goalEditorHook.setEditGoalTime}
            onEditGoalScorerChange={goalEditorHook.setEditGoalScorerId}
            onEditGoalAssisterChange={goalEditorHook.setEditGoalAssisterId}
            nameStyle={nameStyle}
            onAddGoal={onAddGoal}
          />
        </>
      ),
    });
    // The match sheet: every match detail needed to fill in the official match sheet (e.g. Taso).
    spineSteps.push({
      key: 'taso',
      content: (
        <>
        <button
          type="button"
          onClick={() => setShowTaso(true)}
          data-testid="spine-taso-helper"
          className={`${primaryButtonStyle} w-full`}
        >
          <HiOutlineClipboardDocument className="w-5 h-5" aria-hidden="true" />
          {t('taso.button', 'Match sheet')}
        </button>
        {missingNumberCount > 0 && (
          <p
            className="mt-2 flex flex-wrap items-center gap-x-2 px-1 font-ui text-[14px] text-ink-2"
            data-testid="spine-taso-missing-numbers"
          >
            <span>
              {t('taso.missingNumbers', {
                count: missingNumberCount,
                defaultValue_one: '{{count}} player is missing a shirt number – Taso needs the numbers',
                defaultValue_other: '{{count}} players are missing a shirt number – Taso needs the numbers',
              })}
            </span>
            {onOpenRoster && (
              <button
                type="button"
                onClick={onOpenRoster}
                data-testid="spine-taso-missing-numbers-fix"
                className={`${linkStyle} min-h-11 px-2`}
              >
                {t('taso.missingNumbersFix', 'Add numbers')}
              </button>
            )}
          </p>
        )}
        </>
      ),
    });
    spineSteps.push({
      key: 'report',
      id: 'game-report-editor',
      content: (
        <>
        <GameNotesEditor
          // Offered ONLY when the card that does the work is actually mounted.
          // The button is up here and the machinery is down there, so without
          // this the two can come apart: on an unsaved game there is no panel,
          // and the coach would get a priced button that silently does nothing.
          onTidy={canTidy ? handleTidy : undefined}
          tidyEstimateUsd={tidyEstimate}
          gameNotes={gameNotes}
          isEditingNotes={isEditingNotes}
          editGameNotes={editGameNotes}
          notesTextareaRef={notesTextareaRef}
          onStartEdit={() => setIsEditingNotes(true)}
          onSaveNotes={handleSaveNotes}
          onCancelEdit={handleCancelEditNotes}
          onEditNotesChange={setEditGameNotes}
        />
          {labsEnabled && dictation && onAddGameNote && (
            <SpokenReportPanel
              dictation={dictation}
              vocabulary={dictationVocabulary}
              stamp={draftStamp}
              language={i18n.language}
              onSaveSummary={onAddGameNote}
              onShowNotes={() => revealAndScroll('game-notes-step')}
              onInsertIntoReport={(spoken) => {
                // Append to what is ON SCREEN, not to the last saved value: an
                // open editor may hold a paragraph the coach has not saved.
                const base = (isEditingNotes ? editGameNotes : gameNotes ?? '').trimEnd();
                const next = base ? `${base}\n\n${spoken}` : spoken;
                // Over the cap, saving the game throws inside an autosave that
                // suppresses its own errors - so nothing about this match would
                // persist again, silently. Refuse, and keep the recording.
                if (next.length > VALIDATION_LIMITS.GAME_NOTES_MAX) return false;
                // Store it, not just the editor buffer. The recording is
                // deleted the moment this returns true, and component state
                // would be the only copy of the words until the coach happened
                // to press Save - one Cancel away from losing them for good.
                onGameNotesChange(next);
                if (isEditingNotes) setEditGameNotes(next);
                return true;
              }}
            />
          )}
          {canTidy && onApplyReportDraft && currentGame && (
            <ReportDraftPanel
              handleRef={reportDraftRef}
              estimate={tidyEstimate}
              game={currentGame}
              gameId={currentGameId}
              players={aiPlayers}
              stamp={draftStamp}
              language={i18n.language}
              existingReport={isEditingNotes ? editGameNotes : gameNotes ?? ''}
              onApply={(payload) => {
                const stored = onApplyReportDraft(payload);
                // The draft was built on what the editor was showing, and that
                // text is now saved, so an editor still holding the old value
                // would overwrite the result the moment the coach saved it.
                if (stored) setIsEditingNotes(false);
                return stored;
              }}
              onOpenSettings={onOpenSettings}
            />
          )}
          {currentGame && (
            <div className="mt-4">
              {/* Read-only by construction: it is handed the report text and no
                  way to write one back. */}
              <TranslateReportPanel
                report={isEditingNotes ? editGameNotes : gameNotes ?? ''}
                game={currentGame}
                players={aiPlayers}
              />
            </div>
          )}
          {/* Share: the facts of the match plus this report, as one text for
              the team chat. Quiet on purpose - the amber action is the sheet. */}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowRecap(true)}
              data-testid="spine-share-report"
              className="inline-flex min-h-11 items-center gap-2 px-3 rounded-full font-ui text-[15px] font-semibold text-ink hover:bg-white/[0.06] focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              <HiOutlineShare className="w-[18px] h-[18px] text-ink-2" aria-hidden="true" />
              {t('gameStatsModal.shareReport', 'Share match report')}
            </button>
          </div>
        </>
      ),
    });
    // The last game of a plan with 2+ games: the plan's report, one tap away.
    if (lastPlanGame) {
      spineSteps.push({
        key: 'dayReport',
        content: (
          <button
            type="button"
            onClick={() => setDayReportPlanId(lastPlanGame.planId)}
            data-testid="spine-day-report"
            className={`${secondaryButtonStyle} w-full flex-col gap-0.5! py-2.5! h-auto!`}
          >
            <span className="text-[13px] font-normal text-ink-2">
              {t('planDayReport.lastGameDone', "The plan's last game is played")}
            </span>
            <span>{t('planDayReport.finishOpen', '{{name}} · Report', { name: lastPlanGame.planName })}</span>
          </button>
        ),
      });
    }
    // The rest of the record, as a checklist that scrolls to each editor below.
    if (currentGameCompleteness?.applicable) {
      spineSteps.push({
        key: 'checklist', more: true,
        content: (
          <GameWrapUpCard
            completeness={currentGameCompleteness}
            onOpenSettings={onOpenGameSettings}
            onOpenAssessments={onOpenAssessments}
            voiceClipCount={voiceClipCount}
            onOpenVoiceNotes={scrollToInbox}
            onAddGoal={onAddGoal}
            onOpenNotes={() => scrollToId('game-notes-step')}
            onOpenReport={scrollToReport}
            onOpenPositions={onPlayerPositionsChange ? scrollToPositions : undefined}
            showCompetition={showCompetitionRow}
          />
        ),
      });
    }
    spineSteps.push({
      key: 'notes', more: true,
      id: 'game-notes-step',
      content: (
        <>
          {currentGameId && currentGameId !== DEFAULT_GAME_ID && (
            <DictationInbox
              gameId={currentGameId}
              availablePlayers={availablePlayers}
              onAccept={onAddGameNote}
              onCountChange={setVoiceClipCount}
              latestClipId={dictation?.lastClip?.id ?? null}
              language={i18n.language}
            />
          )}
          <GameNotesList
            notes={noteEvents}
            availablePlayers={availablePlayers}
            onDeleteNote={onDeleteGameEvent ? (id) => { void handleDeleteNote(id); } : undefined}
          />
          {/* Both children render nothing when there is nothing, which left a
              section with no content in it at all. A section of the finish
              screen must always say what it is about. */}
          {onAddGameNote && currentGameId && currentGameId !== DEFAULT_GAME_ID && (
            <GameNoteComposer
              players={availablePlayers.filter((p) => selectedPlayerIds.includes(p.id))}
              stamp={draftStamp}
              onAdd={onAddGameNote}
              dictation={dictation}
              vocabulary={dictationVocabulary}
              language={i18n.language}
            />
          )}
          {noteEvents.length === 0 && voiceClipCount === 0 && (
            <div className={`${cardStyle} font-ui`} data-testid="game-notes-empty">
              <h3 className="text-base font-semibold text-ink mb-1">{t('dictation.notesTitle', 'Notes')}</h3>
              <p className={subtextStyle}>
                {t('gameStatsModal.spineNotesEmpty', 'Nothing noted from this match yet. Write one above, or dictate it during the game with the microphone button.')}
              </p>
            </div>
          )}
        </>
      ),
    });
    if (onPlayerPositionsChange) {
      spineSteps.push({
        key: 'positions', more: true,
        id: 'positions-editor',
        content: (
          <div data-testid="positions-editor" className={`${cardStyle} font-ui`}>
            <h3 className="text-base font-semibold text-ink mb-1">{t('gameSettingsModal.lineupTitle', 'Positions played')}</h3>
            <p className={`${subtextStyle} mb-4`}>{t('gameSettingsModal.lineupSubtitle', 'Record where each player actually played this game.')}</p>
            <PlayerPositionsEditor
              players={availablePlayers.filter((p) => selectedPlayerIds.includes(p.id))}
              value={playerPositions ?? {}}
              gameType={currentGameType}
              onChange={onPlayerPositionsChange}
            />
          </div>
        ),
      });
    }
    if (assessmentsEnabled && onOpenAssessments && currentGameCompleteness?.applicable) {
      spineSteps.push({
        key: 'assessments', more: true,
        content: (
          <div className={`${cardStyle} font-ui`}>
            <h3 className="text-base font-semibold text-ink mb-1">{t('gameStatsModal.wrapUpAssessments', 'Player assessments')}</h3>
            <p className={`${subtextStyle} mb-4`}>
              {t('loadGameModal.assessmentsProgress', '{{done}}/{{total}} assessments', {
                done: currentGameCompleteness.assessments.done,
                total: currentGameCompleteness.assessments.total,
              })}
            </p>
            <button type="button" onClick={onOpenAssessments} data-testid="spine-open-assessments" className={`${secondaryButtonStyle} w-full`}>
              {t('gameStatsModal.spineOpenAssessments', 'Open player assessments')}
            </button>
          </div>
        ),
      });
    }
    if (currentGameId && onExportOneExcel) {
      spineSteps.push({
        key: 'export', more: true,
        content: (
          <button type="button" onClick={() => onExportOneExcel(currentGameId)} data-testid="spine-export-excel" className={`${secondaryButtonStyle} w-full`}>
            {t('common.exportExcel', 'Export Excel')}
          </button>
        ),
      });
    }
  }
  return (
    <div className={`${MODAL_BACKDROP} ${Z_LAYER.modal}`} role="dialog" aria-modal="true" aria-label={getTabTitle()}>
      <div className={`${modalContainerStyle} h-full w-full relative font-ui`}>
        {/* Chrome slimming: X-header (Done->X); the tab strip collapses on scroll. */}
        <CollapsibleModalHeader
          title={getTabTitle()}
          onClose={onClose}
          closeLabel={t('common.doneButton', 'Done')}
          collapse={headerCollapse}
        >
          <div className="px-4 sm:px-6 pt-1 pb-3">
            <div className="flex items-center gap-2 flex-wrap flex-1">
              {/* A tab bar with one tab is chrome, not navigation: at match level
                  the aggregate tabs are hidden, which used to leave a single
                  full-width "Nykyinen" button that did nothing when pressed. */}
              {visibleTabCount > 1 && (
                <div className={`${segmentTrackStyle} w-full`} role="tablist">
              {!aggregateOnly && (
                <button role="tab" onClick={() => { resetAllFilters(); setActiveTab('currentGame'); }} className={getTabStyle('currentGame')} aria-selected={activeTab === 'currentGame'}>
                  {t('gameStatsModal.tabs.currentGame')}
                </button>
              )}
              {!currentGameOnly && (<>
              <button role="tab" onClick={() => { resetAllFilters(); setActiveTab('season'); }} className={getTabStyle('season')} aria-selected={activeTab === 'season'}>
                {t('gameStatsModal.tabs.season')}
              </button>
              <button role="tab" onClick={() => { resetAllFilters(); setActiveTab('tournament'); }} className={getTabStyle('tournament')} aria-selected={activeTab === 'tournament'}>
                {t('gameStatsModal.tabs.tournament')}
              </button>
              <button role="tab" onClick={() => { resetAllFilters(); setActiveTab('overall'); }} className={getTabStyle('overall')} aria-selected={activeTab === 'overall'}>
                {t('gameStatsModal.tabs.overall')}
              </button>
              <button role="tab" onClick={() => { resetAllFilters(); setActiveTab('player'); }} className={getTabStyle('player')} aria-selected={activeTab === 'player'}>
                {t('gameStatsModal.tabs.player', 'Player')}
              </button>
              </>)}
                </div>
              )}
            </div>
          </div>
        </CollapsibleModalHeader>

        {/* Scrollable Content Area */}
        <div className="flex-1 overflow-y-auto min-h-0" onScroll={headerCollapse.onScroll}>
          {/* HERE, not only in the competitions manager, because this is where
              the damage shows. One team written several ways is several
              opponents to every figure on this screen, and a coach looking at
              a number they doubt is the one person with both the reason and
              the knowledge to fix it. The competitions manager is a screen
              they open twice a season. Hidden on the current-game tab: a
              single match's figures are not aggregated, so nothing there is
              distorted by it. */}
          {nameConflicts > 0 && activeTab !== 'currentGame' && (
            <div className={`mx-4 sm:mx-6 mt-3 ${infoBoxStyle}`}>
              <p className="text-[13px] leading-snug text-ink-2">
                {t(
                  'gameStatsModal.nameConflicts',
                  '{{count}} teams are written several ways, so they count as separate opponents here.',
                  { count: nameConflicts },
                )}
              </p>
              <button
                type="button"
                onClick={() => setShowNameSweep(true)}
                data-testid="stats-open-name-sweep"
                className={`${chipStyle} mt-2.5`}
              >
                {t('gameStatsModal.nameConflictsAction', 'Check team names')}
              </button>
            </div>
          )}
          {activeTab === 'player' ? (
            <div className="px-4 sm:px-6 pt-3 sm:pt-4 pb-4 sm:pb-6">
              {/* Player filter with collapsible Game Type and Season filters */}
              <StatsFilterPanel
                activeTab={activeTab}
                seasons={seasons}
                tournaments={tournaments}
                teams={teams}
                filters={filters}
                handlers={handlers}
                availableClubSeasons={availableClubSeasons}
                hasConfiguredSeasonDates={hasConfiguredSeasonDates}
                isLoadingClubSeasons={isLoadingSettings}
                onOpenSettings={handleOpenSeasonSettings}
              >
                {/* Player Combobox as primary filter */}
                <Combobox<Player | null>
                  value={selectedPlayer}
                  onChange={(player) => {
                    setSelectedPlayer(player);
                    setPlayerQuery('');
                  }}
                >
                  <div className="relative flex-1 min-w-0">
                    {/* Drawn as the house select (filled well, one CSS down
                        chevron from `.s1-select`); the button over the chevron
                        opens the list. */}
                    <Combobox.Input
                      className={selectStyle}
                      onChange={(e) => setPlayerQuery(e.target.value)}
                      displayValue={(p: Player | null) => (p ? statsPlayerName(p, nameStyle) : '')}
                      placeholder={t('playerStats.selectPlayerLabel', 'Select Player')}
                    />
                    <Combobox.Button
                      className="absolute inset-y-0 right-0 w-11 rounded-r-[14px] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
                      aria-label={t('playerStats.selectPlayerLabel', 'Select Player')}
                    />
                    {filteredPlayers.length > 0 && (
                      <Combobox.Options className="absolute z-20 mt-1.5 w-full max-h-80 overflow-auto rounded-2xl bg-surface-2 py-1 text-[15px] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10),0_16px_32px_-8px_rgb(2_6_23/0.9)] focus:outline-none">
                        {filteredPlayers.map((p) => (
                          <Combobox.Option
                            key={p.id}
                            value={p}
                            className={({ active }) =>
                              `flex items-center min-h-11 px-4 text-ink-2 cursor-pointer ${
                                active ? 'bg-white/[0.08] text-ink' : 'hover:bg-white/[0.05]'
                              }`
                            }
                          >
                            {playerListLabel(p)}
                          </Combobox.Option>
                        ))}
                      </Combobox.Options>
                    )}
                  </div>
                </Combobox>
              </StatsFilterPanel>
              {/* Player Stats View */}
              <PlayerStatsView
                player={selectedPlayer}
                savedGames={savedGames}
                masterRoster={masterRoster}
                onGameClick={onGameClick}
                seasons={seasons}
                tournaments={tournaments}
                // 'legacy' is a real scope, not the absence of one: it means the
                // games that name no team. Dropping it here made the drill-down
                // disagree with the table the coach had just tapped.
                teamId={selectedTeamIdFilter !== 'all' ? selectedTeamIdFilter : undefined}
                selectedClubSeason={selectedClubSeason}
                clubSeasonStartDate={clubSeasonStartDate}
                clubSeasonEndDate={clubSeasonEndDate}
                selectedGameTypeFilter={selectedGameTypeFilter}
                selectedGenderFilter={selectedGenderFilter}
                includeFriendlies={includeFriendlies}
                teams={teams}
                assessmentsEnabled={assessmentsEnabled}
                nameStyle={nameStyle}
              />
            </div>
          ) : (
            <div className="px-4 sm:px-6 pt-3 sm:pt-4 pb-4 sm:pb-6">
              {/* Filters */}
              {activeTab === 'overall' || activeTab === 'tournament' || activeTab === 'season' ? (
                /* Overall, Tournament and Season tabs - collapsible filters for space efficiency */
                <StatsFilterPanel
                  activeTab={activeTab}
                  seasons={seasons}
                  tournaments={tournaments}
                  teams={teams}
                  filters={filters}
                  handlers={handlers}
                  // Club Season Filter props (for Season tab)
                  availableClubSeasons={availableClubSeasons}
                  hasConfiguredSeasonDates={hasConfiguredSeasonDates}
                  isLoadingClubSeasons={isLoadingSettings}
                  onOpenSettings={handleOpenSeasonSettings}
                />
              ) : (
                /* Current Game tab - normal layout */
                <FilterControls
                  activeTab={activeTab}
                  seasons={seasons}
                  tournaments={tournaments}
                  teams={teams}
                  selectedSeasonIdFilter={selectedSeasonIdFilter}
                  selectedTournamentIdFilter={selectedTournamentIdFilter}
                  selectedTeamIdFilter={selectedTeamIdFilter}
                  selectedSeriesIdFilter={selectedSeriesIdFilter}
                  selectedGameTypeFilter={selectedGameTypeFilter}
                  onSeasonFilterChange={onSeasonFilterChange}
                  onTournamentFilterChange={onTournamentFilterChange}
                  onTeamFilterChange={onTeamFilterChange}
                  onSeriesFilterChange={onSeriesFilterChange}
                  onGameTypeFilterChange={onGameTypeFilterChange}
                />
              )}

              {activeTab === 'currentGame' ? (
                <div className="space-y-6" data-testid="finish-game-spine">
                  <GameInfoCard
                    homeTeamName={displayHomeTeamName}
                    awayTeamName={displayAwayTeamName}
                    homeScore={homeScore}
                    awayScore={awayScore}
                    result={resolveGameResult({ homeScore, awayScore, homeOrAway, shootoutKicks })}
                    formattedDate={formatDisplayDate(gameDate)}
                    gameTime={gameTime}
                    gameLocation={gameLocation}
                    fieldNumber={fieldNumber}
                    locationLat={locationLat}
                    locationLng={locationLng}
                    numPeriods={numPeriods}
                    periodDurationMinutes={periodDurationMinutes}
                    wentToOvertime={wentToOvertime}
                    wentToPenalties={wentToPenalties}
                    captainName={captainName}
                    extraTimeScore={extraTimeScore}
                    shootoutScore={shootoutKicks && shootoutKicks.length > 0 ? getShootoutTally(shootoutKicks) : undefined}
                  />
                  {spineSteps.filter((step) => !(isBasicLayout && step.more)).map((step) => (
                    <section key={step.key} id={step.id} data-testid={`spine-${step.key}`} className="space-y-3">
                      {step.content}
                    </section>
                  ))}
                  {isBasicLayout && spineSteps.some((step) => step.more) && (
                    <section data-testid="finish-more-records" className="space-y-6">
                      <button
                        type="button"
                        onClick={() => setMoreRecordsOpen((v) => !v)}
                        aria-expanded={moreRecordsOpen}
                        data-testid="finish-more-records-toggle"
                        className="s1-ghost flex min-h-12 w-full items-center gap-3 rounded-full px-4 text-[15px] font-semibold text-ink font-ui focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                      >
                        <span className="flex-1 text-left">{t('gameStatsModal.moreRecords', 'More records')}</span>
                        <HiChevronDown
                          className={`h-[18px] w-[18px] shrink-0 text-ink-3 transition-transform ${moreRecordsOpen ? 'rotate-180' : ''}`}
                          aria-hidden="true"
                        />
                      </button>
                      {moreRecordsOpen && spineSteps.filter((step) => step.more).map((step) => (
                        <section key={step.key} id={step.id} data-testid={`spine-${step.key}`} className="space-y-3">
                          {step.content}
                        </section>
                      ))}
                    </section>
                  )}
                  <PersonnelSummaryCard personnel={resolvedGamePersonnel} />
                  {/* The read-only table comes last and folded: the steps above
                      are what the coach came to do. */}
                  <section data-testid="finish-player-stats">
                    <button
                      type="button"
                      onClick={() => setFinishStatsOpen((v) => !v)}
                      aria-expanded={finishStatsOpen}
                      data-testid="finish-player-stats-toggle"
                      className="s1-ghost flex min-h-12 w-full items-center gap-3 rounded-full px-4 text-[15px] font-semibold text-ink font-ui focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                    >
                      <span className="flex-1 text-left">{t('gameStatsModal.playerStatsTitle', 'Player Stats')}</span>
                      <HiChevronDown
                        className={`h-[18px] w-[18px] shrink-0 text-ink-3 transition-transform ${finishStatsOpen ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    {finishStatsOpen && <div className="mt-3">{playerStatsCard}</div>}
                  </section>
                </div>
              ) : scopeIsEmpty ? (
                gamesLoading ? (
                  <p className={`${subtextStyle} px-1`} role="status">{t('common.loading', 'Loading...')}</p>
                ) : gamesLoadFailed ? (
                  <FailedCard
                    title={t('common.gamesLoadFailed', 'Could not load the games')}
                    body={t('common.tryAgainLater', 'Try again in a moment.')}
                    testId="stats-load-error"
                  />
                ) : hasActiveFilters ? (
                  // The filters hide them: not "no games yet".
                  <EmptyCard
                    quiet
                    title={t('gameStatsModal.emptyFiltered', 'No games match the selected filters')}
                    action={{ label: t('common.clearFilters', 'Clear filters'), onClick: resetAllFilters }}
                    testId="stats-empty-scope"
                  />
                ) : (
                  <EmptyCard
                    icon={HiOutlineChartBar}
                    title={activeTab === 'tournament'
                      ? t('gameStatsModal.emptyTournament', 'No tournament games yet')
                      : activeTab === 'season'
                        ? t('gameStatsModal.emptySeason', 'No league games yet')
                        : t('gameStatsModal.emptyOverall', 'No games yet')}
                    body={t('gameStatsModal.emptyHint', 'Statistics appear here once games have been played.')}
                    testId="stats-empty-scope"
                  />
                )
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="space-y-6">
                    {/* By opponent, directly under the record it breaks down.
                        Renders nothing below two opponents - with one it would
                        restate the card above in more space. */}
                    <HeadToHeadCard rows={headToHead} />
                    {/* Overall Statistics Section */}
                    {activeTab === 'overall' && overallTeamStats && (
                      <TeamPerformanceCard
                        title={
                          selectedTeamIdFilter === 'all'
                            ? t('loadGameModal.allTeamsFilter', 'All Teams')
                            : selectedTeamIdFilter === 'legacy'
                            ? t('loadGameModal.legacyGamesFilter', 'Legacy Games')
                            : teams.find(team => team.id === selectedTeamIdFilter)?.name || t('gameStatsModal.overallSummary', 'Overall Summary')
                        }
                        gamesPlayed={overallTeamStats.gamesPlayed}
                        wins={overallTeamStats.wins}
                        losses={overallTeamStats.losses}
                        ties={overallTeamStats.ties}
                        winPercentage={overallTeamStats.winPercentage}
                        goalDifference={overallTeamStats.goalDifference}
                        goalsFor={overallTeamStats.goalsFor}
                        goalsAgainst={overallTeamStats.goalsAgainst}
                        averageGoalsFor={overallTeamStats.averageGoalsFor}
                        averageGoalsAgainst={overallTeamStats.averageGoalsAgainst}
                        teamAssessmentAverages={assessmentsEnabled ? teamAssessmentAverages : null}
                        ratingStyle={settings?.assessmentRatingStyle ?? 'words'}
                      />
                    )}

                    {/* Tournament/Season Statistics Section */}
                    {(activeTab === 'season' || activeTab === 'tournament') && tournamentSeasonStats && (
                      <>
                        {Array.isArray(tournamentSeasonStats) ? (
                          // Specific season/tournament selected - show TeamPerformanceCard directly (no outer wrapper)
                          tournamentSeasonStats.length > 0 ? (
                            tournamentSeasonStats.map(stats => (
                              <div key={stats.id} className="mb-6 last:mb-0">
                                <TeamPerformanceCard
                                  title={stats.name}
                                  gamesPlayed={stats.gamesPlayed}
                                  wins={stats.wins}
                                  losses={stats.losses}
                                  ties={stats.ties}
                                  winPercentage={stats.winPercentage}
                                  goalDifference={stats.goalDifference}
                                  goalsFor={stats.goalsFor}
                                  goalsAgainst={stats.goalsAgainst}
                                  averageGoalsFor={stats.averageGoalsFor}
                                  averageGoalsAgainst={stats.averageGoalsAgainst}
                                  lastGameDate={stats.lastGameDate ? formatDisplayDate(stats.lastGameDate) : undefined}
                                  useGradient={false}
                                  ratingStyle={settings?.assessmentRatingStyle ?? 'words'}
                                />
                              </div>
                            ))
                          ) : (
                            <div className="s1-list p-8 text-center text-ink-3">
                              <div>
                                {activeTab === 'season'
                                  ? t('gameStatsModal.noSeasonGames', 'No games found for this league.')
                                  : t('gameStatsModal.noTournamentGames', 'No games found for this tournament.')
                                }
                              </div>
                              {hasActiveFilters && (
                                <div className="mt-2 text-sm text-ink-3">
                                  {t('gameStatsModal.activeFiltersHint', 'Active filters')}: {getFilterHint()}
                                </div>
                              )}
                            </div>
                          )
                        ) : (
                          // "All Seasons/Tournaments" selected - show aggregate stats in a card
                          <TeamPerformanceCard
                            title={activeTab === 'season'
                              ? t('gameStatsModal.filterAllSeasons', 'All Leagues')
                              : t('gameStatsModal.filterAllTournaments', 'All Tournaments')}
                            gamesPlayed={tournamentSeasonStats.totalGames}
                            wins={tournamentSeasonStats.totalWins}
                            ties={tournamentSeasonStats.totalTies}
                            losses={tournamentSeasonStats.totalLosses}
                            winPercentage={tournamentSeasonStats.overallWinPercentage}
                            goalDifference={tournamentSeasonStats.totalGoalDifference}
                            goalsFor={tournamentSeasonStats.totalGoalsFor}
                            goalsAgainst={tournamentSeasonStats.totalGoalsAgainst}
                            averageGoalsFor={tournamentSeasonStats.averageGoalsFor}
                            averageGoalsAgainst={tournamentSeasonStats.averageGoalsAgainst}
                            ratingStyle={settings?.assessmentRatingStyle ?? 'words'}
                          />
                        )}
                      </>
                    )}
                    {playerStatsCard}
                  </div>
                </div>
              )}

              {/* Position balance - full-width, below the two-column stats grid */}
              {(activeTab === 'season' || activeTab === 'tournament' || activeTab === 'overall') && !scopeIsEmpty && (
                <div className="mt-6">
                  <PositionBalanceSection games={scopedGames} players={playerPool} nameStyle={nameStyle} />
                </div>
              )}
              {/* Same scope as the tables above it, so the denominator matches
                  what the coach is already looking at. */}
              {(activeTab === 'season' || activeTab === 'tournament' || activeTab === 'overall') && !scopeIsEmpty && (
                <div className="mt-6">
                  <CoverageNudgeCard games={scopedGames} players={playerPool} />
                </div>
              )}
            </div>
          )}

          {/* Chrome slimming: Export Excel moved inline, per active tab,
              below that tab's content (was a fixed footer). */}
          {activeTab !== 'currentGame' && (onExportAggregateExcel || onExportPlayerExcel) && (
            <div className="px-4 sm:px-6 pb-6">
              {activeTab === 'player' && selectedPlayer && onExportPlayerExcel && (
                <button
                  onClick={() => {
                    const playerData = playerStats.find(p => p.id === selectedPlayer.id);
                    if (!playerData) {
                      // No counted games in the current filters: say so (it used to do nothing).
                      showToast(t('export.noGamesForPlayer', 'This player has no games in the current filters.'), 'info');
                      return;
                    }
                    const playerGameIds = processedGameIds.filter(
                      gameId => savedGames[gameId]?.selectedPlayerIds?.includes(selectedPlayer.id)
                    );
                    // The same scope the player view applies to external games (5.6).
                    onExportPlayerExcel(selectedPlayer.id, playerData, playerGameIds, {
                      teamFilter: selectedTeamIdFilter,
                      clubSeason: selectedClubSeason,
                      clubSeasonStartDate,
                      clubSeasonEndDate,
                      gameTypeFilter: selectedGameTypeFilter,
                      genderFilter: selectedGenderFilter,
                    });
                  }}
                  className={`${secondaryButtonStyle} w-full`}
                >
                  {t('common.exportExcel', 'Export Excel')}
                </button>
              )}
              {activeTab !== 'player' && onExportAggregateExcel && !noGamesInContext && processedGameIds.length > 0 && (
                <button
                  onClick={() => onExportAggregateExcel(processedGameIds, playerStats)}
                  className={`${secondaryButtonStyle} w-full`}
                >
                  {t('common.exportExcel', 'Export Excel')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* C7: one clear way out of the finish screen. Sticky, so it is there
            however far the coach scrolled. */}
        {activeTab === 'currentGame' && onFinishDone && (
          <div className="shrink-0 px-4 sm:px-6 pt-3 pb-4">
            <button
              type="button"
              onClick={onFinishDone}
              data-testid="finish-done"
              className={`${primaryButtonStandardStyle} w-full`}
            >
              {t('common.doneButton', 'Done')}
            </button>
          </div>
        )}

        {/* Confirmation Modal for Delete Event */}
        <ConfirmationModal
          isOpen={goalEditorHook.showDeleteConfirm}
          title={t('gameStatsModal.confirmDeleteEventTitle', 'Delete Event')}
          message={t('gameStatsModal.confirmDeleteEvent', 'Are you sure you want to delete this event? This cannot be undone.')}
          warningMessage={t('gameStatsModal.deleteWarning', 'This action is permanent.')}
          onConfirm={goalEditorHook.confirmDeleteEvent}
          onCancel={() => goalEditorHook.setShowDeleteConfirm(false)}
          confirmLabel={t('common.delete', 'Delete')}
          variant="danger"
          isConfirming={goalEditorHook.isDeletingEvent}
        />
        {dayReportPlanId && (
          <PlanDayReportLauncher
            planId={dayReportPlanId}
            gameOverrides={currentGameId && currentGame ? { [currentGameId]: currentGame } : undefined}
            onClose={() => setDayReportPlanId(null)}
          />
        )}
        <GameRecapModal
          isOpen={showRecap}
          onClose={() => setShowRecap(false)}
          recap={recapText}
        />
        <GameRecapModal
          isOpen={showTaso}
          onClose={() => setShowTaso(false)}
          recap={tasoText}
          title={t('taso.title', 'Match sheet')}
          subtitle={t('taso.subtitle', 'Match details ready for filling in the match sheet.')}
        />
        {/* Rendered here as well as from the competitions manager: the tool is
            self-contained, and the point of the banner above is that a coach
            should not have to go looking for it. */}
        <OpponentNameSweepModal isOpen={showNameSweep} onClose={() => setShowNameSweep(false)} />
      </div>
    </div>
  );
};

export default GameStatsModal;
