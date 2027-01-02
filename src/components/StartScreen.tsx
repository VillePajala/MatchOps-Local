'use client';

import type { TFunction } from 'i18next';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppLanguage } from '@/hooks/useAppLanguage';
// Note: Do NOT import updateAppSettings here. StartScreen is for local mode,
// and calling updateAppSettings could cause DataStore conflicts when switching modes.
import { type SetupProgress } from '@/components/RecommendedSetupCard';
import type { HomeSummary } from '@/utils/homeSummary';
import { HomeDashboard, HomeTeamScopeSelect, HomeIcon, HOME_CARD, HOME_FOCUS, DayReportPromptRow } from '@/components/HomeDashboard';
import { HomeClubCard, HomeCompetitionsCard, HomeSeasonHero, HomeStatsEmpty, HomeStatsHero, HomeStatsLinks, HomeTeamsCard } from '@/components/HomeTabCards';
import { primaryButtonLargeStyle, subtextStyle } from '@/styles/modalStyles';
import BottomSheet from '@/components/BottomSheet';
import { EmptyCard, FailedCard } from '@/components/StateCards';
import { useDayReportPrompt } from '@/hooks/useDayReportPrompt';
import { useHomePlanPrompt } from '@/hooks/useHomePlanPrompt';
import { HomePlanCard, HomePlanRow } from '@/components/HomePlanPrompt';
import PlanDayReportLauncher from '@/components/PlanDayReportLauncher';
import PlannedMinutesModal, { plannedGamesText } from '@/components/PlannedMinutesModal';
import { usePlannedMinutesCount } from '@/hooks/usePlannedMinutes';
import { useDataStore } from '@/hooks/useDataStore';
import { useHorizontalSwipe } from '@/hooks/useHorizontalSwipe';
import { APP_VERSION } from '@/config/constants';
import { commonClubName } from '@/utils/homeTeamScope';
import { useAuth } from '@/contexts/AuthProvider';
import HomeBasic from '@/components/HomeBasic';
import { useNextGamePlan } from '@/hooks/useNextGamePlan';
import type { AppLayout } from '@/types/settings';
import { isAndroid } from '@/utils/platform';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  HiPlus,
  HiOutlineArrowTopRightOnSquare,
  HiOutlineChevronRight,
  HiOutlineUsers,
  HiOutlineUserGroup,
  HiOutlineArrowsRightLeft,
  HiOutlineClipboardDocumentList,
  HiOutlineBookOpen,
  HiOutlineAcademicCap,
  HiOutlineCalendarDays,
  HiOutlineClock,
  HiOutlineTrophy,
  HiOutlineChartBar,
  HiOutlineUserCircle,
  HiOutlineRectangleStack,
  HiOutlineFolderOpen,
  HiOutlineGlobeAlt,
  HiOutlineClipboard,
  HiOutlineCog6Tooth,
  HiOutlineArchiveBoxArrowDown,
  HiOutlineCloud,
  HiOutlineCloudArrowUp,
  HiOutlineQuestionMarkCircle,
  HiOutlineDocumentText,
  HiOutlineArrowRightStartOnRectangle,
  HiOutlinePlayCircle,
  HiOutlineBuildingOffice2,
} from 'react-icons/hi2';
import { TASO_URL } from '@/config/externalLinks';
import { useAccountFeatures } from '@/hooks/useAccountFeatures';
import { PLAYBOOK_FEATURE } from '@/playbook/feature';
import { TRAINING_FEATURE, isTrainingVisible } from '@/training/feature';
import { CLUB_LAYER_FEATURE } from '@/club/feature';
import ClubAdminEntry from '@/club/ClubAdminEntry';
import ClubJoinEntry from '@/club/ClubJoinEntry';
import ClubLinkTeamEntry from '@/club/ClubLinkTeamEntry';
import ClubInvitationsCard from '@/club/ClubInvitationsCard';
import ClubFixturesCard from '@/club/ClubFixturesCard';
import { useAdminClubs } from '@/club/useClubAccess';
import TrainingHomePanel, { TrainingPanelModal } from '@/training/TrainingHomePanel';
import BodyLayer from '@/training/BodyLayer';
import TreenitIntroSheet, { useTreenitIntro } from '@/training/TreenitIntroSheet';
import { HomeRunningPracticeChip, NextTrainingCard, TrainingWeekStrip } from '@/training/TrainingThisWeek';
import { AppRunBackGuard } from '@/training/PracticeHero';
import { lazyModal } from '@/components/lazyModal';
import FeatureVideoLink from '@/components/FeatureVideoLink';
import { HyphenatedText } from '@/components/HyphenatedText';

/**
 * Playbook (hidden behind the server-side playbook account flag): its own
 * chunk, fetched only when opened - kept out of the background warm-up so an
 * account without the flag never downloads it.
 */
const PlaybookLibrary = lazyModal(() => import('@/playbook/PlaybookLibrary'), { warm: false });

/**
 * HOME, S1 "SYKE REFINED" (owner-approved, phase 1 of 3). Colours and fonts
 * come from the role-named tokens in globals.css; the multi-layer surfaces
 * (s1-list, s1-primary, s1-ghost, s1-sheet, s1-tabbar) live there too.
 *
 * Rows are LIST ITEMS inside a group, not cards:
 *   HomeGroup + HomeRow  - navigation. One solid surface, hairline dividers
 *                          that start after the icon.
 *   cards (HomeDashboard) - information worth its own surface.
 *
 * One icon family (Heroicons outline), one size (22px), one colour (ink-2)
 * for every row; a real chevron for in-app destinations, the corner arrow for
 * external ones. Rows are at least 56px tall with 16px labels.
 */

/** Vertical rhythm between blocks (the mock's 14px). */
const STACK = 'flex flex-col gap-3.5';

const ROW_BASE =
  'group/row relative w-full flex items-stretch gap-3.5 pl-4 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action first:rounded-t-[22px] last:rounded-b-[22px]';
const ROW_ON = 'hover:bg-white/[0.04] active:bg-white/[0.06]';
const ROW_OFF = 'opacity-40 cursor-not-allowed';
/** The row's text area carries the divider, so it starts after the icon. A
 *  minimum height plus padding, not a fixed height: a label that wraps to two
 *  lines gets room instead of touching the dividers. */
const ROW_RULE = 'flex min-h-14 flex-1 min-w-0 items-center gap-3 py-2.5 pr-4 border-t border-hairline group-first/row:border-transparent';
const ROW_ICON = 'w-[22px] h-[22px] flex-shrink-0 self-center text-ink-2';
// Labels wrap rather than truncate: "Taso - kokoonpanot ja tulokset" lost its last word at 16px.
const ROW_LABEL = 'flex-1 min-w-0 hyphens-auto break-words text-left text-base font-semibold leading-snug text-ink';
/** Counts are numerals: Barlow Condensed italic, like every number on Home. */
const ROW_COUNT = 'flex-shrink-0 pr-[2px] font-display text-lg font-bold italic leading-none tabular-nums text-ink-2';
const ROW_CHEVRON = <HiOutlineChevronRight className="w-4 h-4 flex-shrink-0 text-ink-3" aria-hidden="true" />;
/** A row whose tap adds the first one: a plus, not a chevron. */
const ROW_ADD = <HomeIcon name="plus" className="h-[18px] w-[18px] flex-shrink-0 text-ink-3" strokeWidth={2} />;
const ROW_EXTERNAL = <HiOutlineArrowTopRightOnSquare className="w-[18px] h-[18px] flex-shrink-0 text-ink-3" aria-hidden="true" />;

/** Rows with their icon on a round plate, and a little taller (the Seura, Kilpailut and Tilastot tabs). */
const RowDiscs = React.createContext(false);

/** The container that makes a run of rows one object instead of several. */
const HomeGroup: React.FC<{ children: React.ReactNode; discs?: boolean }> = ({ children, discs = false }) => (
  <RowDiscs.Provider value={discs}>
    <div className={`${HOME_CARD} flex flex-col`}>
      {children}
    </div>
  </RowDiscs.Provider>
);

/** A row's leading icon, as its group draws it. */
const HomeRowIcon: React.FC<{ icon: RowIcon }> = ({ icon: Icon }) =>
  React.useContext(RowDiscs) ? (
    <span className="s1-disc my-3 -mx-1 self-center" aria-hidden="true"><Icon className="h-[21px] w-[21px]" /></span>
  ) : (
    <Icon className={ROW_ICON} aria-hidden="true" />
  );

type RowIcon = React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

const HomeRow: React.FC<{
  icon: RowIcon;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
  /** Trailing element: a chevron by default, or a custom node (a step badge). */
  trailing?: React.ReactNode;
  /** How many of the thing the row opens (shown before the chevron). Omit while unknown. */
  count?: number;
  /** One short line under the label saying what is behind the row. */
  subtitle?: string;
}> = ({ icon, label, onClick, disabled, testId, trailing, count, subtitle }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    data-testid={testId}
    className={`${ROW_BASE} ${disabled ? ROW_OFF : ROW_ON}`}
  >
    <HomeRowIcon icon={icon} />
    <span className={ROW_RULE}>
      {subtitle ? (
        <span className="min-w-0 flex-1">
          <span className="block hyphens-auto break-words text-base font-semibold leading-snug text-ink"><HyphenatedText text={label} /></span>
          <span className="block break-words text-[13px] leading-tight text-ink-3">{subtitle}</span>
        </span>
      ) : (
        <span className={ROW_LABEL}><HyphenatedText text={label} /></span>
      )}
      {count !== undefined && <span className={ROW_COUNT}>{count}</span>}
      {trailing ?? ROW_CHEVRON}
    </span>
  </button>
);

/** Same row, for a destination outside the app. The corner icon is honest. */
const HomeLinkRow: React.FC<{ icon: RowIcon; label: string; subtitle?: string; href: string }> = ({ icon, label, subtitle, href }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={`${ROW_BASE} ${ROW_ON}`}>
    <HomeRowIcon icon={icon} />
    <span className={ROW_RULE}>
      {subtitle ? (
        <span className="min-w-0 flex-1">
          <span className="block hyphens-auto break-words text-base font-semibold leading-snug text-ink"><HyphenatedText text={label} /></span>
          <span className="block break-words text-[13px] leading-tight text-ink-3">{subtitle}</span>
        </span>
      ) : (
        <span className={ROW_LABEL}><HyphenatedText text={label} /></span>
      )}
      {ROW_EXTERNAL}
    </span>
  </a>
);

/**
 * Tilastot's row to "Suunnitellut peliajat". Its own component: the plans are
 * read only while the tab is open. Always there, also with nothing to count
 * yet (the page then says how the list fills).
 */
const PlannedMinutesHomeRow: React.FC<{
  /** The tab's team choice: a team id, 'legacy' or 'all'. */
  teamScope: string;
  teams: ReadonlyArray<{ id: string; label: string }>;
  refreshKey: unknown;
  onOpen: (teamId: string | undefined) => void;
  t: TFunction;
}> = ({ teamScope, teams, refreshKey, onOpen, t }) => {
  const { userId } = useDataStore();
  const asked = teamScope === 'all' ? undefined : teamScope;
  const counted = usePlannedMinutesCount(userId, asked, refreshKey);
  // "All teams" opens on one team: say which.
  const team = !asked && teams.length > 1 ? teams.find((option) => option.id === counted?.teamId)?.label : undefined;
  return (
    <HomeRow
      icon={HiOutlineClock}
      label={t('plannedMinutes.title', 'Planned playing time')}
      subtitle={
        counted && counted.matchCount > 0
          ? [team, plannedGamesText(counted, t)].filter(Boolean).join(' · ')
          : undefined
      }
      onClick={() => onOpen(asked)}
      testId="home-planned-minutes"
    />
  );
};

/** The amber primary pill (the one "press this" on a screen). */
const PRIMARY_BTN = `${primaryButtonLargeStyle} w-full`;
/** The outline secondary pill. */
const GHOST_BTN = `s1-ghost flex h-12 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-semibold text-ink transition-colors ${HOME_FOCUS}`;

/** A row in a bottom sheet: same group/row grammar - and the same line icons - as the Home tabs. */
const SHEET_ROW = `${ROW_BASE} ${ROW_ON} pl-4`;
const SHEET_ROW_RULE = ROW_RULE;

/** Step badge on an onboarding row. */
const StepBadge: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="flex-shrink-0 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-semibold text-ink-2">{children}</span>
);

type HomeTabId = 'games' | 'training' | 'team' | 'seasons' | 'stats';
/** The tab bar's order, which swiping follows. */
const HOME_TAB_ORDER: HomeTabId[] = ['games', 'team', 'seasons', 'stats'];
/**
 * With the training account flag on (training-planner-plan.md Q1): a fifth tab
 * after Pelit - Pelit · Treenit · Seura · Kilpailut · Tilastot.
 */
const HOME_TAB_ORDER_WITH_TRAINING: HomeTabId[] = ['games', 'training', 'team', 'seasons', 'stats'];
/** Set (this device) once the coach has opened Treenit: the tab's "Uusi" badge goes away. */
const TRAINING_SEEN_KEY = 'matchops.training.tabSeen';
// The "seen" mark as a tiny external store (read during render, no effect): storage
// is the truth; `seenThisVisit` covers a device whose storage refuses the write.
let seenThisVisit = false;
const trainingSeenListeners = new Set<() => void>();
const readTrainingSeen = (): boolean => {
  if (seenThisVisit) return true;
  try {
    return window.localStorage.getItem(TRAINING_SEEN_KEY) === '1';
  } catch {
    return true; // Storage refused: no badge.
  }
};
const subscribeTrainingSeen = (listener: () => void) => {
  trainingSeenListeners.add(listener);
  return () => {
    trainingSeenListeners.delete(listener);
  };
};
/** The coach opened Treenit (the tab, a swipe to it, or the basic layout's row). */
function markTrainingSeen(): void {
  if (readTrainingSeen()) return;
  try {
    window.localStorage.setItem(TRAINING_SEEN_KEY, '1');
  } catch {
    // Storage refused: the badge is gone for this visit.
    seenThisVisit = true;
  }
  trainingSeenListeners.forEach((listener) => listener());
}

interface StartScreenProps {
  onLoadGame: () => void;
  /** Stats tab: "Täydennä pelaajan tilastoja", the player-stats additions modal with the player picked first. */
  onAddExternalGame?: () => void;
  onResumeGame?: () => void;
  /** Persists this match's own arrival buffer / measured drive time. */
  onAdjustTravel?: (id: string, next: { arrivalBufferMinutes?: number; travelMinutes?: number }) => void;
  onGetStarted: () => void;
  /** New Game row: opens the lifted NewGameSetup in place (L.3b). Falls back
   *  to onGetStarted (the old enter-the-workspace behavior) when absent. */
  onNewGame?: () => void;
  onViewStats: () => void;
  /** Stats panel rows mirror the aggregate tabs (W8): open club stats on one. */
  onViewStatsTab?: (tab: 'season' | 'tournament' | 'overall' | 'player') => void;
  /** Tilastot's "Joukkueet" rows: that team's stats ('' = games naming no team). */
  onViewTeamStats?: (teamId: string) => void;
  /** A league or tournament on Kilpailut: its own stats. */
  onViewCompetitionStats?: (kind: 'season' | 'tournament', id: string) => void;
  /** Kilpailut's "Sarjat / Turnaukset" rows with none yet: the add sheet. */
  onAddCompetition?: (kind: 'season' | 'tournament') => void;
  /** Gear sheet: direct sign out (cloud mode only). */
  onSignOut?: () => void;
  onOpenSettings: () => void;
  /** Home tab: master roster / teams / personnel (opens the existing modal). */
  onManageRoster?: () => void;
  /** Home tab: seasons & tournaments (opens the existing modal). */
  onManageSeasons?: () => void;
  /** Teams the coach can scope Home to, and the current choice. */
  teamScopeOptions?: Array<{ id: string; label: string; color?: string }>;
  teamScope?: string;
  onTeamScopeChange?: (scope: string) => void;
  onManageTournaments?: () => void;
  /** Front-page entry: open the Playing-Time Planner. */
  onOpenPlanner?: () => void;
  /** Team panel: teams manager (opens the existing modal). */
  onManageTeams?: () => void;
  /** Team panel: personnel manager (opens the existing modal). */
  onManagePersonnel?: () => void;
  /** Team panel: warmup/training resources (opens the existing modal). */
  onOpenTraining?: () => void;
  /** Gear sheet: settings straight onto the Backup & Restore tab. */
  onOpenBackup?: () => void;
  /** Gear sheet: settings straight onto the cloud Account tab (cloud mode). */
  onOpenAccount?: () => void;
  /** Gear sheet: the rules directory. */
  onOpenRules?: () => void;
  /** Gear sheet: the in-app "How it works" guide. */
  onOpenGuide?: () => void;
  /** Called on Android to enable cloud sync (shows upgrade modal if not premium) */
  onEnableCloudSync?: () => void;
  /** Called on desktop for existing subscribers to sign in (bypasses premium check) */
  onSignInExistingSubscriber?: () => void;
  /** Called to navigate back to the welcome/setup screen */
  onShowWelcome?: () => void;
  canResume?: boolean;
  hasSavedGames?: boolean;
  /**
   * Whether an empty Home is a fact. 'loading': the account's data is still
   * arriving. 'unknown': the cloud could not be asked yet (Home's own notice
   * says so). 'failed': this device's data could not be read. Only 'ready' may
   * say "nothing yet".
   */
  homeDataStatus?: 'ready' | 'loading' | 'unknown' | 'failed';
  isFirstTimeUser?: boolean;
  isCloudAvailable?: boolean;
  /** Completion signals for the recommended full-setup workflow card. */
  setupProgress?: SetupProgress;
  /** Computed Pelit-tab dashboard data (resume, Vuosi record, recent games). */
  homeSummary?: HomeSummary | null;
  /** Tilastot tab only: the same summary narrowed to the chosen team. */
  homeStatsSummary?: HomeSummary | null;
  /** Recent-strip deep-link: open a specific saved game by id. */
  onOpenGameById?: (id: string) => void;
  /**
   * Which layout Home renders (Onboarding v3): 'basic' (Kevennetty näkymä, no tab
   * bar), 'full' (the tabbed Home), or 'loading' while the account's setting is
   * not known yet - then the body stays empty rather than flash either one.
   */
  appLayout?: AppLayout | 'loading';
  /** "Vaihda koko näkymään" at the bottom of the basic Home. */
  onSwitchToFullLayout?: () => void;
  /** "Ketkä ovat paikalla?" for a game ('start' opens the game afterwards). */
  onOpenAttendance?: (gameId: string, mode: 'save' | 'start') => void;
  /** "Näytä suunnitelma" for a one-game plan: the compact plan screen. */
  onShowPlan?: (planId: string, gameId: string) => void;
  /** "Näytä suunnitelma" for a game of a multi-game plan: the planner on that game. */
  onOpenPlannerAt?: (planId: string, planGameId: string) => void;
  /**
   * Home's plan card / row "Luo ottelut": the planner on that plan, on the
   * Pelit tab, with the "Luo ottelut" sheet open.
   */
  onCreatePlanMatches?: (planId: string, planGameId: string) => void;
  /** Basic Home: "Poista" on a past game that never started (R2). */
  onDeleteGame?: (gameId: string) => Promise<boolean>;
  /** Basic Home: "Suunnittele kokoonpano" for a next match without a plan. */
  onPlanGame?: (gameId: string) => void;
  /** Basic Home: "Kirjaa tulos" - the after-record finish mode for a past match. */
  onRecordResult?: (gameId: string) => void;
  /** Basic Home: "Päätä ottelu" on a past match left unfinished. */
  onEndMatch?: (gameId: string) => Promise<boolean>;
  /** Basic Home: "Jaa otteluraportti" on the ended-match card. */
  onShareReport?: (gameId: string) => void;
  /** The one inline card at the bottom of Home (the marketing-consent card), both layouts. */
  homeInlineCard?: React.ReactNode;
  /** Home's notices (HomeNotices), between the header and the content. */
  notices?: React.ReactNode;
  /** Basic Home: "Lisää pelaajat" with no players yet (R12). */
  onAddPlayers?: (names: string[]) => Promise<number>;
}

const StartScreen: React.FC<StartScreenProps> = ({
  onLoadGame,
  onAddExternalGame,
  onResumeGame,
  onAdjustTravel,
  onGetStarted,
  onNewGame,
  onViewStats,
  onViewStatsTab,
  onViewTeamStats,
  onViewCompetitionStats,
  onAddCompetition,
  onSignOut,
  onOpenSettings,
  onManageRoster,
  teamScopeOptions,
  teamScope,
  onTeamScopeChange,
  onManageSeasons,
  onManageTournaments,
  onOpenPlanner,
  onManageTeams,
  onManagePersonnel,
  onOpenTraining,
  onOpenBackup,
  onOpenAccount,
  onOpenRules,
  onOpenGuide,
  onEnableCloudSync,
  onSignInExistingSubscriber,
  onShowWelcome,
  canResume = false,
  hasSavedGames = false,
  homeDataStatus = 'ready',
  isFirstTimeUser = false,
  isCloudAvailable = false,
  setupProgress,
  homeSummary,
  homeStatsSummary,
  onOpenGameById,
  appLayout = 'full',
  onSwitchToFullLayout,
  onOpenAttendance,
  onShowPlan,
  onOpenPlannerAt,
  onCreatePlanMatches,
  onDeleteGame,
  onPlanGame,
  onRecordResult,
  onEndMatch,
  onShareReport,
  homeInlineCard,
  notices,
  onAddPlayers,
}) => {
  const { t } = useTranslation();
  const { hasFeature } = useAccountFeatures();
  const playbookOn = hasFeature(PLAYBOOK_FEATURE);
  // Training planner (Treenit tab, owner 2026-12-05): a fifth Home tab. Released to
  // everyone 2026-12-09 (TRAINING_FOR_EVERYONE, src/training/feature.ts - the one
  // rollback switch; with it off only the account flag shows the tab).
  const trainingOn = isTrainingVisible(hasFeature(TRAINING_FEATURE));
  // The basic layout's Treenit (no tab bar there): the panel in a full-screen modal.
  const [basicTrainingOpen, setBasicTrainingOpen] = useState(false);
  // "Uusi" on the Treenit tab until the coach first opens Treenit (this device).
  // The server render counts as seen, so it never shows a badge the client drops.
  const trainingSeen = useSyncExternalStore(subscribeTrainingSeen, readTrainingSeen, () => true);
  // "Uutta: Treenit" (r25): once per device for an existing coach, on Home at a calm moment.
  const treenitIntro = useTreenitIntro(trainingOn);
  // Club layer (club_layer flag): "Seuran hallinta" on the Seura tab for club users.
  const clubLayerOn = hasFeature(CLUB_LAYER_FEATURE);
  // Is the account a club user of any club? (Empty without the flag: no fetch.)
  const isClubUser = useAdminClubs().length > 0;
  const tabOrder = trainingOn ? HOME_TAB_ORDER_WITH_TRAINING : HOME_TAB_ORDER;
  const [playbookOpen, setPlaybookOpen] = useState(false);
  // Dashboard is the default view, but it only renders once there are games to
  // summarise - a brand-new coach (no games yet) still gets the simple launcher.
  // The full layout always shows the dashboard once there are games: the old
  // compact launcher ("Etusivun kortit: tiivis") was retired 2026-11-19 - the
  // basic layout (Kevennetty näkymä) now serves coaches who want a simpler Home.
  const dashboardOn = !isFirstTimeUser && hasSavedGames;
  // Entity counts on the Club / Competitions rows - only once the enriched
  // summary has loaded, so a still-loading 0 never reads as "you have none".
  const counts = homeSummary?.countsReady ? homeSummary.counts : undefined;
  // Kilpailut's rows: club-wide, like its season hero. Undefined until loaded.
  const competitions = homeSummary?.competitions;
  // Tilastot reads the team-scoped copy of the summary.
  const statsSummary = homeStatsSummary ?? homeSummary;
  // Its record and goal-difference tiles open overall stats; a "Joukkueet"
  // row opens overall stats filtered to that team.
  const openOverall = onViewStatsTab ? () => onViewStatsTab('overall') : onViewStats;
  // Club card title: the app has no club-name field, so it shows a club name
  // only when every team's name starts with the same one ("Kotkat P12",
  // "Kotkat T11" -> "Kotkat"); otherwise the neutral "Seura".
  const clubName = commonClubName((teamScopeOptions ?? []).map((o) => o.label));
  // "Täydennä pelaajan tilastoja" on the Tilastot tab, null without a handler.
  const externalGameRow = onAddExternalGame ? (
    <HomeRow
      icon={HiOutlineGlobeAlt}
      label={t('startScreen.addExternalGame', 'Add to player stats')}
      onClick={onAddExternalGame}
      testId="home-add-external-game"
    />
  ) : null;
  /** Loading or failed, in place of an empty card; null when Home's data is known (or its notice speaks). */
  const homeDataState =
    homeDataStatus === 'loading' ? (
      <p className={`${subtextStyle} px-1 text-center`} role="status">{t('common.loading', 'Loading...')}</p>
    ) : homeDataStatus === 'failed' ? (
      <FailedCard
        title={t('startScreen.loadFailed', 'Could not load your data')}
        body={t('startScreen.loadFailedHint', 'Close the app and open it again.')}
        testId="home-load-error"
      />
    ) : null;
  const noCompetitionsYet =
    homeDataStatus === 'ready' && !!homeSummary?.countsReady && homeSummary.counts.seasons === 0 && homeSummary.counts.tournaments === 0;
  // With nothing to resume, "New Game" is the day-one hero: it's the single
  // action a new coach needs (players are added inside the new-game flow). When
  // there's a game to resume, Continue is the hero and New Game steps back to a row.
  const newGamePrimary = !canResume && !dashboardOn;

  // Onboarding v2 (PR 20): pre-first-game composition. Until the first game
  // exists, the Pelit page itself is the checklist - the HERO is the next
  // missing step (players -> team -> game) and the other steps stay visible as
  // ordered rows (reorder, never hide - owner decision). Once a game exists
  // (or one is resumable) the screen returns to its normal shape for good.
  // A failed read of this device is not a new coach: the Games tab then says so
  // instead of offering the first steps (or a new game over data it cannot see).
  const gamesUnknown = homeDataStatus === 'failed' && !hasSavedGames && !canResume;
  const composeOnboarding = !!setupProgress && !hasSavedGames && !canResume && !gamesUnknown;
  const heroStep: 'players' | 'team' | 'game' | null = !composeOnboarding
    ? null
    : !setupProgress.players
      ? 'players'
      : !setupProgress.team
        ? 'team'
        : 'game';
  const { user, mode } = useAuth();
  const isBasic = appLayout === 'basic';
  /** The full layout with the Treenit tab: five tabs share the bar. */
  const fiveTabs = !isBasic && trainingOn;
  const layoutKnown = appLayout !== 'loading';
  // The app language (shared with every other language control; hydration-safe).
  const [language, changeLanguage] = useAppLanguage();
  // The full layout's next-match card: "Näytä suunnitelma" / "Jaa" when the
  // game has a plan - the same lookup and actions as the basic card. Only in
  // the full layout (HomeBasic runs its own) and only with the dashboard on.
  const fullNextPlan = useNextGamePlan({
    game: layoutKnown && !isBasic && dashboardOn ? homeSummary?.upcoming : undefined,
    refreshKey: homeSummary,
    onShowPlan,
    onOpenPlannerAt,
    locale: language,
    t,
  });
  // "<plan> valmis · Tee raportti": a played day whose report is not written
  // yet (both layouts). A save re-runs the lookup so the row goes away.
  const [dayReportRefresh, setDayReportRefresh] = useState(0);
  const dayReportRefreshKey = useMemo(() => ({ homeSummary, dayReportRefresh }), [homeSummary, dayReportRefresh]);
  const dayReportPrompt = useDayReportPrompt(layoutKnown, dayReportRefreshKey);
  const [dayReportPlanId, setDayReportPlanId] = useState<string | null>(null);
  /** "Suunnitellut peliajat", opened from Tilastot. */
  const [plannedMinutes, setPlannedMinutes] = useState<{ teamId?: string } | null>(null);
  const { userId } = useDataStore();
  // A recent plan whose counted games are not all matches yet (both layouts).
  const homePlan = useHomePlanPrompt(layoutKnown && !!onCreatePlanMatches, homeSummary);
  const homePlanPrompt = homePlan.prompt;
  const homePlanCard = homePlanPrompt && onCreatePlanMatches ? (
    <HomePlanCard
      prompt={homePlanPrompt}
      onCreate={() => onCreatePlanMatches(homePlanPrompt.planId, homePlanPrompt.firstMissingGameId)}
      onEdit={() => onOpenPlannerAt?.(homePlanPrompt.planId, homePlanPrompt.firstMissingGameId)}
      onHide={homePlan.hide}
      t={t}
    />
  ) : null;
  const homePlanRow = homePlanPrompt && onCreatePlanMatches ? (
    <HomePlanRow
      prompt={homePlanPrompt}
      onCreate={() => onCreatePlanMatches(homePlanPrompt.planId, homePlanPrompt.firstMissingGameId)}
      t={t}
    />
  ) : null;
  const dayReportRow = dayReportPrompt ? (
    <DayReportPromptRow
      planName={dayReportPrompt.planName}
      onOpen={() => setDayReportPlanId(dayReportPrompt.planId)}
      t={t}
    />
  ) : null;
  // Which Home panel the body shows (restructure 1.3b): the tabs became REAL
  // tabs - Games (front page) and Team (club entry rows) switch panels here;
  // Seasons/Stats stay one-tap openers for their single-purpose scopes.
  const [selectedTab, setActiveTab] = useState<HomeTabId>('games');
  // The training flag can be withdrawn while its tab is open (flags refresh on
  // resume): the front page shows instead of a tab that is gone.
  const activeTab: HomeTabId = selectedTab === 'training' && !trainingOn ? 'games' : selectedTab;
  // Club users ALWAYS get the Seura tab (owner, 2026-12-04), also in the basic
  // layout: there a two-tab bar (Pelit · Seura) is added; Pelit is the basic
  // body as before. Ordinary coaches' basic layout is unchanged (no tab bar).
  const basicClubTabs = isBasic && clubLayerOn && isClubUser;
  // Club layer part 4: the coach's club team fixtures from Taso, on the games
  // view of both layouts (renders nothing without a coached club team).
  const clubFixtures = clubLayerOn ? <ClubFixturesCard onOpenGame={onOpenGameById} locale={language} /> : null;
  const shownTab: HomeTabId = isBasic ? (basicClubTabs && activeTab === 'team' ? 'team' : 'games') : activeTab;
  const showBasicBody = isBasic && shownTab !== 'team';
  // "Uusi" goes once Treenit is shown in the full layout, however the coach got
  // there: a tap on the tab or a swipe to it (the basic layout's row marks it itself).
  const trainingShown = layoutKnown && shownTab === 'training';
  useEffect(() => {
    if (trainingShown) markTrainingSeen();
  }, [trainingShown]);
  // Which way the last SWIPE moved, for the content's slide-in (null after a
  // tab tap: a tap needs no motion to explain it). Reduced motion: none.
  const [slideDir, setSlideDir] = useState<'fwd' | 'back' | null>(null);
  // Owner D2: the app-wide back guard brings the Treenit panel into view to reopen the run view.
  const reopenRunView = useCallback(() => {
    if (isBasic) {
      setBasicTrainingOpen(true);
    } else {
      setSlideDir(null);
      setActiveTab('training');
    }
  }, [isBasic]);
  // Gear sheet (restructure PR 1.4): the app/account bucket. Everything
  // device- or account-scoped lives here, off the front page.
  const [showGearSheet, setShowGearSheet] = useState(false);
  // Final review S1: a hardware back closes the sheet instead of leaving the app.
  const closeGearSheet = useCallback(() => setShowGearSheet(false), []);
  useModalHardwareBack(showGearSheet, closeGearSheet);

  const isCloudMode = mode === 'cloud' && user;

  /**
   * Switching the language is an ACTION, not a state sync.
   *
   * This used to be an effect keyed on `language`, and that effect fed a loop
   * the owner hit in production: this component's `language` starts at 'fi'
   * (the SSR-safe default above), so on every mount the effect fired
   * changeLanguage('fi') with the pre-adopt value still in its closure - which
   * silently reverted the coach's choice and emitted `languageChanged`. That
   * event rebuilds `t`, which rebuilds applyTeamScope -> checkAppState in
   * page.tsx, which re-runs the app-state check, which unmounts this screen
   * behind a loading gate. Remounting fired the effect again. Home flickered
   * between fi and en, re-reading the roster and every saved game each pass.
   *
   * Doing the work in the click handler makes that structurally impossible:
   * nothing changes the language unless a coach asked for it.
   */
  const handleChangeLanguage = changeLanguage;

  // Onboarding step rows (pre-first-game composition): which pending steps
  // stay visible as rows below the hero step.
  const showPlayersStep = heroStep !== 'players' && !setupProgress?.players;
  const showTeamStep = heroStep !== 'team' && !setupProgress?.team;
  const showGameStep = heroStep !== 'game';
  // OPTIONAL steps (owner, setup audit 2026-11-29): a league / tournament and a
  // match plan. Shown under the required ones while composing, marked
  // optional, and never part of "done" - the checklist still ends with the
  // first game. Each disappears into the done line once it exists.
  const showCompetitionStep = composeOnboarding && !setupProgress?.competition && !!onAddCompetition;
  const showPlanStep = composeOnboarding && !setupProgress?.plan && !!onOpenPlanner;
  // The side rows: all of them once a game exists; while composing only the
  // planner, and only after the plan step is done (it IS the planner entry).
  const showPlannerRow = !!onOpenPlanner && !showPlanStep;
  const showSideGroup = !composeOnboarding || showPlannerRow;

  /**
   * New Game in the outline style, for when something else is the hero. Its
   * "+" is neutral (owner, 2026-11-19): amber is the screen's one primary
   * action, and this is not it.
   */
  const newGameGhost = (
    <button
      type="button"
      onClick={onNewGame ?? onGetStarted}
      data-testid="tour-new-game"
      className={`${GHOST_BTN} w-full`}
    >
      <HomeIcon name="plus" className="h-5 w-5 text-ink-2" strokeWidth={2.2} />
      <span className="truncate">{t('startScreen.newGame', 'New Game')}</span>
    </button>
  );

  const tabs: Array<{ id: HomeTabId; label: string; testId?: string; badge?: string }> = [
    { id: 'games', label: t('startScreen.tabGames', 'Games'), testId: 'tour-tab-games' },
    ...(trainingOn
      ? [{
          id: 'training' as const,
          label: t('startScreen.tabTraining', 'Training'),
          testId: 'home-tab-training',
          badge: trainingSeen ? undefined : t('startScreen.newBadge', 'New'),
        }]
      : []),
    { id: 'team', label: t('startScreen.tabTeam', 'Club'), testId: 'tour-tab-club' },
    // 3.1b (owner feedback 2026-07-17): Kaudet & Tilastot are REAL tabs - same
    // panel-switching behavior as the first two. A tab that popped a modal
    // directly broke the tab contract.
    { id: 'seasons', label: t('startScreen.tabSeasons', 'Competitions') },
    { id: 'stats', label: t('startScreen.tabStats', 'Stats') },
  ];

  // Swiping the tab content moves to the next / previous tab (full layout
  // only; the ends do not wrap). See useHorizontalSwipe for what it ignores.
  const stepTab = useCallback((step: 1 | -1) => {
    const next = tabOrder[tabOrder.indexOf(activeTab) + step];
    if (!next) return;
    setSlideDir(step === 1 ? 'fwd' : 'back');
    setActiveTab(next);
  }, [activeTab, tabOrder]);
  const swipe = useHorizontalSwipe({
    enabled: layoutKnown && !isBasic,
    onSwipeLeft: () => stepTab(1),
    onSwipeRight: () => stepTab(-1),
  });

  // A new tab opens at its top (Treenit review U14): the scroll offset of the
  // tab before used to carry over, hiding e.g. the training row on Pelit.
  const contentRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [shownTab]);

  return (
    <div className="s1-canvas relative flex flex-col h-screen h-[100dvh] overflow-hidden font-ui text-ink antialiased">

      {/* === TOP BAR: wordmark left; language + gear right. The Welcome
          back-link (local mode) sits before the wordmark as a back chevron. === */}
      <header className="relative z-10 flex flex-shrink-0 items-center justify-between gap-2 pl-5 pr-4 pb-3 pt-[max(16px,env(safe-area-inset-top))]">
        <div className="flex min-w-0 items-center gap-2">
          {!isCloudMode && onShowWelcome && (
            <button
              type="button"
              onClick={onShowWelcome}
              aria-label={t('startScreen.welcomeScreen', 'Welcome')}
              title={t('startScreen.welcomeScreen', 'Welcome')}
              className={`s1-raised -ml-1 grid h-11 w-11 flex-shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:text-ink ${HOME_FOCUS}`}
            >
              <HomeIcon name="back" className="h-5 w-5" strokeWidth={2} />
            </button>
          )}
          <h1 className="truncate font-[family-name:var(--font-rajdhani)] text-[28px] tight:text-[min(28px,5.6vw)] font-bold leading-none tracking-[0.01em] text-action">
            MatchOps
          </h1>
        </div>

        <div className="flex flex-shrink-0 items-center gap-2">
          {/* Compact in width, but each button is the full 44px tall touch
              target; the lifted pill inside it is only the visual. */}
          <div className="s1-raised flex h-11 rounded-full px-0.5 text-[13px] font-bold tracking-[0.06em]">
            {(['en', 'fi'] as const).map((lng) => (
              <button
                key={lng}
                type="button"
                onClick={() => handleChangeLanguage(lng)}
                aria-pressed={language === lng}
                className="group grid h-11 min-w-10 place-items-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
              >
                <span
                  className={`grid h-9 min-w-9 place-items-center rounded-full px-1.5 transition-colors ${
                    language === lng ? 's1-seg-on text-ink' : 'text-ink-3 group-hover:text-ink-2'
                  }`}
                >
                  {lng.toUpperCase()}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowGearSheet(true)}
            aria-label={t('startScreen.appSettings', 'Settings')}
            className={`s1-raised grid h-11 w-11 place-items-center rounded-full text-ink-2 transition-colors hover:text-ink ${HOME_FOCUS}`}
          >
            <HomeIcon name="gear" className="h-5 w-5" strokeWidth={1.6} />
          </button>
        </div>
      </header>

      {notices}

      {/* === MAIN CONTENT === Scrolls when content exceeds the viewport, so
          the lower rows are never clipped; the tab bar below stays put.
          min-h-0 lets the flex child actually shrink to enable it. */}
      {/* Content fades out under the top bar instead of being cut by a hard edge. */}
      <main
        className="relative z-10 flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 pt-3 pb-5 [mask-image:linear-gradient(to_bottom,transparent_0,black_14px)]"
        data-testid="home-tab-content"
        ref={contentRef}
        {...swipe}
      >
        {/* Keyed by tab so a swipe's slide-in replays on every change. */}
        <div
          key={isBasic ? `basic-${shownTab}` : activeTab}
          className={`mx-auto w-full max-w-md ${STACK} ${showBasicBody ? 'min-h-full' : ''} ${
            slideDir === 'fwd' ? 'planner-slide-fwd' : slideDir === 'back' ? 'planner-slide-back' : ''
          }`}
        >
          {/* Club layer: invitations to club teams addressed to this account
              (plan 3.2), in both layouts so a coach sees them on sign-in. */}
          {layoutKnown && clubLayerOn && <ClubInvitationsCard />}
          {!layoutKnown ? null : showBasicBody ? (
            /* Kevennetty näkymä (Onboarding v3): its own body, no tab bar. */
            <HomeBasic
              summary={homeSummary}
              onOpenGame={(id) => onOpenGameById?.(id)}
              onResumeGame={onResumeGame}
              onNewGame={onNewGame ?? onGetStarted}
              onOpenAttendance={onOpenAttendance}
              onShowPlan={onShowPlan}
              onOpenPlannerAt={onOpenPlannerAt}
              // The team row is the player list in the basic layout (R4).
              onOpenPlayers={onManageRoster ?? onManageTeams}
              onLoadGame={onLoadGame}
              onDeleteGame={onDeleteGame}
              onPlanGame={onPlanGame}
              onRecordResult={onRecordResult}
              onEndMatch={onEndMatch}
              onShareReport={onShareReport}
              inlineCard={homeInlineCard}
              failedCard={homeDataStatus === 'failed' ? homeDataState : null}
              onAddPlayers={onAddPlayers}
              onViewStats={onViewStatsTab ? () => onViewStatsTab('overall') : onViewStats}
              onSwitchToFull={onSwitchToFullLayout}
              planCard={homePlanCard}
              planRow={homePlanRow}
              dayReportPrompt={
                dayReportRow || clubFixtures ? (
                  <>
                    {dayReportRow}
                    {clubFixtures}
                  </>
                ) : null
              }
              // Light version of the training planner (plan Q2): the next training,
              // and the "Treenit" row into the whole planner (release review U1).
              nextTraining={trainingOn ? <NextTrainingCard t={t} locale={language} /> : null}
              onOpenTraining={
                trainingOn
                  ? () => {
                      setBasicTrainingOpen(true);
                      markTrainingSeen();
                    }
                  : undefined
              }
              // The basic layout has no tab bar: "Uusi" is on its Treenit row instead.
              trainingBadge={trainingSeen ? undefined : t('startScreen.newBadge', 'New')}
              locale={language}
              t={t}
            />
          ) : (<>

          {/* Tagline - the simple launcher only (the dashboard leads with its
              card; the onboarding composition needs the room). */}
          {activeTab === 'games' && !dashboardOn && !composeOnboarding && !gamesUnknown && (
            <p className="px-1 pt-4 pb-1 font-display text-[clamp(28px,8.5vw,34px)] font-bold leading-none tracking-[0.005em] text-ink">
              {t('startScreen.tagline', 'Plan · Track · Discover')}
            </p>
          )}

          {activeTab === 'training' ? (
            /* Training panel (Harjoitukset, behind the training flag). */
            <TrainingHomePanel t={t} locale={language} onOpenWarmup={onOpenTraining} onOpenGame={onOpenGameById} />
          ) : activeTab === 'team' ? (
            /* Club panel: the club card (owner's pick "A · Seurakortti",
               2026-11-19) - its three counts open the players / teams /
               personnel managers - then the coaching material. Every entry
               opens the EXISTING modal (strangler). */
            <>
              {/* Club users (club_layer flag): their club's management view.
                  Renders nothing for an account that is not a club user. */}
              {clubLayerOn && (
                <ClubAdminEntry>
                  {(items) => (
                    <>
                      <p className="px-1 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3">
                        {t('clubAdmin.sectionLabel', 'Club user')}
                      </p>
                      <HomeGroup>
                        {items.map(({ club, paused, open }) => (
                          <HomeRow
                            key={club.id}
                            icon={HiOutlineBuildingOffice2}
                            label={t('clubAdmin.rowLabel', 'Club management')}
                            subtitle={paused ? t('clubAdmin.rowPaused', '{{club}} · paused', { club: club.name }) : club.name}
                            onClick={open}
                            testId="club-admin-row"
                          />
                        ))}
                      </HomeGroup>
                    </>
                  )}
                </ClubAdminEntry>
              )}
              {/* Coaches (club_layer flag): ask to join a club's team (plan 3.3). */}
              {clubLayerOn && (
                <ClubJoinEntry>
                  {(open) => (
                    <HomeGroup>
                      <HomeRow
                        icon={HiOutlineUserGroup}
                        label={t('clubJoin.rowLabel', 'Join a club team')}
                        subtitle={t('clubJoin.rowSub', "Ask your club's team for access")}
                        onClick={open}
                        testId="club-join-row"
                      />
                    </HomeGroup>
                  )}
                </ClubJoinEntry>
              )}
              {/* Coaches of a club team (club_layer flag): link an own team and
                  optionally move its history (plan 2.2 / 7.8). Renders nothing
                  for an account that coaches no club team. */}
              {clubLayerOn && (
                <ClubLinkTeamEntry>
                  {(open) => (
                    <HomeGroup>
                      <HomeRow
                        icon={HiOutlineArrowsRightLeft}
                        label={t('clubLink.rowLabel', 'Link your own team to the club team')}
                        subtitle={t('clubLink.rowSub', 'Choose what moves to the club')}
                        onClick={open}
                        testId="club-link-row"
                      />
                    </HomeGroup>
                  )}
                </ClubLinkTeamEntry>
              )}
              {homeSummary?.countsReady && homeSummary.counts.players === 0 && (
                <p className="px-1 text-center text-sm text-ink-3">{t('startScreen.emptyTeam', 'Start by adding your players.')}</p>
              )}
              {/* The record is the WHOLE club's (r29 O14): homeSummary is built for all teams,
                  never the Pelit / Tilastot team choice (that one is homeStatsSummary). */}
              <HomeClubCard
                title={clubName ?? t('startScreen.tabTeam', 'Club')}
                kitColors={(teamScopeOptions ?? []).map((team) => team.color)}
                counts={counts}
                vuosi={homeSummary?.vuosi ?? null}
                onPlayers={onManageRoster}
                onTeams={onManageTeams}
                onPersonnel={onManagePersonnel}
                onRecord={openOverall}
                t={t}
              />

              <p className="px-1 pt-1.5 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3">
                {t('startScreen.clubSectionCoaching', 'Coaching')}
              </p>
              <HomeGroup discs>
                <HomeRow
                  icon={HiOutlineClipboardDocumentList}
                  label={t('startScreen.rowTraining', 'Warmup Plan')}
                  subtitle={t('startScreen.clubTrainingSub', 'Your pre-game warm-up')}
                  onClick={onOpenTraining}
                  disabled={!onOpenTraining}
                />
                {playbookOn && (
                  <HomeRow
                    icon={HiOutlinePlayCircle}
                    label={t('startScreen.rowPlaybook', 'Playbook')}
                    subtitle={t('startScreen.clubPlaybookSub', 'Animated game situations')}
                    onClick={() => setPlaybookOpen(true)}
                    testId="club-playbook"
                  />
                )}
                {/* Rules belongs with the coaching material: reference a coach
                    consults, not app configuration. */}
                {onOpenRules && (
                  <HomeRow
                    icon={HiOutlineBookOpen}
                    label={t('startScreen.rowRules', 'Rules')}
                    subtitle={t('startScreen.clubRulesSub', 'Game and league rules')}
                    onClick={onOpenRules}
                    testId="club-rules"
                  />
                )}
                <HomeLinkRow
                  icon={HiOutlineAcademicCap}
                  label={t('controlBar.coachingMaterials', 'Coaching Materials')}
                  subtitle={t('startScreen.clubMaterialsSub', 'Finnish FA coaching materials')}
                  href="https://www.palloliitto.fi/valmentajien-materiaalit-jalkapallo"
                />
              </HomeGroup>
            </>
          ) : activeTab === 'seasons' ? (
            /* Competitions panel (owner, 2026-11-19): a SHORT overview, never a
               full list - the season hero, then a card each for leagues and
               tournaments with the results of the few that matter now. A card's
               header opens the manager, so the tab stays short however many
               competitions there are. */
            <>
              {dashboardOn && homeSummary && (
                <HomeSeasonHero
                  vuosi={homeSummary.vuosi}
                  onOpen={onViewStatsTab ? () => onViewStatsTab('overall') : onViewStats}
                  t={t}
                />
              )}
              {!counts?.seasons && !counts?.tournaments && homeDataState}
              {noCompetitionsYet ? (
                <EmptyCard
                  hero
                  icon={HiOutlineTrophy}
                  title={t('startScreen.emptyCompetitionsTitle', 'No leagues or tournaments yet')}
                  body={t('startScreen.emptyCompetitions', 'Stats add up by league and by tournament.')}
                  action={{
                    label: t('seasonTournamentModal.addSeason', 'Add League'),
                    onClick: () => (onAddCompetition ? onAddCompetition('season') : onManageSeasons?.()),
                    disabled: !onAddCompetition && !onManageSeasons,
                    icon: HiPlus,
                    testId: 'home-seasons-row',
                  }}
                  secondAction={{
                    label: t('seasonTournamentModal.addTournament', 'Add Tournament'),
                    onClick: () => (onAddCompetition ? onAddCompetition('tournament') : onManageTournaments?.()),
                    disabled: !onAddCompetition && !onManageTournaments,
                    icon: HiPlus,
                    testId: 'home-tournaments-row',
                  }}
                  testId="home-competitions-empty"
                />
              ) : (
                ([
                  ['season', t('seasonTournamentModal.seasons', 'Leagues'), t('seasonTournamentModal.addSeason', 'Add League'), HiOutlineCalendarDays, counts?.seasons, competitions?.shownSeasons, onManageSeasons, 'home-seasons-row'],
                  ['tournament', t('seasonTournamentModal.tournaments', 'Tournaments'), t('seasonTournamentModal.addTournament', 'Add Tournament'), HiOutlineTrophy, counts?.tournaments, competitions?.shownTournaments, onManageTournaments, 'home-tournaments-row'],
                ] as const).map(([kind, title, addLabel, Icon, count, shown, onManage, testId]) =>
                  // With none yet, a row offers adding one instead of a dead 0.
                  count === 0 ? (
                    <HomeGroup key={kind} discs>
                      <HomeRow
                        icon={Icon}
                        label={title}
                        subtitle={addLabel}
                        onClick={onAddCompetition ? () => onAddCompetition(kind) : onManage}
                        disabled={!onAddCompetition && !onManage}
                        trailing={ROW_ADD}
                        testId={testId}
                      />
                    </HomeGroup>
                  ) : (
                    <HomeCompetitionsCard
                      key={kind}
                      kind={kind}
                      title={title}
                      icon={Icon}
                      count={count}
                      items={shown ?? []}
                      onOpenAll={onManage}
                      // Nothing played in it yet: no stats to show, so the manager.
                      onOpenItem={(item) =>
                        item.record.gamesPlayed > 0 && onViewCompetitionStats ? onViewCompetitionStats(kind, item.id) : onManage?.()
                      }
                      locale={language}
                      testId={testId}
                      t={t}
                    />
                  ),
                )
              )}
            </>
          ) : activeTab === 'stats' ? (
            /* Stats panel (W8): one row per aggregate stats tab. With no game to
               aggregate, one card says what will be here instead of dead rows. */
            <>
              {dashboardOn && statsSummary && (
                <>
                  {/* The team choice narrows only these tiles. Pelit stays
                      club-wide on purpose. */}
                  <HomeTeamScopeSelect
                    teams={teamScopeOptions ?? []}
                    scope={teamScope ?? 'all'}
                    onChange={onTeamScopeChange ?? (() => {})}
                    t={t}
                  />
                  <HomeStatsHero
                    vuosi={statsSummary.vuosi}
                    onOpenOverall={openOverall}
                    t={t}
                  />
                  <HomeTeamsCard
                    summary={statsSummary}
                    teams={teamScopeOptions ?? []}
                    onOpenTeam={onViewTeamStats}
                    t={t}
                  />
                </>
              )}
              {!hasSavedGames && (homeDataStatus === 'ready' ? <HomeStatsEmpty t={t} /> : homeDataState)}
              {/* The four stats views two by two (owner, 2027-01-02), then the
                  planned playing times and topping up a player's record - a
                  stats task that works before the first recorded match too. */}
              {hasSavedGames && (
                <HomeStatsLinks
                  links={([
                    ['season', t('startScreen.statsSeason', 'League stats'), HiOutlineCalendarDays],
                    ['tournament', t('startScreen.statsTournament', 'Tournament stats'), HiOutlineTrophy],
                    ['overall', t('startScreen.statsOverall', 'Overall stats'), HiOutlineChartBar],
                    ['player', t('startScreen.statsPlayer', 'Player stats'), HiOutlineUserCircle],
                  ] as const).map(([id, label, icon]) => ({
                    id,
                    label,
                    icon,
                    onClick: onViewStatsTab ? () => onViewStatsTab(id) : onViewStats,
                  }))}
                />
              )}
              {(hasSavedGames || externalGameRow) && <HomeGroup discs>
                {hasSavedGames && (
                  <PlannedMinutesHomeRow
                    teamScope={teamScope ?? 'all'}
                    teams={teamScopeOptions ?? []}
                    refreshKey={statsSummary}
                    onOpen={(teamId) => setPlannedMinutes({ teamId })}
                    t={t}
                  />
                )}
                {externalGameRow}
              </HomeGroup>}
            </>
          ) : (
            /* The Pelit front page (two-level restructure PR 1.3). */
            <>
              {/* The training row (training flag): always one slim row; a game row
                  under it only when the dashboard's card does not show the game (owner 2026-12-07). */}
              {trainingOn && !composeOnboarding && (
                <TrainingWeekStrip
                  t={t}
                  locale={language}
                  nextGame={homeSummary?.upcoming}
                  onOpenGame={onOpenGameById}
                  // The hero card below shows the next game: one slim training row (owner 2026-12-06).
                  gameOnCard={dashboardOn && !!homeSummary?.upcoming}
                />
              )}
              {/* A practice left running stays reachable during onboarding too (owner 2026-12-11). */}
              {trainingOn && composeOnboarding && <HomeRunningPracticeChip t={t} />}
              {/* Onboarding v2 composition: the amber hero = next missing step
                  (the game step reuses the New Game hero below); the remaining
                  steps render as ordered rows. */}
              {composeOnboarding && heroStep !== 'game' && (
                <button
                  type="button"
                  onClick={heroStep === 'players' ? onManageRoster : onManageTeams}
                  disabled={heroStep === 'players' ? !onManageRoster : !onManageTeams}
                  data-testid={heroStep === 'players' ? 'hero-add-players' : 'hero-create-team'}
                  className={PRIMARY_BTN}
                >
                  {heroStep === 'players'
                    ? t('startScreen.heroAddPlayers', 'Add players')
                    : t('startScreen.heroCreateTeam', 'Create your team')}
                  <HomeIcon name="arrow" className="h-5 w-5" strokeWidth={2.4} />
                </button>
              )}
              {composeOnboarding && (
                <div className="flex flex-col gap-2.5" data-testid="onboarding-steps">
                  {/* DONE steps collapse into one quiet line (owner round 4);
                      pending steps keep their full rows below. */}
                  {(setupProgress?.players || setupProgress?.team || setupProgress?.competition || setupProgress?.plan) && (
                    <div
                      data-testid="onboarding-done-summary"
                      className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[13px] text-ink-3"
                    >
                      {setupProgress?.players && (
                        <span className="flex items-center gap-1.5">
                          <span className="text-win" aria-hidden="true">✓</span>
                          {t('startScreen.heroAddPlayers', 'Add players')}
                        </span>
                      )}
                      {setupProgress?.team && (
                        <span className="flex items-center gap-1.5">
                          <span className="text-win" aria-hidden="true">✓</span>
                          {t('startScreen.heroCreateTeam', 'Create your team')}
                        </span>
                      )}
                      {setupProgress?.competition && (
                        <span className="flex items-center gap-1.5">
                          <span className="text-win" aria-hidden="true">✓</span>
                          {t('startScreen.stepCompetitionDone', 'League or tournament')}
                        </span>
                      )}
                      {setupProgress?.plan && (
                        <span className="flex items-center gap-1.5">
                          <span className="text-win" aria-hidden="true">✓</span>
                          {t('startScreen.stepPlanDone', 'Match plan')}
                        </span>
                      )}
                    </div>
                  )}
                  {(showPlayersStep || showTeamStep || showGameStep) && (
                    <HomeGroup>
                      {showPlayersStep && (
                        <HomeRow
                          icon={HiOutlineUsers}
                          label={t('startScreen.heroAddPlayers', 'Add players')}
                          onClick={onManageRoster}
                          disabled={!onManageRoster}
                          trailing={<StepBadge>{t('startScreen.stepBadge', 'Step {{n}}', { n: 1 })}</StepBadge>}
                        />
                      )}
                      {showTeamStep && (
                        <HomeRow
                          icon={HiOutlineUserGroup}
                          label={t('startScreen.heroCreateTeam', 'Create your team')}
                          onClick={onManageTeams}
                          disabled={!onManageTeams}
                          trailing={<StepBadge>{t('startScreen.stepBadge', 'Step {{n}}', { n: 2 })}</StepBadge>}
                        />
                      )}
                      {showGameStep && (
                        <HomeRow
                          icon={HiOutlineClipboard}
                          label={t('startScreen.newGame', 'New Game')}
                          onClick={onNewGame ?? onGetStarted}
                          testId="tour-new-game"
                          trailing={<StepBadge>{t('startScreen.stepBadge', 'Step {{n}}', { n: 3 })}</StepBadge>}
                        />
                      )}
                    </HomeGroup>
                  )}
                </div>
              )}
              {gamesUnknown && homeDataState}
              {dashboardOn && homeSummary ? (
                /* The dashboard: the hero card for the match this screen is
                   about + the latest results, in place of the plain Continue. */
                <HomeDashboard
                  summary={homeSummary}
                  onResume={onResumeGame}
                  onOpenVuosi={onViewStatsTab ? () => onViewStatsTab('overall') : onViewStats}
                  onOpenGame={onOpenGameById}
                  onAdjustTravel={onAdjustTravel}
                  onNewGame={onNewGame}
                  onSetStartingPoint={onOpenSettings}
                  onMarkAbsences={onOpenAttendance ? (id) => onOpenAttendance(id, 'save') : undefined}
                  nextMatchPlan={
                    fullNextPlan.state === 'ready'
                      ? { onShowPlan: fullNextPlan.showPlan, onShare: fullNextPlan.share }
                      : undefined
                  }
                  afterHero={newGameGhost}
                  locale={language}
                  t={t}
                />
              ) : canResume ? (
                <button type="button" onClick={onResumeGame} className={PRIMARY_BTN}>
                  {t('startScreen.resumeCard', 'Continue')}
                  <HomeIcon name="arrow" className="h-5 w-5" strokeWidth={2.4} />
                </button>
              ) : null}
              {/* A recent plan whose matches are not all made yet: a row under
                  a match under way or booked, otherwise the card. */}
              {homeSummary?.upcoming || canResume ? homePlanRow : homePlanCard}
              {/* A finished plan day whose report is not written yet. */}
              {dayReportRow}
              {clubFixtures}
              {/* New Game is the hero when there's nothing to resume (the new
                  coach adds players inside this flow); otherwise it steps back
                  to the outline style - paired with Saved games in dashboard
                  mode, stacked in the simple launcher. Saved games hides when
                  there are none. */}
              {/* In the dashboard the outline New Game sits right under the
                  hero instead (afterHero above). */}
              {!gamesUnknown && (!composeOnboarding || heroStep === 'game') && !(dashboardOn && homeSummary) && (newGamePrimary ? (
                <>
                  <button
                    type="button"
                    onClick={onNewGame ?? onGetStarted}
                    data-testid="tour-new-game"
                    className={PRIMARY_BTN}
                  >
                    <HomeIcon name="plus" className="h-5 w-5" strokeWidth={2.4} />
                    {t('startScreen.newGame', 'New Game')}
                  </button>
                  {hasSavedGames && (
                    <HomeGroup>
                      <HomeRow
                        icon={HiOutlineFolderOpen}
                        label={t('startScreen.savedGames', 'Saved games')}
                        onClick={onLoadGame}
                      />
                    </HomeGroup>
                  )}
                </>
              ) : (
                /* With a game to resume, the amber action above is the hero and
                   these step back to the outline style. New Game still leads:
                   starting a match is why the app exists. In the dashboard,
                   Saved games joins the navigation rows below instead (a
                   half-width pill truncated its label). */
                <div className="flex flex-col gap-2.5">
                  {newGameGhost}
                  {hasSavedGames && !dashboardOn && (
                    <button type="button" onClick={onLoadGame} className={`${GHOST_BTN} w-full`}>
                      <HomeIcon name="folder" className="h-5 w-5 text-ink-2" strokeWidth={1.9} />
                      <span className="truncate">{t('startScreen.savedGames', 'Saved games')}</span>
                    </button>
                  )}
                </div>
              ))}

              {/* The optional setup steps, after the required ones (and after
                  the New Game hero when that is the next step). */}
              {(showCompetitionStep || showPlanStep) && (
                <div className="flex flex-col gap-2" data-testid="onboarding-optional-steps">
                  <p className="px-1 pt-1 text-xs font-semibold uppercase tracking-[0.09em] text-ink-3">
                    {t('startScreen.optionalStepsHeading', 'If you like')}
                  </p>
                  <HomeGroup>
                    {showCompetitionStep && (
                      <>
                        <HomeRow
                          icon={HiOutlineCalendarDays}
                          label={t('seasonTournamentModal.addSeason', 'Add League')}
                          onClick={() => onAddCompetition?.('season')}
                          testId="onboarding-step-season"
                          trailing={<StepBadge>{t('startScreen.optionalBadge', 'Optional')}</StepBadge>}
                        />
                        <HomeRow
                          icon={HiOutlineTrophy}
                          label={t('seasonTournamentModal.addTournament', 'Add Tournament')}
                          onClick={() => onAddCompetition?.('tournament')}
                          testId="onboarding-step-tournament"
                          trailing={<StepBadge>{t('startScreen.optionalBadge', 'Optional')}</StepBadge>}
                        />
                      </>
                    )}
                    {showPlanStep && (
                      <HomeRow
                        icon={HiOutlineClipboard}
                        label={t('startScreen.stepPlan', 'Plan the games')}
                        subtitle={t('startScreen.stepPlanSub', 'Line-ups and planned playing time')}
                        onClick={onOpenPlanner}
                        testId="onboarding-step-plan"
                        trailing={<StepBadge>{t('startScreen.optionalBadge', 'Optional')}</StepBadge>}
                      />
                    )}
                  </HomeGroup>
                </div>
              )}

              {/* Side entries are DEFERRED while composing (owner round 4);
                  back automatically once a game exists. Taso is a game-day
                  workflow tool - it earns a games-tab row. The match planner
                  is the exception: it is always on the full Home (a coach plans
                  before the first game exists) - while composing it shows as
                  the optional plan step above until a plan exists, then here. */}
              {showSideGroup && (
                <HomeGroup>
                  {!composeOnboarding && dashboardOn && hasSavedGames && (
                    <HomeRow
                      icon={HiOutlineFolderOpen}
                      label={t('startScreen.savedGames', 'Saved games')}
                      onClick={onLoadGame}
                    />
                  )}
                  {showPlannerRow && (
                    <HomeRow
                      icon={HiOutlineClipboard}
                      label={t('controlBar.planner', 'Match planner')}
                      onClick={onOpenPlanner}
                      testId="home-planner-row"
                    />
                  )}
                  {!composeOnboarding && (
                    <HomeLinkRow
                      icon={HiOutlineRectangleStack}
                      label={t('startScreen.tasoLink', 'Taso')}
                      subtitle={t('startScreen.tasoSubtitle', 'lineups & results')}
                      href={TASO_URL}
                    />
                  )}
                </HomeGroup>
              )}

              {/* The one inline card (marketing consent), at the bottom of Pelit. */}
              {homeInlineCard}

              {/* D4 (owner 2026-12-21): the Ottelupäivä video, a quiet link at the end of the Pelit
                  tab, the same way the Treenit tab ends with its video. */}
              <div className="flex justify-center">
                <FeatureVideoLink
                  id="ottelupaiva"
                  text={(length) => t('startScreen.matchDayVideo', 'Watch the Match day video ({{length}})', { length })}
                  testId="home-match-video"
                />
              </div>
            </>
          )}
          </>)}
        </div>
      </main>

      {/* === HOME TABS (two-level restructure): a bottom tab bar. Pelit is the
          front page; the other tabs switch the panel above. The full layout
          only - the basic layout has no tabs. === */}
      {layoutKnown && (!isBasic || basicClubTabs) && (
      <div className={`s1-tabbar relative z-10 flex-shrink-0 ${fiveTabs ? 'px-1 min-[360px]:px-2' : 'px-2'} pt-0.5 pb-[max(6px,env(safe-area-inset-bottom))]`}>
        {/* Equal columns, but never narrower than a label (r23 five tabs; r30 four too). The FI
            labels fit equal columns; the EN "Competitions" does not at 360px, so its
            column takes the label's width and the others share the rest - no "Comp..." */}
        <div
          className={`mx-auto grid max-w-md ${isBasic ? 'grid-cols-2' : fiveTabs ? 'grid-cols-[repeat(5,minmax(min-content,1fr))]' : 'grid-cols-[repeat(4,minmax(min-content,1fr))]'}`}
          role="tablist"
          aria-label={t('startScreen.homeTabs', 'Home sections')}
        >
          {(isBasic ? tabs.filter((tab) => tab.id === 'games' || tab.id === 'team') : tabs).map(({ id, label, testId, badge }) => {
            const on = shownTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={on}
                data-testid={testId}
                onClick={() => {
                  setSlideDir(null);
                  setActiveTab(id);
                }}
                // Five tabs on a phone under 360 px: no side padding and a smaller label,
                // so "Kilpailut" and "Tilastot" stay whole on a 320 px phone (Treenit review H4).
                className={`relative flex min-h-[46px] items-center justify-center rounded-xl font-semibold transition-colors ${
                  fiveTabs ? 'px-0 text-[11.5px] min-[360px]:px-1 min-[360px]:text-[13px] min-[360px]:tracking-[0.01em]' : 'px-1 text-[13px] tracking-[0.01em]'
                } focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action ${
                  on ? 'text-action' : 'group text-ink-2'
                }`}
              >
                {/* The selected tab's indicator: the FULL width of its block,
                    flush with the bar's top edge (owner, 2026-11-19) - the
                    bar's 2px top padding is exactly what -top-0.5 undoes, so
                    it never overlaps the label. */}
                {on && (
                  <span
                    aria-hidden="true"
                    data-testid="home-tab-indicator"
                    className="pointer-events-none absolute inset-x-0 -top-0.5 h-[3px] rounded-b-[3px] bg-action"
                  />
                )}
                {/* Only the label fades on an inactive tab (r25): the "Uusi" badge stays at full colour. */}
                <span className={`max-w-full truncate ${fiveTabs ? 'min-[360px]:px-0.5' : 'px-0.5'} ${on ? '' : 'opacity-60 group-hover:opacity-100'}`}>{label}</span>
                {/* "Uusi" (Treenit until first opened): a small pill over the label's
                    top edge, so the label keeps its whole width on a 320 px phone. */}
                {badge && (
                  <span
                    className="pointer-events-none absolute left-1/2 top-0.5 -translate-x-1/2 rounded-full bg-action px-1.5 text-[9.5px] font-bold uppercase leading-[14px] tracking-[0.04em] text-on-action"
                    data-testid={`${testId}-badge`}
                  >
                    <span className="sr-only">, </span>
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      )}

      {treenitIntro.open && (
        <TreenitIntroSheet
          onLater={treenitIntro.answer}
          onOpen={() => {
            treenitIntro.answer();
            // "Näin aloitat" waits on the Treenit tab (the basic layout: its full-screen panel).
            if (isBasic) {
              setBasicTrainingOpen(true);
              markTrainingSeen();
            } else {
              setSlideDir(null);
              setActiveTab('training');
            }
          }}
        />
      )}

      {/* Owner D2: one app-wide back guard while a practice or the clock runs - back at any root
          reopens the run view on the Treenit tab (the basic layout: in its panel). */}
      {trainingOn && layoutKnown && <AppRunBackGuard suspended={isBasic && basicTrainingOpen} onReopen={reopenRunView} />}

      {/* Treenit in the basic layout (release review U1): the panel, full screen. */}
      {trainingOn && isBasic && basicTrainingOpen && (
        <BodyLayer>
          <TrainingPanelModal t={t} locale={language} onOpenGame={onOpenGameById} onClose={() => setBasicTrainingOpen(false)} />
        </BodyLayer>
      )}

      {/* ⚙ sheet (restructure PR 1.4): every device/account-scope item in one
          bucket. Entries open the EXISTING modals/links (strangler). */}
      {showGearSheet && (
        <BottomSheet
          title={t('startScreen.gearTitle', 'App & account')}
          onClose={closeGearSheet}
          layer="modal"
          phoneBack="host"
          closeOnEscape={false}
          noCloseToday
          testId="gear-sheet-backdrop"
        >
          <div className={HOME_CARD + ' flex flex-col'}>
            <button type="button" onClick={() => { setShowGearSheet(false); onOpenSettings(); }} className={SHEET_ROW}>
              <HiOutlineCog6Tooth className={ROW_ICON} aria-hidden="true" />
              <span className={SHEET_ROW_RULE}>
                <span className={ROW_LABEL}>{t('startScreen.appSettings', 'Settings')}</span>
                {ROW_CHEVRON}
              </span>
            </button>
            {onOpenBackup && (
              <button type="button" onClick={() => { setShowGearSheet(false); onOpenBackup(); }} className={SHEET_ROW}>
                <HiOutlineArchiveBoxArrowDown className={ROW_ICON} aria-hidden="true" />
                <span className={SHEET_ROW_RULE}>
                  <span className={ROW_LABEL}>{t('startScreen.gearBackup', 'Backup & Restore')}</span>
                  {ROW_CHEVRON}
                </span>
              </button>
            )}
            {isCloudMode ? (
              onOpenAccount && (
                <button type="button" onClick={() => { setShowGearSheet(false); onOpenAccount(); }} className={SHEET_ROW}>
                  <HiOutlineCloud className={ROW_ICON} aria-hidden="true" />
                  <span className={SHEET_ROW_RULE}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold text-ink">{t('startScreen.gearAccount', 'Cloud account')}</span>
                      <span className="block truncate text-[13px] text-ink-3">{user.email}</span>
                    </span>
                    {ROW_CHEVRON}
                  </span>
                </button>
              )
            ) : isCloudAvailable && (onEnableCloudSync || onSignInExistingSubscriber) ? (
              <button
                type="button"
                onClick={() => {
                  setShowGearSheet(false);
                  (isAndroid() ? onEnableCloudSync : onSignInExistingSubscriber ?? onEnableCloudSync)?.();
                }}
                className={SHEET_ROW}
              >
                <HiOutlineCloudArrowUp className={ROW_ICON} aria-hidden="true" />
                <span className={SHEET_ROW_RULE}>
                  <span className={`${ROW_LABEL} text-action`}>{t('startScreen.enableCloudSync', 'Enable Cloud Sync')}</span>
                  {ROW_CHEVRON}
                </span>
              </button>
            ) : null}
            {/* Rules lives on the Club tab - deliberately NOT duplicated here. */}
            {/* In-app "How it works" guide (rebuilt for the two-level UI). */}
            {onOpenGuide && (
              <button type="button" onClick={() => { setShowGearSheet(false); onOpenGuide(); }} className={SHEET_ROW}>
                <HiOutlineQuestionMarkCircle className={ROW_ICON} aria-hidden="true" />
                <span className={SHEET_ROW_RULE}>
                  <span className={ROW_LABEL}>{t('startScreen.gearGuide', 'How it works')}</span>
                  {ROW_CHEVRON}
                </span>
              </button>
            )}
            <a href="https://www.match-ops.com/guide" target="_blank" rel="noopener noreferrer" className={SHEET_ROW}>
              <HiOutlineDocumentText className={ROW_ICON} aria-hidden="true" />
              <span className={SHEET_ROW_RULE}>
                <span className={ROW_LABEL}>{t('controlBar.userGuide', 'User Guide')}</span>
                {ROW_EXTERNAL}
              </span>
            </a>
          </div>
          {/* Direct sign out (3.1b, owner decision 2026-07-17): account-scope
              action, so it lives in the gear. Cloud mode only. Its own group:
              it ends the session rather than opening something. */}
          {isCloudMode && onSignOut && (
            <div className={`${HOME_CARD} flex flex-col`}>
              <button
                type="button"
                onClick={() => { setShowGearSheet(false); onSignOut(); }}
                className={SHEET_ROW}
              >
                <HiOutlineArrowRightStartOnRectangle className={`${ROW_ICON} text-loss`} aria-hidden="true" />
                <span className={SHEET_ROW_RULE}>
                  <span className={`${ROW_LABEL} text-loss`}>{t('startScreen.gearSignOut', 'Sign out')}</span>
                </span>
              </button>
            </div>
          )}
          {/* Which build this is, and where the app lives. */}
          <div className="-mt-1 flex flex-wrap items-center gap-x-1.5 px-1 text-[13px] text-ink-3" data-testid="gear-footer">
            <span>MatchOps {APP_VERSION}</span>
            <span aria-hidden="true">·</span>
            <a
              href="https://www.match-ops.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center rounded-lg transition-colors hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
            >
              match-ops.com
            </a>
          </div>
        </BottomSheet>
      )}
      {dayReportPlanId && (
        <PlanDayReportLauncher
          planId={dayReportPlanId}
          onClose={() => setDayReportPlanId(null)}
          onSaved={() => setDayReportRefresh((n) => n + 1)}
        />
      )}

      {plannedMinutes && (
        <PlannedMinutesModal userId={userId} teamId={plannedMinutes.teamId} onClose={() => setPlannedMinutes(null)} />
      )}

      {playbookOn && playbookOpen && (
        <PlaybookLibrary isOpen onClose={() => setPlaybookOpen(false)} />
      )}
    </div>
  );
};

export default StartScreen;
