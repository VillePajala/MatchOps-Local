'use client';

/**
 * Playing-Time Planner modal (Phase 1, PR 1.2).
 *
 * Self-contained entry point for the tournament planner. It is intentionally
 * independent of the live game session: it loads the master roster, lets the
 * coach set up a plan (roster, number of games, game length, formation), and
 * persists it as a local blob with auto-save. Per-game lineups and substitutions
 * are added in later PRs; this modal owns setup + the plan overview.
 */

import { useRememberedListSetting, isBoolean } from '@/hooks/useRememberedListSetting';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  HiCheck,
  HiChevronDown,
  HiChevronRight,
  HiOutlineArchiveBox,
  HiOutlineChevronLeft,
  HiOutlineArrowDownTray,
  HiOutlineArrowUpTray,
  HiOutlineDocumentDuplicate,
  HiOutlineEllipsisVertical,
  HiOutlinePencil,
  HiOutlineSquares2X2,
  HiOutlineTrash,
  HiOutlineUsers,
  HiOutlineXMark,
} from 'react-icons/hi2';
import { useTranslation } from 'react-i18next';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useAuth } from '@/contexts/AuthProvider';
import { useToast } from '@/contexts/ToastProvider';
import { getMasterRoster } from '@/utils/masterRosterManager';
import { getTeams, getTeamRoster, getTeamDisplayName, sortTeamsByName } from '@/utils/teams';
import { getSeasons } from '@/utils/seasons';
import { getTournaments } from '@/utils/tournaments';
import type { Team, Season, Tournament } from '@/types';
import { PRESETS_BY_SIZE, FIELD_SIZES, getPresetById } from '@/config/formationPresets';
import logger from '@/utils/logger';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { generateId } from '@/utils/idGenerator';
import {
  ModalContainer,
  ScrollableContent,
  titleStyle,
  labelStyle,
  subtextStyle,
  inputBaseStyle,
  selectStyle,
  cardStyle,
  iconButtonDangerStyle,
  iconButtonEditStyle,
  iconButtonBaseStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  dangerButtonStyle,
  modalCloseButtonStyle,
  useModalCloseVisible,
  sectionLabelStyle,
  groupedListStyle,
  popoverMenuStyle,
  popoverItemStyle,
  badgeArchivedStyle,
  chipStyle,
  chipSelectedStyle,
  segmentTrackStyle,
  segmentStyle,
  segmentSelectedStyle,
  linkStyle,
} from '@/styles/modalStyles';
import {
  getPlans,
  getPlan,
  savePlan,
  deletePlan,
  createPlan,
  duplicatePlan,
  serializePlan,
  importPlan,
} from '@/utils/playtimePlanner/storage';
import {
  ensureStartingSlots,
  getGameSlots,
  clearSlotSchedule,
  clearAllPlacements,
  changeGameFormation,
  autoFillPlacements,
} from '@/utils/playtimePlanner/lineup';
import { addOrReplaceSub, fitSubsToLength } from '@/utils/playtimePlanner/subs';
import {
  moveStintToSlot,
  placePlayerInSlot,
  promoteSubToStarter,
  swapPlayersInGame,
  tryGiveStintToPlayer,
} from '@/utils/playtimePlanner/swap';
import { suggestFairShareLineup } from '@/utils/playtimePlanner/suggest';
import {
  addPlayerToPlan,
  normalizePlanAbsences,
  removePlayerFromPlan,
  replacePlayerInPlan,
  playerPlanImpact,
} from '@/utils/playtimePlanner/roster';
import {
  isGamePlayed,
  reapplyPlanToLinkedGames,
  countReapplicableGames,
} from '@/utils/playtimePlanner/reapply';
import { getGameSubs, setGameSubs, type PlannedGameSub } from '@/utils/playtimePlanner/gameSubs';
import { gamesToCreate, planFooterState, staleLinkedGames } from '@/utils/playtimePlanner/planGamesStatus';
import { getAllPlanLinks, deletePlanLinksForPlan, setPlanLink } from '@/utils/playtimePlanner/planLinks';
import {
  competitionDefaultDate,
  competitionEntity,
  createdGameIdsForPlan,
  createGamesFromPlan,
  planCompetition,
  teamDefaultCompetition,
  validSeries,
  type CreateGamesFromPlanResult,
  type PlanBatchRow,
  type PlanBatchShared,
} from '@/utils/playtimePlanner/createFromPlan';
import { persistGameFromPlan } from '@/components/HomePage/utils/newGameHandlers';
import PlanCreateGamesSheet from '@/components/PlanCreateGamesSheet';
import PlanDayReportModal from '@/components/PlanDayReportModal';
import { isDayGamePlayed, orderDayGames, type DayReportGameInput } from '@/utils/playtimePlanner/dayReport';
import { getAppSettings } from '@/utils/appSettings';
import { learnVenues, type KnownVenue } from '@/utils/venueBook';
import { computePlanMinutes } from '@/utils/playtimePlanner/minutes';
import { toEnginePlan } from '@/utils/playtimePlanner/adapter';
import { getSavedGames, saveGame as utilSaveGame, deleteGame as utilDeleteGame } from '@/utils/savedGames';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/config/queryKeys';
import ConfirmationModal from '@/components/ConfirmationModal';
import PlanFieldView, { type PlanPlayerMinutes } from '@/components/PlanFieldView';
import PlanFairnessStrip, { type FairnessStripRow } from '@/components/PlanFairnessStrip';
import PlanSubsEditor from '@/components/PlanSubsEditor';
import PlanSubSheet from '@/components/PlanSubSheet';
import {
  editPlannedSub,
  giveRefusal,
  moveRefusal,
  refusalText,
  removePlannedSub,
  type StintRefusal,
} from '@/utils/playtimePlanner/editSub';
import PlayerSelectionSection from '@/components/PlayerSelectionSection';
import PlanBalanceView from '@/components/PlanBalanceView';
import type { PlaytimePlan, PlanSub, PlanGame, PlanPlayer, PlanCompetition } from '@/utils/playtimePlanner/types';
import { knownOpponentPool, playedOpponentsByCompetition } from '@/utils/opponentNames';
import type { AppState, Player } from '@/types';
import { teamMemberIds, activePlayers } from '@/utils/gamePlayerList';
import { downloadBlob } from '@/utils/downloadBlob';
import NumericInput from '@/components/NumericInput';

/** How long "Kumoa" is on offer: one removed change, and an edit of whole games. */
const SUB_UNDO_TOAST_MS = 6000;
const PLAN_UNDO_TOAST_MS = 10000;

interface PlaytimePlannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * Flush the currently loaded game's debounced autosave. Called BEFORE the bulk
   * re-apply reads persisted blobs, so an edit made in the last ~500ms is in the
   * blob being patched instead of silently dropped by the rewrite.
   */
  onFlushLiveGame?: () => Promise<void>;
  /**
   * Bulk re-apply rewrote these games in storage. The host uses this to refresh
   * live state when the currently loaded game is among them (otherwise the next
   * autosave would write the stale in-memory lineup back over the update).
   */
  onLinkedGamesUpdated?: (gameIds: string[]) => void;
  /**
   * Land directly on one planned game instead of the plan manager. Set when the
   * coach arrives from a match via "this game's plan", so they do not have to
   * find the plan and then the game inside it.
   */
  initialTarget?: { planId: string; planGameId: string; tab?: 'games' | 'plan'; openCreate?: boolean } | null;
  /** Consumed once: cleared so a later open lands on the manager as usual. */
  onTargetConsumed?: () => void;
  /** Open a real game created from the planned game. Absent = no jump offered. */
  onOpenGame?: (gameId: string) => void;
  /**
   * "Luo ottelu" on one planned game: the host opens the new-game form
   * prefilled from this plan + planned game (the plan is saved first, so the
   * form reads what is on screen). Absent = the action is not offered (e.g.
   * the planner opened as a layer over the compact plan screen).
   */
  onCreateGame?: (plan: PlaytimePlan, planGameId: string) => void;
  /**
   * Reports the open plan after every change (Onboarding v3's compact plan
   * screen opens this planner as a layer and must see the edits the moment it
   * closes - its debounced save may still be in flight then). Optional; the
   * planner behaves exactly the same without it.
   */
  onActivePlanChange?: (plan: PlaytimePlan) => void;
  /**
   * Opened as a layer over ONE plan (the compact plan screen's "Tarkempi
   * muokkaus"): back / Escape from the plan closes the planner straight back
   * to the caller instead of stepping out to the plan list first. Default
   * false = the usual plan -> manager -> close ladder.
   */
  singlePlanLayer?: boolean;
}

const DEFAULT_FORMATION = '8v8-2-1-2-1-1';

/**
 * How many games a new plan starts with: a league round is one match, a
 * tournament day usually three. Editable; only the starting value.
 */
const defaultGameCount = (competition: PlanCompetition): number => (competition.kind === 'season' ? 1 : 3);

/** The competition choice as one <select> value ('' = none). */
const competitionSelectValue = (c: PlanCompetition): string => (c.kind === 'none' ? '' : `${c.kind}:${c.id}`);

/** A <select> value back to a choice; a tournament starts on its first level. */
const competitionFromSelect = (value: string, tournaments: Tournament[]): PlanCompetition => {
  if (!value) return { kind: 'none' };
  const sep = value.indexOf(':');
  const kind = value.slice(0, sep);
  const id = value.slice(sep + 1);
  if (kind === 'season') return { kind: 'season', id };
  return { kind: 'tournament', id, seriesId: validSeries(tournaments.find((tt) => tt.id === id))[0]?.id ?? null };
};

/** `actionsMenuId` values for the two non-row ⋮ menus (row menus use plan ids). */
const LIST_MENU_ID = '__plan-list-menu__';
const PLAN_MENU_ID = '__plan-settings-menu__';

/** An open plan's title: one tight 24px line, so the header stays one row high.
 *  The vw cap keeps an ordinary name whole between the header buttons at a large text size. */
const compactTitleStyle = 'block w-full font-display font-bold tracking-[0.01em] text-ink text-[min(1.5rem,7vw)] leading-7';
/** The same title as an editable field (game / plan name): quiet, with an amber
 *  ring while it is being edited. */
const compactTitleInputStyle = `${compactTitleStyle} [grid-area:1/1] w-0! min-w-full px-1 text-ellipsis bg-transparent text-center rounded-xl focus:outline-none focus:ring-2 focus:ring-action`;

/** An unseen copy of an editable title behind its field: a field has no width of
 *  its own text, and the header gives a long title the room of the empty right slot. */
const compactTitleSizerStyle = '[grid-area:1/1] invisible overflow-hidden whitespace-pre px-1 h-0';

/** What "Päivitä ottelut" writes to the matches, as one comparable string. */
const planVersionKey = (plan: PlaytimePlan): string => JSON.stringify([plan.id, plan.games, plan.players]);

/** The plan's tabs in a 44px track: the segment is drawn 36px high and its touch
 *  area reaches the track's edges, so the target stays 44px. Equal widths until a
 *  large text size needs more for a long label; the vw cap keeps all three whole. */
const compactSegmentStyle = "min-h-9! min-w-fit! px-1! text-[min(0.875rem,5.4vw)]! relative after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']";

/** The tap-to-fold header of a plan-tab card (Replace a player, Games & format). */
const foldHeaderStyle =
  'w-full min-h-11 flex items-center justify-between gap-2 text-left rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-4 focus-visible:ring-offset-surface';

/** The include toggle's dot: filled amber when the game counts (selection), hollow when not. */
const includeDotStyle = (included: boolean) =>
  `block w-3 h-3 rounded-full transition-colors ${
    included ? 'bg-action shadow-[0_0_0_3px_rgb(255_178_36/0.18)]' : 'bg-transparent shadow-[inset_0_0_0_1.5px_var(--color-ink-3)]'
  }`;

/** Which plan was open - survives a resume-from-background remount (the
 *  modal's OPEN state itself lives in ModalProvider since L.3c and survives
 *  in React state; this key restores the workspace inside it). */
const PLANNER_ACTIVE_PLAN_KEY = 'matchops_planner_active_plan';

type View = 'loading' | 'manager' | 'setup' | 'games' | 'minutes' | 'plan';
/** The three peer tabs of an OPEN plan (standalone-planner structure). */
const PLAN_TABS = ['games', 'minutes', 'plan'] as const;
type PlanTab = (typeof PLAN_TABS)[number];
const isPlanTab = (v: View): v is PlanTab => (PLAN_TABS as readonly string[]).includes(v);

const PlaytimePlannerModal: React.FC<PlaytimePlannerModalProps> = ({
  isOpen,
  onClose,
  onFlushLiveGame,
  onLinkedGamesUpdated,
  initialTarget,
  onTargetConsumed,
  onOpenGame,
  onCreateGame,
  onActivePlanChange,
  singlePlanLayer = false,
}) => {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { showToast, dismissToast } = useToast();
  const queryClient = useQueryClient();

  const [view, setView] = useState<View>('loading');
  const [roster, setRoster] = useState<Player[]>([]);
  // Players OFFERED for a plan: the roster without archived players. The full roster
  // stays in use to show players already in a plan.
  const pickableRoster = useMemo(() => activePlayers(roster), [roster]);
  const [activePlan, setActivePlan] = useState<PlaytimePlan | null>(null);
  const onActivePlanChangeRef = useRef(onActivePlanChange);
  onActivePlanChangeRef.current = onActivePlanChange;
  useEffect(() => {
    if (activePlan) onActivePlanChangeRef.current?.(activePlan);
  }, [activePlan]);
  const [editingGameId, setEditingGameId] = useState<string | null>(null);
  const [planList, setPlanList] = useState<PlaytimePlan[]>([]);
  // Per-planned-game count of unplayed real games created from it (Phase 3.4 bulk
  // re-apply). Keyed by planned-game id.
  const [linkedCounts, setLinkedCounts] = useState<Record<string, number>>({});
  // The real game to jump to per planned game (the most recent when several
  // were created from it). Same source as linkedCounts - one scan, two uses.
  const [linkedGameIds, setLinkedGameIds] = useState<Record<string, string>>({});
  // Confirm-dialog + roster-edit state, declared early because the Escape handler
  // (an early effect) must know whether a confirm is open before navigating.
  // bulkReapplyTarget: planned game pending the bulk "update linked games" confirm.
  const [bulkReapplyTarget, setBulkReapplyTarget] = useState<PlanGame | null>(null);
  const [isBulkReapplying, setIsBulkReapplying] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PlaytimePlan | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // Manager rows: which plan's 3-dot actions menu is open (null = none), and
  // whether archived plans are listed (same pattern as the competitions modal).
  const [actionsMenuId, setActionsMenuId] = useState<string | null>(null);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  // Remembered on this device (review 7.L10).
  const [showArchived, setShowArchived] = useRememberedListSetting('plans.showArchived', false, isBoolean);
  // Overview "Games & format" editor (collapsed by default - the header line
  // doubles as the format summary) and the pending remove-last-game confirm.
  const [showFormatEditor, setShowFormatEditor] = useState(false);
  const [trimConfirm, setTrimConfirm] = useState<PlanGame | null>(null);
  // Games tab layout: one editable field, or every game side by side
  // (standalone's view toggle; replaces the old separate grid view).
  const [gamesLayout, setGamesLayout] = useState<'single' | 'grid'>('single');
  // Fairness strip: folded until the coach opens it, so the pitch gets the
  // screen (owner 2026-12-29); this device then remembers the choice. Held HERE
  // so it also survives tab/layout switches.
  const [stripCollapsed, setStripCollapsed] = useRememberedListSetting('plans.playingTimeFolded', true, isBoolean);
  // FINGER-TRACKING tab strip: its visible height follows the scroll delta
  // pixel-for-pixel (clamped 0..full height), so hiding and revealing happen
  // exactly at the user's scrolling pace - no threshold, no timed snap that
  // nudges the content. DOM styles are written directly (no re-render per
  // scroll event); React only re-renders content, never this chrome.
  const tabsOuterRef = useRef<HTMLDivElement | null>(null);
  const tabsInnerRef = useRef<HTMLDivElement | null>(null);
  const tabsOffsetRef = useRef(0);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastClientHeightRef = useRef(0);
  const applyTabsOffset = useCallback((offset: number) => {
    const outer = tabsOuterRef.current;
    const inner = tabsInnerRef.current;
    if (!outer || !inner) return;
    const h = inner.offsetHeight;
    const clamped = Math.max(0, Math.min(h, offset));
    tabsOffsetRef.current = clamped;
    outer.style.height = `${h - clamped}px`;
    inner.style.transform = `translateY(-${clamped}px)`;
    inner.setAttribute('aria-hidden', clamped >= h && h > 0 ? 'true' : 'false');
  }, []);
  const handleContentScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const { scrollTop: y, scrollHeight, clientHeight } = e.currentTarget;
      const delta = y - lastScrollTopRef.current;
      const grew = clientHeight > lastClientHeightRef.current;
      lastScrollTopRef.current = y;
      lastClientHeightRef.current = clientHeight;
      if (delta === 0) return;
      // Content only a little taller than the view: hiding the strip would make
      // it fit, with no scrolling left to bring the strip back. It stays.
      const stripHeight = tabsInnerRef.current?.offsetHeight ?? 0;
      const room = scrollHeight - clientHeight + tabsOffsetRef.current;
      // At (or rubber-banding past) the top the strip is always fully shown.
      if (y <= 0 || room <= 2 * stripHeight) {
        applyTabsOffset(0);
        return;
      }
      // At the very bottom, hiding the strip makes the view taller and the
      // browser pulls the position back by as much. That is not a finger
      // scrolling up: answering it showed the strip again, which pushed the
      // position down again - the whole planner flickered on every frame.
      if (delta < 0 && grew && y >= scrollHeight - clientHeight - 1) return;
      applyTabsOffset(tabsOffsetRef.current + delta);
    },
    [applyTabsOffset],
  );
  // Switching tabs (or leaving the plan) always reveals the strip again.
  useEffect(() => {
    lastScrollTopRef.current = 0;
    tabsOffsetRef.current = 0;
    const outer = tabsOuterRef.current;
    const inner = tabsInnerRef.current;
    if (outer && inner) {
      outer.style.height = '';
      inner.style.transform = '';
      inner.setAttribute('aria-hidden', 'false');
    }
  }, [view]);
  // Every view starts at its top. They share one scroller, so a new plan used to open
  // as far down as the setup form was scrolled to reach "Create plan".
  useLayoutEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [view]);
  // Availability fold-out open/closed - lifted so "mark the same kids absent
  // across the morning games" survives ribbon taps (the field remounts per
  // game via key={editingGame.id}).
  const [absenceOpen, setAbsenceOpen] = useState(false);
  const ribbonRef = useRef<HTMLElement | null>(null);
  // Plan tab: collapsed replace-a-player section (the one roster edit that
  // checkboxes can't express - it hands spots and subs over).
  const [showReplace, setShowReplace] = useState(false);
  // replacingId: plan player whose replacement is being chosen (Phase 4);
  // removeQueue: plan players pending the destructive remove confirm, asked one
  // at a time (a team switch or mass-uncheck can queue several). Cancel skips
  // just that player.
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [removeQueue, setRemoveQueue] = useState<PlanPlayer[]>([]);
  const removeTarget = removeQueue[0] ?? null;
  // "Suggest fair lineup" pending confirm (it overwrites included games).
  const [showSuggestConfirm, setShowSuggestConfirm] = useState(false);
  const [showClearAllGamesConfirm, setShowClearAllGamesConfirm] = useState(false);
  // Open substitution sheet target: which game + slot (null = closed). Game id
  // is part of the target because the grid view edits ALL games at once.
  const [subSheetTarget, setSubSheetTarget] = useState<{ gameId: string; slotId: string; subId?: string } | null>(null);
  // "Luo kaikki pelit" sheet (create a game for every planned game without one).
  const [showCreateAll, setShowCreateAll] = useState(false);
  // Home's "Luo ottelut" lands here with the sheet to open - but only once the
  // plan's created games are known, or the sheet would offer games that exist.
  const [pendingCreateOpen, setPendingCreateOpen] = useState(false);
  // The plan's real games as last read (with their planned subs and the master
  // roster): the footer re-checks them against the plan on every edit, so it
  // can say "Otteluissa on vielä vanha versio" the moment the plan changes.
  const [linkedSnapshot, setLinkedSnapshot] = useState<{
    planId: string;
    games: Record<string, AppState>;
    links: Record<string, { planId: string; planGameId: string }>;
    subsByGameId: Record<string, PlannedGameSub[]>;
    masterRoster: Player[];
  } | null>(null);
  const [isFooterUpdating, setIsFooterUpdating] = useState(false);
  // The version of the plan whose "Päivitä ottelut" failed (planVersionKey): the
  // footer row says so until the next try, because the toast is gone in a few
  // seconds. A plan edited since then has not been tried yet.
  const [footerUpdateFailedFor, setFooterUpdateFailedFor] = useState<string | null>(null);
  // The bottom row's place for a selected player's actions, and the game whose
  // pitch has it (the one tapped last).
  const [selectionActionsHost, setSelectionActionsHost] = useState<HTMLElement | null>(null);
  const [selectionGameId, setSelectionGameId] = useState<string | null>(null);
  const handleSelectionActive = (gameId: string, active: boolean) =>
    setSelectionGameId((current) => (active ? gameId : current === gameId ? null : current));
  // "Raportti · <plan>": how many of the plan's games have been played
  // (the entry shows from one), and the games while the report is open.
  const [playedLinkedCount, setPlayedLinkedCount] = useState(0);
  // Planned games whose match has kicked off: it keeps the plan it started with.
  const [startedPlanGameIds, setStartedPlanGameIds] = useState<ReadonlySet<string>>(() => new Set());
  const [dayReportGames, setDayReportGames] = useState<DayReportGameInput[] | null>(null);
  const dayReportCloseRef = useRef<(() => boolean) | null>(null);
  /** The venue book for "Create all games" (loaded when the sheet opens). */
  const [createAllVenues, setCreateAllVenues] = useState<KnownVenue[]>([]);
  /** The saved games, read with the venue book: the opponent chips' source. */
  const [createAllGameList, setCreateAllGameList] = useState<AppState[]>([]);
  useEffect(() => {
    if (!showCreateAll) return;
    let cancelled = false;
    void (async () => {
      try {
        // Same book the new-game form completes from: every venue the coach
        // has used (kept in settings) merged with the matches on hand.
        const [settings, games] = await Promise.all([getAppSettings(user?.id), getSavedGames(user?.id)]);
        if (cancelled) return;
        const gameList = Object.values(games ?? {});
        setCreateAllVenues(learnVenues(settings.knownVenues, gameList).book);
        setCreateAllGameList(gameList);
      } catch (err) {
        // The venue and opponent fields still work as plain text without suggestions.
        logger.warn('[planner] Could not load the venue book (non-fatal)', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showCreateAll, user?.id]);
  // Undo/redo: full-state snapshots of the ACTIVE plan (standalone-planner
  // style). Refs hold the stack (no re-render per edit); historyTick forces the
  // toolbar's disabled states to refresh. The stack reseeds whenever the plan
  // IDENTITY changes (load/switch/create/duplicate/import) - history never
  // crosses plans.
  const historyRef = useRef<{ stack: PlaytimePlan[]; index: number }>({ stack: [], index: -1 });
  const [, setHistoryTick] = useState(0);
  const seedHistory = useCallback((plan: PlaytimePlan | null) => {
    historyRef.current = plan ? { stack: [plan], index: 0 } : { stack: [], index: -1 };
    pendingEditRef.current = null;
    lastEditCoalescedRef.current = null;
    setHistoryTick((t) => t + 1);
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Setup form state.
  const [name, setName] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [gameCount, setGameCount] = useState(5);
  const [numberOfPeriods, setNumberOfPeriods] = useState(2);
  const [periodMinutes, setPeriodMinutes] = useState(12);
  const [formationId, setFormationId] = useState(DEFAULT_FORMATION);
  // Optional team source (Phase 2): teams + their linked competitions seed the
  // roster selection and durations, mirroring new-game setup. '' = no team.
  const [teamId, setTeamId] = useState('');
  // The competition the plan is for (default: the team's linked one).
  const [competition, setCompetition] = useState<PlanCompetition>({ kind: 'none' });
  // The name and the game count follow the team / competition until the coach
  // types their own.
  const [nameEdited, setNameEdited] = useState(false);
  const [countEdited, setCountEdited] = useState(false);
  // One team only: it is picked for the coach once the teams have loaded.
  const [autoTeamPending, setAutoTeamPending] = useState(false);
  // Any edit in the setup form: the one-team preselect must not then arrive
  // late (teams load after the form shows) and overwrite it.
  const setupTouchedRef = useRef(false);
  const [teams, setTeams] = useState<Team[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const teamSelectRef = useRef(0); // discards stale async team-roster responses
  // The new-game form's opponent chips for "Create all games": every name the
  // coach has used, and the teams each competition has already played.
  const createAllOpponents = useMemo(
    () => ({
      known: knownOpponentPool(seasons, createAllGameList, tournaments),
      played: playedOpponentsByCompetition(createAllGameList),
    }),
    [seasons, tournaments, createAllGameList],
  );

  const resetSetupForm = useCallback((players: Player[]) => {
    setSelectedIds(new Set(players.map((p) => p.id)));
    setGameCount(defaultGameCount({ kind: 'none' }));
    setNumberOfPeriods(2);
    setPeriodMinutes(12);
    setFormationId(DEFAULT_FORMATION);
    setTeamId('');
    setCompetition({ kind: 'none' });
    setNameEdited(false);
    setCountEdited(false);
    setAutoTeamPending(true);
    setupTouchedRef.current = false;
  }, []);

  /**
   * Choose the plan's competition in the setup form: its game length (like
   * picking a team did before) and, until the coach has typed one, the number
   * of games.
   */
  const chooseSetupCompetition = useCallback(
    (next: PlanCompetition) => {
      setCompetition(next);
      const comp = competitionEntity(next, seasons, tournaments);
      if (comp) {
        setNumberOfPeriods(comp.periodCount && comp.periodCount > 0 ? comp.periodCount : 2);
        setPeriodMinutes(comp.periodDuration && comp.periodDuration > 0 ? comp.periodDuration : 15);
      }
      if (!countEdited) setGameCount(defaultGameCount(next));
    },
    [seasons, tournaments, countEdited],
  );

  /**
   * The plan's starting name: "<competition> <date>" (or "<team> <date>"), the
   * date being the one its games would start from - instead of a generic
   * "Tournament plan" that every plan shared.
   */
  const setupDefaultName = useMemo(() => {
    const comp = competitionEntity(competition, seasons, tournaments);
    const team = teams.find((tm) => tm.id === teamId);
    const [y, m, d] = competitionDefaultDate(competition, seasons, tournaments).split('-').map(Number);
    let date = `${d}.${m}.`;
    try {
      date = new Date(y, m - 1, d).toLocaleDateString(i18n?.language || undefined, { day: 'numeric', month: 'numeric' });
    } catch {
      // Keep the plain d.m. form.
    }
    const base = comp?.name?.trim() || team?.name?.trim();
    return base
      ? `${base} ${date}`
      : t('playtimePlanner.setup.defaultNameDated', 'Plan {{date}}', { date });
  }, [competition, seasons, tournaments, teams, teamId, i18n?.language, t]);
  useEffect(() => {
    if (!nameEdited) setName(setupDefaultName);
  }, [nameEdited, setupDefaultName]);

  // Optional team source: on pick, inherit the team's competition durations and
  // pre-select the matching master-roster players (by name — team-roster ids are a
  // separate id space, matching NewGameSetupModal). Blank = full master roster.
  const applyTeamSelection = useCallback(
    async (nextTeamId: string) => {
      const requestId = ++teamSelectRef.current;
      if (!nextTeamId) {
        // Back to freehand: full roster and the planner's default durations, so a
        // team's inherited durations don't linger after you deselect it.
        setTeamId('');
        setSelectedIds(new Set(pickableRoster.map((p) => p.id)));
        setNumberOfPeriods(2);
        setPeriodMinutes(12);
        setCompetition({ kind: 'none' });
        if (!countEdited) setGameCount(defaultGameCount({ kind: 'none' }));
        return;
      }
      const team = teams.find((tm) => tm.id === nextTeamId);
      // The team's linked competition is the plan's starting choice; the coach
      // can pick another one below (a team links to one competition only).
      const teamCompetition = teamDefaultCompetition(team, tournaments);
      const comp = competitionEntity(teamCompetition, seasons, tournaments);
      try {
        const teamRoster = await getTeamRoster(nextTeamId, user?.id);
        if (teamSelectRef.current !== requestId) return; // a newer pick superseded this
        // Commit teamId only after the fetch succeeds, together with the roster and
        // durations - so a plan's teamId always matches what was actually applied. A
        // failed/slow load never leaves teamId stamped on a stale roster (which would
        // break the "lossless" invariant later prefill relies on).
        setTeamId(nextTeamId);
        // A team with no players listed yet (common right after creating it)
        // would leave nobody selected: keep everyone instead.
        const members = teamMemberIds(teamRoster, pickableRoster);
        setSelectedIds(new Set(members.length > 0 ? members : pickableRoster.map((p) => p.id)));
        setCompetition(teamCompetition);
        if (!countEdited) setGameCount(defaultGameCount(teamCompetition));
        // Apply durations only after the roster load succeeds, so a failure never
        // leaves a half-applied state (durations changed, selection stale). Always
        // set them from the selected team's competition, or fall back to the planner
        // defaults when the team is unbound - otherwise a team->team switch onto an
        // unbound team would keep the previous team's inherited durations.
        if (comp) {
          setNumberOfPeriods(comp.periodCount && comp.periodCount > 0 ? comp.periodCount : 2);
          setPeriodMinutes(comp.periodDuration && comp.periodDuration > 0 ? comp.periodDuration : 15);
        } else {
          setNumberOfPeriods(2);
          setPeriodMinutes(12);
        }
      } catch (error) {
        if (teamSelectRef.current !== requestId) return;
        logger.error('[PlaytimePlannerModal] Failed to load team roster:', error);
        showToast(t('playtimePlanner.setup.teamLoadError', "Could not load the team's players."), 'error');
      }
    },
    [pickableRoster, teams, seasons, tournaments, user, showToast, t, countEdited],
  );

  // Exactly one team: preselect it (its players, competition and game length),
  // once the teams have loaded. The coach can still choose "No team".
  useEffect(() => {
    if (!autoTeamPending || view !== 'setup' || teams.length === 0) return;
    setAutoTeamPending(false);
    if (teams.length === 1 && !teamId && !setupTouchedRef.current) void applyTeamSelection(teams[0].id);
  }, [autoTeamPending, view, teams, teamId, applyTeamSelection]);

  // Keep a stable handle to resetSetupForm so the load effect does not depend on
  // it (it changes identity with `t`); the effect must only re-run on open/user.
  const resetSetupFormRef = useRef(resetSetupForm);
  useEffect(() => {
    resetSetupFormRef.current = resetSetupForm;
  }, [resetSetupForm]);
  const loadErrorToastRef = useRef<() => void>(() => {});
  useEffect(() => {
    loadErrorToastRef.current = () =>
      showToast(t('playtimePlanner.loadError', 'Could not load your plans. Close the planner and try again.'), 'error');
  }, [showToast, t]);

  // Mirror of activePlan for effects that must READ it without re-running on
  // every edit (the load effect below).
  const activePlanRef = useRef<PlaytimePlan | null>(null);
  // Refs, so the open effect does not re-run (and re-navigate) when the target
  // or the callback identity changes underneath it.
  const initialTargetRef = useRef(initialTarget);
  initialTargetRef.current = initialTarget;
  const onTargetConsumedRef = useRef(onTargetConsumed);
  onTargetConsumedRef.current = onTargetConsumed;
  useEffect(() => {
    activePlanRef.current = activePlan;
  }, [activePlan]);

  // Remember which plan is open (session-scoped) so a background/resume
  // remount restores the workspace instead of the manager.
  useEffect(() => {
    try {
      if (activePlan && isPlanTab(view)) sessionStorage.setItem(PLANNER_ACTIVE_PLAN_KEY, activePlan.id);
      else if (view === 'manager' || view === 'setup') sessionStorage.removeItem(PLANNER_ACTIVE_PLAN_KEY);
    } catch {
      // Session storage unavailable (private mode edge) - resume just degrades.
    }
  }, [activePlan, view]);

  // House modal behaviour: Tab cycles inside the planner and the app behind
  // goes inert. The nested PlanSubSheet runs its own trap; useFocusTrap's
  // nested-modal safety keeps the two from fighting over focus.
  const modalRootRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRootRef, isOpen);

  // Move focus IN on open and hand it back to the opener on close - the
  // shared trap only cycles Tab, it never places focus (same contract as
  // PlanSubSheet's own focus handling).
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modalRootRef.current?.focus();
    return () => opener?.focus();
  }, [isOpen]);

  // Deliberate close abandons the resume intent: the key exists so a
  // background/resume remount restores the workspace, not so an explicit
  // Close re-enters the plan on the next open.
  const handleClose = useCallback(() => {
    try {
      sessionStorage.removeItem(PLANNER_ACTIVE_PLAN_KEY);
    } catch {
      // Session storage unavailable - nothing to clear.
    }
    onClose();
  }, [onClose]);

  // Load roster + any existing plan when the modal opens.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      setView('loading');
      try {
        const [players, plans] = await Promise.all([getMasterRoster(user?.id), getPlans()]);
        if (cancelled) return;
        setRoster(players);
        const list = Object.values(plans).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        setPlanList(list);
        // Nested so an early "stay where you are" decision can return WITHOUT
        // skipping the team/season/tournament load below - the resume paths
        // used to exit the whole effect here, leaving those selectors empty
        // for the rest of the modal instance after every background remount.
        const decideView = () => {
          // Arrived from a match via "this game's plan": land on that planned
          // game directly. Checked FIRST, ahead of the session resume, because
          // an explicit request beats where the coach happened to be last.
          const target = initialTargetRef.current;
          if (target && plans[target.planId]) {
            const wanted = normalizePlanAbsences(plans[target.planId]);
            setActivePlan(wanted);
            seedHistory(wanted);
            setReplacingId(null);
            setHighlightPlayerIds([]);
            // Always the Games tab: the coach asked for THIS match's plan, and
            // 'plan' is the plan's settings (its roster), not a game. When the
            // planned game is gone, editingGame falls back to the first game,
            // so the Games tab is also the right landing place for a miss.
            const exists = wanted.games.some((g) => g.id === target.planGameId);
            setEditingGameId(exists ? target.planGameId : null);
            // 'plan' when coming back from "Luo ottelu" (cancelled): the coach
            // left from the plan tab's game list and lands there again.
            setView(target.tab ?? 'games');
            if (target.openCreate) setPendingCreateOpen(true);
            onTargetConsumedRef.current?.();
            return;
          }
          // Re-run with a plan already open (auth/user refresh when the app
          // returns from the background): keep the user exactly where they were
          // instead of dumping them back on the manager.
          const open = activePlanRef.current;
          if (open && plans[open.id]) return;
          // Fresh mount after a background/resume remount: reopen the plan the
          // session had open.
          let resumeId: string | null = null;
          try {
            resumeId = sessionStorage.getItem(PLANNER_ACTIVE_PLAN_KEY);
          } catch {
            resumeId = null;
          }
          if (resumeId && plans[resumeId]) {
            const resumed = normalizePlanAbsences(plans[resumeId]);
            setActivePlan(resumed);
            seedHistory(resumed);
            setEditingGameId(null);
            setReplacingId(null);
            setHighlightPlayerIds([]);
            setView('games');
            return;
          }
          if (list.length > 0) {
            // Step-by-step flow: pick (or create) a plan first; its workspace
            // opens only after an explicit choice.
            setActivePlan(null);
            seedHistory(null);
            setView('manager');
          } else {
            // Seed the new plan with active players only: archived ones are not shown
            // in the picker, so they must not be pre-selected into the plan either.
            resetSetupFormRef.current(activePlayers(players));
            setView('setup');
          }
        };
        decideView();
      } catch (error) {
        logger.error('[PlaytimePlannerModal] Failed to load:', error);
        if (!cancelled) {
          setRoster([]);
          resetSetupFormRef.current([]);
          setView('setup');
          // Without this a user WITH saved plans dead-ends on an empty setup
          // screen with no explanation (mobile IndexedDB reads can fail once).
          loadErrorToastRef.current();
        }
      }
      // Team/season/tournament data is best-effort: it only feeds the optional
      // Team selector in setup, so a failure here must never gate the view or hide
      // the user's roster/plans behind the empty-setup screen.
      try {
        const [teamList, seasonList, tournamentList] = await Promise.all([
          getTeams(user?.id),
          getSeasons(user?.id),
          getTournaments(user?.id),
        ]);
        if (!cancelled) {
          setTeams(sortTeamsByName(teamList.filter((tm) => !tm.archived)));
          setSeasons(seasonList);
          setTournaments(tournamentList);
        }
      } catch (error) {
        logger.error('[PlaytimePlannerModal] Team data load failed (non-fatal):', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, user?.id, seedHistory]);



  // isCreating gates a double-tap: two taps inside the IndexedDB-write window
  // used to create two identical plans.
  const [isCreating, setIsCreating] = useState(false);
  const handleCreate = async () => {
    if (isCreating) return;
    setIsCreating(true);
    try {
      const players = roster
        .filter((p) => selectedIds.has(p.id))
        // Store the disc name (nickname first, like the field) so the planner shows
        // the same short name the created game will - not the full legal name.
        .map((p) => ({ id: p.id, name: p.nickname?.trim() || p.name }));
      if (players.length === 0) return;
      const plan = createPlan({
        name: name.trim() || setupDefaultName,
        players,
        gameCount,
        formationId,
        numberOfPeriods,
        periodMinutes,
        teamId: teamId || undefined,
        competition,
        gameLabel: (i) => t('playtimePlanner.overview.gameLabel', 'Game {{n}}', { n: i + 1 }),
      });
      const saved = await savePlan(plan);
      if (saved) {
        setActivePlan(saved);
        seedHistory(saved);
        setView('games');
        void refreshPlanList();
      } else {
        showToast(
          t('playtimePlanner.saveError', 'Could not save the plan. Your latest changes may not persist.'),
          'error',
        );
      }
    } finally {
      setIsCreating(false);
    }
  };

  // Debounced auto-save. Overview edits (name, labels, included) update state
  // immediately for a responsive UI but coalesce writes so fast typing doesn't
  // hammer IndexedDB. A failed save surfaces a toast rather than failing silently.
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyPlanRef = useRef<PlaytimePlan | null>(null);

  const persist = useCallback(
    async (plan: PlaytimePlan) => {
      const saved = await savePlan(plan);
      if (!saved) {
        showToast(
          t('playtimePlanner.saveError', 'Could not save the plan. Your latest changes may not persist.'),
          'error',
        );
      }
    },
    [showToast, t],
  );

  // Write any pending edit now (on close/unmount, or before a read that must see
  // it) instead of waiting out the debounce. Returns the persist promise so callers
  // that then read from storage (e.g. switching plans) can await the write first -
  // getPlan/getPlans read the collection directly and would otherwise race it.
  const flushSave = useCallback((): Promise<void> => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = dirtyPlanRef.current;
    dirtyPlanRef.current = null;
    return pending ? persist(pending) : Promise.resolve();
  }, [persist]);

  // The updater stays PURE (React StrictMode double-invokes it - side effects
  // here double-pushed history). pendingEditRef marks the commit as a user edit;
  // the effect below records it exactly once. A coalesceKey (text inputs) makes
  // consecutive edits TO THE SAME FIELD replace the top history entry instead of
  // pushing one per keystroke - the key match keeps renames of two different
  // games (or a game and the plan) from merging into one undo step.
  const pendingEditRef = useRef<null | { coalesceKey: string | null }>(null);
  const lastEditCoalescedRef = useRef<string | null>(null);
  const updateActivePlan = useCallback(
    (mutate: (plan: PlaytimePlan) => PlaytimePlan, opts?: { coalesceKey?: string }) => {
      pendingEditRef.current = { coalesceKey: opts?.coalesceKey ?? null };
      setActivePlan((prev) => (prev ? mutate(prev) : prev));
    },
    [],
  );

  // Record the committed edit: push (or coalesce into) the history stack and
  // schedule the debounced persist. Runs once per commit regardless of how many
  // updateActivePlan calls batched into it (Auto-fill's burst = ONE undo step).
  useEffect(() => {
    const pending = pendingEditRef.current;
    if (!pending || !activePlan) return;
    pendingEditRef.current = null;
    const h = historyRef.current;
    if (h.stack.length === 0) {
      h.stack = [activePlan];
      h.index = 0;
    } else if (h.stack[h.index] !== activePlan) {
      const replaceTop =
        pending.coalesceKey !== null &&
        lastEditCoalescedRef.current === pending.coalesceKey &&
        h.index === h.stack.length - 1 &&
        h.index > 0;
      h.stack = h.stack.slice(0, h.index + 1);
      if (replaceTop) {
        h.stack[h.stack.length - 1] = activePlan;
      } else {
        h.stack.push(activePlan);
        if (h.stack.length > 50) h.stack.shift();
      }
      h.index = h.stack.length - 1;
    }
    lastEditCoalescedRef.current = pending.coalesceKey;
    setHistoryTick((t) => t + 1);
    dirtyPlanRef.current = activePlan;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      const toSave = dirtyPlanRef.current;
      dirtyPlanRef.current = null;
      if (toSave) void persist(toSave);
    }, 600);
  }, [activePlan, persist]);

  // An edit that takes something away says so in a toast with a working "Kumoa".
  // The undo puts the WHOLE plan back exactly as it was before the edit, so it is
  // offered only while the plan is still exactly what the edit left: the next
  // edit, opening another plan, leaving the plan or closing the planner takes the
  // offer down. An old undo can therefore never wipe out something done since
  // (same rule as the match field's useFieldUndoOffer).
  const undoOfferRef = useRef<{ after: PlaytimePlan; toastId: string | undefined } | null>(null);
  const editWithUndo = useCallback(
    (mutate: (plan: PlaytimePlan) => PlaytimePlan, message: string, durationMs: number, onUndone?: () => void) => {
      const before = activePlanRef.current;
      if (!before) return;
      const after = mutate(before);
      if (after === before) return;
      const offer: { after: PlaytimePlan; toastId: string | undefined } = { after, toastId: undefined };
      updateActivePlan((plan) => (plan === before ? after : mutate(plan)));
      // The offer this one replaces can no longer undo anything: its toast goes.
      const replaced = undoOfferRef.current;
      if (replaced?.toastId) dismissToast(replaced.toastId);
      undoOfferRef.current = offer;
      offer.toastId = showToast(message, 'success', {
        durationMs,
        action: {
          label: t('controlBar.undo', 'Undo'),
          onClick: () => {
            if (undoOfferRef.current !== offer || activePlanRef.current !== after) return;
            undoOfferRef.current = null;
            updateActivePlan(() => before);
            onUndone?.();
          },
        },
      });
    },
    [showToast, dismissToast, t, updateActivePlan],
  );
  const planOnScreen = isOpen && isPlanTab(view);
  useEffect(() => {
    const offer = undoOfferRef.current;
    if (!offer || (planOnScreen && activePlan === offer.after)) return;
    undoOfferRef.current = null;
    if (offer.toastId) dismissToast(offer.toastId);
  }, [activePlan, planOnScreen, dismissToast]);
  useEffect(
    () => () => {
      const offer = undoOfferRef.current;
      undoOfferRef.current = null;
      if (offer?.toastId) dismissToast(offer.toastId);
    },
    [dismissToast],
  );

  // The change being edited can disappear under its open sheet (an undo tapped
  // in the toast above it). The sheet closes; it never turns into another one.
  const sheetTargetGone =
    subSheetTarget?.subId !== undefined &&
    !activePlan?.games.find((g) => g.id === subSheetTarget.gameId)?.subs.some((s) => s.id === subSheetTarget.subId);
  useEffect(() => {
    if (sheetTargetGone) setSubSheetTarget(null);
  }, [sheetTargetGone]);

  // Horizontal swipe on the lineup flips to the previous/next game (standalone
  // heuristic: >60px, clearly more horizontal than vertical, <700ms). Complements
  // the tab strip for one-handed use.
  const swipeRef = useRef<{ x: number; y: number; at: number } | null>(null);
  // Direction of the last game switch, so the incoming lineup slides in from the
  // matching side (forward = from the right, back = from the left).
  const [slideDir, setSlideDir] = useState<'fwd' | 'back' | null>(null);
  // Switch the edited game and remember which way we moved (for the slide-in).
  const switchGame = useCallback((id: string, dir: 'fwd' | 'back') => {
    setSlideDir(dir);
    setEditingGameId(id);
    setSubSheetTarget(null);
  }, []);
  const handleLineupTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    swipeRef.current = { x: touch.clientX, y: touch.clientY, at: Date.now() };
  };
  const handleLineupTouchEnd = (e: React.TouchEvent) => {
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start || !activePlan) return;
    // editingGameId may still be null right after opening a plan - the games
    // tab falls back to the first game, and so does the swipe.
    const currentId = editingGameId ?? activePlan.games[0]?.id;
    if (!currentId) return;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Date.now() - start.at > 700 || Math.abs(dx) < 60 || Math.abs(dx) < 1.4 * Math.abs(dy)) return;
    const idx = activePlan.games.findIndex((g) => g.id === currentId);
    const nextGame = activePlan.games[dx < 0 ? idx + 1 : idx - 1];
    if (nextGame) {
      switchGame(nextGame.id, dx < 0 ? 'fwd' : 'back');
    }
  };

  // Assign (or clear) a player in a game's starting lineup (placePlayerInSlot):
  // onto a held position the two players swap their whole games; onto an empty
  // one the player starts there and any planned change that would have them on
  // elsewhere at the same time is dropped. A player is never in two slots at
  // once (review R13); a later return after they come off is kept.
  const handleAssign = useCallback(
    (gameId: string, slotId: string, playerId: string | null) => {
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => (g.id === gameId ? placePlayerInSlot(g, slotId, playerId) : g)),
      }));
    },
    [updateActivePlan],
  );

  // Open the sub sheet on one planned change (from the field, the list or the sheet).
  const openSubEdit = useCallback((game: PlanGame, subId: string) => {
    const sub = game.subs.find((s) => s.id === subId);
    if (sub) setSubSheetTarget({ gameId: game.id, slotId: sub.slotId, subId });
  }, []);

  // Add / remove a scheduled substitution in a game.
  // Screen-reader announcement for sub creation/removal: the sheet closes on
  // add, so the live region lives HERE (persists across the sheet's unmount).
  // The nonce forces a DOM mutation even when the SAME message repeats
  // (remove two subs in a row) - live regions only announce on mutation, so
  // identical consecutive text would announce once and go silent.
  const [subAnnouncement, setSubAnnouncement] = useState<{ text: string; nonce: number }>({
    text: '',
    nonce: 0,
  });

  const handleAddSub = useCallback(
    (gameId: string, sub: PlanSub) => {
      updateActivePlan((plan) => ({
        ...plan,
        // One sub per position per minute: a second pick at the same minute
        // replaces who that change brings on (addOrReplaceSub).
        games: plan.games.map((g) => (g.id === gameId ? { ...g, subs: addOrReplaceSub(g.subs, sub) } : g)),
      }));
      setSubAnnouncement((prev) => ({
        text: t('playtimePlanner.subs.added', 'Substitution added'),
        nonce: prev.nonce + 1,
      }));
    },
    [updateActivePlan, t],
  );

  // Whole-game player swap (swap.ts): trades the two players' entire
  // timelines in one game - lineup slots AND sub rows. Announced for SRs.
  const handleSwapPlayers = useCallback(
    (gameId: string, playerAId: string, playerBId: string) => {
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => (g.id === gameId ? swapPlayersInGame(g, playerAId, playerBId) : g)),
      }));
      const nameOf = (id: string) => activePlan?.players.find((p) => p.id === id)?.name ?? id;
      setSubAnnouncement((prev) => ({
        text: t('playtimePlanner.swap.done', 'Swapped {{a}} and {{b}}', {
          a: nameOf(playerAId),
          b: nameOf(playerBId),
        }),
        nonce: prev.nonce + 1,
      }));
    },
    [updateActivePlan, t, activePlan],
  );

  // Empty ONE position (starter + its scheduled subs) / EVERY position.
  const handleClearSlot = useCallback(
    (gameId: string, slotId: string) => {
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => (g.id === gameId ? { ...g, ...clearSlotSchedule(g, slotId) } : g)),
      }));
      // Announce like every sibling action - this one can silently delete
      // several scheduled subs along with the starter.
      setSubAnnouncement((prev) => ({
        text: t('playtimePlanner.lineup.clearedSlot', 'Position cleared'),
        nonce: prev.nonce + 1,
      }));
    },
    [updateActivePlan, t],
  );

  // Promote a scheduled incomer to the kickoff starter of their own slot
  // (tap a stint, then the slot's kickoff spot) - promoteSubToStarter. ONE
  // plan update so it is one undo step. A promotion that would open a "?" gap
  // elsewhere or put the player in two places at once is refused with a hint
  // (the incomer already starts in another position: swap them instead).
  const handlePromoteSubToStarter = useCallback(
    (gameId: string, subId: string, _slotId: string, playerId: string) => {
      const name = activePlan?.players.find((p) => p.id === playerId)?.name ?? playerId;
      const current = activePlan?.games.find((g) => g.id === gameId);
      if (!current || promoteSubToStarter(current, subId) === null) {
        showToast(
          t(
            'playtimePlanner.lineup.promoteBlocked',
            '{{player}} already plays in another position then. Swap the players instead.',
            { player: name },
          ),
          'info',
        );
        return;
      }
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => (g.id === gameId ? promoteSubToStarter(g, subId) ?? g : g)),
      }));
      setSubAnnouncement((prev) => ({
        text: t('playtimePlanner.lineup.promotedStarter', '{{player}} promoted to starter', { player: name }),
        nonce: prev.nonce + 1,
      }));
    },
    [updateActivePlan, t, activePlan, showToast],
  );

  const handleClearAllPlacements = useCallback(
    (gameId: string) => {
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => (g.id === gameId ? { ...g, ...clearAllPlacements(g) } : g)),
      }));
      setSubAnnouncement((prev) => ({
        text: t('playtimePlanner.lineup.clearedAll', 'Field cleared'),
        nonce: prev.nonce + 1,
      }));
    },
    [updateActivePlan, t],
  );

  // Empty EVERY game's field in the plan (behind a confirm - it nukes the
  // whole schedule; the toast's undo restores it in one tap). The toast is a
  // live region itself, so nothing else is announced.
  const handleClearAllGames = useCallback(() => {
    editWithUndo(
      (plan) => ({ ...plan, games: plan.games.map((g) => ({ ...g, ...clearAllPlacements(g) })) }),
      t('playtimePlanner.lineup.clearedAllGames', 'All games cleared'),
      PLAN_UNDO_TOAST_MS,
    );
  }, [editWithUndo, t]);

  // A stint edit that would put a player in two places at once (or leave
  // someone with no minutes) is refused with the same hint as a blocked
  // promotion, or with its own reason (a minute already taken, ...).
  const showStintBlocked = useCallback(
    (refusal: StintRefusal) => {
      const nameOf = (id: string | null) => activePlan?.players.find((p) => p.id === id)?.name ?? id ?? '?';
      showToast(refusalText(t, refusal, nameOf), 'info');
    },
    [activePlan, showToast, t],
  );

  // Direct-manipulation stint edits: move a scheduled sub to another position
  // (moveStintToSlot) / hand it to another player (tryGiveStintToPlayer).
  const handleMoveSub = useCallback(
    (gameId: string, subId: string, slotId: string) => {
      const current = activePlan?.games.find((g) => g.id === gameId);
      if (!current) return;
      if (moveStintToSlot(current, subId, slotId) === null) {
        showStintBlocked(moveRefusal(current, subId, slotId));
        return;
      }
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => (g.id === gameId ? moveStintToSlot(g, subId, slotId) ?? g : g)),
      }));
      setSubAnnouncement((prev) => ({
        text: t('playtimePlanner.lineup.movedSub', 'Substitution moved'),
        nonce: prev.nonce + 1,
      }));
    },
    [activePlan, updateActivePlan, showStintBlocked, t],
  );

  const handleSetSubPlayer = useCallback(
    (gameId: string, subId: string, playerId: string) => {
      const current = activePlan?.games.find((g) => g.id === gameId);
      const stint = current?.subs.find((s) => s.id === subId);
      if (!current || !stint) return;
      if (tryGiveStintToPlayer(current, subId, playerId) === null) {
        showStintBlocked(giveRefusal(current, stint, playerId));
        return;
      }
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => (g.id === gameId ? tryGiveStintToPlayer(g, subId, playerId) ?? g : g)),
      }));
      setSubAnnouncement((prev) => ({
        text: t('playtimePlanner.lineup.subPlayerChanged', 'Substitution updated'),
        nonce: prev.nonce + 1,
      }));
    },
    [activePlan, updateActivePlan, showStintBlocked, t],
  );

  // Save the sub sheet's edit: the same pure step the sheet showed the result of.
  const handleEditSub = useCallback(
    (gameId: string, subId: string, edit: { minute: number; playerId: string | null }) => {
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => (g.id === gameId ? editPlannedSub(g, subId, edit)?.game ?? g : g)),
      }));
      setSubAnnouncement((prev) => ({
        text: t('playtimePlanner.lineup.subPlayerChanged', 'Substitution updated'),
        nonce: prev.nonce + 1,
      }));
    },
    [updateActivePlan, t],
  );

  // Remove one planned change, without asking: the toast undoes it. When a later
  // change goes with it (it would bring on whoever is already there), the toast
  // names them all.
  const handleRemoveSub = useCallback(
    (gameId: string, subId: string) => {
      const plan = activePlanRef.current;
      const game = plan?.games.find((g) => g.id === gameId);
      if (!plan || !game) return;
      const { removed } = removePlannedSub(game, subId);
      if (removed.length === 0) return;
      const nameOf = (id: string | null) => (id ? plan.players.find((p) => p.id === id)?.name ?? id : '?');
      editWithUndo(
        (p) => ({ ...p, games: p.games.map((g) => (g.id === gameId ? removePlannedSub(g, subId).game : g)) }),
        removed.length === 1
          ? t('playtimePlanner.subs.removed', 'Substitution removed')
          : t('playtimePlanner.subs.removedMany', 'Removed: {{changes}}', {
              changes: removed.map((s) => `${Math.round(s.timeSeconds / 60)}' ${nameOf(s.inPlayerId)}`).join(', '),
            }),
        SUB_UNDO_TOAST_MS,
      );
    },
    [editWithUndo, t],
  );

  // Flush a pending debounced save when the modal is hidden (Escape, Close, or
  // the parent hiding it) or unmounts, so the last edit is never lost to the debounce.
  useEffect(() => {
    if (!isOpen) void flushSave();
  }, [isOpen, flushSave]);
  useEffect(() => () => void flushSave(), [flushSave]);

  // ── Versions & JSON (PR 1.6) ──
  const refreshPlanList = useCallback(async () => {
    const plans = await getPlans();
    const list = Object.values(plans).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    setPlanList(list);
    return list;
  }, []);

  const handleSwitchPlan = useCallback(
    async (id: string) => {
      if (id === activePlan?.id) return;
      teamSelectRef.current++; // invalidate any in-flight team-roster fetch
      await flushSave(); // persist the outgoing plan before reading the target
      const p = await getPlan(id);
      if (p) {
        // Self-heal stale absence data from older builds (placed-and-absent,
        // removed players' ids) before the plan touches the UI or history.
        const healed = normalizePlanAbsences(p);
        setActivePlan(healed);
        seedHistory(healed);
        setEditingGameId(null);
        setReplacingId(null);
        setHighlightPlayerIds([]);
        setView('games');
      } else {
        // Target is gone (e.g. deleted in another tab). Tell the user instead of
        // letting the controlled <select> silently snap back with no explanation.
        showToast(t('playtimePlanner.versions.switchError', 'Could not open that plan.'), 'error');
        await refreshPlanList();
      }
    },
    [activePlan?.id, flushSave, refreshPlanList, seedHistory, showToast, t],
  );

  // Phase 3.4: tally unplayed real games created from each planned game so the
  // overview can offer a one-tap "update N games" action.
  const refreshLinkedCounts = useCallback(
    async (planId: string) => {
      try {
        const [games, links] = await Promise.all([getSavedGames(user?.id), getAllPlanLinks()]);
        setLinkedCounts(countReapplicableGames(games, links, planId));
        // Same scan, second use: the game each planned game can jump to. Only
        // games that still EXIST are offered - a link outliving its game would
        // otherwise produce a row that opens nothing.
        // This is also the planned game's "created" status: a deleted game frees it.
        const created = createdGameIdsForPlan(games, links, planId);
        setLinkedGameIds(created);
        setPlayedLinkedCount(Object.values(created).filter((id) => games[id] && isDayGamePlayed(games[id])).length);
        setStartedPlanGameIds(
          new Set(Object.entries(created).filter(([, id]) => games[id] && isGamePlayed(games[id])).map(([planGameId]) => planGameId)),
        );
        // The footer's "vanha versio" check: this plan's existing games, their
        // stored subs and the roster the re-apply would enrich from. A failure
        // here only costs the "update the matches" state, never the counts.
        const ownIds = Object.entries(links)
          .filter(([id, link]) => link.planId === planId && games[id])
          .map(([id]) => id);
        let subsByGameId: Record<string, PlannedGameSub[]> = {};
        let masterRoster: Player[] = [];
        try {
          const [rosterNow, subsList] = await Promise.all([
            getMasterRoster(user?.id),
            Promise.all(ownIds.map((id) => getGameSubs(id))),
          ]);
          masterRoster = rosterNow;
          subsByGameId = Object.fromEntries(ownIds.map((id, i) => [id, subsList[i]]));
        } catch (err) {
          logger.warn('[planner] Could not read the planned subs of the plan\'s games (non-fatal)', err);
          // Without the stored subs every game would read as changed: check none.
          ownIds.length = 0;
        }
        setLinkedSnapshot({
          planId,
          games: Object.fromEntries(ownIds.map((id) => [id, games[id]])),
          links: Object.fromEntries(ownIds.map((id) => [id, links[id]])),
          subsByGameId,
          masterRoster,
        });
      } catch (err) {
        logger.error('[planner] Failed to count linked games (non-fatal)', err);
        setLinkedCounts({});
        setLinkedGameIds({});
        setPlayedLinkedCount(0);
        setStartedPlanGameIds(new Set());
        setLinkedSnapshot({ planId, games: {}, links: {}, subsByGameId: {}, masterRoster: [] });
      }
    },
    [user],
  );

  // Re-count when the active plan changes AND on isOpen: GameContainer currently
  // unmounts the closed planner (fresh mount per open), but this must not silently
  // regress if a host ever keeps it mounted with isOpen=false - games can be
  // created/played/deleted between opens, so a stale count would mis-label the
  // "update N games" button.
  useEffect(() => {
    const planId = activePlan?.id;
    let cancelled = false;
    void (async () => {
      if (!isOpen || !planId) {
        if (!cancelled) { setLinkedCounts({}); setLinkedGameIds({}); setPlayedLinkedCount(0); setStartedPlanGameIds(new Set()); setLinkedSnapshot(null); }
        return;
      }
      await refreshLinkedCounts(planId);
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, activePlan?.id, refreshLinkedCounts]);

  // "Luo ottelu": hand this planned game to the host's new-game form. The plan
  // is saved first - the form builds its prefill from what is on screen.
  const handleCreateGame = useCallback(
    async (planGameId: string) => {
      const plan = activePlanRef.current;
      if (!plan || !onCreateGame) return;
      await flushSave();
      onCreateGame(plan, planGameId);
    },
    [flushSave, onCreateGame],
  );

  // "Luo kaikki pelit": create every row of the sheet (see createGamesFromPlan
  // for the duplicate re-check and per-game failure reporting).
  const handleCreateAllGames = useCallback(
    async (shared: PlanBatchShared, rows: PlanBatchRow[]): Promise<CreateGamesFromPlanResult> => {
      const plan = activePlanRef.current;
      if (!plan) return { created: [], failed: rows.map((r) => r.planGameId), skipped: [] };
      await flushSave();
      const result = await createGamesFromPlan(
        {
          getAllGames: () => getSavedGames(user?.id),
          getAllPlanLinks,
          createGame: (request, createdAtMs) =>
            persistGameFromPlan(
              {
                utilSaveGame,
                deleteGame: utilDeleteGame,
                setGameSubs,
                setPlanLink,
                availablePlayers: roster,
                defaultSubIntervalMinutes: 5,
                userId: user?.id,
              },
              request,
              createdAtMs,
            ),
        },
        plan,
        shared,
        rows,
        roster,
      );
      if (result.created.length > 0) {
        await queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, user?.id] });
      }
      await refreshLinkedCounts(plan.id);
      return result;
    },
    [flushSave, user, roster, queryClient, refreshLinkedCounts],
  );

  const handleCreateAllDone = useCallback(
    (result: CreateGamesFromPlanResult) => {
      setShowCreateAll(false);
      if (result.created.length > 0) {
        showToast(
          t('planCreateGames.done', '{{count}} matches created.', {
            count: result.created.length,
          }),
          'success',
        );
      } else if (result.skipped.length > 0) {
        showToast(t('planCreateGames.allExisted', 'These games had already been created.'), 'info');
      }
    },
    [showToast, t],
  );

  // "Raportti · <plan>": read the plan's games fresh (they may have been
  // played since the planner opened) and open the report over them.
  const handleOpenDayReport = useCallback(async () => {
    const plan = activePlanRef.current;
    if (!plan) return;
    await flushSave();
    try {
      const [games, links] = await Promise.all([getSavedGames(user?.id), getAllPlanLinks()]);
      setDayReportGames(orderDayGames(plan, createdGameIdsForPlan(games, links, plan.id), games));
    } catch (err) {
      logger.error('[planner] Failed to load games for the day report', err);
      showToast(t('planDayReport.loadError', 'Could not load the games. Try again.'), 'error');
    }
  }, [flushSave, showToast, t, user]);

  const handleSaveDayReport = useCallback(
    (text: string) => {
      updateActivePlan((plan) => {
        const { dayReport: _previous, ...rest } = plan;
        return text ? { ...rest, dayReport: text } : rest;
      });
    },
    [updateActivePlan],
  );

  // Re-apply the current plan to every unplayed game created from one planned game.
  // Guarded behind the app's ConfirmationModal (not window.confirm): the "update"
  // button stores the target game, the confirm dialog runs this.
  const handleReapplyLinkedGames = useCallback(
    async (game: PlanGame) => {
      if (!activePlan) return;
      const count = linkedCounts[game.id] ?? 0;
      if (count === 0) return;
      // Persist any in-flight PLAN edits first so the re-apply uses the latest
      // lineup, and flush the host's loaded-GAME autosave so its pending edits are
      // in the blob we're about to read and rewrite (not silently dropped).
      await flushSave();
      await onFlushLiveGame?.();
      try {
        const summary = await reapplyPlanToLinkedGames(
          {
            getAllGames: () => getSavedGames(user?.id),
            getAllPlanLinks,
            getMasterRoster: () => getMasterRoster(user?.id),
            saveGame: (id, g) => utilSaveGame(id, g, user?.id),
            setGameSubs,
          },
          activePlan,
          game.id,
        );
        // The saved-games React Query cache is now stale - refetch so a later load
        // shows the updated lineup.
        queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, user?.id] });
        // Let the host refresh live state if the currently loaded game was updated
        // (otherwise its next autosave would revert the storage write).
        if (summary.updatedIds.length > 0) onLinkedGamesUpdated?.(summary.updatedIds);
        await refreshLinkedCounts(activePlan.id);
        // The pluralized number rides the i18next `count` option (selects the
        // _one/_other key variants); other numbers are plain interpolations.
        if (summary.failed > 0) {
          // Partial success: some games were updated, some writes failed - say so
          // explicitly rather than reporting a clean success.
          showToast(
            t(
              'playtimePlanner.overview.reapplyDonePartial',
              'Updated {{count}} games; {{failed}} could not be updated.',
              { count: summary.updated, failed: summary.failed },
            ),
            'error',
          );
        } else if (summary.skippedNoRoster > 0) {
          // Honest count: a linked game whose roster was since emptied is left
          // untouched - say so instead of letting "Updated N" imply everything.
          showToast(
            t(
              'playtimePlanner.overview.reapplyDoneNoRoster',
              'Updated {{count}} games; {{skipped}} had no players in their roster and were left unchanged.',
              { count: summary.updated, skipped: summary.skippedNoRoster },
            ),
            'info',
          );
        } else {
          showToast(
            summary.missingTotal > 0
              ? t(
                  'playtimePlanner.overview.reapplyDoneMissing',
                  'Updated {{count}} games. Not in a game roster, skipped: {{names}}.',
                  { count: summary.updated, names: summary.missingNames.join(', ') },
                )
              : t('playtimePlanner.overview.reapplyDone', 'Updated {{count}} games from the plan.', {
                  count: summary.updated,
                }),
            'success',
          );
        }
      } catch (err) {
        logger.error('[planner] Bulk re-apply failed', err);
        showToast(t('playtimePlanner.overview.reapplyError', 'Could not update the linked games.'), 'error');
      }
    },
    [activePlan, linkedCounts, user, flushSave, onFlushLiveGame, queryClient, refreshLinkedCounts, onLinkedGamesUpdated, showToast, t],
  );

  // The Pelit tab's footer: the route from the plan to its matches (see
  // planGamesStatus). Re-derived on every plan edit against the games as last
  // read, so an edit flips "all created" to "update the matches" at once.
  const staleGames = useMemo(
    () =>
      activePlan && linkedSnapshot?.planId === activePlan.id
        ? staleLinkedGames(
            activePlan,
            linkedSnapshot.games,
            linkedSnapshot.links,
            linkedSnapshot.subsByGameId,
            linkedSnapshot.masterRoster,
          )
        : [],
    [activePlan, linkedSnapshot],
  );
  const footerState =
    activePlan && linkedSnapshot?.planId === activePlan.id
      ? planFooterState(activePlan, linkedGameIds, staleGames.length, startedPlanGameIds)
      : null;

  const updateFailed =
    footerState?.kind === 'stale' &&
    footerUpdateFailedFor !== null &&
    activePlan !== null &&
    footerUpdateFailedFor === planVersionKey(activePlan);
  const hasMatchesRow = footerState?.kind === 'missing' || footerState?.kind === 'stale';

  // Arrived from Home's "Luo ottelut": open the sheet once the created games
  // are known (the sheet reads its games once, when it opens).
  useEffect(() => {
    if (!pendingCreateOpen || !activePlan || linkedSnapshot?.planId !== activePlan.id) return;
    setPendingCreateOpen(false);
    if (gamesToCreate(activePlan, linkedGameIds).length > 0) setShowCreateAll(true);
  }, [pendingCreateOpen, activePlan, linkedSnapshot, linkedGameIds]);

  // "Päivitä ottelut (N)": the existing per-planned-game re-apply, run for
  // every planned game that has a match carrying an older version. Played
  // games are skipped by the re-apply itself.
  const handleFooterUpdate = useCallback(async () => {
    const plan = activePlanRef.current;
    if (!plan || staleGames.length === 0 || isFooterUpdating) return;
    setIsFooterUpdating(true);
    setFooterUpdateFailedFor(null);
    try {
      await flushSave();
      await onFlushLiveGame?.();
      let updated = 0;
      let failed = 0;
      const updatedIds: string[] = [];
      for (const planGameId of [...new Set(staleGames.map((g) => g.planGameId))]) {
        const summary = await reapplyPlanToLinkedGames(
          {
            getAllGames: () => getSavedGames(user?.id),
            getAllPlanLinks,
            getMasterRoster: () => getMasterRoster(user?.id),
            saveGame: (id, g) => utilSaveGame(id, g, user?.id),
            setGameSubs,
          },
          plan,
          planGameId,
        );
        updated += summary.updated;
        failed += summary.failed;
        updatedIds.push(...summary.updatedIds);
      }
      queryClient.invalidateQueries({ queryKey: [...queryKeys.savedGames, user?.id] });
      if (updatedIds.length > 0) onLinkedGamesUpdated?.(updatedIds);
      await refreshLinkedCounts(plan.id);
      if (failed > 0) setFooterUpdateFailedFor(planVersionKey(plan));
      showToast(
        failed > 0
          ? t('playtimePlanner.overview.reapplyDonePartial', 'Updated {{count}} games; {{failed}} could not be updated.', {
              count: updated,
              failed,
            })
          : t('playtimePlanner.overview.reapplyDone', 'Updated {{count}} games from the plan.', { count: updated }),
        failed > 0 ? 'error' : 'success',
      );
    } catch (err) {
      logger.error('[planner] Footer re-apply failed', err);
      setFooterUpdateFailedFor(planVersionKey(plan));
      showToast(t('playtimePlanner.overview.reapplyError', 'Could not update the linked games.'), 'error');
    } finally {
      setIsFooterUpdating(false);
    }
  }, [staleGames, isFooterUpdating, flushSave, onFlushLiveGame, user, queryClient, onLinkedGamesUpdated, refreshLinkedCounts, showToast, t]);

  // Duplicate from the manager's 3-dot menu: the copy lands as a new row (the
  // user stays in the manager) instead of opening. When the source is the
  // still-loaded plan, its pending edits are flushed and used so the copy
  // matches what the user last saw.
  const [isDuplicating, setIsDuplicating] = useState(false);
  const handleDuplicate = useCallback(
    async (target: PlaytimePlan) => {
      // Re-entry guard: a double-tap on the menu item before it unmounts used
      // to create two "(copy)" plans (same class of bug as isCreating).
      if (isDuplicating) return;
      setIsDuplicating(true);
      try {
        const isActive = activePlan?.id === target.id;
        if (isActive) await flushSave();
        const source = isActive && activePlan ? activePlan : target;
        const suffix = ` ${t('playtimePlanner.versions.copySuffix', '(copy)')}`;
        // A copy always starts active, even when duplicated off an archived plan.
        const saved = await savePlan({ ...duplicatePlan(source, suffix), archived: false });
        if (!saved) {
          showToast(t('playtimePlanner.saveError', 'Could not save the plan. Your latest changes may not persist.'), 'error');
          return;
        }
        await refreshPlanList();
      } finally {
        setIsDuplicating(false);
      }
    },
    [activePlan, isDuplicating, flushSave, refreshPlanList, showToast, t],
  );

  // Archive/unarchive from the manager. If the target is the still-loaded plan,
  // the in-memory copy and history reseed too - otherwise a later autosave of
  // the stale copy would silently flip the flag back.
  const handleToggleArchive = useCallback(
    async (target: PlaytimePlan) => {
      const isActive = activePlan?.id === target.id;
      if (isActive) await flushSave();
      const base = isActive && activePlan ? activePlan : target;
      const saved = await savePlan({ ...base, archived: !base.archived });
      if (!saved) {
        showToast(t('playtimePlanner.saveError', 'Could not save the plan. Your latest changes may not persist.'), 'error');
        return;
      }
      if (isActive) {
        setActivePlan(saved);
        seedHistory(saved);
      }
      await refreshPlanList();
    },
    [activePlan, flushSave, refreshPlanList, seedHistory, showToast, t],
  );

  // Close the manager's actions menu on any outside tap (house pattern from the
  // competitions modal).
  useEffect(() => {
    if (!actionsMenuId) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
        setActionsMenuId(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [actionsMenuId]);

  const handleExport = useCallback(() => {
    if (!activePlan) return;
    // Fire-and-forget is fine here (unlike handleSwitchPlan): export serializes the
    // in-memory activePlan, not a storage re-read, so it needs no read-after-write.
    void flushSave();
    try {
      const blob = new Blob([serializePlan(activePlan)], { type: 'application/json' });
      // Sanitize the user-editable plan name into a safe filename.
      const safeName = (activePlan.name || 'plan').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'plan';
      downloadBlob(blob, `${safeName}.json`);
    } catch (error) {
      logger.error('[PlaytimePlannerModal] Export failed:', error);
      showToast(t('playtimePlanner.versions.exportError', 'Could not export the plan.'), 'error');
    }
  }, [activePlan, flushSave, showToast, t]);

  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        const imported = await importPlan(await file.text());
        if (!imported) {
          showToast(t('playtimePlanner.versions.importError', 'Could not read that file as a plan.'), 'error');
          return;
        }
        const healedImport = normalizePlanAbsences(imported);
        setActivePlan(healedImport);
        seedHistory(healedImport);
        setEditingGameId(null);
        setReplacingId(null);
        setHighlightPlayerIds([]);
        setView('games');
        await refreshPlanList();
      } catch (error) {
        logger.error('[PlaytimePlannerModal] Import failed:', error);
        showToast(t('playtimePlanner.versions.importError', 'Could not read that file as a plan.'), 'error');
      }
    },
    [refreshPlanList, seedHistory, showToast, t],
  );

  // Roster editing (Phase 4): add / replace / remove players on an existing plan.
  // Plan-level only - real games change only via an explicit re-apply afterwards.
  // Master-roster players not yet in the plan (candidates for add/replace),
  // shown with the same disc name (nickname first) the plan stores.
  const rosterCandidates = useMemo(() => {
    if (!activePlan) return [] as { id: string; name: string }[];
    const inPlan = new Set(activePlan.players.map((p) => p.id));
    return pickableRoster
      .filter((p) => !inPlan.has(p.id))
      .map((p) => ({ id: p.id, name: p.nickname?.trim() || p.name }));
  }, [pickableRoster, activePlan]);

  // Overview roster checkboxes (same gradient picker as creation): the full
  // master roster, plus any plan players no longer on it (imported plans),
  // with the plan's members checked.
  const overviewRoster = useMemo((): Player[] => {
    if (!activePlan) return [];
    const inPlan = new Set(activePlan.players.map((p) => p.id));
    // Archived players are not offered, but one already in this plan stays, checked.
    const shown = roster.filter((p) => !p.archived || inPlan.has(p.id));
    const known = new Set(roster.map((p) => p.id));
    const extras: Player[] = activePlan.players
      .filter((pp) => !known.has(pp.id))
      .map((pp) => ({ id: pp.id, name: pp.name }));
    return [...shown, ...extras];
  }, [roster, activePlan]);

  // Live fairness read for the lineup view: cumulative planned minutes per player
  // across the WHOLE plan, recomputed on every edit (the engine is pure + fast at
  // this scale). One engine run feeds both the per-player map (disc fills, bench
  // tints) and the sorted worst-first strip rows.
  const fairness = useMemo(() => {
    if (!activePlan) {
      return { byPlayer: {} as Record<string, PlanPlayerMinutes>, rows: [] as FairnessStripRow[] };
    }
    const m = computePlanMinutes(toEnginePlan(activePlan));
    const planNameById = new Map(activePlan.players.map((pp) => [pp.id, pp.name]));
    const byPlayer: Record<string, PlanPlayerMinutes> = {};
    const rows: (FairnessStripRow & { totalSeconds: number })[] = [];
    for (const pl of m.players) {
      const entry = { minutes: Math.round(pl.totalSeconds / 60), ratio: pl.ratio };
      byPlayer[pl.playerId] = entry;
      rows.push({
        id: pl.playerId,
        name: planNameById.get(pl.playerId) ?? pl.playerId,
        totalSeconds: pl.totalSeconds,
        ...entry,
      });
    }
    rows.sort((a, b) => a.totalSeconds - b.totalSeconds || a.name.localeCompare(b.name));
    return { byPlayer, rows };
  }, [activePlan]);
  // Cross-surface highlight: tap strip cells / minutes chips / warnings to track
  // one OR MORE players everywhere (multi-select enables side-by-side comparison,
  // e.g. the spread warning highlighting both the least and most played).
  const [highlightPlayerIds, setHighlightPlayerIds] = useState<string[]>([]);
  const toggleHighlight = useCallback((playerId: string) => {
    setHighlightPlayerIds((prev) =>
      prev.includes(playerId) ? prev.filter((id) => id !== playerId) : [...prev, playerId],
    );
  }, []);
  // Warnings REPLACE the selection with their affected players; tapping the same
  // warning again clears it (exact-set toggle, standalone behavior).
  const replaceHighlights = useCallback((playerIds: string[]) => {
    setHighlightPlayerIds((prev) => {
      const same = prev.length === playerIds.length && playerIds.every((id) => prev.includes(id));
      return same ? [] : playerIds;
    });
  }, []);

  const handleReplacePlanPlayer = useCallback(
    (oldId: string, replacement: { id: string; name: string }) => {
      updateActivePlan((plan) => replacePlayerInPlan(plan, oldId, replacement));
      setReplacingId(null);
      // Tracking follows the takeover: if the replaced player was highlighted,
      // the highlight moves to whoever inherited their slots and subs.
      setHighlightPlayerIds((prev) => prev.map((id) => (id === oldId ? replacement.id : id)));
    },
    [updateActivePlan],
  );
  const handleRemovePlanPlayer = useCallback(
    (playerId: string) => {
      updateActivePlan((plan) => removePlayerFromPlan(plan, playerId));
      // Advance only when the confirmed player is still the queue head - a
      // double-tap otherwise slices twice and silently skips the next player.
      setRemoveQueue((q) => (q[0]?.id === playerId ? q.slice(1) : q));
      // A dangling highlight would ghost-dim the whole lineup with no cell left
      // to un-toggle it.
      setHighlightPlayerIds((prev) => prev.filter((id) => id !== playerId));
    },
    [updateActivePlan],
  );
  // Overview checkbox diffing: additions apply instantly; unchecking a player
  // with lineup spots or subs routes through the impact-confirm QUEUE (asked
  // one at a time). Zero-impact removals just leave; undo covers them like any
  // other edit.
  const handleOverviewRosterChange = useCallback(
    (ids: string[]) => {
      if (!activePlan) return;
      const next = new Set(ids);
      const current = new Set(activePlan.players.map((p) => p.id));
      const additions = overviewRoster
        .filter((p) => next.has(p.id) && !current.has(p.id))
        .map((p) => ({ id: p.id, name: p.nickname?.trim() || p.name }));
      const removals = activePlan.players.filter((p) => !next.has(p.id));
      const impacted = removals.filter((p) => {
        const impact = playerPlanImpact(activePlan, p.id);
        return impact.startingCount + impact.subCount > 0;
      });
      const clean = removals.filter((p) => !impacted.includes(p));
      if (additions.length > 0 || clean.length > 0) {
        const cleanIds = new Set(clean.map((p) => p.id));
        updateActivePlan((plan) => {
          let updated = plan;
          for (const pp of additions) updated = addPlayerToPlan(updated, pp);
          for (const id of cleanIds) updated = removePlayerFromPlan(updated, id);
          return updated;
        });
        setHighlightPlayerIds((prev) => prev.filter((id) => !cleanIds.has(id)));
      }
      if (impacted.length > 0) setRemoveQueue(impacted);
    },
    [activePlan, overviewRoster, updateActivePlan],
  );

  // Team change on an EXISTING plan (overview format editor). Mirrors creation's
  // name-matching against the master roster, but goes through the plan roster's
  // add/remove machinery: matched players join instantly, unmatched ones with
  // lineup spots queue through the impact confirm. Game durations are NOT
  // rewritten - the coach edits lengths in the same card if needed.
  const handleOverviewTeamChange = useCallback(
    async (nextTeamId: string) => {
      if (!activePlan) return;
      const requestId = ++teamSelectRef.current;
      if (!nextTeamId) {
        // Freehand again: unstamp the source team, keep the roster as-is.
        updateActivePlan((plan) => ({ ...plan, teamId: undefined }));
        return;
      }
      try {
        const teamRoster = await getTeamRoster(nextTeamId, user?.id);
        if (teamSelectRef.current !== requestId) return;
        const matchedIds = new Set(teamMemberIds(teamRoster, pickableRoster));
        const matched = pickableRoster.filter((p) => matchedIds.has(p.id));
        const current = new Set(activePlan.players.map((p) => p.id));
        const additions = matched
          .filter((p) => !current.has(p.id))
          .map((p) => ({ id: p.id, name: p.nickname?.trim() || p.name }));
        const removals = activePlan.players.filter((p) => !matchedIds.has(p.id));
        const impacted = removals.filter((p) => {
          const impact = playerPlanImpact(activePlan, p.id);
          return impact.startingCount + impact.subCount > 0;
        });
        const cleanIds = new Set(removals.filter((p) => !impacted.includes(p)).map((p) => p.id));
        const targetPlanId = activePlan.id;
        updateActivePlan((plan) => {
          // Belt and braces: never apply a diff computed for one plan to another
          // (the requestId guard covers nav paths, this covers everything else).
          if (plan.id !== targetPlanId) return plan;
          let updated: PlaytimePlan = { ...plan, teamId: nextTeamId };
          for (const pp of additions) updated = addPlayerToPlan(updated, pp);
          for (const id of cleanIds) updated = removePlayerFromPlan(updated, id);
          return updated;
        });
        setHighlightPlayerIds((prev) => prev.filter((id) => !cleanIds.has(id)));
        if (impacted.length > 0) setRemoveQueue(impacted);
      } catch (error) {
        if (teamSelectRef.current !== requestId) return;
        logger.error('[PlaytimePlannerModal] Failed to load team roster:', error);
        showToast(t('playtimePlanner.setup.teamLoadError', "Could not load the team's players."), 'error');
      }
    },
    [activePlan, pickableRoster, updateActivePlan, user, showToast, t],
  );

  // Overview format edits apply to EVERY game, like creation's single format.
  // Formation changes keep players by slot index where slots overlap (gk, s0…)
  // and drop assignments/subs whose slot no longer exists - undo restores.
  const handleFormationChange = useCallback(
    (fid: string) => {
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => changeGameFormation(g, fid)),
      }));
    },
    [updateActivePlan],
  );
  // Length edits scale each game's planned sub times to its new length
  // (fitSubsToLength: whole minutes, half time stays half time) and say so.
  const handleDurationChange = useCallback(
    (patch: Partial<Pick<PlanGame, 'numberOfPeriods' | 'periodMinutes'>>) => {
      const refit = (g: PlanGame): PlanGame => {
        const next = { ...g, ...patch };
        return { ...next, subs: fitSubsToLength(g, next) };
      };
      const moved = (activePlan?.games ?? []).some((g) => refit(g).subs !== g.subs);
      updateActivePlan((plan) => ({ ...plan, games: plan.games.map(refit) }));
      if (moved) {
        showToast(
          t('playtimePlanner.overview.subTimesAdjusted', 'Substitution times were adjusted to the new game length.'),
          'info',
        );
      }
    },
    [updateActivePlan, activePlan, showToast, t],
  );

  // Add/remove games after creation. New games copy the last game's format;
  // removal is per-row on the plan tab and asks first if the game has content.
  const handleAddGame = useCallback(() => {
    updateActivePlan((plan) => {
      if (plan.games.length >= 20) return plan;
      const last = plan.games[plan.games.length - 1];
      return {
        ...plan,
        games: [
          ...plan.games,
          {
            id: generateId('ptg'),
            label: t('playtimePlanner.overview.gameLabel', 'Game {{n}}', { n: plan.games.length + 1 }),
            formationId: last?.formationId ?? DEFAULT_FORMATION,
            numberOfPeriods: last?.numberOfPeriods ?? 2,
            periodMinutes: last?.periodMinutes ?? 12,
            included: true,
            startingSlots: [],
            subs: [],
          },
        ],
      };
    });
  }, [updateActivePlan, t]);
  // Toggle a player's absence for one game. Marking absent also clears their
  // lineup spots and incoming subs in THAT game (an absent starter would be a
  // lie on the field); marking available just returns them to the bench.
  // One updateActivePlan call = one undo step.
  const handleToggleAbsent = useCallback(
    (gameId: string, playerId: string) => {
      updateActivePlan((plan) => ({
        ...plan,
        games: plan.games.map((g) => {
          if (g.id !== gameId) return g;
          const absent = new Set(g.absentIds ?? []);
          if (absent.has(playerId)) {
            absent.delete(playerId);
            return { ...g, absentIds: [...absent] };
          }
          absent.add(playerId);
          return {
            ...g,
            absentIds: [...absent],
            startingSlots: g.startingSlots.map((slot) =>
              slot.playerId === playerId ? { ...slot, playerId: null } : slot,
            ),
            subs: g.subs.filter((sub) => sub.inPlayerId !== playerId),
          };
        }),
      }));
    },
    [updateActivePlan],
  );

  const performRemoveGame = useCallback(
    (gameId: string) => {
      const label = activePlanRef.current?.games.find((g) => g.id === gameId)?.label ?? '';
      const wasEditing = editingGameId === gameId;
      editWithUndo(
        (plan) => (plan.games.length > 1 ? { ...plan, games: plan.games.filter((g) => g.id !== gameId) } : plan),
        t('playtimePlanner.overview.gameRemoved', 'Removed: {{name}}', { name: label }),
        PLAN_UNDO_TOAST_MS,
        () => {
          if (wasEditing) setEditingGameId(gameId);
        },
      );
      // A stale id would misroute the swipe gesture (findIndex -1 walks to
      // games[0]); null falls back to the first game everywhere.
      setEditingGameId((id) => (id === gameId ? null : id));
      setTrimConfirm(null);
    },
    [editWithUndo, editingGameId, t],
  );
  const requestRemoveGame = useCallback(
    (game: PlanGame) => {
      if (!activePlan || activePlan.games.length <= 1) return;
      const hasContent = game.startingSlots.some((slot) => slot.playerId) || game.subs.length > 0;
      if (hasContent) setTrimConfirm(game);
      else performRemoveGame(game.id);
    },
    [activePlan, performRemoveGame],
  );

  // Plan deletion is confirmed via the app's ConfirmationModal (danger variant),
  // matching every other destructive action in the app. isDeleting gates re-entry:
  // a double-tap used to race two deletes, and the second (finding the plan gone)
  // showed a spurious "could not delete" toast after a successful delete.
  const performDelete = async (target: PlaytimePlan) => {
    if (isDeleting) return;
    const isActive = activePlan?.id === target.id;
    // Cancel any pending autosave for the plan we're about to remove, but KEEP the
    // dirty state until the delete succeeds - if it fails, the plan still exists
    // and silently discarding the user's last ~600ms of edits would desync the
    // on-screen plan from storage.
    if (isActive && saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const deleted = await deletePlan(target.id);
    if (!deleted) {
      showToast(t('playtimePlanner.deleteError', 'Could not delete the plan.'), 'error');
      if (isActive) {
        // The plan survives - persist its pending edits now instead of dropping them.
        const pending = dirtyPlanRef.current;
        dirtyPlanRef.current = null;
        if (pending) void persist(pending);
      }
      return;
    }
    if (isActive) dirtyPlanRef.current = null;
    // Purge links pointing at the deleted plan so linked games don't keep offering
    // a "Re-apply plan" that can only fail. Best-effort (links are also validated
    // against the plan on read).
    await deletePlanLinksForPlan(target.id).catch((err) => logger.error('[planner] Plan-links cleanup after delete failed:', err));
    const plans = await getPlans();
    const list = Object.values(plans).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    setPlanList(list);
    if (isActive) {
      setActivePlan(null);
      seedHistory(null);
    }
    if (list.length > 0) {
      if (isActive || view === 'manager') setView('manager');
    } else {
      setActivePlan(null);
      seedHistory(null);
      resetSetupForm(pickableRoster);
      setView('setup');
    }
  };
  const handleDeleteConfirmed = async () => {
    const target = deleteTarget;
    if (!target) return;
    setIsDeleting(true);
    try {
      await performDelete(target);
    } finally {
      setIsDeleting(false);
      setDeleteTarget(null);
    }
  };

  // Leave the open plan back to the manager: persist pending edits first so the
  // list shows fresh names/metadata.
  const handleBackToManager = useCallback(async () => {
    teamSelectRef.current++; // invalidate any in-flight team-roster fetch
    await flushSave();
    await refreshPlanList();
    setEditingGameId(null);
    setReplacingId(null);
    setSubSheetTarget(null);
    setView('manager');
  }, [flushSave, refreshPlanList]);

  // Whether the current view is a sub-level that a hardware back should STEP up
  // from (rather than close): a plan's tabs, or the setup form when there are
  // saved plans to return to.
  const atSubLevel = (isPlanTab(view) && !singlePlanLayer) || (view === 'setup' && planList.length > 0);

  // Step up one internal level to the manager (from a plan or the setup form).
  const stepToManager = useCallback(() => {
    if (isPlanTab(view)) {
      void handleBackToManager();
    } else {
      setView('manager');
    }
  }, [view, handleBackToManager]);

  // Transient overlays that sit ABOVE the current view (confirm dialogs, the
  // substitution sheet, a plan row's actions menu). None registers a hardware
  // back handler of its own, so without this a back would skip past the overlay
  // - consuming the plan sub-guard and jumping to the manager (or closing the
  // planner at manager level) while the overlay stays mounted, orphaned. A
  // preemptive guard pushed while any overlay is open makes hardware back cancel
  // the topmost overlay first, matching the Escape ladder. It stacks ABOVE the
  // plan sub-guard (declared after it), so back cancels the overlay, then the
  // next back steps the plan to the manager.
  const plannerOverlayOpen =
    deleteTarget !== null || removeTarget !== null || bulkReapplyTarget !== null ||
    trimConfirm !== null || showSuggestConfirm || showClearAllGamesConfirm ||
    actionsMenuId !== null || subSheetTarget !== null || showCreateAll || dayReportGames !== null;
  const closePlannerOverlay = useCallback(() => {
    // The day report sits above everything else here; it decides itself
    // (an unsaved text asks first).
    if (dayReportGames !== null) {
      if (dayReportCloseRef.current) dayReportCloseRef.current();
      else setDayReportGames(null);
      return;
    }
    if (showCreateAll) { setShowCreateAll(false); return; }
    if (deleteTarget !== null) { setDeleteTarget(null); return; }
    if (removeTarget !== null) { setRemoveQueue((q) => q.slice(1)); return; }
    if (bulkReapplyTarget !== null) { setBulkReapplyTarget(null); return; }
    if (trimConfirm !== null) { setTrimConfirm(null); return; }
    if (showSuggestConfirm) { setShowSuggestConfirm(false); return; }
    if (showClearAllGamesConfirm) { setShowClearAllGamesConfirm(false); return; }
    if (actionsMenuId !== null) { setActionsMenuId(null); return; }
    if (subSheetTarget !== null) { setSubSheetTarget(null); return; }
  }, [deleteTarget, removeTarget, bulkReapplyTarget, trimConfirm, showSuggestConfirm, showClearAllGamesConfirm, actionsMenuId, subSheetTarget, showCreateAll, dayReportGames]);

  // Hardware back:
  //  - the BASE registration closes the planner (manager/loading -> close), the
  //    same single-level path every other modal uses;
  //  - the OVERLAY guard cancels an open confirm/sheet/menu first;
  //  - the SUB-LEVEL guard steps a plan back to the manager WITHOUT closing;
  //  - the BASE guard closes the planner from the manager.
  // ALL THREE are preemptive sub-guards (real history entries consumed directly
  // on back). The planner owns no sentinel of its own: when opened over the
  // match it leaves the match view's sentinel intact (so back after closing
  // reaches Home), and when opened from club Home it is the only level. This
  // avoids the fragile re-arm-after-a-back that exits the app on Android
  // WebViews. back-over-overlay -> cancel, back-in-plan -> manager,
  // back-in-manager -> close (-> match/Home under it).
  useHardwareBackSubLevel(isOpen, handleClose);
  useHardwareBackSubLevel(isOpen && atSubLevel, stepToManager);
  useHardwareBackSubLevel(isOpen && plannerOverlayOpen, closePlannerOverlay);

  // The header X fully closes the planner from any view (like every other
  // modal - one-tap exit). Stepping a plan back to the manager is hardware/
  // gesture back (the sub-level guard above). Hidden on phones that have
  // gesture/hardware back (desktop pointer / iOS standalone only).
  const showClose = useModalCloseVisible();
  // Opened as a layer over the compact plan screen (Onboarding v3): where the X
  // is hidden, a visible "Back" returns there - hardware back must not be the
  // only way out of a screen a brand-new coach was sent into.
  const showBack = singlePlanLayer && !showClose;
  // An open plan always has a visible way out, on every device: its Games tab
  // has no Close button at the bottom any more (owner 2026-12-29, the pitch
  // needs the room). It gets the compact header too.
  const compactHeader = activePlan !== null && isPlanTab(view);
  const showHeaderClose = showClose || compactHeader;
  const headerSideSlot = showBack ? 'w-24' : showHeaderClose ? 'min-w-11' : 'w-0';

  // Open a plan from the manager (re-opening the already-loaded plan is instant).
  const handleOpenPlan = useCallback(
    (id: string) => {
      if (activePlan?.id === id) {
        setView('games');
        return;
      }
      void handleSwitchPlan(id);
    },
    [activePlan?.id, handleSwitchPlan],
  );

  // Escape steps back one level: plan tabs -> manager -> close.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // The day report handles its own Escape (it may ask before closing).
      if (dayReportGames !== null) return;
      // A ConfirmationModal is open: Escape belongs to it (cancel). This listener
      // registered earlier, so it would fire FIRST and also navigate - skip.
      if (deleteTarget !== null || removeTarget !== null || bulkReapplyTarget !== null || trimConfirm !== null || showSuggestConfirm || showClearAllGamesConfirm) return;
      // Typing in a field: Escape dismisses the field (the desktop reflex),
      // never yanks the user off the screen mid-edit.
      const focused = document.activeElement;
      if (
        focused instanceof HTMLElement &&
        (focused.tagName === 'INPUT' || focused.tagName === 'TEXTAREA' || focused.tagName === 'SELECT')
      ) {
        focused.blur();
        return;
      }
      // The manager's actions menu is open: Escape closes it, nothing else.
      if (actionsMenuId !== null) {
        setActionsMenuId(null);
        return;
      }
      // The sub sheet is open: Escape closes it, nothing else.
      if (subSheetTarget !== null) {
        setSubSheetTarget(null);
        return;
      }
      // Same for the create-all sheet.
      if (showCreateAll) {
        setShowCreateAll(false);
        return;
      }
      if (isPlanTab(view) && !singlePlanLayer) {
        void handleBackToManager();
      } else {
        handleClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, view, handleClose, deleteTarget, removeTarget, bulkReapplyTarget, trimConfirm, showSuggestConfirm, showClearAllGamesConfirm, subSheetTarget, showCreateAll, actionsMenuId, handleBackToManager, singlePlanLayer, dayReportGames]);

  const startNewPlan = () => {
    resetSetupForm(pickableRoster);
    setView('setup');
  };

  const formationOptions = useMemo(
    () =>
      FIELD_SIZES.map((size) => ({
        size,
        presets: PRESETS_BY_SIZE[size],
      })),
    [],
  );

  const editingGame = activePlan?.games.find((g) => g.id === editingGameId) ?? activePlan?.games[0] ?? null;

  // The bottom row's Auto-fill, for the one game on screen: while it has open
  // positions and free players for them. Side by side each pitch keeps its own.
  // A failed update keeps the row to itself: its text and the retry.
  const rowGame = view === 'games' && gamesLayout === 'single' ? editingGame : null;
  const openCount = rowGame ? ensureStartingSlots(rowGame).filter((a) => !a.playerId).length : 0;
  const rowFill = rowGame && activePlan ? autoFillPlacements(rowGame, activePlan.players.map((p) => p.id)) : [];
  const showRowFill = rowFill.length > 0 && !updateFailed;
  const fillButton = rowGame && showRowFill && (
    <button
      type="button"
      onClick={() => rowFill.forEach((a) => handleAssign(rowGame.id, a.slotId, a.playerId))}
      aria-label={t('playtimePlanner.lineup.fillPositionsLabel', 'Fill positions ({{count}}) automatically', {
        count: rowFill.length,
      })}
      data-testid="planner-fill-button"
      className={`${secondaryButtonStyle} px-3! ${hasMatchesRow ? 'flex-auto' : 'flex-shrink-0'}`}
    >
      {t('playtimePlanner.lineup.fillPositions', 'Fill positions ({{count}})', { count: rowFill.length })}
    </button>
  );

  // Keep the active game's ribbon tab in view - jumping to G14 from the
  // Minutes tab (or by swiping) must not leave the ribbon showing G1-G4.
  // HORIZONTAL only, by hand: scrollIntoView also scrolled the PAGE, yanking
  // the user back to the top of the tab after every swipe on the field.
  const editingGameIdResolved = editingGame?.id ?? null;
  useEffect(() => {
    if (view !== 'games' || !editingGameIdResolved) return;
    const nav = ribbonRef.current;
    const el = nav?.querySelector(`[data-game-id="${editingGameIdResolved}"]`);
    if (!nav || !(el instanceof HTMLElement)) return;
    const nr = nav.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    if (er.left < nr.left) nav.scrollLeft += er.left - nr.left;
    else if (er.right > nr.right) nav.scrollLeft += er.right - nr.right;
  }, [view, editingGameIdResolved]);

  if (!isOpen) return null;

  /**
   * The plan's competition: a league or a tournament (+ its level when it has
   * several). Shared by the new-plan form and the plan's Settings tab. Hidden
   * while the coach has no competitions at all.
   */
  const activeSeasonsList = seasons.filter((se) => !se.archived);
  const activeTournamentsList = tournaments.filter((tt) => !tt.archived);
  const renderCompetitionFields = (
    idPrefix: string,
    value: PlanCompetition,
    onChange: (next: PlanCompetition) => void,
  ) => {
    if (activeSeasonsList.length === 0 && activeTournamentsList.length === 0) return null;
    const series = value.kind === 'tournament' ? validSeries(tournaments.find((tt) => tt.id === value.id)) : [];
    return (
      <div>
        <label htmlFor={`${idPrefix}-competition`} className={labelStyle}>
          {t('playtimePlanner.setup.competitionLabel', 'League or tournament')}
        </label>
        <select
          id={`${idPrefix}-competition`}
          value={competitionSelectValue(value)}
          onChange={(e) => onChange(competitionFromSelect(e.target.value, tournaments))}
          className={selectStyle}
        >
          <option value="">{t('playtimePlanner.setup.competitionNone', 'None')}</option>
          {activeSeasonsList.length > 0 && (
            <optgroup label={t('playtimePlanner.setup.competitionSeasons', 'Leagues')}>
              {activeSeasonsList.map((se) => (
                <option key={se.id} value={`season:${se.id}`}>{se.name}</option>
              ))}
            </optgroup>
          )}
          {activeTournamentsList.length > 0 && (
            <optgroup label={t('playtimePlanner.setup.competitionTournaments', 'Tournaments')}>
              {activeTournamentsList.map((tt) => (
                <option key={tt.id} value={`tournament:${tt.id}`}>{tt.name}</option>
              ))}
            </optgroup>
          )}
        </select>
        {value.kind === 'tournament' && series.length > 1 && (
          <select
            aria-label={t('playtimePlanner.setup.seriesLabel', 'Level')}
            value={value.seriesId ?? ''}
            onChange={(e) => onChange({ ...value, seriesId: e.target.value || null })}
            className={`${selectStyle} mt-2`}
          >
            {series.map((se) => (
              <option key={se.id} value={se.id}>
                {t(`common.level${se.level}` as 'common.levelKilpa', se.level)}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  };

  /** "Talviturnaus · Kilpa" under the plan's title: what the plan is for. */
  const activeCompetition = activePlan ? planCompetition(activePlan, teams, seasons, tournaments) : null;
  const activeCompetitionLabel = (() => {
    if (!activeCompetition) return '';
    const comp = competitionEntity(activeCompetition, seasons, tournaments);
    if (!comp) return '';
    const level =
      activeCompetition.kind === 'tournament' && activeCompetition.seriesId
        ? validSeries(comp as Tournament).find((se) => se.id === activeCompetition.seriesId)?.level
        : undefined;
    return level
      ? `${comp.name} · ${t(`common.level${level}` as 'common.levelKilpa', level)}`
      : comp.name;
  })();

  // Games-tab layout toggle (single <-> side by side): a small icon at the END
  // of the game-tab row (round 2, owner - was a floating button over the
  // lineup). Only when the plan has more than one game.
  const layoutToggle =
    view === 'games' && activePlan && activePlan.games.length > 1 ? (
      <button
        type="button"
        onClick={() => setGamesLayout((l) => (l === 'single' ? 'grid' : 'single'))}
        aria-pressed={gamesLayout === 'grid'}
        aria-label={
          gamesLayout === 'single'
            ? t('playtimePlanner.lineup.viewGrid', 'Side by side')
            : t('playtimePlanner.lineup.viewSingle', 'Single game')
        }
        title={
          gamesLayout === 'single'
            ? t('playtimePlanner.lineup.viewGrid', 'Side by side')
            : t('playtimePlanner.lineup.viewSingle', 'Single game')
        }
        data-testid="planner-layout-toggle"
        className={`${iconButtonBaseStyle} shrink-0 ${
          gamesLayout === 'grid'
            ? 'text-action shadow-[inset_0_0_0_1.5px_var(--color-action)]'
            : 'text-ink-3 hover:text-ink hover:bg-white/[0.06]'
        }`}
      >
        <HiOutlineSquares2X2 className="w-5 h-5" aria-hidden="true" />
      </button>
    ) : null;

  return (
    <ModalContainer containerRef={modalRootRef} aria-label={t('playtimePlanner.title', 'Match planner')}>
      {/* The header row - the same geometry as every other popup
          (CollapsibleModalHeader): X on the left, the title on the true centre
          line, and a 44px slot on the right holding the plan menu or an
          invisible spacer. The X fully closes from any view. */}
      <div
        className={`flex-shrink-0 flex items-center gap-2 px-4 ${compactHeader ? 'min-h-13 py-1' : 'pt-8 pb-3'}`}
        data-testid="planner-header"
      >
        <div className={`flex items-center justify-start ${headerSideSlot} shrink-0`}>
          {showBack ? (
            <button
              type="button"
              onClick={handleClose}
              data-testid="planner-layer-back"
              className="inline-flex min-h-11 items-center gap-1 rounded-full pr-3 text-ink-2 hover:text-ink transition-colors font-ui text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              <HiOutlineChevronLeft className="w-5 h-5" aria-hidden="true" />
              {t('common.back', 'Back')}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              aria-label={t('common.close', 'Close')}
              title={t('common.close', 'Close')}
              className={`${showHeaderClose ? 'flex' : 'hidden'} ${modalCloseButtonStyle}`}
            >
              <HiOutlineXMark className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Header names what's on screen: tool name outside a plan; the ACTIVE
            GAME (tap-editable) on the single-game surface; the plan name
            (tap-editable on the plan tab) everywhere else in an open plan. */}
        <div className={`${compactHeader ? 'grow shrink basis-auto' : 'flex-1'} min-w-0 text-center`}>
          {activePlan && isPlanTab(view) ? (
            view === 'games' && gamesLayout === 'single' && editingGame ? (
              <span className="grid">
                <span aria-hidden="true" className={`${compactTitleStyle} ${compactTitleSizerStyle}`}>{editingGame.label}</span>
                <input
                  type="text"
                  value={editingGame.label}
                  onChange={(e) => {
                    const value = e.target.value;
                    updateActivePlan(
                      (plan) => ({
                        ...plan,
                        games: plan.games.map((g) => (g.id === editingGame.id ? { ...g, label: value } : g)),
                      }),
                      { coalesceKey: `game-label:${editingGame.id}` },
                    );
                  }}
                  aria-label={t('playtimePlanner.lineup.gameName', 'Game name')}
                  className={compactTitleInputStyle}
                />
              </span>
            ) : view === 'plan' ? (
              <span className="grid">
                <span aria-hidden="true" className={`${compactTitleStyle} ${compactTitleSizerStyle}`}>{activePlan.name}</span>
                <input
                  type="text"
                  value={activePlan.name}
                  onChange={(e) => {
                    const value = e.target.value;
                    updateActivePlan((plan) => ({ ...plan, name: value }), { coalesceKey: 'plan-name' });
                  }}
                  aria-label={t('playtimePlanner.setup.nameLabel', 'Plan name')}
                  className={compactTitleInputStyle}
                />
              </span>
            ) : (
              <h2 className={`${compactTitleStyle} truncate`}>{activePlan.name}</h2>
            )
          ) : (
            <h2 className={`${titleStyle} leading-tight`}>{t('playtimePlanner.title', 'Match planner')}</h2>
          )}
          {/* The competition the plan is for, under the plan's own title (Settings
              only: under a match's name on the Games tab it said nothing about
              that match). */}
          {activePlan && view === 'plan' && activeCompetitionLabel && (
            <p data-testid="planner-plan-competition" className="w-0 min-w-full truncate font-ui text-[13px] leading-4 text-ink-3">
              {activeCompetitionLabel}
            </p>
          )}
        </div>

        <div
          // Empty on the plan's other tabs: there it only balances the left side,
          // and a long title takes its room before being shortened.
          className={`relative flex items-center justify-end ${
            compactHeader && view !== 'plan' ? `${showBack ? 'w-24' : 'w-11'} min-w-0 shrink-[9999]` : `${headerSideSlot} shrink-0`
          }`}
          ref={activePlan && view === 'plan' && actionsMenuId === PLAN_MENU_ID ? actionsMenuRef : null}
        >
          {/* The plan's ⋮ menu (Settings tab): export the plan to a file. */}
          {activePlan && view === 'plan' && (
            <>
              <button
                type="button"
                onClick={() => setActionsMenuId(actionsMenuId === PLAN_MENU_ID ? null : PLAN_MENU_ID)}
                aria-label={t('playtimePlanner.manager.actions', 'Plan actions')}
                aria-expanded={actionsMenuId === PLAN_MENU_ID}
                data-testid="planner-plan-menu"
                className={`flex ${modalCloseButtonStyle}`}
              >
                <HiOutlineEllipsisVertical className="w-5 h-5" />
              </button>
              {actionsMenuId === PLAN_MENU_ID && (
                <div className={`${popoverMenuStyle} top-full mt-1`}>
                  <button
                    type="button"
                    onClick={() => {
                      setActionsMenuId(null);
                      handleExport();
                    }}
                    className={`${popoverItemStyle} whitespace-nowrap`}
                  >
                    <HiOutlineArrowDownTray className="w-4 h-4" />
                    {t('playtimePlanner.versions.export', 'Export plan to file')}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* House pattern (TeamManager/RosterSettings): create-new is pinned under
          the header, not buried in the scroll. Importing a plan from a file is
          rare - it lives in the list's ⋮ menu. */}
      {view === 'manager' && (
        <div className="px-4 pb-4 border-b border-hairline flex-shrink-0">
          <button type="button" onClick={startNewPlan} className={`${primaryButtonStyle} w-full min-h-12`}>
            {t('playtimePlanner.manager.new', 'New plan')}
          </button>
        </div>
      )}

      {/* The three peer tabs of an open plan (standalone structure, house tab
          styling from GameStats): the working surface, the fairness read, and
          the plan's data. No hub page, no Back-stepping between them. */}
      {activePlan && isPlanTab(view) && (
        <div ref={tabsOuterRef} className="flex-shrink-0 overflow-hidden">
        <div
          ref={tabsInnerRef}
          className="px-4 pb-1 border-b border-hairline"
        >
          <div
            className={segmentTrackStyle}
            role="tablist"
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              const idx = PLAN_TABS.indexOf(view as PlanTab);
              const next = PLAN_TABS[(idx + (e.key === 'ArrowRight' ? 1 : PLAN_TABS.length - 1)) % PLAN_TABS.length];
              setSubSheetTarget(null);
              setView(next);
              (e.currentTarget.querySelector(`#planner-tab-${next}`) as HTMLElement | null)?.focus();
            }}
          >
            {(
              [
                ['games', t('playtimePlanner.tabs.games', 'Games')],
                ['minutes', t('playtimePlanner.tabs.minutes', 'Balance')],
                ['plan', t('playtimePlanner.tabs.plan', 'Settings')],
              ] as [PlanTab, string][]
            ).map(([tab, label]) => (
              <button
                key={tab}
                id={`planner-tab-${tab}`}
                role="tab"
                aria-selected={view === tab}
                aria-controls={`planner-panel-${tab}`}
                tabIndex={view === tab ? 0 : -1}
                onClick={() => {
                  setSubSheetTarget(null);
                  setView(tab);
                }}
                className={`${view === tab ? segmentSelectedStyle : segmentStyle} ${compactSegmentStyle}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        </div>
      )}

      <ScrollableContent
        className={`px-4 ${view === 'games' ? 'pt-1' : 'pt-4'} pb-4 font-ui`}
        onScroll={handleContentScroll}
        scrollRef={scrollerRef}
        data-testid="planner-scroll"
      >
        {view === 'loading' && (
          <div className="flex flex-col items-center justify-center py-10 text-ink-3">
            <svg className="animate-spin h-8 w-8 mb-3 text-action" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" aria-hidden="true">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            {t('common.loading', 'Loading...')}
          </div>
        )}

        {view === 'setup' && (
          <div
            className="space-y-4"
            onChangeCapture={() => {
              setupTouchedRef.current = true;
            }}
            onClickCapture={() => {
              setupTouchedRef.current = true;
            }}
          >
            {pickableRoster.length === 0 ? (
              <div className="text-center py-8">
                <HiOutlineUsers className="w-12 h-12 mx-auto mb-3 text-ink-3" aria-hidden="true" />
                <p className="text-lg font-semibold text-ink mb-1">
                  {t('playtimePlanner.setup.rosterEmpty', 'Add players first.')}
                </p>
                <p className={subtextStyle}>
                  {t('playtimePlanner.setup.rosterEmptyHint', 'Open All Players from the main menu to add your squad.')}
                </p>
              </div>
            ) : (
              <>
                <section>
                <h3 className={`${sectionLabelStyle} px-1 mb-2.5`}>{t('playtimePlanner.setup.detailsHeading', 'Plan details')}</h3>
                <div className={`${cardStyle} space-y-4`}>
                <div>
                  <label htmlFor="setup-name" className={labelStyle}>{t('playtimePlanner.setup.nameLabel', 'Plan name')}</label>
                  <input
                    id="setup-name"
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setNameEdited(true);
                      setName(e.target.value);
                    }}
                    className={inputBaseStyle}
                    placeholder={t('playtimePlanner.setup.namePlaceholder', 'e.g. Sunday tournament')}
                  />
                </div>

                {teams.length > 0 && (
                  <div>
                    <label htmlFor="setup-team" className={labelStyle}>{t('playtimePlanner.setup.teamLabel', 'Team (optional)')}</label>
                    <select
                      id="setup-team"
                      value={teamId}
                      onChange={(e) => void applyTeamSelection(e.target.value)}
                      className={selectStyle}
                    >
                      <option value="">{t('playtimePlanner.setup.teamNone', 'No team - all players')}</option>
                      {teams.map((tm) => (
                        <option key={tm.id} value={tm.id}>
                          {getTeamDisplayName(tm, seasons, tournaments, { futsalLabel: t('common.futsal', 'Futsal') })}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {renderCompetitionFields('setup', competition, chooseSetupCompetition)}
                </div>
                </section>

                {/* House roster picker - the same component new-game setup and
                    game settings use (gradient card, Select All, yellow counter). */}
                <PlayerSelectionSection
                  availablePlayers={pickableRoster}
                  selectedPlayerIds={[...selectedIds]}
                  onSelectedPlayersChange={(ids) => setSelectedIds(new Set(ids))}
                  title={t('playtimePlanner.setup.rosterLabel', 'Players')}
                  playersSelectedText={t('newGameSetupModal.playersSelected', 'selected')}
                  selectAllText={t('newGameSetupModal.selectAll', 'Select All')}
                  noPlayersText={t('newGameSetupModal.noPlayersInRoster', 'No players in the team yet.')}
                />

                <section>
                <h3 className={`${sectionLabelStyle} px-1 mb-2.5`}>{t('playtimePlanner.setup.formatHeading', 'Games & format')}</h3>
                <div className={cardStyle}>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="setup-games" className={labelStyle}>{t('playtimePlanner.setup.gamesLabel', 'Number of games')}</label>
                    <NumericInput
                      id="setup-games"
                      min={1}
                      max={20}
                      value={gameCount}
                      onFocus={(e) => e.target.select()}
                      onValueChange={(count) => {
                        if (count === undefined) return;
                        setCountEdited(true);
                        setGameCount(count);
                      }}
                      className={inputBaseStyle}
                    />
                  </div>
                  <div>
                    <label className={labelStyle}>{t('playtimePlanner.setup.formationLabel', 'Formation')}</label>
                    <select
                      value={formationId}
                      onChange={(e) => setFormationId(e.target.value)}
                      className={selectStyle}
                    >
                      {formationOptions.map(({ size, presets }) => (
                        <optgroup key={size} label={size}>
                          {presets.map((preset) => (
                            <option key={preset.id} value={preset.id}>
                              {preset.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelStyle}>{t('playtimePlanner.setup.periodsLabel', 'Periods')}</label>
                    <select
                      value={numberOfPeriods}
                      onChange={(e) => setNumberOfPeriods(Number(e.target.value))}
                      className={selectStyle}
                    >
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelStyle}>{t('playtimePlanner.setup.periodMinutesLabel', 'Minutes per period')}</label>
                    <NumericInput
                      min={1}
                      max={60}
                      value={periodMinutes}
                      // Select on focus so typing replaces the value instead of appending
                      // to it (appending to "12" gave "12x" > 60, which clamped to 60).
                      onFocus={(e) => e.target.select()}
                      onValueChange={(minutes) => {
                        if (minutes !== undefined) setPeriodMinutes(minutes);
                      }}
                      className={inputBaseStyle}
                    />
                  </div>
                </div>
                </div>
                </section>

                <button
                  type="button"
                  onClick={handleCreate}
                  disabled={selectedIds.size === 0 || isCreating}
                  className={`${primaryButtonStyle} w-full min-h-12`}
                >
                  {t('playtimePlanner.setup.create', 'Create plan')}
                </button>
              </>
            )}
          </div>
        )}

        {view === 'manager' && (
          <div className="space-y-4">
            {/* Rows sit directly on the background like LoadGame's list - an
                outer card double-insets them and reads narrower than the app. */}
            <div>
            <div className="flex items-center justify-between gap-3 min-h-11 px-1 mb-2.5">
              <h3 className={sectionLabelStyle}>{t('playtimePlanner.manager.title', 'Plans')}</h3>
              <div className="flex items-center gap-1">
              {planList.some((p) => p.archived) && (
                <button
                  type="button"
                  onClick={() => setShowArchived((v) => !v)}
                  aria-pressed={showArchived}
                  className={`${showArchived ? chipSelectedStyle : chipStyle} whitespace-nowrap`}
                >
                  {t('playtimePlanner.manager.showArchived', 'Show archived')}
                </button>
              )}
              {/* The list's own ⋮ menu: import a plan from a file. */}
              <div
                className="relative shrink-0 -mr-1"
                ref={actionsMenuId === LIST_MENU_ID ? actionsMenuRef : null}
              >
                <button
                  type="button"
                  onClick={() => setActionsMenuId(actionsMenuId === LIST_MENU_ID ? null : LIST_MENU_ID)}
                  aria-label={t('common.moreOptions', 'More options')}
                  aria-expanded={actionsMenuId === LIST_MENU_ID}
                  data-testid="planner-list-menu"
                  className={iconButtonEditStyle}
                >
                  <HiOutlineEllipsisVertical className="w-5 h-5" />
                </button>
                {actionsMenuId === LIST_MENU_ID && (
                  <div className={`${popoverMenuStyle} top-full mt-1`}>
                    <button
                      type="button"
                      onClick={() => {
                        setActionsMenuId(null);
                        fileInputRef.current?.click();
                      }}
                      className={`${popoverItemStyle} whitespace-nowrap`}
                    >
                      <HiOutlineArrowUpTray className="w-4 h-4" />
                      {t('playtimePlanner.versions.import', 'Import plan from file')}
                    </button>
                  </div>
                )}
              </div>
              </div>
            </div>
            {/* One grouped list (house pattern): rows divided by hairlines.
                No overflow clipping here - a row's actions menu must be able to
                hang below the list. */}
            <div className="s1-list divide-y divide-hairline">
              {planList.filter((p) => showArchived || !p.archived).map((p) => (
                <div
                  key={p.id}
                  className="flex items-center gap-1 transition-colors hover:bg-white/[0.03] first:rounded-t-[22px] last:rounded-b-[22px]"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenPlan(p.id)}
                    className={`flex-1 min-w-0 flex items-center justify-between gap-3 min-h-[72px] py-3 pl-[18px] pr-1 text-left cursor-pointer rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action ${p.archived ? 'opacity-60' : ''}`}
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="font-display text-[24px] font-bold leading-[1.1] text-ink truncate">{p.name}</span>
                        {p.archived && (
                          <span className={`${badgeArchivedStyle} shrink-0`}>
                            {t('playtimePlanner.manager.archivedBadge', 'Archived')}
                          </span>
                        )}
                      </span>
                      <span className={`${subtextStyle} block mt-0.5`}>
                        {t('playtimePlanner.manager.meta', '{{games}} · {{players}}', {
                          games: t('playtimePlanner.manager.games', '{{count}} games', { count: p.games.length }),
                          players: t('playtimePlanner.manager.players', '{{count}} players', { count: p.players.length }),
                        })}
                      </span>
                    </span>
                    <HiChevronRight aria-hidden="true" className="w-5 h-5 text-ink-3 shrink-0" />
                  </button>
                  {/* 3-dot actions menu - same pattern as the competitions list:
                      edit (open), duplicate, archive, delete. No standing red
                      button anywhere. */}
                  <div
                    className="relative shrink-0 mr-2"
                    ref={actionsMenuId === p.id ? actionsMenuRef : null}
                  >
                    <button
                      type="button"
                      onClick={() => setActionsMenuId(actionsMenuId === p.id ? null : p.id)}
                      aria-label={`${t('playtimePlanner.manager.actions', 'Plan actions')}: ${p.name}`}
                      aria-expanded={actionsMenuId === p.id}
                      className={iconButtonEditStyle}
                    >
                      <HiOutlineEllipsisVertical className="w-5 h-5" />
                    </button>
                    {actionsMenuId === p.id && (
                      <div className={`${popoverMenuStyle} top-full mt-1`}>
                        <button
                          type="button"
                          onClick={() => {
                            setActionsMenuId(null);
                            handleOpenPlan(p.id);
                          }}
                          className={popoverItemStyle}
                        >
                          <HiOutlinePencil className="w-4 h-4" />
                          {t('common.edit', 'Edit')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActionsMenuId(null);
                            void handleDuplicate(p);
                          }}
                          className={popoverItemStyle}
                        >
                          <HiOutlineDocumentDuplicate className="w-4 h-4" />
                          {t('playtimePlanner.versions.duplicate', 'Duplicate')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActionsMenuId(null);
                            void handleToggleArchive(p);
                          }}
                          className={popoverItemStyle}
                        >
                          <HiOutlineArchiveBox className="w-4 h-4" />
                          {p.archived
                            ? t('playtimePlanner.manager.unarchive', 'Unarchive')
                            : t('playtimePlanner.manager.archive', 'Archive')}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActionsMenuId(null);
                            setDeleteTarget(p);
                          }}
                          disabled={isDeleting}
                          className={`${popoverItemStyle} text-red-400! hover:bg-red-500/10!`}
                        >
                          <HiOutlineTrash className="w-4 h-4" />
                          {t('playtimePlanner.overview.deletePlan', 'Delete')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            </div>
            {/* The hidden file input behind the list menu's Import. */}
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
                e.target.value = '';
              }}
            />
          </div>
        )}

        {view === 'plan' && activePlan && (
          <div role="tabpanel" id="planner-panel-plan" aria-labelledby="planner-tab-plan" className="space-y-4">
            {/* Roster as checkboxes in the SAME gradient picker as creation -
                checking adds a player to the plan, unchecking removes (with an
                impact confirm when they hold lineup spots). */}
            <PlayerSelectionSection
              availablePlayers={overviewRoster}
              selectedPlayerIds={activePlan.players.map((p) => p.id)}
              onSelectedPlayersChange={handleOverviewRosterChange}
              title={t('playtimePlanner.setup.rosterLabel', 'Players')}
              playersSelectedText={t('newGameSetupModal.playersSelected', 'selected')}
              selectAllText={t('newGameSetupModal.selectAll', 'Select All')}
              noPlayersText={t('newGameSetupModal.noPlayersInRoster', 'No players in the team yet.')}
            />
            {/* Replace-a-player - the one roster edit checkboxes can't express:
                hands one player's lineup spots and subs to another. */}
            <div className={`${cardStyle} space-y-4`}>
              <button
                type="button"
                onClick={() => setShowReplace((v) => !v)}
                aria-expanded={showReplace}
                className={foldHeaderStyle}
              >
                <span className="min-w-0">
                  <span className="block text-base font-semibold text-ink">
                    {t('playtimePlanner.players.replaceTitle', 'Replace a player')}
                  </span>
                  <span className={subtextStyle}>
                    {t(
                      'playtimePlanner.players.hint',
                      'Changes affect this plan only. Created games update when you re-apply the plan; played games are never changed.',
                    )}
                  </span>
                </span>
                <HiChevronDown
                  aria-hidden="true"
                  className={`w-5 h-5 text-ink-3 shrink-0 transition-transform ${showReplace ? 'rotate-180' : ''}`}
                />
              </button>
              {showReplace &&
                (rosterCandidates.length === 0 ? (
                  <p className={subtextStyle}>
                    {t('playtimePlanner.players.noCandidates', 'Everyone from your roster is already in this plan.')}
                  </p>
                ) : (
                  <ul className="divide-y divide-hairline -mx-4 border-t border-hairline">
                    {activePlan.players.map((p) => (
                      <li key={p.id} className="px-4 py-1 space-y-2">
                        <div className="flex items-center justify-between gap-2 min-h-12">
                          <span className="text-[15px] text-ink font-medium min-w-0 truncate">{p.name}</span>
                          <button
                            type="button"
                            onClick={() => setReplacingId(replacingId === p.id ? null : p.id)}
                            aria-expanded={replacingId === p.id}
                            className={`${linkStyle} shrink-0 inline-flex items-center min-h-11 px-2 text-sm`}
                          >
                            {t('playtimePlanner.players.replaceAction', 'Replace')}
                          </button>
                        </div>
                        {replacingId === p.id && (
                          <div className="space-y-2 pb-3">
                            <p className={subtextStyle}>
                              {t('playtimePlanner.players.replacingHint', 'Choose who takes over {{name}}\u0027s lineup spots and subs:', {
                                name: p.name,
                              })}
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {rosterCandidates.map((c) => (
                                <button
                                  key={c.id}
                                  type="button"
                                  onClick={() => handleReplacePlanPlayer(p.id, c)}
                                  className={chipStyle}
                                >
                                  {c.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                ))}
            </div>

            {/* Games & format stays editable AFTER creation - same fields as
                setup, applied to the whole plan. The collapsed header doubles
                as the old format summary line. */}
            <div className={`${cardStyle} space-y-4`}>
              <button
                type="button"
                onClick={() => setShowFormatEditor((v) => !v)}
                aria-expanded={showFormatEditor}
                className={foldHeaderStyle}
              >
                <span className="min-w-0">
                  <span className="block text-base font-semibold text-ink">
                    {t('playtimePlanner.setup.formatHeading', 'Games & format')}
                  </span>
                  <span className={subtextStyle}>
                    {t('playtimePlanner.overview.formatSummary', '{{count}} games · {{periods}}×{{minutes}} min', {
                      count: activePlan.games.length,
                      periods: activePlan.games[0]?.numberOfPeriods ?? 0,
                      minutes: activePlan.games[0]?.periodMinutes ?? 0,
                    })}
                    {' · '}
                    {getPresetById(activePlan.games[0]?.formationId ?? '')?.name ?? '-'}
                  </span>
                </span>
                <HiChevronDown
                  aria-hidden="true"
                  className={`w-5 h-5 text-ink-3 shrink-0 transition-transform ${showFormatEditor ? 'rotate-180' : ''}`}
                />
              </button>
              {showFormatEditor && (
                <>
                  {teams.length > 0 && (
                    <div>
                      <label htmlFor="overview-team" className={labelStyle}>{t('playtimePlanner.setup.teamLabel', 'Team (optional)')}</label>
                      <select
                        id="overview-team"
                        value={activePlan.teamId ?? ''}
                        onChange={(e) => void handleOverviewTeamChange(e.target.value)}
                        className={selectStyle}
                      >
                        <option value="">{t('playtimePlanner.setup.teamNone', 'No team - all players')}</option>
                        {teams.map((tm) => (
                          <option key={tm.id} value={tm.id}>
                            {getTeamDisplayName(tm, seasons, tournaments, { futsalLabel: t('common.futsal', 'Futsal') })}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {/* The plan's competition; games created from the plan use it. */}
                  {activeCompetition &&
                    renderCompetitionFields('overview', activeCompetition, (next) =>
                      updateActivePlan((plan) => ({ ...plan, competition: next })),
                    )}
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="overview-formation" className={labelStyle}>{t('playtimePlanner.setup.formationLabel', 'Formation')}</label>
                      <select
                        id="overview-formation"
                        value={activePlan.games[0]?.formationId ?? DEFAULT_FORMATION}
                        onChange={(e) => handleFormationChange(e.target.value)}
                        className={selectStyle}
                      >
                        {formationOptions.map(({ size, presets }) => (
                          <optgroup key={size} label={size}>
                            {presets.map((preset) => (
                              <option key={preset.id} value={preset.id}>
                                {preset.name}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="overview-periods" className={labelStyle}>{t('playtimePlanner.setup.periodsLabel', 'Periods')}</label>
                      <select
                        id="overview-periods"
                        value={activePlan.games[0]?.numberOfPeriods ?? 2}
                        onChange={(e) => handleDurationChange({ numberOfPeriods: Number(e.target.value) })}
                        className={selectStyle}
                      >
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="overview-period-minutes" className={labelStyle}>{t('playtimePlanner.setup.periodMinutesLabel', 'Minutes per period')}</label>
                      <NumericInput
                        id="overview-period-minutes"
                        min={1}
                        max={60}
                        // Applied on blur / Enter, not per keystroke: every applied change
                        // rescales the planned sub times, so typing "10" over "20" must not
                        // first squeeze the schedule into a 1-minute period on the way.
                        commit="blur"
                        value={activePlan.games[0]?.periodMinutes ?? 12}
                        onFocus={(e) => e.target.select()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur();
                        }}
                        onValueChange={(minutes) => {
                          if (minutes !== undefined) handleDurationChange({ periodMinutes: minutes });
                        }}
                        className={inputBaseStyle}
                      />
                    </div>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                // Never ask consent for a no-op: with nothing included the
                // confirm would "accept" and then do nothing.
                if (!activePlan.games.some((g) => g.included)) {
                  showToast(t('playtimePlanner.balance.noGames', 'No games counted yet. Mark games as included.'), 'info');
                  return;
                }
                setShowSuggestConfirm(true);
              }}
              className={`${primaryButtonStyle} w-full`}
            >
              {t('playtimePlanner.overview.suggestButton', 'Suggest lineups')}
            </button>

            {/* Games are EDITED here as data (standalone Settings-tab pattern):
                rename, remove, add. Navigation between games lives on the Games
                tab's ribbon - no more navigate-only cards. */}
            <div>
              <h3 className={`${sectionLabelStyle} px-1 mb-2.5`}>{t('playtimePlanner.overview.gamesHeading', 'Games')}</h3>
              {/* Real games made from this plan: how many exist, and one press
                  to make the rest (a game deleted since counts as not made). */}
              {(() => {
                const createdCount = activePlan.games.filter((g) => linkedGameIds[g.id]).length;
                return (
                  <div className="px-1 mb-3 space-y-2">
                    <p className={subtextStyle} data-testid="planner-created-summary">
                      {t('planCreateGames.summary', '{{created}}/{{total}} games created', {
                        created: createdCount,
                        total: activePlan.games.length,
                      })}
                    </p>
                    {/* The plan's report over the games made from it, once at
                        least one of them has been played - for ANY plan, also a
                        one-game one (only the finish-screen and Home prompts
                        need 2+ games; see dayReportPrompts.ts). */}
                    {playedLinkedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleOpenDayReport()}
                        data-testid="planner-day-report"
                        className={`${secondaryButtonStyle} w-full`}
                      >
                        {t('planDayReport.open', 'Report')}
                      </button>
                    )}
                  </div>
                );
              })()}
              <div className={`${groupedListStyle} divide-y divide-hairline`}>
                {activePlan.games.map((game) => {
                  const slotCount = getGameSlots(game.formationId).length;
                  const placed = ensureStartingSlots(game).filter((s) => s.playerId).length;
                  return (
                    <div
                      key={game.id}
                      className={`px-4 py-3.5 space-y-2 ${game.included ? '' : 'opacity-60'}`}
                    >
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={game.label}
                          aria-label={t('playtimePlanner.lineup.gameName', 'Game name')}
                          onChange={(e) => {
                            const value = e.target.value;
                            updateActivePlan(
                              (plan) => ({
                                ...plan,
                                games: plan.games.map((g) => (g.id === game.id ? { ...g, label: value } : g)),
                              }),
                              { coalesceKey: `game-label:${game.id}` },
                            );
                          }}
                          className={inputBaseStyle}
                        />
                        <button
                          type="button"
                          onClick={() => requestRemoveGame(game)}
                          disabled={activePlan.games.length <= 1}
                          aria-label={`${t('playtimePlanner.overview.removeGame', 'Remove game')}: ${game.label}`}
                          title={t('playtimePlanner.overview.removeGame', 'Remove game')}
                          className={`${iconButtonDangerStyle} shrink-0`}
                        >
                          <HiOutlineTrash className="w-5 h-5" />
                        </button>
                      </div>
                      <p className={`${subtextStyle} px-1`}>
                        {t('playtimePlanner.overview.placedCount', '{{placed}}/{{total}} placed', {
                          placed,
                          total: slotCount,
                        })}
                        {!game.included && (
                          <> · {t('playtimePlanner.overview.notCounted', 'Not counted')}</>
                        )}
                      </p>
                      {(linkedCounts[game.id] ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => setBulkReapplyTarget(game)}
                          disabled={isBulkReapplying}
                          className={`${secondaryButtonStyle} w-full`}
                        >
                          {t('playtimePlanner.overview.updateLinked', 'Update {{count}} games created from this', {
                            count: linkedCounts[game.id],
                          })}
                        </button>
                      )}
                      {/* Created or not. Created: the other half of the round
                          trip (a match can open its plan, so a plan opens its
                          match) and no second create - one planned game, one
                          game. Not created: "Luo ottelu" opens the new-game
                          form prefilled from this planned game. */}
                      {linkedGameIds[game.id] ? (
                        <div className="flex items-center gap-2 px-1" data-testid={`planner-created-${game.id}`}>
                          <span className="inline-flex items-center gap-1 text-sm font-semibold text-ink-2">
                            {t('planCreateGames.created', 'Created')}
                            <HiCheck aria-hidden="true" className="w-4 h-4 text-action" />
                          </span>
                          {onOpenGame && (
                            <>
                              <span aria-hidden="true" className="text-ink-3">·</span>
                              <button
                                type="button"
                                onClick={() => onOpenGame(linkedGameIds[game.id])}
                                data-testid={`planner-open-game-${game.id}`}
                                className={`${linkStyle} inline-flex items-center min-h-11 text-sm`}
                              >
                                {t('playtimePlanner.overview.openGame', 'Open the game')}
                              </button>
                            </>
                          )}
                        </div>
                      ) : (
                        onCreateGame && (
                          <button
                            type="button"
                            onClick={() => void handleCreateGame(game.id)}
                            data-testid={`planner-create-game-${game.id}`}
                            className={`${secondaryButtonStyle} w-full`}
                          >
                            {t('planCreateGames.createOne', 'Create match')}
                          </button>
                        )
                      )}
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={handleAddGame}
                disabled={activePlan.games.length >= 20}
                className={`${secondaryButtonStyle} w-full mt-3`}
              >
                {t('playtimePlanner.overview.addGame', 'Add game')}
              </button>
              {/* Clearing EVERY game is a plan-level action, so it lives here
                  (round 2, owner), behind its confirm: the house tinted danger
                  button, full width like the add action above it. */}
              <button
                type="button"
                onClick={() => setShowClearAllGamesConfirm(true)}
                className={`${dangerButtonStyle} w-full mt-2`}
              >
                {t('playtimePlanner.lineup.clearAllGames', 'Clear all games')}
              </button>
            </div>
          </div>
        )}

        {view === 'games' && activePlan && editingGame && (
          <div
            role="tabpanel"
            id="planner-panel-games"
            aria-labelledby="planner-tab-games"
            className={gamesLayout === 'single' ? 'space-y-0.5' : 'space-y-4'}
            onTouchStart={gamesLayout === 'single' ? handleLineupTouchStart : undefined}
            onTouchEnd={gamesLayout === 'single' ? handleLineupTouchEnd : undefined}
            data-testid="lineup-swipe-area"
          >
            {gamesLayout === 'single' ? (
              <>
            {/* Game ribbon (standalone-planner style): two-line tabs - short
                label on top, the GAME NAME under it - so the strip carries each
                game's identity, not anonymous pills. The active tab gets the
                standalone's amber accent; an amber dot after the short label
                marks an incomplete lineup. Each tab carries the include dot
                (top-right): tap it to count the game in/out of the totals -
                this is the ONLY place inclusion is toggled, so the strip
                renders even for a single-game plan. Excluded tabs dim. */}
            <div className="flex items-center gap-1.5">
            <nav
              ref={ribbonRef}
              aria-label={t('playtimePlanner.lineup.gameTabs', 'Switch game')}
              className="flex gap-1.5 overflow-x-auto py-0.5 -mx-1 px-1 flex-1 min-w-0"
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
            >
              {activePlan.games.map((g, i) => {
                const isCurrent = g.id === editingGame.id;
                const placedCount = ensureStartingSlots(g).filter((a) => a.playerId).length;
                const incomplete = placedCount < getGameSlots(g.formationId).length;
                const toggleTitle = g.included
                  ? t('playtimePlanner.lineup.includedToggle', 'Counted in totals - tap to exclude')
                  : t('playtimePlanner.lineup.excludedToggle', 'Excluded from totals - tap to include');
                return (
                  <div key={g.id} data-game-id={g.id} className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const curIdx = activePlan.games.findIndex((gg) => gg.id === editingGame.id);
                        switchGame(g.id, i >= curIdx ? 'fwd' : 'back');
                      }}
                      aria-current={isCurrent ? 'true' : undefined}
                      title={g.label}
                      className={[
                        'flex flex-col justify-center min-w-[6.5rem] max-w-[11rem] min-h-11 pl-3 pr-7 py-1 rounded-2xl text-left font-ui transition-colors',
                        'focus:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-carbon',
                        isCurrent
                          ? 's1-seg-on shadow-[inset_0_0_0_1.5px_var(--color-action),0_2px_6px_-2px_rgb(2_6_23/0.75)]'
                          : 'bg-white/[0.03] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.10)] hover:bg-white/[0.06]',
                        g.included ? '' : 'opacity-50',
                      ].join(' ')}
                    >
                      {/* The game's name (the opponent) only - the "P1" prefix
                          left no room for it (round 2, owner). */}
                      <span
                        className={`flex items-center gap-1.5 text-sm font-semibold ${
                          isCurrent ? 'text-ink' : 'text-ink-2'
                        }`}
                      >
                        {/* Is there a match for this planned game yet: a green
                            check once created, a grey dot before. Plans have no
                            date or time, so the ribbon shows only the label. */}
                        {linkedSnapshot?.planId === activePlan.id &&
                          (linkedGameIds[g.id] ? (
                            <HiCheck
                              aria-label={t('planCreateGames.created', 'Created')}
                              data-testid={`planner-ribbon-created-${g.id}`}
                              className="h-4 w-4 flex-shrink-0 text-win"
                            />
                          ) : (
                            <span
                              aria-hidden="true"
                              data-testid={`planner-ribbon-missing-${g.id}`}
                              className="h-2.5 w-2.5 flex-shrink-0 rounded-full bg-ink-3/70"
                            />
                          ))}
                        <span className="truncate">{g.label}</span>
                      </span>
                      {incomplete && (
                        /* Placed count instead of a second dot - two unlabeled
                           dots (incomplete vs included) were indistinguishable. */
                        <span className="block text-xs font-semibold tabular-nums text-action">
                          {placedCount}/{getGameSlots(g.formationId).length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateActivePlan((plan) => ({
                          ...plan,
                          games: plan.games.map((gg) => (gg.id === g.id ? { ...gg, included: !gg.included } : gg)),
                        }))
                      }
                      aria-pressed={g.included}
                      aria-label={`${toggleTitle}: ${g.label}`}
                      title={toggleTitle}
                      className="absolute top-0.5 right-0.5 p-2 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-action after:absolute after:-inset-1.5 after:content-['']"
                    >
                      <span aria-hidden="true" className={includeDotStyle(g.included)} />
                    </button>
                  </div>
                );
              })}
            </nav>
            {layoutToggle}
            </div>
            <div className={`w-full max-w-sm mx-auto ${stripCollapsed ? '' : 'pb-2'}`}>
              <PlanFairnessStrip
                rows={fairness.rows}
                highlightPlayerIds={highlightPlayerIds}
                onToggleHighlight={toggleHighlight}
                collapsed={stripCollapsed}
                onToggleCollapsed={() => setStripCollapsed((c) => !c)}
              />
            </div>
            {/* Keyed wrapper: remounts on game switch so the incoming lineup
                slides in from the side matching the swipe/tab direction. */}
            <div
              key={editingGame.id}
              className={slideDir === 'fwd' ? 'planner-slide-fwd' : slideDir === 'back' ? 'planner-slide-back' : undefined}
            >
              <PlanFieldView
                game={editingGame}
                players={activePlan.players}
                onAssign={(slotId, playerId) => handleAssign(editingGame.id, slotId, playerId)}
                minutesByPlayer={fairness.byPlayer}
                highlightPlayerIds={highlightPlayerIds}
                onRequestSub={(slotId) => setSubSheetTarget({ gameId: editingGame.id, slotId })}
                onEditSub={(subId) => openSubEdit(editingGame, subId)}
                onSwapPlayers={(a, b) => handleSwapPlayers(editingGame.id, a, b)}
                onClearSlot={(slotId) => handleClearSlot(editingGame.id, slotId)}
                onClearAll={() => handleClearAllPlacements(editingGame.id)}
                onRemoveSub={(subId) => handleRemoveSub(editingGame.id, subId)}
                onMoveSub={(subId, slotId) => handleMoveSub(editingGame.id, subId, slotId)}
                onPromoteSub={(subId, slotId, playerId) => handlePromoteSubToStarter(editingGame.id, subId, slotId, playerId)}
                onSetSubPlayer={(subId, playerId) => handleSetSubPlayer(editingGame.id, subId, playerId)}
                onToggleAbsent={(playerId) => handleToggleAbsent(editingGame.id, playerId)}
                absenceOpen={absenceOpen}
                onToggleAbsenceOpen={() => setAbsenceOpen((v) => !v)}
                actionsHost={selectionGameId === editingGame.id ? selectionActionsHost : null}
                autoFillInRow={showRowFill}
                onSelectionActiveChange={(active) => handleSelectionActive(editingGame.id, active)}
              />
            </div>
            <div className="border-t border-hairline pt-4">
              <PlanSubsEditor
                game={editingGame}
                players={activePlan.players}
                onEdit={(subId) => openSubEdit(editingGame, subId)}
              />
            </div>
              </>
            ) : (
              <>
                {/* Same spot as in the single-game view: the end of the row. */}
                <div className="flex justify-end -mt-1 -mb-2">{layoutToggle}</div>
                <PlanFairnessStrip
                  rows={fairness.rows}
                  highlightPlayerIds={highlightPlayerIds}
                  onToggleHighlight={toggleHighlight}
                  collapsed={stripCollapsed}
                  onToggleCollapsed={() => setStripCollapsed((c) => !c)}
                />
                {/* All games side by side (stacked on phones): every card is the
                    SAME fully editable field as the single-game layout -
                    tap-assign, sub sheet, live minutes. */}
                <div className="grid gap-4 md:grid-cols-2">
                  {activePlan.games.map((g) => (
                    <div
                      key={g.id}
                      className={`${cardStyle} space-y-2 ${!g.included ? 'opacity-60' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-display text-xl font-bold leading-tight text-ink min-w-0 truncate">{g.label}</h3>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGameId(g.id);
                              setSubSheetTarget(null);
                              setGamesLayout('single');
                            }}
                            aria-label={`${t('playtimePlanner.overview.editLineup', 'Edit lineup')}: ${g.label}`}
                            title={t('playtimePlanner.overview.editLineup', 'Edit lineup')}
                            className={`${iconButtonEditStyle} -my-2`}
                          >
                            {/* A small pencil (round 2, owner): the text link
                                left the game heading no room. */}
                            <HiOutlinePencil className="w-5 h-5" aria-hidden="true" />
                          </button>
                          {/* Same include toggle as the ribbon dot - the grid is
                              the comparison view, so counting a game in/out must
                              not require leaving it. */}
                          <button
                            type="button"
                            onClick={() =>
                              updateActivePlan((plan) => ({
                                ...plan,
                                games: plan.games.map((gg) => (gg.id === g.id ? { ...gg, included: !gg.included } : gg)),
                              }))
                            }
                            aria-pressed={g.included}
                            aria-label={`${
                              g.included
                                ? t('playtimePlanner.lineup.includedToggle', 'Counted in totals - tap to exclude')
                                : t('playtimePlanner.lineup.excludedToggle', 'Excluded from totals - tap to include')
                            }: ${g.label}`}
                            title={
                              g.included
                                ? t('playtimePlanner.lineup.includedToggle', 'Counted in totals - tap to exclude')
                                : t('playtimePlanner.lineup.excludedToggle', 'Excluded from totals - tap to include')
                            }
                            className="inline-flex items-center justify-center min-w-11 min-h-11 -my-2 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
                          >
                            <span aria-hidden="true" className={includeDotStyle(g.included)} />
                          </button>
                        </div>
                      </div>
                      <PlanFieldView
                        game={g}
                        players={activePlan.players}
                        onAssign={(slotId, playerId) => handleAssign(g.id, slotId, playerId)}
                        minutesByPlayer={fairness.byPlayer}
                        highlightPlayerIds={highlightPlayerIds}
                        onRequestSub={(slotId) => setSubSheetTarget({ gameId: g.id, slotId })}
                onEditSub={(subId) => openSubEdit(g, subId)}
                        onSwapPlayers={(a, b) => handleSwapPlayers(g.id, a, b)}
                        onClearSlot={(slotId) => handleClearSlot(g.id, slotId)}
                        onClearAll={() => handleClearAllPlacements(g.id)}
                        onRemoveSub={(subId) => handleRemoveSub(g.id, subId)}
                        onMoveSub={(subId, slotId) => handleMoveSub(g.id, subId, slotId)}
                        onPromoteSub={(subId, slotId, playerId) => handlePromoteSubToStarter(g.id, subId, slotId, playerId)}
                        onSetSubPlayer={(subId, playerId) => handleSetSubPlayer(g.id, subId, playerId)}
                        onToggleAbsent={(playerId) => handleToggleAbsent(g.id, playerId)}
                        actionsHost={selectionGameId === g.id ? selectionActionsHost : null}
                        onSelectionActiveChange={(active) => handleSelectionActive(g.id, active)}
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {view === 'minutes' && activePlan && (
          <div role="tabpanel" id="planner-panel-minutes" aria-labelledby="planner-tab-minutes">
          <PlanBalanceView
            plan={activePlan}
            highlightPlayerIds={highlightPlayerIds}
            onToggleHighlight={toggleHighlight}
            onReplaceHighlights={replaceHighlights}
            onOpenGame={(gameId) => {
              setEditingGameId(gameId);
              setSubSheetTarget(null);
              setGamesLayout('single');
              setView('games');
            }}
          />
          </div>
        )}
      </ScrollableContent>

      {/* The route from the plan to its matches (planGamesStatus): the coach
          sees the plan in the MATCH, so the Pelit tab ends by saying whether
          the matches exist and carry this version of the plan. */}
      {view === 'games' && activePlan && (hasMatchesRow || showRowFill || selectionGameId !== null) && (
        <div className="grid flex-shrink-0 items-center border-t border-hairline min-h-15" data-testid="planner-bottom-row">
          {hasMatchesRow && (
            <div
              className={`[grid-area:1/1] px-4 py-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 font-ui ${
                selectionGameId !== null ? 'invisible' : ''
              }`}
              data-testid="planner-matches-footer"
              data-state={footerState.kind}
            >
              {/* With positions to fill, the button takes the text's place: the game's
                  tab already says 6/8. */}
              {fillButton || (
                <p
                  className="flex flex-[1_1_7rem] min-w-0 items-center gap-2 text-sm leading-snug text-ink-2"
                  data-testid="planner-matches-footer-text"
                  role="status"
                >
                  <span
                    aria-hidden="true"
                    className={`h-2.5 w-2.5 flex-shrink-0 rounded-full ${updateFailed ? 'bg-loss' : 'bg-action'}`}
                  />
                  <span>
                    {footerState.kind === 'missing'
                      ? t('planCreateGames.footerMissing', '{{created}}/{{total}} matches created', {
                          created: footerState.created,
                          total: footerState.total,
                        })
                      : updateFailed
                        ? t('planCreateGames.footerUpdateFailed', 'The update failed')
                        : t('planCreateGames.footerStale', 'Plan changed')}
                  </span>
                </p>
              )}
              {footerState.kind === 'missing' ? (
                <button
                  type="button"
                  onClick={() => setShowCreateAll(true)}
                  data-testid="planner-footer-create"
                  className={`${primaryButtonStyle} ${showRowFill ? 'px-3! flex-auto' : 'flex-shrink-0'}`}
                >
                  {t('planCreateGames.footerCreate', 'Create matches ({{count}})', { count: footerState.toCreate })}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleFooterUpdate()}
                  disabled={isFooterUpdating}
                  data-testid="planner-footer-update"
                  className={`${primaryButtonStyle} ${showRowFill ? 'px-3! flex-auto' : 'flex-shrink-0'}`}
                >
                  {t('planCreateGames.footerUpdate', 'Update matches ({{count}})', { count: footerState.count })}
                </button>
              )}
            </div>
          )}
          {/* Positions to fill and no matches to make. */}
          {!hasMatchesRow && showRowFill && (
            <div
              className={`[grid-area:1/1] px-4 py-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 font-ui ${
                selectionGameId !== null ? 'invisible' : ''
              }`}
              data-testid="planner-fill-row"
            >
              <p className="flex-[1_1_7rem] min-w-0 text-sm leading-snug text-ink-2" role="status">
                {t('playtimePlanner.lineup.openPositions', '{{count}} positions empty', { count: openCount })}
              </p>
              {fillButton}
            </div>
          )}
          {/* While a player or a planned change is selected, its actions stand
              here instead (PlanFieldView draws them): over the pitch they covered
              the keeper. The matches row keeps its place underneath, so the
              row's height - and the pitch above it - does not change. */}
          <div ref={setSelectionActionsHost} className={`[grid-area:1/1] px-4 py-2 ${selectionGameId === null ? 'hidden' : ''}`} />
        </div>
      )}

      {/* Polite live region: announces sub add/remove to assistive tech. The
          sheet closes on add, so this must outlive it. Visually hidden. */}
      <div role="status" aria-live="polite" className="sr-only">
        {/* key remounts the text node per announcement - the mutation is what
            makes assistive tech re-announce a repeated message. */}
        {subAnnouncement.text && (
          <span key={subAnnouncement.nonce} data-announcement-nonce={subAnnouncement.nonce}>
            {subAnnouncement.text}
          </span>
        )}
      </div>

      {subSheetTarget !== null &&
        !sheetTargetGone &&
        activePlan &&
        (() => {
          const sheetGame = activePlan.games.find((g) => g.id === subSheetTarget.gameId);
          if (!sheetGame) return null;
          return (
            <PlanSubSheet
              // Adding and each edited change start fresh from their own values.
              key={subSheetTarget.subId ?? 'add'}
              editSubId={subSheetTarget.subId}
              onEdit={(subId) => openSubEdit(sheetGame, subId)}
              onSave={(subId, edit) => handleEditSub(subSheetTarget.gameId, subId, edit)}
              game={sheetGame}
              gameLabel={activePlan.games.length > 1 ? sheetGame.label : undefined}
              slotId={subSheetTarget.slotId}
              players={activePlan.players}
              minutesByPlayer={fairness.byPlayer}
              onAdd={(sub) => handleAddSub(subSheetTarget.gameId, sub)}
              onRemove={(subId) => handleRemoveSub(subSheetTarget.gameId, subId)}
              onClose={() => setSubSheetTarget(null)}
            />
          );
        })()}

      {dayReportGames !== null && activePlan && (
        <PlanDayReportModal
          subject={activePlan}
          savedText={activePlan.dayReport}
          inputs={dayReportGames}
          roster={roster}
          onSave={handleSaveDayReport}
          onClose={() => setDayReportGames(null)}
          closeRequestRef={dayReportCloseRef}
        />
      )}

      {showCreateAll && activePlan && (
        <PlanCreateGamesSheet
          plan={activePlan}
          games={gamesToCreate(activePlan, linkedGameIds)}
          teams={teams}
          seasons={seasons}
          tournaments={tournaments}
          knownVenues={createAllVenues}
          knownOpponents={createAllOpponents.known}
          playedOpponentsByCompetition={createAllOpponents.played}
          onSubmit={handleCreateAllGames}
          onDone={handleCreateAllDone}
          onClose={() => setShowCreateAll(false)}
        />
      )}

      <ConfirmationModal
        isOpen={showSuggestConfirm}
        title={t('playtimePlanner.overview.suggestConfirmTitle', 'Suggest lineups?')}
        message={t(
          'playtimePlanner.overview.suggestConfirmMessage',
          'Builds lineups and substitutions for every included game so playing time comes out as even as possible and every player gets on the pitch. The goalkeeper is never subbed mid-game.',
        )}
        warningMessage={t(
          'playtimePlanner.overview.suggestConfirmWarning',
          'Current lineups and substitutions of included games will be replaced. An Undo button then shows for 10 seconds.',
        )}
        onConfirm={() => {
          setShowSuggestConfirm(false);
          if (!activePlan?.games.some((g) => g.included)) {
            showToast(t('playtimePlanner.balance.noGames', 'No games counted yet. Mark games as included.'), 'info');
            return;
          }
          editWithUndo(
            (plan) => suggestFairShareLineup(plan),
            t('playtimePlanner.overview.suggestDone', 'Lineups suggested - check the balance view.'),
            PLAN_UNDO_TOAST_MS,
          );
        }}
        onCancel={() => setShowSuggestConfirm(false)}
        confirmLabel={t('playtimePlanner.overview.suggestConfirmLabel', 'Suggest')}
        variant="primary"
      />
      <ConfirmationModal
        isOpen={showClearAllGamesConfirm}
        title={t('playtimePlanner.lineup.clearAllGamesConfirmTitle', 'Clear all games?')}
        message={t(
          'playtimePlanner.lineup.clearAllGamesConfirmMessage',
          "Empties every game's lineup and substitution schedule in this plan.",
        )}
        warningMessage={t(
          'playtimePlanner.lineup.clearAllGamesConfirmWarning',
          'After clearing, an Undo button shows for 10 seconds.',
        )}
        onConfirm={() => {
          setShowClearAllGamesConfirm(false);
          handleClearAllGames();
        }}
        onCancel={() => setShowClearAllGamesConfirm(false)}
        confirmLabel={t('playtimePlanner.lineup.clearAllGamesConfirmLabel', 'Clear')}
        variant="danger"
      />
      <ConfirmationModal
        isOpen={removeTarget !== null}
        title={t('playtimePlanner.players.removeConfirmTitle', 'Remove player?')}
        message={
          removeTarget && activePlan
            ? (() => {
                const impact = playerPlanImpact(activePlan, removeTarget.id);
                return t(
                  'playtimePlanner.players.removeConfirmMessage',
                  '{{name}} - starting spots: {{starting}}, planned subs: {{subs}}. The spots become empty and the subs are deleted.',
                  { name: removeTarget.name, starting: impact.startingCount, subs: impact.subCount },
                );
              })()
            : ''
        }
        onConfirm={() => {
          if (removeTarget) handleRemovePlanPlayer(removeTarget.id);
        }}
        onCancel={() => setRemoveQueue((q) => q.slice(1))}
        confirmLabel={t('playtimePlanner.players.removeAction', 'Remove')}
        variant="danger"
      />
      <ConfirmationModal
        isOpen={deleteTarget !== null}
        title={deleteTarget?.name ?? t('playtimePlanner.overview.confirmDeleteTitle', 'Delete plan?')}
        message={t('playtimePlanner.overview.confirmDelete', 'Delete this plan? This cannot be undone.')}
        onConfirm={() => void handleDeleteConfirmed()}
        onCancel={() => setDeleteTarget(null)}
        confirmLabel={t('common.delete', 'Delete')}
        variant="danger"
        isConfirming={isDeleting}
      />
      <ConfirmationModal
        isOpen={trimConfirm !== null}
        title={t('playtimePlanner.overview.trimConfirmTitle', 'Remove {{name}}?', { name: trimConfirm?.label ?? '' })}
        message={t(
          'playtimePlanner.overview.trimConfirmMessage',
          'Its lineup and substitutions are deleted. An Undo button then shows for 10 seconds.',
        )}
        onConfirm={() => {
          if (trimConfirm) performRemoveGame(trimConfirm.id);
        }}
        onCancel={() => setTrimConfirm(null)}
        confirmLabel={t('common.delete', 'Delete')}
        variant="danger"
      />
      <ConfirmationModal
        isOpen={bulkReapplyTarget !== null}
        title={t('playtimePlanner.overview.confirmReapplyTitle', 'Update linked games?')}
        message={
          bulkReapplyTarget
            ? t(
                'playtimePlanner.overview.confirmReapply',
                'Update {{count}} unplayed games created from "{{label}}" with the current plan?',
                { count: linkedCounts[bulkReapplyTarget.id] ?? 0, label: bulkReapplyTarget.label },
              )
            : ''
        }
        warningMessage={t(
          'playtimePlanner.overview.confirmReapplyWarning',
          'Their lineups, player selections and planned substitutions will be overwritten.',
        )}
        onConfirm={async () => {
          const game = bulkReapplyTarget;
          setBulkReapplyTarget(null);
          if (!game) return;
          setIsBulkReapplying(true);
          try {
            await handleReapplyLinkedGames(game);
          } finally {
            setIsBulkReapplying(false);
          }
        }}
        onCancel={() => setBulkReapplyTarget(null)}
        confirmLabel={t('playtimePlanner.overview.confirmReapplyLabel', 'Update')}
        variant="primary"
        isConfirming={isBulkReapplying}
      />
    </ModalContainer>
  );
};

export default PlaytimePlannerModal;
